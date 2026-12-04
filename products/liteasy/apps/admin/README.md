# Liteasy 管理后台

独立的 `liteasy-admin` Web 客户端。所有构建均使用 OIDC Authorization Code + PKCE，token 和 OAuth 状态只保存在浏览器 `sessionStorage`。SQLite 开发账号只供 `dev-cloud` 的 loopback 内嵌控制台使用，不能进入该正式管理客户端。

## 运行与验证

```bash
cd products/liteasy/apps/admin
npm install
npm run dev
```

在另一个终端验证：

```bash
cd products/liteasy/apps/admin
npm test
npm run build
```

开发服务器默认位于 `http://127.0.0.1:4175`。要完成登录，必须同时运行已配置 OIDC 的 Liteasy API，并确保 API 的 `/v1/identity/admin-config` 返回 `liteasy-admin-public`、正确 issuer 和 `liteasy-admin` audience；仅启动本前端只能检查匿名壳层和构建结果。

部署时将管理后台注册为独立 IdP public client，并把 client ID 配置到正式云的 `LITEASY_IDP_ADMIN_CLIENT_ID`。管理后台 origin 必须精确加入 `LITEASY_ALLOWED_ORIGINS`；不得使用通配符。平台管理员可在「AI 服务商与模型」配置云端模型和可视化路由，在「文献检索」管理 Semantic Scholar API Key。密钥通过有效 MFA 会话提交至 API 加密保存，页面只读取配置状态。启用步骤见 [Liteasy API 部署说明](../../services/api/README.md#后台管理服务商和-api-key)。

`VITE_LITEASY_CLOUD_URL` 指向 Liteasy 正式云，`VITE_INTUECHO_API_URL` 指向 Intuecho 正式 API；生产构建中两者都必须是 HTTPS，省略时使用管理后台自身 origin。管理后台 origin 必须同时进入 Liteasy cloud 与 Intuecho 的精确 CORS 白名单。部署后还需用真实 IdP、MFA 和三个独立 audience 完成浏览器联调；仓库内测试会话不能替代该证据。

## 本地布局预览

安装依赖后运行 `npm run dev:preview`，打开 `http://127.0.0.1:4176`。预览复用「AI 服务商与模型」「文献检索」「可视化管理」的页面组件，并提供示例数据。可以切换页面、展开表单和查看字段。提交操作会显示预览提示，数据不会保存。启动预览无需运行 API、登录或填写 API Key。

## 开发测试账号

本客户端没有固定账号，也不接受 dev-cloud 的密码登录账号。测试人员先在目标 Keycloak/IdP 注册个人邮箱（建议 `qa.<姓名或工号>@liteasy.local`），再由 Liteasy API 的一次性 `npm run bootstrap:admin` 或现有平台管理员授予该 IdP subject `platform_admin`；登录还必须满足该环境的 MFA 要求。Keycloak bootstrap 管理员不是 Liteasy Admin 产品账号，禁止混用。
