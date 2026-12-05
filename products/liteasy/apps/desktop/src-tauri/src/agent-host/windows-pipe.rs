use super::{dispatch, AgentHostState, ExternalHostRequest, RESPONSE_TIMEOUT};
use serde_json::{json, Value};
use std::{
    io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::PathBuf,
    sync::atomic::Ordering,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    time::timeout,
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            SDDL_REVISION_1,
        },
        GetTokenInformation, TokenLogonSid, SECURITY_ATTRIBUTES, TOKEN_GROUPS, TOKEN_QUERY,
    },
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

const PIPE_PREFIX: &str = r"\\.\pipe\Liteasy.Agent.";
const MAX_FRAME: u64 = 16 * 1024 * 1024;

fn endpoint_file() -> Result<PathBuf, String> {
    let root = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or("LOCALAPPDATA unavailable")?;
    Ok(root.join("com.liteasy.desktop").join("agent-pipe"))
}

fn local_error() -> String {
    io::Error::last_os_error().to_string()
}

fn logon_sid() -> Result<String, String> {
    // SAFETY: Win32 outputs go into live, correctly aligned storage. The token
    // and returned SID string are released by their respective owners.
    unsafe {
        let mut handle = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut handle) == 0 {
            return Err(local_error());
        }
        let token = OwnedHandle::from_raw_handle(handle);
        let mut size = 0;
        GetTokenInformation(
            token.as_raw_handle(),
            TokenLogonSid,
            std::ptr::null_mut(),
            0,
            &mut size,
        );
        if size < std::mem::size_of::<TOKEN_GROUPS>() as u32 {
            return Err("当前 Windows 会话没有可用的登录 SID。".into());
        }
        let mut storage = vec![0usize; (size as usize).div_ceil(std::mem::size_of::<usize>())];
        if GetTokenInformation(
            token.as_raw_handle(),
            TokenLogonSid,
            storage.as_mut_ptr().cast(),
            size,
            &mut size,
        ) == 0
        {
            return Err(local_error());
        }
        let groups = &*storage.as_ptr().cast::<TOKEN_GROUPS>();
        if groups.GroupCount != 1 {
            return Err("无法确定当前 Windows 登录会话。".into());
        }
        let mut sid = std::ptr::null_mut();
        if ConvertSidToStringSidW(groups.Groups[0].Sid, &mut sid) == 0 {
            return Err(local_error());
        }
        let length = (0..).find(|offset| *sid.add(*offset) == 0).unwrap();
        let result = String::from_utf16_lossy(std::slice::from_raw_parts(sid, length));
        LocalFree(sid.cast());
        Ok(result)
    }
}

fn create_listener(name: &str, sid: &str, first: bool) -> Result<NamedPipeServer, String> {
    let sddl: Vec<_> = format!("D:P(A;;GRGW;;;{sid})")
        .encode_utf16()
        .chain(Some(0))
        .collect();
    // SAFETY: Windows copies the security descriptor during pipe creation.
    unsafe {
        let mut descriptor = std::ptr::null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            std::ptr::null_mut(),
        ) == 0
        {
            return Err(local_error());
        }
        let mut attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let pipe = ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create_with_security_attributes_raw(
                name,
                (&mut attributes as *mut SECURITY_ATTRIBUTES).cast(),
            );
        LocalFree(descriptor.cast());
        pipe.map_err(|e| e.to_string())
    }
}

async fn read_frame(pipe: &mut (impl AsyncRead + Unpin)) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut reader = BufReader::new(pipe.take(MAX_FRAME + 1));
    reader
        .read_until(b'\n', &mut bytes)
        .await
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_FRAME as usize || bytes.last() != Some(&b'\n') {
        return Err("Agent 管道消息未完整接收或超过 16 MiB。".into());
    }
    Ok(bytes)
}

async fn serve(app: AppHandle, mut pipe: NamedPipeServer) -> Result<(), String> {
    let frame = timeout(Duration::from_secs(10), read_frame(&mut pipe))
        .await
        .map_err(|_| "读取 Agent 请求超时。")??;
    let request = serde_json::from_slice(&frame).map_err(|e| e.to_string())?;
    let result = tauri::async_runtime::spawn_blocking(move || dispatch(&app, request))
        .await
        .map_err(|e| e.to_string())?;
    let mut bytes =
        serde_json::to_vec(&result.unwrap_or_else(|error| json!({ "ok": false, "error": error })))
            .map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    if bytes.len() > MAX_FRAME as usize {
        bytes = b"{\"ok\":false,\"error\":\"Agent response exceeds 16 MiB\"}\n".to_vec();
    }
    timeout(Duration::from_secs(10), pipe.write_all(&bytes))
        .await
        .map_err(|_| "写入 Agent 响应超时。")?
        .map_err(|e| e.to_string())
}

pub fn start(app: AppHandle) -> Result<(), String> {
    let endpoint = endpoint_file()?;
    let sid = logon_sid()?;
    let random = ring::rand::generate::<[u8; 24]>(&ring::rand::SystemRandom::new())
        .map_err(|_| "无法分配 Agent 管道。")?;
    let suffix: String = random
        .expose()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let name = format!("{PIPE_PREFIX}{suffix}");
    tauri::async_runtime::spawn(async move {
        let result = async {
            let mut listener = create_listener(&name, &sid, true)?;
            let parent = endpoint.parent().ok_or("Agent 连接目录不可用。")?;
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            let mut temporary =
                tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
            std::io::Write::write_all(&mut temporary, name.as_bytes())
                .map_err(|e| e.to_string())?;
            temporary.persist(&endpoint).map_err(|e| e.to_string())?;
            app.state::<AgentHostState>()
                .transport_ready
                .store(true, Ordering::Release);
            let limit = std::sync::Arc::new(tokio::sync::Semaphore::new(16));
            loop {
                let permit = limit
                    .clone()
                    .acquire_owned()
                    .await
                    .map_err(|e| e.to_string())?;
                listener.connect().await.map_err(|e| e.to_string())?;
                let active = std::mem::replace(&mut listener, create_listener(&name, &sid, false)?);
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _permit = permit;
                    let _ = serve(app, active).await;
                });
            }
            #[allow(unreachable_code)]
            Ok::<(), String>(())
        }
        .await;
        app.state::<AgentHostState>()
            .transport_ready
            .store(false, Ordering::Release);
        if std::fs::read_to_string(&endpoint).ok().as_deref() == Some(&name) {
            let _ = std::fs::remove_file(&endpoint);
        }
        if let Err(error) = result {
            eprintln!("Liteasy Agent 管道不可用：{error}");
        }
    });
    Ok(())
}

fn read_endpoint() -> Result<String, String> {
    let mut name = String::new();
    use std::io::Read;
    std::fs::File::open(endpoint_file()?)
        .and_then(|file| file.take(256).read_to_string(&mut name))
        .map_err(|_| "请先启动当前用户的 Liteasy 桌面端。")?;
    if !name.strip_prefix(PIPE_PREFIX).is_some_and(|suffix| {
        suffix.len() == 48 && suffix.bytes().all(|byte| byte.is_ascii_hexdigit())
    }) {
        return Err("Liteasy Agent 连接信息无效，请重新启动桌面端。".into());
    }
    Ok(name)
}

pub(super) fn send(request: ExternalHostRequest) -> Result<Value, String> {
    let name = read_endpoint()?;
    tauri::async_runtime::block_on(async {
        timeout(RESPONSE_TIMEOUT + Duration::from_secs(5), async {
            let mut pipe = ClientOptions::new()
                .open(name)
                .map_err(|error| format!("无法连接 Liteasy 桌面端：{error}"))?;
            let mut frame = serde_json::to_vec(&request).map_err(|e| e.to_string())?;
            frame.push(b'\n');
            if frame.len() > MAX_FRAME as usize {
                return Err("Agent 请求超过 16 MiB，请缩小输入。".into());
            }
            pipe.write_all(&frame).await.map_err(|e| e.to_string())?;
            let result = read_frame(&mut pipe).await?;
            serde_json::from_slice(&result).map_err(|e| e.to_string())
        })
        .await
        .map_err(|_| "连接 Liteasy 桌面端超时。")?
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_logon_scoped_pipe_accepts_bidirectional_frames() {
        tauri::async_runtime::block_on(async {
            timeout(Duration::from_secs(5), async {
                let name = format!("{PIPE_PREFIX}test.{}", std::process::id());
                let mut server = create_listener(&name, &logon_sid().unwrap(), true).unwrap();
                assert!(create_listener(&name, &logon_sid().unwrap(), true).is_err());
                let mut client = ClientOptions::new().open(&name).unwrap();
                server.connect().await.unwrap();
                client.write_all(b"request\n").await.unwrap();
                assert_eq!(read_frame(&mut server).await.unwrap(), b"request\n");
                server.write_all(b"response\n").await.unwrap();
                assert_eq!(read_frame(&mut client).await.unwrap(), b"response\n");
            })
            .await
            .unwrap();
        });
    }
}
