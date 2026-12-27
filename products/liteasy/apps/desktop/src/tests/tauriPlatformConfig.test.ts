import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { verifyTauriResources } from "../../scripts/verify-tauri-resources.mjs";

const read = (name: string) => JSON.parse(fs.readFileSync(path.resolve("src-tauri", name), "utf8"));

test("keeps the Windows installer and shared identity while selecting native candidate bundles", () => {
  const base = read("tauri.conf.json");
  expect(base.bundle.targets).toEqual(["nsis"]);
  expect(base.bundle.windows.nsis.installerHooks).toBe("windows/installer-hooks.nsh");
  for (const [platform, targets, icon] of [
    ["linux", ["deb"], "icons/128x128.png"],
    ["macos", ["app", "dmg"], "icons/icon.icns"]
  ] as const) {
    const override = read(`tauri.${platform}.conf.json`);
    expect(Object.keys(override).sort()).toEqual(platform === "macos" ? ["$schema", "app", "bundle"] : ["$schema", "bundle"]);
    expect(override.bundle.targets).toEqual(targets);
    expect(override.bundle.icon).toEqual([icon]);
    // Platform merge must not fork identity, endpoints, permissions or a second UI.
    expect(override.version ?? base.version).toBe(base.version);
    expect(override.identifier ?? base.identifier).toBe(base.identifier);
  }
});

test("selects the native macOS title bar and preserves all other main window settings", () => {
  const base = read("tauri.conf.json");
  const mac = read("tauri.macos.conf.json");
  // JSON Merge Patch replaces the entire windows array.
  expect(mac.app).toEqual({ windows: [{ ...base.app.windows[0], decorations: true, titleBarStyle: "Visible" }] });
  expect(base.app.windows).toHaveLength(1);
  expect(base.app.windows[0].decorations).toBe(false);
});

test("validates native platform icons with the same resource gate as Windows", () => {
  expect(verifyTauriResources().checkedResources).toBe(7);
});

test("Windows advertises both Markdown extensions without claiming the default handler", () => {
  const hook = fs.readFileSync(path.resolve("src-tauri/windows/installer-hooks.nsh"), "utf8");
  const [install, uninstall] = hook.split("!macro NSIS_HOOK_PREUNINSTALL");
  for (const suffix of [".md", ".markdown"]) {
    const entry = 'HKCU "Software\\Classes\\' + suffix + '\\OpenWithProgids" "${PRODUCTNAME}.Markdown"';
    expect(install).toContain("WriteRegStr " + entry);
    expect(uninstall).toContain("DeleteRegValue " + entry);
  }
  expect(install).toContain('"$INSTDIR\\${MAINBINARYNAME}.exe" "%1"');
  expect(uninstall).toContain("StrCmp $R9");
  expect(hook).not.toMatch(/UserChoice|WriteReg\w+ HKCU "Software\\Classes\\\.(?:md|markdown)"/i);
});
