# Liteasy workspace

本文记录仓库的模块、依赖边界、开发入口及验证方式。

```text
products/
  liteasy/
    apps/desktop/          Tauri + React + TypeScript 桌面软件
    apps/mobile/           Android 客户端及浏览器预览
    apps/admin/            管理 Web
    services/api/          PostgreSQL/S3 正式业务 API
    services/review-mcp/   桌面评论快照的只读 MCP 服务
    packages/              跨客户端领域代码、契约与 UI 资源
    assets/brand/          品牌资源
  liteasy-connector/       独立 Chrome/Edge 浏览器扩展
  intuecho/                论坛 Web、API 与 contracts
  marketing/               独立营销站
platform/identity-service/ 公共账号生命周期与 Keycloak 适配器
development/               本地 dev-cloud、脚本、测试数据、工具与 pilots
deployment/                local、staging 基础设施及部署验证入口
docs/                      产品、设计、工程、QA、运维及用户文档
archive/                   历史材料
.github/workflows/         桌面、Android、账号及安装包自动化
```

Liteasy 共享包包括 `annotation-sync`、`device-control`、`extension-sdk`、`reading-core`、`recommendation-core`、`research-skills`、`shared` 和 `ui-kit`。`codex/` 存放工作记录；`files/` 等本地文件可能是未跟踪内容，不应据此认定为产品模块。目录和依赖约束见 [仓库结构与命名规范](docs/engineering/repository-structure.md)。

## 核心链路

```text
Desktop --本地开发--> dev-cloud (SQLite、本地对象目录)
        --staging/正式--> Liteasy API (PostgreSQL、S3、OIDC)
Intuecho Web --> Intuecho API --> 独立数据库、身份校验和 Liteasy 组织授权
Admin --> Liteasy API + Intuecho API
Mobile --> 本地阅读与存储；可配置 WebDAV、账号 API 和桌面设备任务
Review MCP --> 本机桌面宿主 --> 用户显式共享的评论快照
Connector --> 浏览器本地存储 --> 文件导出
deployment --> PostgreSQL、Keycloak、identity-service、迁移与验证
```

dev-cloud 提供真实注册、会话和持久化，仅用于本地开发，拒绝在 staging/production 运行。Intuecho 开发 API 使用 SQLite，正式 API 使用独立 PostgreSQL、角色和连接池；组织权限通过专用机器身份向 Liteasy 查询。Desktop 和 Intuecho 使用各自的会话 audience，token 不能互换。

Desktop 已包含文献库、PDF 阅读与批注、笔记、Agent、检索、推荐、组织、论坛、设备控制、收件箱和导出等领域代码。Mobile 已有本地采集、阅读、批注、WebDAV、账号及桌面任务实现，浏览器预览不验证原生能力。Connector 保存到浏览器本地，当前通过文件导出交换，不代表自动同步到桌面。Review MCP 只读用户共享的评论快照，不自动写回；真实连接及目标平台仍需按服务说明验收。

正式服务已有迁移、身份、存储及治理等实现，但代码和 readiness 不等于生产验收通过。部署目前提供 local 和 staging 定义，production 需要独立定义；实际门禁见 [部署与验收计划](docs/operations/Liteasy-后续部署与验收执行计划.md)。

## 主体入口

- [Liteasy 产品](products/liteasy/README.md)
- [Liteasy Desktop](products/liteasy/apps/desktop/README.md)
- [Liteasy Mobile](products/liteasy/apps/mobile/README.md)
- [Liteasy Admin](products/liteasy/apps/admin/README.md)
- [Liteasy API](products/liteasy/services/api/README.md)
- [Review MCP](products/liteasy/services/review-mcp/README.md)
- [Liteasy Connector](products/liteasy-connector/README.md)
- [Intuecho](products/intuecho/README.md)
- [Marketing](products/marketing/README.md)
- [公共身份服务](platform/identity-service/README.md)
- [本地开发支持](development/README.md)
- [部署](deployment/README.md)
- [文档索引](docs/README.md)

## 构建与分发边界

桌面安装包配置与版本位于 `products/liteasy/apps/desktop/src-tauri/`，GitHub 自动化入口位于 `.github/workflows/`。正式 PR 按改动范围检查，维护者通过 [Build](.github/workflows/build.yml) 手动选择打包平台，详见[CI 指南](docs/engineering/desktop-ci.md)。Android 工程位于 Mobile 的 `src-tauri/gen/android/`，其构建和设备验收要求见 [Mobile README](products/liteasy/apps/mobile/README.md)。Connector 有独立的构建、浏览器测试和打包流程。

生成的安装包、构建目录和本地数据不作为源码提交。服务器编排位于 `deployment/`，与客户端安装包分开；本地、预发布及生产环境的配置和凭据不能混用。

## 本地开发

使用桌面 [`.nvmrc`](products/liteasy/apps/desktop/.nvmrc) 指定的 Node 版本；dev-cloud 要求 Node.js 20+。Tauri 桌面开发还需要 Rust/Cargo 和对应系统依赖。首次安装依赖后，桌面 `npm run dev` 同时启动本地 API 和 Vite：

```bash
cd development/dev-cloud
npm ci

cd ../../products/liteasy/apps/desktop
npm ci
npm run dev
```

默认桌面地址为 `http://127.0.0.1:1420`，dev-cloud 为 `http://127.0.0.1:8787`。`npm run dev:desktop` 仅启动前端，`npm run tauri dev` 启动原生壳；具体配置见 [桌面 README](products/liteasy/apps/desktop/README.md)。

启动论坛时保持 dev-cloud 运行，在 `products/intuecho` 执行 `npm ci`，然后在两个终端分别运行：

```bash
LITEASY_IDENTITY_ENDPOINT=http://127.0.0.1:8787 npm run dev:api
npm run dev:web
```

论坛 Web 默认位于 `http://127.0.0.1:5174`，API 位于 `http://127.0.0.1:4040`。Mobile 的 `npm run dev` 提供浏览器预览，原生 Android 构建另需 SDK、NDK、Java 和 Rust 目标；营销站在 `products/marketing` 执行 `npm run preview`。Connector 构建前置条件及其他配置见对应模块 README。

模型和外部服务密钥只写入本地配置，如 `development/dev-cloud/.env.local`，不得提交。正式部署的密钥、身份、数据库及对象存储要求见各服务和部署文档。

## 开发测试账号

仓库不内置共享的普通用户账号和密码。首次运行后在 Desktop 或 Intuecho 注册个人账号，建议使用 `qa.<姓名或工号>@liteasy.local` 和个人密码管理器生成的 12–128 位密码。相同账号可登录两个客户端，但会话 audience 不同。

本地治理测试需要自行在 `development/dev-cloud/.env.local` 配置 `LITEASY_ADMIN_EMAIL`、`LITEASY_ADMIN_PASSWORD` 和至少 32 字符的 `LITEASY_MFA_MASTER_KEY`，再执行 `npm run bootstrap:admin`。具体步骤见 [dev-cloud README](development/dev-cloud/README.md)。正式身份环境不预置产品测试用户。

## 验证

以下命令分别在仓库根目录开始执行；各模块需要先安装依赖：

```bash
cd products/liteasy/apps/desktop && npm test && npm run build
cd products/liteasy/apps/admin && npm test && npm run build
cd products/liteasy/apps/mobile && npm test && npm run build
cd products/liteasy/services/api && npm test
cd products/liteasy/services/review-mcp && npm test
cd products/liteasy-connector && npm test && npm run build
cd products/intuecho && npm test && npm run build
cd products/marketing && npm test
cd development/dev-cloud && npm test
cd platform/identity-service && npm test
```

PostgreSQL、S3、浏览器、真实设备和外部身份服务的集成验证需要额外环境，具体见模块 README。Android 浏览器测试不替代设备测试；Linux 检查不代表 Windows 安装包已通过。基础设施命令见 [local README](deployment/local/README.md)。

按 [AGENTS.md](AGENTS.md) 选择验证范围：纯文档执行 `git diff --check` 并核对路径与命令；桌面、Rust、CI 和待交付安装包改动有各自的额外门禁。桌面构建会生成共享 schema，需审查并保持生成物一致。

## 桌面代码边界

```text
layout -> controllers -> features -> shared types / clients
```

`AppShell` 只做组合；跨模块行为进入 `src/app/controllers/`，领域实现进入对应 feature，feature 不得反向导入 layout 或 `AppShell`。Fluent 2 组件、图标、活动栏和布局 token 是当前 UI 基线。Mobile 的领域共享代码放在 `products/liteasy/packages/`，不导入桌面应用源码；生产服务不得依赖 `development/`。
