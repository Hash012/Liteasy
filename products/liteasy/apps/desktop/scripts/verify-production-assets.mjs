import { withProductionPage } from "./production-page.mjs";
import fs from "node:fs";
import path from "node:path";
import { Script } from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { recordBuild, recordResourceFailure, verifyPdfResources } from "./pdf-assets.mjs";

const buildDirectory = path.resolve(process.cwd(), "dist");
const forbiddenDirectories = ["fixtures", "papers"];
const forbiddenFileNamePatterns = [
  { label: "bundled browser fixture", pattern: /BrowserFixture/i }
];
const forbiddenTextPatterns = [
  { label: "fixture document reference", pattern: /\/(?:fixtures|papers)\/[^\s"'`]+\.(?:pdf|png)\b/i },
  { label: "removed mock provider", pattern: /mockProvider|mockRetriever|demoKnowledgeBase/ },
  {
    label: "demo credential or session entry",
    pattern: /demo[_-]?(?:account|credential|login|password|session)|(?:account|credential|login|password|session)[_-]?demo/i
  }
];

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(entryPath) : [entryPath];
  });
}

const cloud = "VITE_LITEASY_CLOUD_URL";
const api = "VITE_FORUM_API_URL";
const web = "VITE_FORUM_WEB_URL";
const settings = new Map([
  ["models.cloud_proxy_endpoint", cloud],
  ["models.control_plane_endpoint", cloud],
  ["thin_reading.intuecho_endpoint", api]
]);

export function verifySettingsDefaults(state, env) {
  for (const [key, variable] of settings) {
    if (state[key] !== new URL(env[variable]).origin) {
      throw new Error("production_asset_boundary: " + key + " did not initialize from " + variable);
    }
  }
}

// Build only the production settings entry in memory. A fresh DOM has no
// persisted settings. Never execute JavaScript read from the artifact directory.
async function checkProductionStore() {
  const { build } = await import("vite");
  const { JSDOM } = await import("jsdom");
  const output = await build({
    configFile: false, mode: "production", logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: { entry: "src/app/features/settings/settingsStateHelpers.ts", formats: ["iife"], name: "releaseSettings" },
      rollupOptions: { output: { inlineDynamicImports: true } }
    }
  });
  const entry = [output].flat().flatMap(bundle => bundle.output).find(item => item.type === "chunk" && item.isEntry);
  const dom = new JSDOM("", { url: "https://desktop.invalid", runScripts: "outside-only" });
  try {
    new Script(entry.code).runInContext(dom.getInternalVMContext());
    verifySettingsDefaults(dom.window.releaseSettings.createSeededSettingsStore().getState(), process.env);
  } finally {
    dom.window.close();
  }
}

// Load the exact assets headed for the installer. A fresh, offline browser
// catches overrides in AppShell that are invisible to the factory in isolation.
// The proxy has no editable field and login uses a different endpoint.
// Read only the mounted settings in this disposable page. Fail closed if
// React changes its host binding, without shipping a diagnostic API.
export function mountedSettings(element, keys) {
  const key = Object.keys(element).find(name => name.startsWith("__reactFiber$"));
  for (let fiber = element[key]; fiber; fiber = fiber.return) {
    for (let hook = fiber.memoizedState; hook; hook = hook.next) {
      const state = hook.memoizedState;
      if (state && keys.every(field => Object.hasOwn(state, field))) {
        return Object.fromEntries(keys.map(field => [field, state[field]]));
      }
    }
  }
  throw new Error("production_asset_boundary: cannot read mounted AppShell settings");
}

export async function checkReleaseApp(directory = buildDirectory) {
  await withProductionPage(directory, async page => {
    const workbench = page.getByTestId("workbench-layout");
    const mounted = await workbench.evaluate(mountedSettings, [...settings.keys()]);
    verifySettingsDefaults(mounted, process.env);
    const rail = page.getByRole("navigation", { name: "左边栏导航" });
    await rail.getByRole("button", { name: "设置与帮助", exact: true }).click();
    const panel = page.getByRole("region", { name: "应用设置" });
    await panel.getByRole("button", { name: "同步与备份", exact: true }).click();
    const value = await panel.getByLabel("Intuecho 同步端点", { exact: true }).inputValue();
    if (value !== new URL(process.env[api]).origin) throw new Error("production_asset_boundary: AppShell overrides " + api);
    await rail.getByRole("button", { name: /^站内信/ }).click();
    await page.getByRole("region", { name: "站内信" }).getByRole("button", { name: "登录", exact: true }).click();
    const [request] = await Promise.all([
      page.waitForRequest("**/v1/identity/desktop-config"),
      page.getByRole("dialog", { name: "轻量登录面板" }).getByRole("button", { name: "使用系统浏览器登录", exact: true }).click()
    ]);
    if (new URL(request.url()).origin !== new URL(process.env[cloud]).origin) {
      throw new Error("production_asset_boundary: Login does not use " + cloud);
    }
  });
}

function validForumLink(ts, template, base, suffix) {
  if (base.endsWith("/") || template.head.text !== base + suffix || template.templateSpans.length !== 1 ||
      template.templateSpans[0].literal.text !== "") return false;
  const call = template.templateSpans[0].expression;
  if (!ts.isCallExpression(call) || call.expression.text !== "encodeURIComponent" || call.arguments.length !== 1) return false;
  const id = call.arguments[0];
  // The web path takes the annotation's id. The query takes the linked
  // literature id, never the post's id. Component tests exercise both values.
  return suffix === "/annotations/"
    ? ts.isPropertyAccessExpression(id) && id.name.text === "id"
    : ts.isIdentifier(id) || (ts.isBinaryExpression(id) && id.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      ts.isIdentifier(id.left) && ts.isStringLiteral(id.right) && id.right.text === "");
}

// Resolve references only when an apparent override exists. Minification
// frequently reuses a top-level function name as an unrelated parameter.
function hasFactoryOverride(ts, source, factories, calls) {
  const candidates = calls.filter(call => factories.has(call.text));
  if (!candidates.length) return false;
  const options = { allowJs: true, noLib: true, noResolve: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = file => path.resolve(file) === path.resolve(source.fileName) ? source : undefined;
  const program = ts.createProgram([source.fileName], options, host);
  if (!program.getSourceFile(source.fileName)) throw new Error("Cannot resolve settings factory in " + source.fileName);
  const checker = program.getTypeChecker();
  return candidates.some(call => checker.getSymbolAtLocation(call)?.declarations?.includes(factories.get(call.text)));
}

// Vite may duplicate import.meta.env and inline individual uses separately.
function verifyReleaseEndpoints(scripts, env, violations) {
  const ts = createRequire(import.meta.url)("typescript");
  const links = ["/annotations/", "/?literatureId="];
  const consumers = new Map([
    ...settings, ["apiBaseUrl", api], ["forum origin", api], ["forum fallback", api],
    ...links.map(suffix => [suffix, web])
  ]);
  const missing = new Set(consumers.keys());
  const expected = new Map([cloud, api, web].map(key => [key, env[key]?.trim()]));
  for (const [key, value] of expected) {
    if (!value) violations.push(key + " is required for installer builds");
    else if (!URL.canParse(value) || !/^https:\/\/[^/?#@\\\s]+\/?$/.test(value) || !new URL(value).hostname) {
      violations.push(key + " requires an HTTPS origin without credentials, path, query or fragment");
    }
  }
  if (violations.length) return;
  function check(consumer, valid) {
    if (!valid) violations.push(consumers.get(consumer) + " does not match the release configuration at " + consumer);
    missing.delete(consumer);
  }

  for (const [file, script] of scripts) {
    for (const [key, port] of [[api, "4040"], [web, "5174"]]) {
      if (new RegExp("http://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):" + port + "\\b").test(script)) {
        violations.push(key + " retains a local forum fallback in production assets");
      }
    }
    if (!/VITE_(?:LITEASY_CLOUD|FORUM_API|FORUM_WEB)_URL|apiBaseUrl|\/annotations\/|literatureId=|thin_reading\.intuecho_endpoint|instanceof Request/.test(script)) continue;
    const source = ts.createSourceFile(file, script, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    const environments = new Set();
    const factories = new Map();
    const overrides = [];
    function visit(node, scope) {
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
        const properties = node.initializer.properties.filter(ts.isPropertyAssignment);
        if (properties.some(p => expected.has(p.name.text))) {
          environments.add(node.name.text);
          for (const [key, value] of expected) {
            const matches = properties.filter(p => p.name.text === key);
            if (matches.length !== 1 || !ts.isStringLiteral(matches[0].initializer) || matches[0].initializer.text !== value) {
              violations.push(key + " is missing from production assets or mismatched in " + path.basename(file));
            }
          }
        }
      }
      // Follow the default environment parameter and local releaseEndpoint
      // results by identifier, independent of the names chosen by minification.
      if (ts.isFunctionLike(node)) {
        const param = node.parameters.find(p => p.initializer && environments.has(p.initializer.text));
        scope = param ? { name: param.name.text, factory: node, bindings: new Map() } : {};
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.arguments.length) {
        overrides.push(node.expression);
      }
      if (scope?.bindings && ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
        const arg = node.initializer.arguments[0];
        if (arg && ts.isPropertyAccessExpression(arg) && arg.expression.text === scope.name) {
          scope.bindings.set(node.name.text, arg.name.text);
        }
      }
      if (ts.isBindingElement(node) && (node.propertyName ?? node.name).text === "apiBaseUrl" && node.initializer) {
        check("apiBaseUrl", ts.isStringLiteral(node.initializer) && node.initializer.text === expected.get(api));
      }
      // Authenticated fetch compares the origin of the Request URL with the
      // configured origin using the same local function.
      if (scope && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.arguments.length === 1) {
        const arg = node.arguments[0];
        if (ts.isConditionalExpression(arg) && arg.condition.operatorToken?.kind === ts.SyntaxKind.InstanceOfKeyword &&
            arg.condition.right.text === "Request" && arg.whenTrue.name?.text === "url") {
          scope.origin = node.expression.text;
        } else if (node.expression.text === scope.origin && ts.isStringLiteral(arg)) {
          check("forum origin", arg.text === expected.get(api));
        }
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
          node.left.expression?.expression?.argumentExpression?.text === "thin_reading.intuecho_endpoint") {
        check("forum fallback", ts.isStringLiteral(node.right) && node.right.text === expected.get(api));
      }
      if (ts.isPropertyAssignment(node)) {
        const key = node.name.text;
        const value = node.initializer;
        if (scope?.bindings && settings.has(key)) {
          if (scope.factory.name) factories.set(scope.factory.name.text, scope.factory);
          check(key, ts.isIdentifier(value) && scope.bindings.get(value.text) === settings.get(key));
        }
        if (key === "href" && ts.isTemplateExpression(value)) {
          for (const suffix of links) {
            if (value.head.text.endsWith(suffix)) check(suffix, validForumLink(ts, value, expected.get(web), suffix));
          }
        }
      }
      ts.forEachChild(node, child => visit(child, scope));
    }
    visit(source);
    if (hasFactoryOverride(ts, source, factories, overrides)) {
      violations.push("Explicit environment overrides the production settings factory in " + path.basename(file));
    }
  }
  for (const consumer of missing) violations.push(consumers.get(consumer) + " is missing from production assets at " + consumer);
}

export function verifyProductionAssets(directory = buildDirectory, {
  requireReleaseEndpoints = false,
  requirePdf = fs.existsSync(path.join(directory, "index.html")),
  env = process.env
} = {}) {
  if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`production_asset_boundary: build directory does not exist: ${directory}`);
  }
  if (requirePdf) verifyPdfResources(directory);
  const violations = [];
  for (const name of forbiddenDirectories) {
    if (fs.existsSync(path.join(directory, name))) {
      violations.push(`bundled test directory: ${name}`);
    }
  }
  const files = walk(directory);
  const scripts = new Map();
  for (const filePath of files) {
    for (const check of forbiddenFileNamePatterns) {
      if (check.pattern.test(path.basename(filePath))) {
        violations.push(`${check.label}: ${path.relative(directory, filePath)}`);
      }
    }
    if (!/\.(?:css|html|js|json|mjs)$/i.test(filePath)) continue;
    const content = fs.readFileSync(filePath, "utf8");
    if (requireReleaseEndpoints && /\.m?js$/i.test(filePath)) scripts.set(filePath, content);
    for (const check of forbiddenTextPatterns) {
      if (check.pattern.test(content)) {
        violations.push(`${check.label}: ${path.relative(directory, filePath)}`);
      }
    }
  }
  if (requireReleaseEndpoints) verifyReleaseEndpoints(scripts, env, violations);
  if (violations.length > 0) {
    throw new Error(`production_asset_boundary:\n${violations.join("\n")}`);
  }
  return { checkedFiles: files.length, verified: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const requireReleaseEndpoints = process.argv.includes("--require-release-endpoints");
  let result;
  try {
    result = verifyProductionAssets(buildDirectory, { requireReleaseEndpoints, requirePdf:true });
  } catch (error) {
    recordResourceFailure(error);
    throw error;
  }
  if (requireReleaseEndpoints) {
    await checkProductionStore();
    await checkReleaseApp();
  }
  if (process.argv.includes("--record-build")) recordBuild(buildDirectory);
  process.stdout.write(JSON.stringify(result) + "\n");
}
