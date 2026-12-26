const workflowData = {
  open: {
    image: "assets/new/workflow-1.webp",
    alt: "从文献库打开 Q-VLM 论文，PDF 原文与批注在同一工作台中显示",
    detail: "文献库与 PDF 原文",
    number: "01 / 05",
    title: "打开文献",
    copy: "在桌面阅读工作台打开研究文献"
  },
  core: {
    image: "assets/new/workflow-2.webp",
    alt: "Q-VLM 薄读结果中的一句话总览、核心方法与可深入概念",
    detail: "一句话总览与核心方法",
    number: "02 / 05",
    title: "看见核心",
    copy: "从你最想知道的内容开始，建立对论文主线的第一层理解。"
  },
  explore: {
    image: "assets/new/workflow-3.webp",
    alt: "深入跨层依赖与块级搜索，阅读核心机制及下一层概念",
    detail: "沿着概念进入下一层",
    number: "03 / 05",
    title: "选择深入",
    copy: "选中词句或尚未展开的板块，沿着问题进入下一层。"
  },
  verify: {
    image: "assets/new/workflow-4.webp",
    alt: "薄读结果中的论文原图、实验表格及原文第 7 页标记",
    detail: "原图、表格与原文页码",
    number: "04 / 05",
    title: "核对依据",
    copy: "辨认内容依据，并回到相关原文位置核对上下文。"
  },
  keep: {
    image: "assets/new/workflow-5.webp",
    alt: "论文原文与研究白板并排，笔记卡片保留原文和个人理解",
    detail: "笔记、原文与研究白板",
    number: "05 / 05",
    title: "留下理解",
    copy: "把原文与自己的理解留在笔记和研究白板中，继续整理这一轮阅读。"
  }
};

const resultData = {
  sourceFigure: {
    kicker: "保留原文关系",
    title: "论文原图",
    copy: "在阅读上下文中保留论文原文、图表与图注，结合选区和批注核对研究内容。",
    use: "原文阅读：页面配色、选区与批注",
    className: "result-source-figure-preview",
    ariaLabel: "论文原文阅读界面预览",
    markup: `<img class="result-product-image" src="assets/new/paper-read.webp" loading="lazy" decoding="async" alt="Q-VLM 原文阅读界面：护眼配色保留图片原色，原文选区和批注清晰可见" />`
  },
  structure: {
    kicker: "生成结构表达",
    title: "结构表达",
    copy: "把论文中的概念、步骤、因果或时间关系生成结构图，让复杂论述有清晰的形状。",
    use: "薄读生成：流程图、思维导图、因果图与时间线",
    className: "result-structure-preview",
    ariaLabel: "薄读生成结构表达预览",
    markup: `<img class="result-product-image" src="assets/new/mindmap.webp" loading="lazy" decoding="async" alt="Q-VLM 实际生成的文献思维导图：核心结论、关键链条、关键数据和实验依据按层级展开" />`
  },
  science: {
    kicker: "生成科学图解",
    title: "科学图解",
    copy: "根据论文中的证据生成受控的电路、物理示意或生物结构图，帮助你观察对象、连接与标注。",
    use: "薄读生成：电路、物理示意与生物结构",
    className: "result-science-preview",
    ariaLabel: "薄读生成科学图解预览",
    markup: `<img class="science-product-image" src="assets/science-optics.svg" loading="lazy" alt="简洁凸透镜光路示意：三束平行光通过透镜后汇聚于焦点 F" />`
  },
  math: {
    kicker: "生成数学与几何表达",
    title: "数学与几何",
    copy: "把论文里的函数、几何关系和空间结构生成可观察的表达，并支持缩放、旋转或查看关键参数。",
    use: "薄读生成：函数图像、二维几何与三维几何",
    className: "result-math-preview",
    ariaLabel: "薄读生成数学与几何表达预览",
    markup: `
      <div class="math-stage"><div class="math-axes"><i></i><i></i><b>f(x)</b><span>可缩放 · 可旋转 · 可选中</span></div><div class="math-control">参数 <strong>a = 2.0</strong><em></em></div></div>`
  },
  process: {
    kicker: "生成过程演示",
    title: "过程演示",
    copy: "把物理变化或化学反应拆成可逐步查看的过程，配合方程、事件和证据标记观察变化。",
    use: "薄读生成：物理过程与化学反应过程",
    className: "result-process-preview",
    ariaLabel: "薄读生成过程演示预览",
    markup: `
      <div class="process-stage"><div class="process-scene"><span>初始状态</span><i>&#8594;</i><b>变化中</b><i>&#8594;</i><span>结果状态</span></div><div class="process-timeline"><span></span><b></b><i></i></div><p>逐帧查看 · 关键事件与证据绑定</p></div>`
  },

};

const header = document.querySelector("[data-header]");
const menuButton = document.querySelector("[data-menu-toggle]");
const navigation = document.querySelector("[data-site-nav]");

window.addEventListener("scroll", () => {
  header.classList.toggle("is-scrolled", window.scrollY > 24);
}, { passive: true });

menuButton.addEventListener("click", () => {
  const isOpen = menuButton.getAttribute("aria-expanded") === "true";
  menuButton.setAttribute("aria-expanded", String(!isOpen));
  navigation.classList.toggle("is-open", !isOpen);
});

navigation.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    menuButton.setAttribute("aria-expanded", "false");
    navigation.classList.remove("is-open");
  });
});

// Use the rendered header and footer heights when allocating the desktop chapters.
if ("ResizeObserver" in window) {
  const footer = document.querySelector(".site-footer");
  const chromeObserver = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const property = target === header ? "--header-height" : "--footer-height";
      document.documentElement.style.setProperty(property, `${target.getBoundingClientRect().height}px`);
    }
  });
  chromeObserver.observe(header, { box: "border-box" });
  chromeObserver.observe(footer, { box: "border-box" });
}

const chapterMedia = matchMedia("screen and (min-width: 1024px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
if ("IntersectionObserver" in window) {
  const revealTargets = document.querySelectorAll("[data-chapter-reveal]");
  const chapterObserver = new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      target.classList.add("has-entered");
      observer.unobserve(target);
    }
  }, { rootMargin: "0px 0px 72px 0px" });

  function observeChapterMedia() {
    chapterObserver.disconnect();
    if (!chapterMedia.matches) return;
    for (const target of revealTargets) {
      if (!target.classList.contains("has-entered")) chapterObserver.observe(target);
    }
  }

  observeChapterMedia();
  chapterMedia.addEventListener("change", observeChapterMedia);
}

const workflowButtons = [...document.querySelectorAll('[role="tab"][data-step]')];
const workflowTitle = document.querySelector("[data-workflow-title]");
const workflowCopy = document.querySelector("[data-workflow-copy]");
const workflowNumber = document.querySelector(".step-number");
const workflowMedia = document.querySelector("[data-workflow-media]");
const workflowPanel = document.querySelector("#workflow-panel");

const workflowScenes = [...document.querySelectorAll("[data-workflow-scene]")];
const workflowDetail = document.querySelector("[data-workflow-detail]");
let workflowRequest = 0;

// Cache requested screenshots while keeping the current picture visible during loading.
const workflowImages = new Map();
function loadWorkflowImage(step) {
  if (!workflowImages.has(step)) {
    const image = new Image();
    image.src = workflowData[step].image;
    workflowImages.set(step, image.decode().then(() => true).catch(() => false));
  }
  return workflowImages.get(step);
}

// Warm remaining steps sequentially only when the workflow approaches the viewport.
const workflowObserver = new IntersectionObserver(async (entries, observer) => {
  if (!entries.some((entry) => entry.isIntersecting)) return;
  observer.disconnect();
  for (const step of Object.keys(workflowData)) await loadWorkflowImage(step);
}, { rootMargin: "200px" });
workflowObserver.observe(workflowPanel);

async function updateWorkflow(step) {
  const request = ++workflowRequest;
  workflowPanel.setAttribute("aria-busy", "true");
  const loaded = await loadWorkflowImage(step);
  if (request !== workflowRequest) return;
  workflowPanel.setAttribute("aria-busy", "false");
  if (!loaded) return;
  const data = workflowData[step];
  const current = workflowScenes.find((scene) => scene.classList.contains("is-active"));
  if (current.dataset.step !== step) {
    const incoming = workflowScenes.find((scene) => scene !== current);
    let image = incoming.querySelector("img");
    if (!image) {
      image = new Image();
      incoming.prepend(image);
    }
    image.src = data.image;
    image.alt = data.alt;
    incoming.dataset.step = step;
    incoming.setAttribute("aria-hidden", "false");
    // Commit the incoming position before its fade/pan transition begins.
    void incoming.offsetWidth;
    incoming.classList.add("is-active");
    current.classList.remove("is-active");
    current.setAttribute("aria-hidden", "true");
  }
  workflowButtons.forEach((button) => {
    const active = button.dataset.step === step;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  workflowNumber.textContent = data.number;
  workflowTitle.textContent = data.title;
  workflowCopy.textContent = data.copy;
  workflowDetail.textContent = data.detail;
  workflowMedia.dataset.focus = step;
  workflowPanel.setAttribute("aria-labelledby", `step-${step}`);
}

workflowButtons.forEach((button) => {
  button.addEventListener("click", () => updateWorkflow(button.dataset.step));
  button.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = workflowButtons.indexOf(button);
    const direction = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (currentIndex + direction + workflowButtons.length) % workflowButtons.length;
    workflowButtons[nextIndex].focus();
    updateWorkflow(workflowButtons[nextIndex].dataset.step);
  });
});

const resultButtons = [...document.querySelectorAll("[data-result]")];
const resultKicker = document.querySelector("[data-result-kicker]");
const resultTitle = document.querySelector("[data-result-title]");
const resultCopy = document.querySelector("[data-result-copy]");
const resultUse = document.querySelector("[data-result-use]");
const resultPreview = document.querySelector("[data-result-preview]");
const resultPanel = document.querySelector("#result-panel");

function updateResult(result) {
  const data = resultData[result];
  resultPanel.dataset.resultState = result;
  resultButtons.forEach((button) => {
    const active = button.dataset.result === result;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  resultKicker.textContent = data.kicker;
  resultTitle.textContent = data.title;
  resultCopy.textContent = data.copy;
  resultUse.textContent = data.use;
  resultPreview.className = `artifact-preview result-preview ${data.className}`;
  resultPreview.innerHTML = data.markup;
  resultPreview.setAttribute("aria-label", data.ariaLabel);
  resultPanel.setAttribute("aria-labelledby", `result-${result}`);
}

resultButtons.forEach((button) => {
  button.addEventListener("click", () => updateResult(button.dataset.result));
  button.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = resultButtons.indexOf(button);
    const direction = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (currentIndex + direction + resultButtons.length) % resultButtons.length;
    resultButtons[nextIndex].focus();
    updateResult(resultButtons[nextIndex].dataset.result);
  });
});

const deviceAgent = navigator.userAgent;
const isDesktopDevice = /Windows NT|Macintosh|X11|CrOS/i.test(deviceAgent) &&
  !/Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(deviceAgent) &&
  !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

if (isDesktopDevice) {
  document.querySelector("[data-release-device-message]").hidden = true;
  document.querySelectorAll("[data-desktop-download]").forEach((element) => { element.hidden = false; });
}

function isMediaUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value, document.baseURI);
    return url.protocol === "https:" || (url.protocol === "http:" && url.origin === location.origin);
  } catch {
    return false;
  }
}

async function configureMedia() {
  let media;
  try {
    const response = await fetch("release-media.json", { cache: "no-cache" });
    if (!response.ok) return;
    media = await response.json();
  } catch {
    // Keep the static placeholders if the release data is unavailable.
    return;
  }
  document.querySelectorAll("[data-release]").forEach((platform) => {
    const release = media?.[platform.dataset.release];
    if (!isMediaUrl(release?.url)) return;

    const link = platform.querySelector("[data-release-link]");
    link.href = release.url;
    link.removeAttribute("aria-disabled");
    const status = platform.querySelector("[data-release-status]");
    status.textContent = [
      release.version, release.requirements, release.size
    ].filter(Boolean).join(" · ");
    status.hidden = !status.textContent;
  });
  if (isMediaUrl(media?.video?.url)) configureFilm(media.video);
}

configureMedia();

const installHelpEntry = document.querySelector("[data-install-help-open]");
const installHelpPicker = document.querySelector("[data-install-help-picker]");
const installHelpGuides = new Map([...document.querySelectorAll("[data-install-help-guide]")]
  .map((dialog) => [dialog.dataset.installHelpGuide, dialog]));

function showInstallHelp(dialog) {
  dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector("h2, [data-install-help-platform]").focus();
}

installHelpEntry.addEventListener("click", () => showInstallHelp(installHelpPicker));
// The picker is transparent between its cards. For a guide, only clicks
// outside the panel count as backdrop clicks, even when retargeted to it.
for (const dialog of [installHelpPicker, ...installHelpGuides.values()]) {
  const isOutside = (event) => {
    if (dialog === installHelpPicker) return !event.target.closest("[data-install-help-platform]");
    if (event.target !== dialog) return false;
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX >= bounds.right ||
      event.clientY < bounds.top || event.clientY >= bounds.bottom;
  };
  let startedOutside = false;
  dialog.addEventListener("pointerdown", (event) => { startedOutside = isOutside(event); });
  dialog.addEventListener("pointercancel", () => { startedOutside = false; });
  dialog.addEventListener("click", (event) => {
    if (startedOutside && isOutside(event)) dialog.close();
    startedOutside = false;
  });
}
installHelpPicker.addEventListener("close", () => {
  if (![...installHelpGuides.values()].some((dialog) => dialog.open)) installHelpEntry.focus();
});
installHelpPicker.querySelectorAll("[data-install-help-platform]").forEach((card) => {
  const guide = installHelpGuides.get(card.dataset.installHelpPlatform);
  card.addEventListener("click", () => {
    installHelpPicker.close();
    showInstallHelp(guide);
  });
  guide.addEventListener("close", () => {
    if (!installHelpPicker.open) installHelpEntry.focus();
  });
});

function configureFilm(film) {
  const cover = document.querySelector("[data-film-cover]");
  const player = document.querySelector("[data-film-player]");
  const play = document.querySelector("[data-film-play]");
  const status = document.querySelector("[data-film-status]");
  const link = document.querySelector("[data-film-link]");
  if (film.poster) cover.src = film.poster;
  link.href = film.url;
  link.hidden = false;
  status.textContent = "";
  play.hidden = false;

  play.addEventListener("click", () => {
    if (film.captions && !player.querySelector("track")) {
      player.crossOrigin = "anonymous";
      const track = document.createElement("track");
      track.kind = "captions";
      track.srclang = "zh";
      track.label = "中文字幕";
      track.src = film.captions;
      track.default = true;
      player.append(track);
    }
    player.hidden = false;
    player.focus();
    cover.hidden = true;
    play.hidden = true;
    status.textContent = "";
    player.src = film.url;
    player.play().catch(() => {
      if (!player.error) status.textContent = "请在播放器中点击播放。";
    });
  });

  player.addEventListener("error", () => {
    player.hidden = true;
    cover.hidden = false;
    play.hidden = false;
    play.setAttribute("aria-label", "重试播放");
    status.textContent = "视频暂时无法播放。";
    if (document.activeElement === player) play.focus();
  });
}
