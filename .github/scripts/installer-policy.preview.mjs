import assert from "node:assert/strict";
import { copyFileSync, constants, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkClean } from "./check-clean.mjs";

// The headless reader embeds tauri.conf.json with include_str! as well. A CLI-only
// override would leave that path pointing at the normal user's profile.
function previewConfig(original) {
  const config = JSON.parse(readFileSync(original, "utf8"));
  config.productName = "LiteasyPreview";
  config.mainBinaryName = "liteasy-preview";
  config.identifier = "com.liteasy.desktop.preview";
  config.plugins["deep-link"].desktop.schemes = ["liteasy-preview"];
  return JSON.stringify(config, null, 2) + "\n";
}

export function configurePreview(action, file, temp) {
  const backup = join(temp, "liteasy-original-tauri.conf.json");
  if (action === "apply") {
    copyFileSync(file, backup, constants.COPYFILE_EXCL);
    writeFileSync(file, previewConfig(backup));
  } else {
    assert.equal(action, "restore");
    assert.equal(readFileSync(file, "utf8"), previewConfig(backup), "Preview configuration changed during packaging");
    copyFileSync(backup, file);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_ACTIONS, GITHUB_EVENT_NAME, RUNNER_OS, RUNNER_TEMP, LITEASY_WINDOWS_PREVIEW } = process.env;
  assert.ok(GITHUB_ACTIONS === "true" && GITHUB_EVENT_NAME === "workflow_dispatch" &&
    RUNNER_OS === "Windows" && RUNNER_TEMP && LITEASY_WINDOWS_PREVIEW === "true");
  const file = "src-tauri/tauri.conf.json";
  if (process.argv[2] === "apply") checkClean([file]);
  configurePreview(process.argv[2], file, RUNNER_TEMP);
}
