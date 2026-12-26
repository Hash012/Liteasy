import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { verifyProductionAssets, verifySettingsDefaults } from "../../scripts/verify-production-assets.mjs";

const directories: string[] = [];
const env = {
  VITE_LITEASY_CLOUD_URL: "https://api.example.test",
  VITE_FORUM_API_URL: "https://forum-api.example.test",
  VITE_FORUM_WEB_URL: "https://forum.example.test"
};

function createAssets(content: string) {
  const directory = mkdtempSync(path.join(tmpdir(), "liteasy-production-assets-"));
  directories.push(directory);
  writeFileSync(path.join(directory, "index.js"), content);
  return directory;
}

// Mirror Vite's independent import.meta.env objects and the consumers left
// after inlining. The API and Web origins may be identical.
function releaseBundle(values: typeof env, settings = values) {
  const inline = (config: typeof env) => JSON.stringify(config).replace(/"(VITE_\w+)":/g, "$1:");
  return [
    "const first=" + inline(settings) + ";",
    'function store(e=first){const a=read(e.VITE_LITEASY_CLOUD_URL,""),b=read(e.VITE_FORUM_API_URL,"");',
    'return {"models.cloud_proxy_endpoint":a,"models.control_plane_endpoint":a,"thin_reading.intuecho_endpoint":b}}',
    "function seeded(){return store()}",
    "const second=" + inline(values) + ";",
    'function trusted(e){const a=origin(e instanceof Request?e.url:String(e)),b=origin("' + values.VITE_FORUM_API_URL + '");return a===b}',
    'const resolve=()=>state["thin_reading.intuecho_endpoint"].trim()||"' + values.VITE_FORUM_API_URL + '";',
    'function client({apiBaseUrl:z="' + values.VITE_FORUM_API_URL + '"}){}',
    'const post={href:`' + values.VITE_FORUM_WEB_URL + '/?literatureId=${encodeURIComponent(literatureId??"")}`};',
    'const annotation={href:`' + values.VITE_FORUM_WEB_URL + '/annotations/${encodeURIComponent(item.id)}`};'
  ].join("\n");
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test("allows local builds without release endpoint configuration", () => {
  expect(verifyProductionAssets(createAssets("local assets"), { env: {} }).verified).toBe(true);
});

test("accepts installer assets containing all configured service endpoints", () => {
  expect(verifyProductionAssets(createAssets(releaseBundle(env)), {
    requireReleaseEndpoints: true,
    env
  }).verified).toBe(true);
});

test("rejects installer builds without release endpoint configuration", () => {
  expect(() => verifyProductionAssets(createAssets("local assets"), {
    requireReleaseEndpoints: true,
    env: {}
  })).toThrow(/VITE_LITEASY_CLOUD_URL is required for installer builds/);
});

test.each(Object.keys(env))("rejects assets built without %s", (missingName) => {
  const bundledEndpoints = Object.fromEntries(Object.entries(env).filter(([name]) => name !== missingName));
  expect(() => verifyProductionAssets(createAssets(releaseBundle(env, bundledEndpoints as typeof env)), {
    requireReleaseEndpoints: true,
    env
  })).toThrow(`${missingName} is missing from production assets`);
});

test("keeps the existing production content boundary enabled for installer builds", () => {
  expect(() => verifyProductionAssets(createAssets(`${JSON.stringify(env)}; mockProvider`), {
    requireReleaseEndpoints: true,
    env
  })).toThrow(/removed mock provider/);
});

const windows = {
  VITE_LITEASY_CLOUD_URL: "https://api.staging.liteasyclaw.com",
  VITE_FORUM_API_URL: "https://community.staging.liteasyclaw.com",
  VITE_FORUM_WEB_URL: "https://community.staging.liteasyclaw.com"
};

test("accepts independent API and web settings on the same origin in a Vite bundle", () => {
  const bundle = releaseBundle(windows);
  expect(verifyProductionAssets(createAssets(bundle), { requireReleaseEndpoints: true, env: windows }).verified).toBe(true);
});

test.each([
  ["VITE_FORUM_WEB_URL", "http://127.0.0.1:5174"],
  ["VITE_FORUM_API_URL", "http://127.0.0.1:4040"],
  ["VITE_LITEASY_CLOUD_URL", "http://127.0.0.1:8787"]
])("a matching string elsewhere cannot replace %s in the compiled configuration", (field, local) => {
  for (const value of [undefined, local, "https://wrong.example.org"]) {
    const first = { ...windows, [field]: value, unrelated: windows[field as keyof typeof windows] };
    const bundle = releaseBundle(windows, first);
    expect(() => verifyProductionAssets(createAssets(bundle), { requireReleaseEndpoints:true, env:windows })).toThrow(field);
  }
});

test.each([["VITE_FORUM_API_URL","4040"],["VITE_FORUM_WEB_URL","5174"]])("rejects a surviving local default for %s", (key, port) => {
  const bundle = releaseBundle(windows) + ';const endpoint="http://127.0.0.1:' + port + '"';
  expect(() => verifyProductionAssets(createAssets(bundle), { requireReleaseEndpoints:true, env:windows })).toThrow(key);
});

test.each([
  ["VITE_FORUM_WEB_URL", windows.VITE_FORUM_WEB_URL + "/annotations/"],
  ["VITE_FORUM_WEB_URL", windows.VITE_FORUM_WEB_URL + "/?literatureId="],
  ["VITE_FORUM_API_URL", 'apiBaseUrl:z="' + windows.VITE_FORUM_API_URL],
  ["VITE_FORUM_API_URL", 'origin("' + windows.VITE_FORUM_API_URL],
  ["VITE_FORUM_API_URL", '.trim()||"' + windows.VITE_FORUM_API_URL],
  ["VITE_LITEASY_CLOUD_URL", '"models.cloud_proxy_endpoint":a'],
  ["VITE_LITEASY_CLOUD_URL", '"models.control_plane_endpoint":a'],
  ["VITE_FORUM_API_URL", '"thin_reading.intuecho_endpoint":b']
])("rejects a wrong %s consumer even when every environment object is intact", (field, fragment) => {
  const bundle = releaseBundle(windows);
  const wrong = fragment.includes("https://")
    ? fragment.replace(windows.VITE_FORUM_API_URL, "https://wrong.example.org")
    : fragment.slice(0, -1) + '"https://wrong.example.org"';
  expect(bundle).toContain(fragment);
  expect(() => verifyProductionAssets(createAssets(bundle.replace(fragment, wrong)), {
    requireReleaseEndpoints: true, env: windows
  })).toThrow(field);
});

test("a standalone environment copy does not prove any production consumer", () => {
  expect(() => verifyProductionAssets(createAssets("const copy=" + JSON.stringify(windows)), {
    requireReleaseEndpoints: true, env: windows
  })).toThrow(/VITE_/);
});

test.each(["{}", "{VITE_FORUM_API_URL:'https://wrong.example.test'}", "wrongEnv"])(
  "rejects a compiled store call overriding the environment with %s", argument => {
    const bundle = releaseBundle(windows).replace("return store()", "return store(" + argument + ")") + ";store()";
    expect(() => verifyProductionAssets(createAssets(bundle), { requireReleaseEndpoints: true, env: windows }))
      .toThrow(/settings factory/);
  }
);

test.each(["https://", "https:///no-host", "https://user:pass@forum.example.test", "https://forum.example.test/path",
  "https://forum.example.test?topic=x", "https://forum.example.test#post", "https://forum.example.test/", "http://localhost:5174"])(
  "rejects a bad configured forum base even when the entire bundle agrees with %s", url => {
    const configured = { ...windows, VITE_FORUM_WEB_URL: url };
    expect(() => verifyProductionAssets(createAssets(releaseBundle(configured)), {
      requireReleaseEndpoints: true, env: configured
    })).toThrow("VITE_FORUM_WEB_URL");
  }
);

test("a URL fragment added after the identifier cannot pass link verification", () => {
  const content = releaseBundle(env).replace("}`", "}#post`");
  expect(() => verifyProductionAssets(createAssets(content), { requireReleaseEndpoints: true, env }))
    .toThrow("VITE_FORUM_WEB_URL");
});

test("the initialized store must supply all three production settings", () => {
  const state = {
    "models.cloud_proxy_endpoint": env.VITE_LITEASY_CLOUD_URL,
    "models.control_plane_endpoint": env.VITE_LITEASY_CLOUD_URL,
    "thin_reading.intuecho_endpoint": env.VITE_FORUM_API_URL
  };
  verifySettingsDefaults(state, env);
  for (const key of Object.keys(state)) {
    for (const value of ["", undefined, "https://wrong.example.test"]) {
      expect(() => verifySettingsDefaults({ ...state, [key]: value }, env)).toThrow(key);
    }
  }
});

test("an unrelated local callback can have the same minified name as the settings factory", () => {
  const content = releaseBundle(env) + ";function unrelated(store){return store(1)}";
  expect(verifyProductionAssets(createAssets(content), { requireReleaseEndpoints: true, env }).verified).toBe(true);
});

test.each([
  ['encodeURIComponent(literatureId??"")', "encodeURIComponent(post.id)"],
  ["encodeURIComponent(item.id)", 'encodeURIComponent("")'],
  ["encodeURIComponent(item.id)", "item.id"]
])("a release forum link rejects the wrong identifier expression %s → %s", (expression, wrong) => {
  const content = releaseBundle(env).replace(expression, wrong);
  expect(() => verifyProductionAssets(createAssets(content), { requireReleaseEndpoints: true, env }))
    .toThrow("VITE_FORUM_WEB_URL");
});

test("release checks read the mounted settings, omit unrelated fields and fail closed on unknown bindings", async () => {
  const { mountedSettings } = await import("../../scripts/verify-production-assets.mjs");
  const key = "models.cloud_proxy_endpoint";
  const state = { [key]: "https://wrong.example.test", unrelated: "private" };
  const element = { __reactFiber$test: { return: { memoizedState: { next: { memoizedState: state } } } } };
  expect(mountedSettings(element, [key])).toEqual({ [key]: state[key] });
  expect(() => mountedSettings({}, [key])).toThrow("mounted AppShell");
  expect(() => mountedSettings(element, ["missing"])).toThrow("mounted AppShell");
});
