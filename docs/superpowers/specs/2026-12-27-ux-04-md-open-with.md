# UX-04 让 Windows 打开方式识别 Liteasy 的 Markdown 阅读器

对应期末集中评审反馈第 4 项。

**Blocked by** None

## 场景与范围

安装 Windows 当前用户版后，从资源管理器把 .md 或 .markdown 交给 Liteasy。复用启动参数、单实例队列和限定文件的只读授权。

## 验收

- [ ] 注册到打开方式，程序和文件路径都加引号，保留 Windows 的默认选择。
- [ ] 中文及空格路径可读，原件不改写、不导入，切换账户后旧授权失效。
- [ ] 正式版与 Preview 独立注册，卸载只移除仍指向本安装目录的记录。

## 边界与待评审选择

限 Windows NSIS 和 20 MB 以内的 Markdown。读取失败时提示错误。仍需在 Windows 上做安装、冷启动、热启动及卸载联测。

## 回归验证

运行 `npm test -- originalReadingController originalFileOpenController tauriPlatformConfig` 和 `cargo test --locked --manifest-path src-tauri/Cargo.toml --test native_open`。在安装前后核对默认应用，并在另一实例已打开时复测。
