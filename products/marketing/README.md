# Liteasy 官网

这是 Liteasy 桌面文献阅读工作台的内测官网，提供产品介绍、Intuecho 论坛入口和安装包下载入口。页面由 `index.html`、`styles.css`、`app.js` 和 `assets/` 组成，可直接由静态服务器托管，无需安装前端运行时依赖。

## 已完成

- 将新版官网、素材和测试合并到 `products/marketing/`。桌面端按章节布局，保留滚动过渡，并支持系统的减少动态效果设置。首页收窄左右留白，标志、标题和三条阅读原则共用左侧对齐线。
- 工作流支持五步切换，放大选项文字和截图，展示区两侧与章节标题和说明栏对齐。已移除关联推荐章节。Intuecho 章节在桌面端使用真实论坛截图 `assets/intuecho.png`，移动端使用 `assets/intuecho-reading-visual.svg`。
- 官网已改为免表单下载，顺序为 Windows x64（Intel / AMD 64 位）、macOS arm64（Apple Silicon M 系列）。产品视频在点击后才加载。安装包地址为空时，下载区显示「请点击此处下载」占位，填入地址后才能跳转。下载区下方提供 Windows 和 macOS 安装帮助。新版页面已将预留的视频播放器连到 ECS 上的同域视频路径。仓库保留旧站使用的申请接口和网关路由。
- 清理了 10 个现版网页已不使用的旧素材，包括旧标志、关联推荐截图和旧插图。保留页面使用的图片，以及用于重新导出当前 WebP 的 PNG 原稿。

## 待完成

1. 将最新版 Windows x64 和 macOS arm64 安装包上传到阿里云 OSS。为安装包使用带版本号的文件名，并设置 `Content-Disposition: attachment`。从浏览器验证真实文件可下载。
2. 视频已放到 ECS 的 `/srv/liteasy/marketing-videos/liteasy-intro-v1.mp4`。发布新版时，保留 Gateway 的只读挂载和 Caddy 的精确路径路由；验证响应为 `Content-Type: video/mp4`，带 `Range` 的请求返回 `206` 和 `Content-Range`。
3. 在 `index.html` 的 `release-media-config` 中填入安装包的稳定 HTTPS 地址。视频使用同域路径 `/videos/liteasy-intro-v1.mp4`。本地静态预览不包含视频文件；如需实测播放，可在本地预览目录的 `videos/` 下提供同名文件，不要将 MP4 提交到 Git。`windows`、`macos` 接受 `url`、`version`、`requirements`、`size`，`video` 接受 `url` 以及可选的 `poster`、`captions`。
4. 发布到目标环境后，验证两个平台的实际下载、视频播放和进度拖动，并确认「用户论坛」指向该环境的 Intuecho 站点。当前链接指向 staging。现有浏览器测试使用模拟下载和视频请求，可以验证页面行为。

## 本地预览与验证

在仓库根目录运行以下命令。预览需要 Python 3，测试需要 Node.js。

```bash
cd products/marketing
npm test
npm run preview
```

访问 `http://127.0.0.1:8080`。保持预览运行，并在另一个终端进入 `products/marketing/` 执行 `npm run verify:browser`。浏览器测试复用 Liteasy Desktop 已安装的 Playwright 和 Chromium。独立检出时，可用 `PLAYWRIGHT_MODULE` 指定 Playwright `index.mjs` 的绝对路径。预览使用其他端口时，设定 `MARKETING_BASE_URL`。验证截图默认写入 `/tmp/`。

## 页面图片

首页背景优先加载，下方配图延迟加载。工作流进入视口附近后预加载其他步骤。替换 `assets/new/` 下的 PNG 原图时，重新生成对应的无损 WebP，首页背景可用 `cwebp -lossless -exact -m 6 assets/new/desktop.png -o assets/new/desktop.webp` 重新生成，视频封面仍使用 `program-main.webp`。发布静态站点时，带上页面引用的 WebP、PNG 和 SVG；PNG 原稿留在仓库供维护使用。

## 联系我们

页面通过同域 `POST /api/contact-applications` 提交，与下载入口独立。发布时需要更新 API 和网关镜像，并按照现行部署手册先备份数据库、运行 API 迁移（新增 `037_marketing_contact_applications.sql`），然后启动 API 和网关。仅发布静态站点无法提交。

在 ECS 的 Liteasy API 环境文件中配置 `LITEASY_CONTACT_ORIGIN`（官网实际 HTTPS origin，不带尾部斜杠）、`LITEASY_CONTACT_SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD`、`FROM` 和 `TO`（后六项同样带 `LITEASY_CONTACT_` 前缀）。端口使用 465（TLS，默认）或 587（强制 STARTTLS）。发件地址须由 SMTP 服务授权。收件地址由站点管理员设置；页面公开的开发人员邮箱不决定实际收件人。可选 `LITEASY_CONTACT_BETA_QR_URL` 必须是浏览器可访问的 HTTPS 图片地址；未配置时显示二维码占位。管理员联系方式暂留空。未设置 ORIGIN 时 API 返回暂未开放。

提交先写入数据库；API 后台扫描同一张表的待发记录，SMTP 发送失败后自动重试。运维应监控 API 日志中的 `[marketing-contact] email_delivery_failed` 和 `outbox_poll_failed`，并检查积压和实际收件。SMTP 与数据库之间无法保证恰好发送一次，重复邮件可用申请编号识别。上线前确认申请数据保留周期和有权访问申请的人员。二维码可被转发，显示二维码不会自动开通账号权益。

使用无敏感内容的测试申请分别验证四类提交（反馈意见建议可不留联系方式）、内测确认前没有提交、二维码显示、失败提示和实际收件。营销页浏览器测试使用模拟接口，不代表 SMTP 已送达。
