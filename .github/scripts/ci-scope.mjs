import { requiredAccountSuites } from "./account-boundary-policy.mjs";
import { classification } from "../../products/liteasy/apps/desktop/scripts/ui-control-scanner.mjs";

const desktopRoot = "products/liteasy/apps/desktop/";
const mobileRoot = "products/liteasy/apps/mobile/";
const packages = "products/liteasy/packages/";
const desktopBrowser = {
  assistant: ["assistantViewTruth", "assistantConversationManagement", "composerContext", "contextPreview", "quickAsk"],
  "context-picker": ["contextPicker", "contextPickerV3", "contextPickerScale", "contextCatalog", "composerContext"],
  "quick-ask-presets": ["quickAsk", "quickAskPresets"],
  settings: ["readerSettingsV2", "settingsPage", "applicationAppearance"],
  recommendations: ["recommendationList"],
  "selection-lookup": ["selectionLookup"],
  "research-skills": ["researchSkills"],
};
const ui = /\.(?:tsx|jsx|html|css|vue|svelte)$|(?:dialog|panel|focus|popover|keyboard|shortcut|interaction|layout|resize|gesture|pointer|selection|theme|toolbar|overlay|view|hotkey|drag|dock|modal|menu|scroll|style|accessibility)/i;

export function isDocument(path) {
  return /^(?:README\.md|docs\/.*\.md|(?:products|platform|development|deployment)\/(?:.*\/)?README\.md)$/i.test(path);
}

// Keep only bounded, static routing data in Actions outputs. No change path is shell code.
export function selectChecks(files, { all = false } = {}) {
  const paths = [...new Set(files)].sort();
  const jobs = {};
  const add = (name, reason) => { jobs[name] ??= reason; };
  const desk = reason => add("frontend", reason);
  const mobile = reason => add("mobile", reason);
  const site = reason => add("site", reason);
  const desktop = { ui: false, content: false, exports: false, account: false, browser: [], related: [] };
  let native = false, browser = false, controls = false, workflow = false, agents = false, recommendations = false;
  // The staging runbook is an input to templates.test.mjs.
  let deployment = paths.includes("deployment/staging/README.md"), reviewMcp = false;
  const broad = () => { desktop.browser = "all"; desktop.ui = true; };
  const focus = names => {
    desktop.ui = true;
    if (desktop.browser !== "all") desktop.browser = [...new Set([...desktop.browser, ...names])];
  };
  const relevant = paths.filter(path => !isDocument(path));
  for (const path of relevant) {
    if (/^products\/liteasy\/(?:packages\/(?:shared\/inbox\.mjs|device-control\/|recommendation-core\/)|services\/api\/src\/(?:intuechoLiteratureClient|literatureMetadata)\.mjs)/.test(path)) {
      add("devcloud", "开发服务使用的共享实现");
    }
    if (!classification(path).startsWith("excluded-")) controls = true;
    if (/^(?:products\/liteasy\/services\/api\/src\/config|platform\/identity-service\/src\/config|products\/intuecho\/services\/api\/src\/productionConfig)\.mjs$/.test(path)) deployment = true;
    if (/^\.github\/(?:scripts|workflows|actions)\//.test(path)) {
      workflow = true;
      if (/(?:account-|run-account-)/.test(path)) continue;
      if (/\/(?:desktop-windows|desktop-platform-candidates|build)\.yml$|\/(?:installer-policy|platform-candidate|windows-startup)[.-]/.test(path)) {
        add("windows", "原生构建规则");
        desk("桌面构建规则");
        desktop.allUnits = true;
        continue;
      }
      if (path.endsWith("/mobile-android.yml")) {
        mobile("Android 验证规则");
        native = browser = true;
        continue;
      }
      if (path.endsWith(".test.mjs")) continue;
      if (/desktop-frontend\.yml|\/run-desktop-tests\.mjs/.test(path)) {
        desk("桌面验证规则");
        desktop.allUnits = true;
        desktop.content = desktop.exports = true;
        broad();
        continue;
      }
      all = true;
    } else if (path.startsWith(desktopRoot)) {
      const file = path.slice(desktopRoot.length);
      if (file === ".nvmrc") all = true;
      if (file.startsWith("src-tauri/")) {
        add("windows", "Tauri 宿主、依赖或资源");
        continue;
      }
      if (file === "scripts/ui-control-decisions.json") {
        controls = true;
        continue;
      }
      desk("桌面代码、契约或资源");
      if (!file.startsWith("src/")) desktop.allUnits = true;
      if (/^(?:src\/|public\/)/.test(file)) desktop.related.push(file);
      // Vitest imports these directly. A component test is not a browser fixture.
      if (/^src\/tests\/[^/]+\.test\.tsx?$/.test(file)) continue;
      if (/^(?:package(?:-lock)?\.json|vite\.|tsconfig|playwright\.|index\.html|public\/|src\/(?:main\.|App|app\/(?:layout|shared|styles)\/|tests\/(?:setup|fixtures)))/.test(file)) {
        broad();
        desktop.content = desktop.exports = true;
        if (/^(?:package(?:-lock)?\.json|public\/)/.test(file)) add("windows", "打包资源或原生构建依赖");
      }
      if (/content|markdown|resource|editor|artifacts?|render|notes|paper|visual|model/i.test(file)) desktop.content = true;
      if (/export|document|artifacts?|board|resource|pdf|visual/i.test(file)) desktop.exports = true;
      const spec = file.match(/^src\/tests\/browser\/([\w-]+)\.browser\.spec\.ts$/);
      if (spec) focus([spec[1]]);
      else if (file.startsWith("src/tests/browser/") || file.startsWith("scripts/")) broad();
      else if (ui.test(file) || /features\/(?:assistant|context-picker|quick-ask-presets)\//.test(file)) {
        const feature = file.match(/\/features\/([\w-]+)\//)?.[1];
        if (Object.hasOwn(desktopBrowser, feature)) focus(desktopBrowser[feature]);
        else broad();
      }
      if (/\/(?:local-file-operations|local-recovery|resource-filesystem|original-files|persistence)\//.test(file)) add("windows", "本地文件写入与恢复");
    } else if (path.startsWith(mobileRoot)) {
      mobile("移动端");
      const file = path.slice(mobileRoot.length);
      native ||= /^(?:src-tauri\/|package(?:-lock)?\.json|scripts\/verify-android)/.test(file);
      browser ||= ui.test(file) || /browser|reading|annotation|package|vite|playwright/i.test(file);
    } else if (path.startsWith(packages)) {
      const name = path.slice(packages.length).split("/")[0];
      if (name !== "annotation-sync") desktop.allUnits = true;
      if (name === "annotation-sync") {
        native = browser = true;
        mobile("共享批注同步");
        add("windows", "共享批注同步");
      } else if (["reading-core", "shared", "ui-kit", "device-control"].includes(name)) {
        desk("共享包的桌面使用方");
        mobile("共享包的移动使用方");
        browser = true;
        if (name !== "device-control") {
          broad();
          desktop.content = desktop.exports = true;
        }
      } else if (["extension-sdk","research-skills","recommendation-core"].includes(name)) {
        desk("桌面功能依赖");
        if (name === "recommendation-core") recommendations = true;
        if (name === "research-skills") focus(desktopBrowser[name]);
      } else all = true;
    } else if (path.startsWith("products/marketing/")) {
      site("官网或下载配置");
    } else if (path.startsWith("products/intuecho/apps/web/")) {
      add("forum", "论坛前端");
    } else if (path.startsWith("products/liteasy-connector/")) {
      add("connector", "浏览器扩展");
    } else if (path.startsWith("products/liteasy/services/review-mcp/")) {
      reviewMcp = true;
    } else if (/^deployment\/(?:staging|local|scripts)\//.test(path)) {
      deployment = true;
    } else if (path.startsWith("development/dev-cloud/")) {
      add("devcloud", "本地开发服务");
    } else if (path.startsWith("development/test-data/")) {
      desk("共享测试数据");
      desktop.allUnits = true;
      mobile("阅读测试数据");
      browser = true;
      broad();
    } else if (/^(?:\.agents\/|AGENTS\.md$|development\/scripts\/agent-check)/.test(path)) {
      agents = true;
    } else if (!/^(?:products\/liteasy\/(?:apps\/admin|services\/api)\/|products\/intuecho\/|platform\/identity-service\/)/.test(path)) {
      all = true;
    }
  }

  if (all) {
    for (const key of ["frontend", "windows", "mobile", "site", "connector", "devcloud"]) jobs[key] = "公共工具链或范围不确定";
    controls = agents = workflow = native = browser = recommendations = deployment = reviewMcp = true;
    desktop.content = desktop.exports = true;
    broad();
  }
  const { services, clients: selected } = requiredAccountSuites(relevant, { all });
  // Desktop and mobile already run their own contracts. Run each suite once.
  const clients = selected.filter(name => name === "admin");
  if (selected.includes("desktop")) {
    desk("桌面账号与服务契约");
    desktop.account = true;
  }
  if (selected.includes("mobile")) mobile("移动端账号与服务契约");
  if (services) delete jobs.forum; // services-unit already tests and builds Intuecho.
  if (services || clients.length) add("account", services ? "服务与账号边界" : "管理端及其渲染依赖");
  // Reuse an existing desktop dependency install for the control scanner.
  const controlJob = !controls ? null : jobs.frontend ? "frontend" : jobs.site ? "site" : "tools";
  if (controlJob === "frontend") desktop.controls = true;
  if (workflow || agents || recommendations || deployment || reviewMcp || controlJob === "tools") {
    add("tools", [
      workflow && "工作流", agents && "Agent 工具", recommendations && "推荐引擎",
      deployment && "部署配置", reviewMcp && "Review MCP", controlJob === "tools" && "控件清单",
    ].filter(Boolean).join("、"));
  }
  if (JSON.stringify(desktop.related).length > 16000) {
    // Limit job outputs without dropping changed browser specs, including new ones.
    desktop.related = desktop.related.filter(file => file.startsWith("src/tests/browser/"));
    desktop.allUnits = true;
  }
  desktop.allUnits = Boolean(desktop.allUnits || all || (jobs.frontend && !desktop.account && !desktop.related.length));
  desktop.twoShards = desktop.browser === "all";
  desktop.browserOnly = !desktop.account && !desktop.allUnits && desktop.related.length > 0 &&
    desktop.related.every(file => file.startsWith("src/tests/browser/"));
  return { jobs, desktop, services, clients, native, browser, controls, controlJob, agents, recommendations, deployment, reviewMcp, workflow };
}
