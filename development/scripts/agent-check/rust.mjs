import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { readRustToolchain } from "../../../.github/scripts/platform-candidate.mjs";
import { git, root, run } from "./repository.mjs";

const product = "products/liteasy/";

export function rustFiles(changed, all) {
  const directories = [];
  for (const file of changed.keys()) {
    if (/^\.?rustfmt\.toml$/.test(file)) all = true;
    if (file.startsWith(product) && /\/(?:Cargo|\.?rustfmt)\.toml$/.test(file)) {
      directories.push(path.posix.dirname(file) + "/");
    }
  }
  const files = all || directories.length
    ? git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", product).split("\0")
    : [...changed.keys()];
  return [...new Set(files)].filter(file =>
    file.startsWith(product) && file.endsWith(".rs") && changed.get(file) !== "D" &&
    (all || changed.has(file) || directories.some(directory => file.startsWith(directory))) &&
    existsSync(path.join(root, file)));
}

function rustEdition(file) {
  if (!lstatSync(path.join(root, file)).isFile()) throw new Error(`不是普通 Rust 源文件 ${file}`);
  let dir = path.posix.dirname(file);
  while (dir.startsWith(product)) {
    const manifest = path.join(root, dir, "Cargo.toml");
    if (existsSync(manifest)) {
      const edition = readFileSync(manifest, "utf8").match(/^\s*edition\s*=\s*["'](\d{4})["']/m);
      if (edition) return edition[1];
      break;
    }
    dir = path.posix.dirname(dir);
  }
  throw new Error(`无法从 Cargo.toml 确定 ${file} 的 Rust edition`);
}

export function checkRust(changed, all) {
  const files = rustFiles(changed, all);
  if (!files.length) return { skip: "范围内没有 Rust 源文件" };
  const version = readRustToolchain(readFileSync(path.join(root, ".github/workflows/desktop-windows.yml"), "utf8"));
  const groups = new Map();
  for (const file of files) {
    const edition = rustEdition(file);
    if (!groups.has(edition)) groups.set(edition, []);
    groups.get(edition).push(file);
  }
  const findings = [];
  for (const [edition, paths] of groups) {
    // rustfmt normally follows mod declarations into files outside the change.
    const result = run("rustup", ["run", version, "rustfmt", "--edition", edition,
      "--check", "--config", "skip_children=true", "--color", "never", ...paths]);
    if (result.status === 0) continue;
    const mismatches = new Map();
    for (const [, name, line] of result.stdout.matchAll(/^Diff in (.+):(\d+):\s*$/gm)) {
      const file = path.relative(root, path.resolve(root, name)).split(path.sep).join("/");
      if (!mismatches.has(file)) mismatches.set(file, Number(line));
    }
    if (!mismatches.size || result.stderr.trim()) {
      throw new Error(`rustfmt ${version} 检查未完成。\n${(result.stderr || result.stdout).trim().slice(0, 1500)}`);
    }
    for (const [file, line] of mismatches) {
      findings.push({ severity: "error", rule: "rustfmt", file, line, message: "从此处起存在格式差异，请核对 rustfmt 输出。" });
    }
  }
  return { summary: `rustfmt ${version} --check，${files.length} 个文件`, findings };
}
