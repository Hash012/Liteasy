import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { determineInstallerPolicy } from "../../../.github/scripts/installer-policy.mjs";

export const root = fileURLToPath(new URL("../../../", import.meta.url)).replace(/[\\/]$/, "");
export const desktop = "products/liteasy/apps/desktop";

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" },
    ...options,
  });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`${command} 收到信号 ${result.signal}`);
  return result;
}

export function git(...args) {
  const result = run("git", args);
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} 失败`);
  return result.stdout;
}

function defaultBase() {
  for (const ref of ["refs/remotes/origin/main", "refs/heads/main"]) {
    if (run("git", ["show-ref", "--verify", "--quiet", ref]).status === 0) return ref;
  }
  return "HEAD";
}

export function comparison(ref = defaultBase()) {
  const head = git("rev-parse", "--verify", "HEAD").trim();
  const commit = git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
  const base = git("merge-base", commit, head).trim();
  return { ref, base, head, branch: git("branch", "--show-current").trim() || null };
}

export function parseChanges(tracked, untracked) {
  const files = new Map();
  const fields = tracked.split("\0");
  for (let i = 0; fields[i]; i += 2) {
    const status = fields[i];
    const file = fields[i + 1];
    files.set(file, status);
  }
  for (const file of untracked.split("\0").filter(Boolean)) {
    // A staged deletion can be recreated in the working tree.
    files.set(file, files.has(file) ? "M" : "?");
  }
  return files;
}

export function changes(base) {
  return parseChanges(
    git("diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-status", "-z", base, "--"),
    git("ls-files", "--others", "--exclude-standard", "-z"),
  );
}

export function checkDiff(base) {
  const result = run("git", ["diff", "--no-ext-diff", "--no-textconv", "--check", base, "--"]);
  if (result.status === 0) return { summary: "git diff --check（已跟踪文件）" };
  if (result.status !== 2) throw new Error(result.stderr.trim() || "git diff --check 执行失败");
  const findings = result.stdout.split("\n").filter(line => line && !line.startsWith("+"))
    .map(message => ({ rule: "git-diff", severity: "error", message }));
  if (!findings.length) throw new Error("git diff --check 失败，未返回位置");
  return { summary: "git diff --check（已跟踪文件）", findings };
}

export function checkBranch(branch) {
  if (branch === null) return { skip: "当前为 detached HEAD，可用 --branch 检查候选名" };
  const result = run("git", ["check-ref-format", "--branch", branch]);
  const findings = [];
  if (result.status !== 0 || result.stdout.trimEnd() !== branch) {
    findings.push({ rule: "branch-invalid", severity: "error", message: "请输入合法的 Git 短分支名，可用 git check-ref-format --branch 验证。" });
  } else if (!/^(?:main|master|[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+)$/.test(branch)) {
    findings.push({ rule: "branch-style", severity: "warning", message: "建议用小写分组和短横线描述改动，例如 fix/reader-scroll。" });
  }
  return { summary: branch, findings };
}

export function checkTitle(title) {
  if (title === undefined) return { skip: "未提供 --pr-title" };
  const findings = [];
  if (!title.trim() || /[\r\n]/.test(title)) {
    findings.push({ rule: "pr-invalid", severity: "error", message: "PR 标题需要一行非空文本。" });
  } else if (!/^[a-z]+(?:\([\w./-]+\))?!?: \S.*$/u.test(title)) {
    findings.push({ rule: "pr-style", severity: "warning", message: "建议写成 type(scope): 动作和对象，scope 可省略，例如 fix(desktop): 恢复滚动位置。" });
  }
  if (determineInstallerPolicy("pull_request", { pull_request: { title } }).buildInstaller) {
    findings.push({ rule: "pr-installer", severity: "warning", message: "标题会触发完整 Windows 安装包流程，普通 PR 请移除标记。" });
  }
  return { summary: "候选 PR 标题", findings };
}

export function checkPush() {
  const message = git("log", "-1", "--format=%B", "HEAD");
  const { buildInstaller } = determineInstallerPolicy("push", { head_commit: { message } });
  return {
    summary: "HEAD 安装包标记",
    findings: buildInstaller ? [{ rule: "push-installer", severity: "warning", message: "推送此 HEAD 会触发完整 Windows 安装包流程。" }] : [],
  };
}
