use super::{
    validate_html, verified_pdf, Orientation, PdfPaper, RenderedPdf, MAX_HTML, MAX_PDF,
    OFFLINE_POLICY,
};
use base64::Engine;
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_app_kit::{
    NSPaperOrientation, NSPrintHeaderAndFooter, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation,
    NSPrintSaveJob, NSPrintingPaginationMode,
};
use objc2_foundation::{NSNumber, NSSize, NSString, NSURL};
use objc2_web_kit::WKWebView;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::http::{header, Method, Response, StatusCode};
use tauri::{ActivationPolicy, Context, WebviewUrl, WebviewWindowBuilder, Wry};

const DOCUMENT_SCHEME: &str = "liteasy-pdf";
const DOCUMENT_URL: &str = "liteasy-pdf://localhost/document";

#[derive(Serialize, Deserialize)]
struct Input {
    html: String,
    paper: PdfPaper,
}

struct Job {
    id: String,
    cancelled: bool,
}

static ACTIVE: Mutex<Option<Job>> = Mutex::new(None);

pub fn cancel(id: &str) {
    if let Ok(mut active) = ACTIVE.lock() {
        if let Some(job) = active.as_mut().filter(|job| job.id == id) {
            job.cancelled = true;
        }
    }
}

pub async fn render(id: String, html: String, paper: PdfPaper) -> Result<RenderedPdf, String> {
    {
        let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("已有 PDF 正在生成，请稍后重试。".into());
        }
        *active = Some(Job {
            id,
            cancelled: false,
        });
    }
    tauri::async_runtime::spawn_blocking(move || {
        let result = run_subprocess(Input { html, paper });
        if let Ok(mut active) = ACTIVE.lock() {
            let cancelled = active.take().is_some_and(|job| job.cancelled);
            if cancelled {
                return Err("PDF 导出已取消。".into());
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run_subprocess(input: Input) -> Result<RenderedPdf, String> {
    let staging = tempfile::tempdir().map_err(|e| e.to_string())?;
    let stdout = tempfile::tempfile_in(staging.path()).map_err(|e| e.to_string())?;
    let mut child = Command::new(std::env::current_exe().map_err(|e| e.to_string())?)
        .arg("--document-pdf-renderer")
        .env("TMPDIR", staging.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::from(stdout.try_clone().map_err(|e| e.to_string())?))
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("无法启动 macOS PDF 驱动：{e}"))?;
    let mut input_pipe = child.stdin.take().expect("piped stdin");
    let feeder = std::thread::spawn(move || serde_json::to_writer(&mut input_pipe, &input));
    let started = Instant::now();
    let result = loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break Ok(()),
            Ok(Some(_)) => break Err("macOS PDF 排版失败，请检查字体或选择 HTML/DOCX。".into()),
            Err(e) => break Err(e.to_string()),
            Ok(None) => {}
        }
        if ACTIVE
            .lock()
            .map(|active| active.as_ref().is_some_and(|job| job.cancelled))
            .unwrap_or(true)
        {
            break Err("PDF 导出已取消。".into());
        }
        if started.elapsed() > Duration::from_secs(60) {
            break Err("PDF 资源或排版超时，未发布文件。".into());
        }
        std::thread::sleep(Duration::from_millis(40));
    };
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let input_result = feeder.join();
    result?;
    input_result
        .map_err(|_| "PDF 输入任务中断。")?
        .map_err(|e| e.to_string())?;
    use std::os::unix::fs::FileExt;
    let length = stdout.metadata().map_err(|e| e.to_string())?.len();
    if length > MAX_PDF as u64 {
        return Err("PDF 产物超过 64 MiB，请拆分导出。".into());
    }
    let mut bytes = vec![0; length as usize];
    stdout
        .read_exact_at(&mut bytes, 0)
        .map_err(|e| e.to_string())?;
    verified_pdf(bytes, "WKWebView/AppKit".into())
}

pub fn run_worker(mut context: Context<Wry>) -> i32 {
    const MAX_REQUEST: u64 = (MAX_HTML * 6 + 1024) as u64;
    let mut json = Vec::new();
    if std::io::stdin()
        .lock()
        .take(MAX_REQUEST + 1)
        .read_to_end(&mut json)
        .is_err()
        || json.len() as u64 > MAX_REQUEST
    {
        return 2;
    }
    let Ok(input) = serde_json::from_slice::<Input>(&json) else {
        return 2;
    };
    if validate_html(&input.html).is_err() {
        return 2;
    }
    let Ok(staging) = tempfile::tempdir() else {
        return 1;
    };
    let output = staging.path().join("report.pdf");
    let Ok(nonce) = ring::rand::generate::<[u8; 24]>(&ring::rand::SystemRandom::new()) else {
        return 1;
    };
    let nonce = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(nonce.expose());
    let ready = format!("liteasy-export-ready-{nonce}");
    let failed = format!("liteasy-export-failed-{nonce}");
    let readiness_script = READINESS_SCRIPT
        .replace("READY_TITLE", &ready)
        .replace("FAILED_TITLE", &failed);
    let html = input
        .html
        .replacen("<head>", &format!("<head>{OFFLINE_POLICY}"), 1)
        .into_bytes();
    let Ok(url) = DOCUMENT_URL.parse::<url::Url>() else {
        return 2;
    };
    for window in &mut context.config_mut().app.windows {
        window.create = false;
    }
    let app = tauri::Builder::default()
        .register_uri_scheme_protocol(DOCUMENT_SCHEME, move |_, request| {
            if request.method() == Method::GET && request.uri().to_string() == DOCUMENT_URL {
                Response::builder()
                    .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                    .header(header::CACHE_CONTROL, "no-store")
                    .body(html.clone())
                    .expect("valid PDF document response")
            } else {
                Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new())
                    .expect("valid PDF not-found response")
            }
        })
        .setup(move |app| {
            app.set_activation_policy(ActivationPolicy::Accessory);
            let expected_url = url.clone();
            let once = std::sync::atomic::AtomicBool::new(false);
            WebviewWindowBuilder::new(
                app,
                "isolated-pdf-renderer",
                WebviewUrl::CustomProtocol(url),
            )
            .visible(false)
            .incognito(true)
            .inner_size(1200.0, 900.0)
            .on_navigation(move |url| url == &expected_url || url.as_str() == "about:blank")
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .on_page_load(move |window, page| {
                if page.event() == tauri::webview::PageLoadEvent::Finished
                    && page.url().as_str() == DOCUMENT_URL
                {
                    let _ = window.eval(readiness_script.as_str());
                }
            })
            .on_document_title_changed(move |window, title| {
                use tauri::Manager;
                if title == failed {
                    window.app_handle().exit(1);
                }
                if title != ready || once.swap(true, std::sync::atomic::Ordering::AcqRel) {
                    return;
                }
                let host = window.app_handle().clone();
                let output = output.clone();
                if window
                    .with_webview(move |platform| {
                        // SAFETY: Tauri runs this callback on the main thread and owns
                        // the WKWebView for the duration of the callback.
                        let view = unsafe { &*platform.inner().cast::<WKWebView>() };
                        let status = print(view, &output, input.paper).and_then(|()| {
                            let file = fs::File::open(&output).map_err(|e| e.to_string())?;
                            let size = file.metadata().map_err(|e| e.to_string())?.len();
                            if size > MAX_PDF as u64 {
                                return Err("PDF exceeds 64 MiB".into());
                            }
                            let mut stdout = std::io::stdout().lock();
                            std::io::copy(&mut file.take(MAX_PDF as u64 + 1), &mut stdout)
                                .map_err(|e| e.to_string())?;
                            stdout.flush().map_err(|e| e.to_string())
                        });
                        host.exit(if status.is_ok() { 0 } else { 1 });
                    })
                    .is_err()
                {
                    window.app_handle().exit(1);
                }
            })
            .build()?;
            Ok(())
        })
        .build(context);
    match app {
        Ok(app) => app.run_return(|_, _| {}),
        Err(_) => 1,
    }
}

const READINESS_SCRIPT: &str = r#"(async () => {
                        try {
                            await document.fonts.ready;
                            await Promise.all(Array.from(document.images, image => image.decode()));
                            let previous = "", stable = 0;
                            for (let i = 0; i < 240 && stable < 3; i++) {
                                await new Promise(resolve => setTimeout(resolve, 16));
                                const size = document.body.scrollWidth + ":" + document.body.scrollHeight;
                                stable = size === previous ? stable + 1 : 0;
                                previous = size;
                            }
                            if (stable < 3) throw Error("layout");
                            document.title = "READY_TITLE";
                        } catch { document.title = "FAILED_TITLE"; }
                    })()"#;

fn print(view: &WKWebView, output: &Path, paper: PdfPaper) -> Result<(), String> {
    let settings = NSPrintInfo::new();
    let (width, height) = paper.millimetres();
    settings.setPaperSize(NSSize::new(width * 72.0 / 25.4, height * 72.0 / 25.4));
    settings.setOrientation(if matches!(paper.orientation, Orientation::Landscape) {
        NSPaperOrientation::Landscape
    } else {
        NSPaperOrientation::Portrait
    });
    // HTML owns the margins. AppKit uses the same physical paper size.
    settings.setLeftMargin(0.0);
    settings.setRightMargin(0.0);
    settings.setTopMargin(0.0);
    settings.setBottomMargin(0.0);
    settings.setHorizontalPagination(NSPrintingPaginationMode::Fit);
    let path = output.to_str().ok_or("PDF temporary path is invalid")?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    // SAFETY: These keys take NSURL and NSNumber respectively. AppKit and
    // WebKit objects are only accessed on the subprocess's main thread.
    unsafe {
        settings.setJobDisposition(NSPrintSaveJob);
        let attributes = settings.dictionary();
        attributes.setObject_forKey(&url, ProtocolObject::from_ref(NSPrintJobSavingURL));
        attributes.setObject_forKey(
            &NSNumber::new_bool(false),
            ProtocolObject::from_ref(NSPrintHeaderAndFooter),
        );
        let operation: Option<Retained<NSPrintOperation>> =
            objc2::msg_send![view, printOperationWithPrintInfo: &*settings];
        let operation = operation.ok_or("WebKit PDF printing is unavailable")?;
        operation.setShowsPrintPanel(false);
        operation.setShowsProgressPanel(false);
        if let Some(print_view) = operation.view() {
            print_view.setFrame(view.bounds());
        }
        if operation.runOperation() {
            Ok(())
        } else {
            Err("AppKit PDF printing failed".into())
        }
    }
}
