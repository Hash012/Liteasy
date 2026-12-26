import { requiredAccountSuites } from "./account-boundary-policy.mjs";
import { readingPlan } from "./pdf-reading.mjs";
import { classification } from "../../products/liteasy/apps/desktop/scripts/ui-control-scanner.mjs";

const desktopRoot = "products/liteasy/apps/desktop/";
const mobileRoot = "products/liteasy/apps/mobile/";
const browserPdf = "development/test-data/pdf-selection/glyph-boundaries.pdf";
export const snapshotOwner = file => /^(src\/tests\/browser\/.+\.(?:spec|test)\.[cm]?[jt]sx?)-snapshots\//i.exec(file)?.[1];
export const browserSupport = file => /^(?:src\/tests\/(?:browser\/|fixtures\/|helpers\/|assets\/|[^/]+Fixture\.[jt]sx?$)|public\/|development\/test-data\/)/.test(file);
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
const sharedFixtures = new Map([
  ["development/test-data/thin-reading-multimodal/interactive-math-conformance.v1.json", ["interactiveMathConformance", "math"]],
  ["development/test-data/thin-reading-multimodal/static-science-conformance.v1.json", ["staticScienceConformance", "static-science"]],
  ["development/test-data/thin-reading-multimodal/process-raster-conformance.v1.json", ["processRasterConformance", "process-raster"]],
  ["development/test-data/literature-identity/conformance.json", ["literatureIdentityConformance", "literature"]],
  ["development/test-data/quick-ask/receipt-v1.json", ["quickAskArchive", "receipt"]],
]);
const toolSources = {
  "md-to-pdf": /^development\/scripts\/md-to-pdf(?:-lib)?(?:\.test)?\.mjs$/,
  "smoke-dev-cloud": /^development\/scripts\/smoke-dev-cloud(?:\.test)?\.mjs$/,
  "verify-filesystem-release-evidence": /^development\/scripts\/verify-filesystem-release-evidence(?:\.test)?\.mjs$/,
  "capture-ui": /^\.agents\/skills\/adversarial-audit\/scripts\/(?:capture-ui|workbench-search)(?:\.test)?\.mjs$/,
};
const ui = /\.(?:tsx|jsx|html|css|vue|svelte)$|(?:dialog|panel|focus|popover|keyboard|shortcut|interaction|layout|resize|gesture|pointer|selection|theme|toolbar|overlay|view|hotkey|drag|dock|modal|menu|scroll|style|accessibility)/i;

export function isDocument(path) {
  return /^(?:README\.md|docs\/.*\.md|(?:products|platform|development|deployment)\/(?:.*\/)?README\.md)$/i.test(path);
}

// Keep only bounded, static routing data in Actions outputs. No change path is shell code.
export function selectChecks(files, { all = false } = {}) {
  const paths = [...new Set(files)].sort();
  const jobs = {};
  const toolTests = new Set();
  const fixtures = [];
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
    desktop.focused = [...new Set([...(desktop.focused ?? []), ...names])];
    if (desktop.browser !== "all") desktop.browser = desktop.focused;
  };
  const relevant = paths.filter(path => !isDocument(path));
  for (const path of relevant) {
    const tool = Object.keys(toolSources).find(name => toolSources[name].test(path));
    if (tool) {
      toolTests.add(tool);
      continue;
    }
    if (path === packages + "shared/disciplineCatalog.json") add("devcloud", "开发服务使用的学科目录");
    if (/^products\/liteasy\/(?:packages\/(?:shared\/inbox\.mjs|device-control\/|recommendation-core\/)|services\/api\/src\/(?:intuechoLiteratureClient|literatureMetadata)\.mjs)/.test(path)) {
      add("devcloud", "开发服务使用的共享实现");
    }
    if (!classification(path).startsWith("excluded-")) controls = true;
    if (/^(?:products\/liteasy\/services\/api\/src\/config|platform\/identity-service\/src\/config|products\/intuecho\/services\/api\/src\/productionConfig)\.mjs$/.test(path)) deployment = true;
    if (/^\.github\/(?:scripts|workflows|actions)\//.test(path)) {
      workflow = true;
      if (path === ".github/scripts/fixtures/reading.mjs") continue;
      if (path === ".github/scripts/pdf-reading.mjs") {
        desk("中文 PDF 验证规则");
        continue;
      }
      if (/(?:account-|run-account-)/.test(path)) continue;
      if (/\/(?:desktop-windows|desktop-platform-candidates|build)\.yml$|\/(?:installer-policy|platform-candidate|windows-startup)[.-]/.test(path)) {
        add("windows", "原生构建规则");
        desk("桌面构建规则");
        desktop.allUnits = true;
        continue;
      }
      if (path.endsWith("/run-client-tests.mjs")) {
        add("windows", "Windows 客户端测试入口");
        mobile("移动端测试入口");
        browser = true;
        continue;
      }
      if (path.endsWith("/browser-report.mjs")) {
        desk("桌面浏览器报告");
        mobile("移动端浏览器报告");
        browser = true;
        broad();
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
      if (/^scripts\/verify-windows-(?:startup\.mjs|payload\.mjs|installer\.ps1)$/.test(file)) {
        workflow = true;
        continue;
      }
      if (/^src\/app\/.*\.tsx?$/.test(file)) desktop.scanContent = true;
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
      if (snapshotOwner(file)) {
        desktop.ui = true;
        desktop.snapshots = true;
        continue;
      }
      if (browserSupport(file) && !file.startsWith("src/tests/browser/")) desktop.ui = true;
      if (/^(?:package(?:-lock)?\.json|vite\.|tsconfig|playwright\.|index\.html|public\/|src\/(?:main\.|App|app\/(?:layout|shared|styles)\/|tests\/(?:setup|fixtures)))/.test(file)) {
        broad();
        desktop.content = desktop.exports = true;
        if (/^(?:package(?:-lock)?\.json|public\/)/.test(file)) add("windows", "打包资源或原生构建依赖");
      }
      if (/evidence|content|markdown|resource|editor|artifacts?|render|notes|paper|visual|model/i.test(file)) desktop.content = true;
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
      browser ||= ui.test(file) || /browser|reading|annotation|package|vite|playwright|pdf|navigation/i.test(file);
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
      if (path === browserPdf) {
        desk("PDF 字形样本的桌面浏览器使用方");
        desktop.related.push(path);
        desktop.ui = desktop.twoShards = true;
        continue;
      }
      desk("共享测试数据");
      if (sharedFixtures.has(path)) {
        const [test, consumer] = sharedFixtures.get(path);
        desktop.related.push("src/tests/" + test + ".test.ts");
        if (consumer === "receipt") add("windows", "速问收据归档格式");
        else fixtures.push(consumer);
        continue;
      }
      desktop.related.push(path); // Browser fixtures read shared data outside the desktop tree.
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

  desktop.reading = readingPlan(relevant, all);
  if (desktop.reading) add(desktop.reading.job, "生产构建中文 PDF 阅读");
  if (all) {
    for (const name of Object.keys(toolSources)) toolTests.add(name);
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
  if (services) fixtures.length = 0; // Service suites already include all API fixtures.
  if (fixtures.length || toolTests.size || workflow || agents || recommendations || deployment || reviewMcp || controlJob === "tools") {
    add("tools", [
      fixtures.length && "API 共享样例", ...toolTests, workflow && "工作流", agents && "Agent 工具", recommendations && "推荐引擎",
      deployment && "部署配置", reviewMcp && "Review MCP", controlJob === "tools" && "控件清单",
    ].filter(Boolean).join("、"));
  }
  if (JSON.stringify(desktop.related).length > 16000) {
    // The unit suite can expand to all. Browser selection still needs every spec and fixture.
    desktop.related = desktop.related.filter(browserSupport);
    desktop.allUnits = true;
  }
  // Actions exports this object through the environment. Leave room for
  // pretty-printing, quoting and UTF-8 expansion on large moves.
  if (Buffer.byteLength(JSON.stringify(desktop)) > 48 * 1024) {
    desktop.related = [];
    desktop.allUnits = true;
    delete desktop.focused;
    if (desktop.ui) {
      broad();
      desktop.allSpecs = true;
    }
  }
  desktop.allUnits = Boolean(desktop.allUnits || all || (jobs.frontend && !desktop.account && !desktop.related.length));
  desktop.twoShards = Boolean(desktop.twoShards || desktop.browser === "all");
  desktop.browserOnly = !desktop.account && !desktop.allUnits && desktop.related.length > 0 &&
    desktop.related.every(file => file.startsWith("src/tests/browser/") || file === browserPdf);
  const apiDependencies = deployment || fixtures.some(name => ["math", "static-science", "process-raster"].includes(name));
  return { jobs, desktop, fixtures, apiDependencies, toolTests: [...toolTests], services, clients, native, browser, controls, controlJob, agents, recommendations, deployment, reviewMcp, workflow };
}
