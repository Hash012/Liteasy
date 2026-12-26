# 版本核对与证据追溯

先确定用户要做哪件事。审查指定 SHA 只评价该提交。审查某远端分支的最新改动要先取得该分支当前版本。只有用户明确要求“按远端更新复核并更新原报告”时，才对已有问题执行下面的远端更新复核。查看远端、普通复审和本地修复都不会自动结束问题。

## 锁定证据对应的版本

- **工作区**。记录 `git rev-parse HEAD`、时间与相关文件的暂存、未暂存和未跟踪差异。用 `git diff --no-ext-diff`、`git diff --cached --no-ext-diff` 及 `git status --short --untracked-files=all` 分辨来源。未提交文件可另记 `git hash-object -- "$file"` 的内容标识。操作前后核对范围，内容变化时重新验证受影响结论。
- **暂存区**。使用 `git show ":$file"` 和 `git rev-parse ":$file"` 取得索引中的内容和对象标识。当前窗口里打开的文件及浏览器跑的工作区可能不同。
- **提交**。记录基准与目标的完整 SHA、比较方向和选择基准的理由。用 `git diff --no-ext-diff --no-textconv "$base" "$sha" -- "$file"` 对照，`git show "$sha:$file" | nl -ba` 复核行号。删除的行指向基准版本，重命名时保留新旧路径。
- **实测**。只有运行用到的源码、共享依赖、配置和测试均与目标一致时，才归为该版本的实测。检查未跟踪覆盖、服务来源与构建产物。不能证明一致时仅引用目标版本静态证据，浏览器结论标未验证。不要切换分支、覆盖改动、创建工作树或执行不受信任的远端脚本。

## 核实远端分支

先核对用户指定的托管仓库、远端名和完整分支名，特别留意同名分支和 fork。只使用确认过的仓库配置，不将输入当 shell 代码。下例的 `origin` 和 `main` 仅为示例。在仓库根执行，任一步失败即停止本次远端判断。可复用本次请求中已成功取得且能明确定位的同一快照。

```bash
(
  set -eu
  remote=origin
  ref=refs/heads/main
  git check-ref-format "$ref"
  tip=$(git ls-remote --exit-code --refs "$remote" "$ref")
  sha=$(printf '%s\n' "$tip" | awk -v ref="$ref" '$2 == ref {print $1}')
  test -n "$sha"
  git fetch --no-prune --no-tags --no-recurse-submodules --no-write-fetch-head --refmap= "$remote" "$ref"
  test "$(git rev-parse --verify "$sha^{commit}")" = "$sha"
  test "$(git ls-remote --exit-code --refs "$remote" "$ref")" = "$tip"
  printf '%s %s %s\n' "$remote" "$ref" "$sha"
)
```

核对前后分支若发生移动，可重新获取一次。仍无法确认、抓取失败或仓库不明时，保留原报告和原状态，说明阻塞，不用旧跟踪分支、提交说明或本地 HEAD 代替。只要求某个固定提交时无需追逐最新分支。若需证明提交包含在指定远端分支，用 `git merge-base --is-ancestor "$sha" "$tip_sha"` 对已核实的分支提交检查，留意浅克隆和历史改写。

## 远端更新复核

1. 只处理明确指定的旧项，按 [报告与复审规则](ledger.md) 对照原失败条件，覆盖正常路径和仍可能失败的相邻路径。记录时间、远端、完整引用名和 SHA。在原条目下追加 `Agent response · remote-update`、版本差异、源码证据、运行条件、结果及 `Agent evaluation`。不新开审查轮次，不改历史计数，不把别人的提交写成自己实施的修复。
2. **仅此次明确对账且本次复验为 `resolved` 时**，给原未结标题在严重度前加一个 `[Finished]`，移出未结索引，注明按远端证据自动结束，保留用户原话。既有 `[Closed]` 等明确用户决定保持不变。`partially-resolved`、`still-present`、`not-verifiable` 不自动结束。若新证据推翻原解决结论，按原 ID 重开并记录旧判断遗漏。无法验证和旧版本差异本身不能触发重开。
3. 在报告末尾追加带时间和 SHA 的本次远端复核摘要，按本次实际确认仍存在的唯一 ID 分级计数，链接原项。新截图放在 `evidence/remote-完整SHA/` 下的独立目录。核对标记和索引，再按审查约定仅报三级数量。未能锁定版本时不生成虚假的零结果。

确认目标后，[桌面截图工具](playwright.md) 的轮次参数改用 `"remote-$sha"`。自定义场景用 `remoteSha` 替换 `round`。工具在运行前后比对工作区桌面和共享包与该提交的差异，存在差异或未跟踪文件时不能作为该提交的证据。此检查不证明远端已发布，也不检查目录外的运行依赖，仍需按上文核实。

## 可复查的证据

对已确认发布的提交，按实际托管平台生成永久链接。GitHub 示例为 `https://github.com/组织/仓库/blob/完整SHA/路径#L20-L28`，对路径逐段编码，使用真实仓库与该 SHA 下的行号。不要把本机路径、凭据、分支浮动链接或尚未发布的本地修改包装成永久链接。无法核实发布时保留完整本地对象标识和 `路径:行号`，注明原因。

每条结论都应能由编号找到版本、源文件、最小操作、断言和对应截图。报告中的本地图像与测试记录用相对路径，区分基准与目标、浏览器与原生宿主、实际执行与静态推断。只保留复查所需的脱敏信息。
