import assert from "node:assert/strict";

export const scenario = "zh-pdf-v1";

// Keep the set independent of the development-server browser manifest.
// Both rename endpoints arrive from git diff --no-renames.
export function readingPlan(paths, all) {
  const reasons = new Set();
  let embedding = false;
  for (const path of paths) {
    if (/^products\/liteasy\/packages\/(reading-core|ui-kit|shared)\//.test(path)) reasons.add("共享阅读依赖");
    if (/^\.github\/(?:scripts\/pdf-reading\.mjs|workflows\/(?:desktop-frontend|desktop-ci)\.yml|actions\/setup-desktop\/)/.test(path)) reasons.add("桌面验证规则");
    if (/^\.github\/workflows\/(desktop-windows|build)\.yml$/.test(path)) embedding = true;
    const prefix = "products/liteasy/apps/desktop/";
    if (!path.startsWith(prefix)) continue;
    const file = path.slice(prefix.length);
    if (/^src-tauri\/(?:tauri(?:\.windows)?\.conf\.json|build\.rs|Cargo\.(toml|lock)|(?:windows|capabilities|resources)\/|src\/(?:main|lib)\.rs)/.test(file)) embedding = true;
    if (/^(?:public\/|src\/assets\/|vite\.|tsconfig|index\.html|package(?:-lock)?\.json|\.nvmrc|scripts\/(?:verify-(?:production-assets|pdf-reading)|pdf-|production-|(?:copy|bundle|build)-))/.test(file)) reasons.add("生产资源与构建");
    if (/^src\/(?:main\.|App\.|app\/(?:layout|styles|shared)\/)/.test(file)) reasons.add("应用启动与布局");
    if (/^src\/app\/(?:features|controllers)\/(?:pdf(?:-[^/]+)?|import|library|reading-library|paper-reading|global-search|workspace|original-files)\//.test(file) ||
        /^src\/app\/controllers\/(?:use(?:Pdf|ReadingLibrary|OriginalFileOpen|GlobalSearch|WorkspaceShell)|createWorkspacePageRestorer)/.test(file)) {
      reasons.add("PDF 导入、提取与阅读");
    }
    if (/^src\/tests\/browser\/(?:chinesePdf\.mjs|pdfCmap\.browser\.spec\.ts)$/.test(file)) reasons.add("中文 PDF 样本");
  }
  if (all) reasons.add("公共工具链或范围不确定");
  const job = reasons.size ? "frontend" : "windows";
  if (embedding) reasons.add("Windows 前端嵌入");
  return reasons.size ? { job, scenario, reasons:[...reasons] } : null;
}

// A partial rerun may inherit the entire successful producer job. Never mix
// its build and case from different attempts, even if the bytes are identical.
export function requireReading(outputs, candidate, stage, env = process.env) {
  const build = JSON.parse(outputs?.readingBuild || "null");
  const report = JSON.parse(outputs?.reading || "null");
  assert.ok(build && report, "missing build or report");
  assert.match(candidate ?? "", /^(?!0{40})[a-f0-9]{40}$/);
  assert.equal(build.commit, candidate, "wrong candidate");
  assert.equal(build.stage, stage, "wrong build phase");
  assert.equal(build.platform, stage === "frontend" ? "linux" : "win32", "wrong platform");
  assert.match(build.run, /^[1-9]\d*$/);
  assert.match(build.attempt, /^[1-9]\d*$/);
  if (env.GITHUB_ACTIONS === "true" || env.GITHUB_RUN_ID) {
    assert.equal(build.run, env.GITHUB_RUN_ID, "wrong run");
    assert.ok(Number(build.attempt) <= Number(env.GITHUB_RUN_ATTEMPT), "invalid attempt");
  }
  assert.match(build.id, /^[a-f0-9]{32}$/);
  assert.match(build.digest, /^[a-f0-9]{64}$/);
  assert.match(build.sample, /^[a-f0-9]{64}$/);
  assert.deepEqual(report.build, build, "reading used another build");
  assert.deepEqual(report.cases, [{ scenario, status:"passed", retry:0, text:"中文1", highlight:"第 1 页：中文1", fontWarning:false, resources:true }],
    "expected one complete first-pass Chinese PDF reading");
  return build;
}
