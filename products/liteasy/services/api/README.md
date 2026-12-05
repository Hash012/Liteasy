# Liteasy 正式云服务

本包是 PostgreSQL 与私有 S3 API 对象存储的正式服务边界，不复用 `dev-cloud` 的 SQLite 或本地对象目录。当前已实现基础设施配置、数据库迁移、OIDC/JWKS 与 token introspection、S3 安全 readiness、流式 PDF 安全扫描、PostgreSQL/S3 文献树、组织存储策略与成员治理、团队批注、Crossref 推荐、个性化隐私、按额度计量的云端模型代理、服务端 Crossref/OpenAlex/Semantic Scholar 检索、受控外部 PDF 获取、公开模型与检索控制面、平台角色、用户/组织配额、受控支持访问及账号生命周期 API；独立管理前端位于 `products/liteasy/apps/admin`。目标环境验收仍未完成，不能作为完整 Liteasy API 上线。

## 强制边界

- `NODE_ENV` 只能是 `production`、`staging` 或显式测试环境。
- 数据库必须使用 PostgreSQL URL 和 TLS；正式环境拒绝回环数据库。
- 自定义 S3 endpoint 在正式环境必须使用 HTTPS。
- PDF 扫描端点和部署 secret 为强制配置；正式环境只接受 HTTPS，扫描服务不可用时上传失败关闭。
- 启动前检查 bucket 的四项公共访问阻断、服务端加密、版本化或对象锁。
- PostgreSQL 必须为 15 或更高版本的可写主库。
- SQL 迁移使用独立、部署期 migrator 账号和 advisory lock；在线应用账号不需要 DDL 权限。已执行迁移的 SHA-256 变化会阻止启动。
- 只有数据库迁移和对象存储检查全部成功后才监听端口。
- 启动时读取 OIDC discovery 与 JWKS；每个业务请求同时校验 JWT 和 RFC 7662 活跃状态。
- 用户作用域由签名 token 的 `sub` 派生；组织成员和上传/导出策略由 PostgreSQL 最终授权。
- Intuecho 只能使用专用 `liteasy-internal` client-credentials token 调用组织授权端点；Cloud 同时校验配置的 client ID 和 `organization:authorize` scope，不能转交或伪装用户 Web/桌面 token。
- 模型路由只接受 `liteasy-desktop` token；由平台生效配置决定上游模型和密钥，客户端不能覆盖。

数据库、身份和对象存储凭据由部署环境注入。后台管理的上游 API Key 加密存入 PostgreSQL，主密钥由部署环境提供。

## 运行与验证

### 后台管理服务商和 API Key

1. 在预发布环境为 Liteasy API 配置 `LITEASY_PROVIDER_MASTER_KEY`。使用独立生成的 32 字节随机值的标准 Base64 编码，例如由 `openssl rand -base64 32` 生成。所有 API 实例使用同一值，通过部署密钥渠道保存并独立备份。数据库备份与主密钥应分别保管。
2. 保留旧服务商配置，执行数据库迁移（含 `036_provider_credentials.sql`），再部署 API 和管理后台。首次配置主密钥启动时自动导入旧云端模型与 Semantic Scholar 密钥，并迁移旧白名单中现有可视化路由使用的密钥引用。未通过格式检查或未获旧白名单许可的地址需在后台重新配置。后续启动使用数据库中的配置。确认各调用链路后，可从部署配置清除旧供应商相关变量。已启用后台管理的实例仍需保留同一主密钥。
3. 以平台管理员身份登录并完成 MFA。在「AI 服务商与模型」填写名称、公网 HTTPS API 基础地址和 Key；地址包含版本路径，不含凭据、查询参数或片段。为对话模型选连接、填供应商模型 ID，测试通过后设为当前模型。需要启用平台云端对话的部署仍应配置计量开关和计量密钥，先确认「Liteasy 云代理地址」与账号 API 同源，再设置平台额度。
4. 在同一页面为可视化分别创建结构化和图片路由。以停用状态保存，通过对应接口测试后启用。模型、用途、模态和数据类别必须匹配，普通聊天兼容不足以证明严格 JSON Schema 或图片生成可用。账号授权、配额和运行结果在「可视化管理」。在「文献检索」管理 Semantic Scholar Key，移除后下一次实际供应商调用使用无密钥模式；旧搜索结果可能仍命中缓存。
5. 证实平台配置后，用测试账号发起真实云端对话和文献检索请求并核对结果。可视化路由测试使用合成证据。语义图、物理过程和图片描述的结构化路由使用正式生成的严格 Schema 并试编译，启用新建或编辑后的路由须通过同一路由修订、密钥修订和契约版本的测试。图片接口测试检查 PNG 文件头，完整的尺寸验证、OCR、对象存储和桌面加载通过真实生成验收。部署后逐条复测在用路由。
6. 用已同步且云端可读取的公开论文验收。先配置 `paper` 下的 `semantic_graph` 结构化路由，在「可视化管理」向测试账号开启生成和显式请求并设置额度。重新登录桌面端，分别验证流程图、结构图、自动生成、证据定位及额度结算。随后以相同方式加授 `physics_process` 并验证播放。最后为 `raster_illustration` 同时配置 `paper` 的结构化与图片路由，再加授图片模态，验证薄读中的图片展示和资产加载。成功的图片产物按默认成本策略结算 5 个额度单位。

API Key 只写入，管理接口只读状态。直接替换共享密钥会影响该连接的所有新请求。若要先用新密钥测试，再切换业务，可新建连接和候选模型或路由。操作原因去除首尾空白后须为 8–1,000 字符。AI Key 长度为 1–4,096 字符，Semantic Scholar 为 8–4,096 字符，均拒绝控制字符。管理员操作写入审计。

### 云端模型用量与启用条件

- 先执行 `030_cloud_model_usage.sql` 对应迁移，再部署 API、管理端与新版桌面。本次正式生成接口只接受新版请求：请求头 `X-Idempotency-Key` 为 UUID v4，正文仅含 `prompt` 和可选的 `images`、`outputFormat`。旧格式不再受理。后台可按供应商项目和权限要求选择复用连接或为不同用途配置独立凭据。
- `LITEASY_MODEL_METERING_ENABLED` 控制部署是否允许云端模型推理，默认关闭。旧部署的正数 `LITEASY_MODEL_GLOBAL_DAILY_TOKEN_LIMIT` 仅在新开关未设置时作为启用标志，具体数值不再作为上限。每日上限在管理后台「配额 → 每日模型额度」配置，数据库初始值为 200,000,000 token，设为 0 时停止接收新请求。按获批预算及所选模型的最高适用单价设置，不将 token 上限当作独立的货币阈值。后台管理模式下，启用需配置 `LITEASY_MODEL_SOURCE_KEY_SECRET`，保存 Liteasy 云代理策略并启用已测试的对话模型。策略中的代理 URL 仍应与桌面账号 API 同源，不是第三方上游地址。验证 Keycloak 签发的桌面访问令牌带可信 `email_verified=true`。只在防火墙与私有网络确保唯有覆写 `X-Liteasy-Client-IP` 的受控网关可访问 API 时，才启用 `LITEASY_MODEL_TRUST_GATEWAY_IP`。
- 可视化治理的验收样例可配置 `LITEASY_VISUALIZATION_SAMPLE_SUBJECT` 和 `LITEASY_VISUALIZATION_SAMPLE_REQUESTS`。用专用测试账号从桌面端提交公开资料的函数图或语义图生成任务，填入该账号 Subject ID 及 1–2 个以逗号分隔的请求 ID。只有明确配置的请求所产出的可用函数图或语义图才会提供预览。线上产物列表仅返回状态、验证和关联标识。
- 上游 API 基础地址接受官方地址 `https://api.openai.com/v1` 或经审核的第三方 HTTPS 基础地址。填上游要求的版本路径，不加 `/responses`，不携带凭据、查询参数或片段；服务端不会跟随重定向。Key 和模型 ID 必须与该上游对应。第三方需兼容 `/responses/input_tokens` 与 `/responses`，并在普通响应及流式结束事件回传 `usage.input_tokens`、`usage.output_tokens` 和 `usage.input_tokens_details.cached_tokens`。仅支持 Chat Completions 的服务不能作为此云端计量上游。第三方会接收请求内容，启用前应审核数据处理条款并限制服务端出站访问。
- 用户默认每天 500 万 tokens，北京时间 00:00 开始新额度。按请求接受日结算；缓存命中包含在输入中，不能再加一次。未确认的上游消耗保留在当日预留中，不记作实际用量，也不尝试用同一 ID 重新提交给上游。该预留不影响下一业务日，不意味着供应商费用为零。运维应监控未确认记录、计量错误和平台额度耗尽；遇到用量突破预留上界时，当日云端生成停止。个人每日汇总保留至账号删除；维护任务清理超过 30 天的已结算和已释放请求，保留待确认请求；全平台按日聚合不含用户标识。
- `GET /v1/model/usage` 只按身份返回本人统计；管理端 `GET /v1/admin/model-usage` 读取平台汇总，`POST /v1/admin/model-usage/user` 查询用户，`POST /v1/admin/model-usage/set` 需管理员新鲜 MFA，按日期和修订号调整今天的额度并写审计。自设 API 和本地开发云不进入正式报表。

在 staging 先用受控账号核验计数接口与实际响应（普通、流式、图片、结构化输出）、桌面统计和管理后台汇总对账；验证限额、换日、退出、断线及紧急停用。回滚可以关闭云端模型，不应退回未计量转发。

### 站内信

- 发布前先运行数据库迁移（含 `031_inbox.sql`），再部署 Liteasy API 和管理后台，最后交付桌面端。无需新增外部服务或密钥。
- 「通知管理」保存和预览带自由标签的草稿，确认后发布。全体用户包括有效期内新注册的用户；指定通知可填写最多 100 个 Liteasy Subject ID。到期或撤回的通知不会出现在之后的用户 API 响应中。
- 「反馈处理」可查看提交者和处理反馈。桌面只查看自己的反馈和处理状态，内部备注仅后台可见。反馈每账号滚动 24 小时最多 5 条，相同请求键重试不会重复提交。删除账号时清理个人反馈、收件关系和已读状态。
- `/v1/inbox/*` 使用绑定桌面 client 的账号 token；`/v1/admin/inbox/*` 使用管理端 token，写操作需新鲜 MFA。平台管理员可在「账号与角色」分别授权 `notification_publisher` 与 `feedback_operator`。发布、撤回及反馈处理进入平台审计，正文和反馈备注不写入审计事件。
- staging 验收时用两个独立桌面账号及分权管理员验证群发、指定用户隔离、跨设备已读、撤回、反馈处理及权限拒绝。真实 PostgreSQL 测试可在专用已迁移测试库运行：`LITEASY_TEST_DATABASE_URL=... LITEASY_TEST_DATABASE_SSL_MODE=disable node --test src/inboxRepository.test.mjs`（`disable` 仅用于本地测试库）。

本服务不能使用 dev-cloud 的 SQLite 配置直接启动。先按 `.env.example` 提供 PostgreSQL、私有 S3、PDF 扫描器和 OIDC 配置，再执行：

```bash
cd products/liteasy/services/api
npm install
npm test
npm run migrate
npm run bootstrap:admin
npm run maintain:storage
npm start
```

只需要桌面本地联调时应运行 `development/dev-cloud`，不要为方便而放宽本服务的 production/staging readiness。

## 开发测试账号

API 不创建普通用户，也不保存 IdP 密码；测试账号必须先在当前环境的统一 IdP 注册，建议使用每人独立的 `qa.<姓名或工号>@liteasy.local`。普通桌面请求需要该账号的 `liteasy-desktop` token。管理员不是固定邮箱：先取得已存在用户的 IdP subject，再按下文一次性 `npm run bootstrap:admin` 流程授予平台角色，并使用 `liteasy-admin` token 与新鲜 MFA 验证。数据库账号、S3 凭据和 confidential client 都是机器凭据，不是开发测试人员账号。

PostgreSQL schema 的反例验证脚本位于 `scripts/verify-filesystem-invariants.sql`，覆盖跨作用域父节点、目录环、跨作用域文献目录、仅元数据对象引用和合法 PDF 引用事务。

当前正式业务路由：

- `POST /v1/library/tree`
- `POST /v1/library/folders/create`
- `POST /v1/library/folders/update`
- `POST /v1/library/folders/trash`
- `POST /v1/library/folders/restore`
- `POST /v1/library/folders/purge`
- `POST /v1/library/entries/metadata`
- `POST /v1/library/entries/attach-pdf`
- `POST /v1/library/entries/copy`
- `POST /v1/library/entries/purge`
- `POST /v1/library/documents/upload`
- `POST /v1/library/documents/update`
- `POST /v1/library/documents/trash`
- `POST /v1/library/documents/restore`
- `POST /v1/library/documents/authorize`
- `POST /v1/library/documents/download`
- `POST /v1/library/documents/export`
- `POST /v1/library/trash/empty`
- `POST /v1/org/storage-policy`
- `POST /v1/org/storage-policy/update`
- `POST /v1/org/list`
- `POST /v1/org/summary`
- `POST /v1/org/invitations/list`
- `POST /v1/org/create`
- `POST /v1/org/invite`
- `POST /v1/org/join`
- `POST /v1/org/leave`
- `POST /v1/org/invitations/revoke`
- `POST /v1/org/members/role`
- `POST /v1/org/members/status`
- `POST /v1/org/owner/transfer`
- `POST /v1/org/annotations/list`
- `POST /v1/org/annotations/create`
- `POST /v1/org/annotations/update`
- `POST /v1/org/annotations/delete`
- `POST /v1/internal/intuecho/organizations/access`
- `POST /v1/internal/intuecho/organizations/invitations`
- `POST /v1/internal/intuecho/organizations/memberships`
- `GET /v1/agent-artifacts`
- `POST /v1/agent-artifacts`
- `PATCH /v1/agent-artifacts/:artifactId`
- `DELETE /v1/agent-artifacts/:artifactId`
- `POST /v1/profile/get`
- `POST /v1/profile/save`
- `POST /v1/profile/clear`
- `POST /v1/personalization/settings`
- `POST /v1/personalization/settings/update`
- `POST /v1/personalization/signal`
- `POST /v1/documents/metadata-sync`
- `POST /v1/recommendations`
- `POST /v1/recommendations/feedback`
- `POST /v1/recommendation-cache/get`
- `POST /v1/recommendation-cache/put`
- `POST /v1/recommendation-cache/clear`
- `POST /v1/research/external-knowledge`
- `POST /v1/research/external-pdf`
- `GET /v1/model-policy`
- `POST /v1/model/generate`
- `POST /v1/model/generate-stream`
- `GET /v1/admin/me`
- `GET /v1/admin/governance`
- `GET /v1/admin/model-policy`
- `POST /v1/admin/model-policy/set`
- `GET /v1/admin/retrieval-sources`
- `POST /v1/admin/retrieval-sources/save`
- `POST /v1/admin/retrieval-sources/remove`
- `POST /v1/admin/quotas/get`
- `POST /v1/admin/quotas/set`
- `POST /v1/admin/organizations/status`
- `POST /v1/admin/roles/grant`
- `POST /v1/admin/roles/revoke`
- `POST /v1/admin/support-access/grant`
- `POST /v1/admin/support-access/revoke`
- `POST /v1/admin/support/documents/download`
- `POST /v1/admin/audit/list`
- `POST /v1/admin/accounts/status`

文献、组织、推荐和个性化路由只接受 `liteasy-desktop` Bearer token；管理路由只接受 `liteasy-admin` audience。平台角色由 PostgreSQL 授权而非信任 token 自报角色，高风险写操作和支持正文访问同时要求 `amr=mfa` 与五分钟内的 `auth_time`。支持授权最长 60 分钟，必须说明原因并精确绑定一个作用域中的一篇活动 PDF；平台管理员没有授权时不能读取正文。

论文推荐支持可选 `style`（`balanced`、`frontier`、`classic`、`exploratory`），默认均衡。检索、分数契约、桌面兼容性和验证边界见[论文推荐风格](../../../../docs/engineering/paper-recommendation-styles.md)。

Intuecho 的组织可见性和组织邀请使用独立内部边界。服务 token 必须是配置的 `LITEASY_IDP_INTUECHO_SERVICE_CLIENT_ID`，audience 为 `liteasy-internal`，scope 精确包含 `organization:authorize`；随后仍由本仓库实时读取组织状态、负责人、成员状态和角色。邀请者权限、目标成员冲突、事务锁、幂等结果、组织修订号和审计均由 Liteasy 决定，Intuecho 不能通过结构化消息字段自行授予组织权限。

组织列表与详情增量返回 `allowedActions`、`denialReasons`、`policyRevision`、`authorizationRevision`、`policyExceptions` 和 `actionConstraints.inviteRoles`。这些字段解释当前组织级权限；对象所有权、内容修订、接收目标和每次实际请求仍由对应权威服务裁决。`policyRevision` 对应存储策略修订，缺策略记录时为 `null` 并沿用既有保守默认；`authorizationRevision` 对应组织修订，二者都不是授权令牌或跨服务原子提交凭证。

`export_original` 保留 owner 在禁用导出策略下的例外，并通过 `policyExceptions: ["owner_export"]` 明示。`edit_own` 要求对象上下文；新增 `share_excerpt`、`publish_public` 和 `run_external_model` 因外发政策待定保持关闭，不能从阅读权限、组织角色或个人模型密钥推导授权。邀请约束中 owner 可邀请 admin/member，admin 仅可邀请 member。机器身份的 memberships 响应只含当前可访问组织的 ID、名称、当前角色和上述快照，不含负责人主体、成员数量或成员名单。

接受邀请时，在锁定邀请和组织的事务内再次判断邀请者当前角色；离组、停用或降级后不再具有该角色邀请资格的邀请返回 `organization_invitation_inviter_forbidden`（403）。已转移职责的原 owner 如仍为 admin，可继续履行其创建的 member 邀请，不能继续授予 admin。该检查与目标主体、有效期、撤回状态和修订校验共同执行，不改变邀请投递渠道。

写操作要求幂等键和预期修订号或等价的受控授权标识，业务写入、幂等结果和审计事件位于同一数据库事务。审计表由数据库触发器禁止更新和删除。PDF 先流式写入私有暂存对象，服务端计算 SHA-256、大小和文件头，再从 S3 暂存对象流式发送给 `LITEASY_PDF_SCANNER_URL`；扫描请求使用部署 Bearer secret，并携带内容长度和 SHA-256。扫描响应必须是最多 16 KiB 的严格 JSON：`clean`、`contentHash`、`scanner`、`version` 四个字段缺一不可，且返回哈希必须与暂存哈希一致。只有 `clean: true` 才会进入数据库 prepare；拒绝返回稳定 422，超时、不可用、非法响应或哈希不一致返回稳定 503，且请求产生的暂存对象会被删除。

扫描时间、引擎、版本和哈希同时持久化到对象与发布工作流。S3 发布和数据库完成都会再次要求有效扫描证明；恢复任务会先补扫并持久化证明，再发布对象。迁移不会为历史对象伪造扫描结果：未验证旧对象不可列出、复制或下载，并阻止服务 readiness。部署升级时反复运行 `npm run maintain:storage`，它每次最多流式补扫 100 个旧对象；输出中的 `pdfSecurity.remaining` 必须为 `0`，之后服务才可启动。

上传和元数据 PDF 附件进入数据库 prepare 后，提交响应丢失不能视为事务已回滚。请求仍返回失败，但暂存字节保留给现有发布工作流恢复，不立即删除；启动恢复完成前不会把待完成文档开放下载。确实已回滚的 prepare 也可能留下暂存对象，由 `maintain:storage` 在默认 24 小时保留窗口后核对工作流和对象引用，再删除无引用暂存。维护未运行或删除失败时，保留时间可能更长。

账号启用、禁用和删除只通过 `POST /v1/admin/accounts/status` 执行。路由要求 `liteasy-admin` token、数据库中的 `platform_admin`、五分钟内的新鲜 MFA、8–1000 字符的原因和稳定幂等键；当前管理员不能禁用或删除自己。删除流程具有 PostgreSQL 持久阶段账本：先要求 IdP 禁用账号并明确确认 `liteasy-desktop`、`liteasy-mobile`、`intuecho-web`、`liteasy-admin` 四个 audience 的活动会话全部吊销，再清理 Liteasy 个人收藏/正文引用、画像、推荐、成员关系、邀请和本人团队批注，然后调用 Intuecho 清理私人状态并去身份化公开作者，最后才要求 IdP 删除主体。账号仍是未转移组织的负责人时，流程在禁用前以冲突拒绝。

配额读取通过 `POST /v1/admin/quotas/get` 执行，设置通过 `POST /v1/admin/quotas/set` 执行。设置要求新鲜 MFA、原因、幂等键和 `expectedRevision`，与更新者、已用字节和追加写审计事件在同一 PostgreSQL 事务中返回。组织目标必须是真实 active 组织，已删除的用户不能重新配置配额。

桌面模型策略通过 `GET /v1/model-policy` 读取，只返回 Liteasy 代理端点、通用云端标识、策略版本和同步时间，不返回上游地址、实际部署模型或凭据。`POST /v1/model/generate` 与流式路由先校验 `liteasy-desktop` Bearer token，再校验严格字段、240,000 字符输入上限、结构化输出和当前策略；实际模型由平台生效配置决定，客户端请求其他模型或 provider 会被拒绝。计量上游使用 OpenAI Responses 协议，流式输出转换为桌面消费的 NDJSON。上游错误正文既不回传也不记录，不记录 prompt 或文献正文；计数失败不发送生成请求，用量无法确认则保留已提交请求的额度预留，不退回无计量转发。

外部文献检索通过 `POST /v1/research/external-knowledge` 执行，只接受 `liteasy-desktop` Bearer token。管理员只能启用固定协议的 `crossref`、`openalex` 和 `semantic_scholar` connector；每类 connector 的官方 HTTPS API 地址由服务端白名单固定，不提供任意 JSON 抓取器。Crossref/OpenAlex 使用 `LITEASY_RETRIEVAL_CONTACT_EMAIL`，Semantic Scholar 支持后台管理的可选 API Key；请求超时和 PDF 大小上限分别由 `LITEASY_RETRIEVAL_TIMEOUT_MS`、`LITEASY_RETRIEVAL_MAX_PDF_BYTES` 限制。

检索结果按 `subject_id + 请求指纹` 缓存一小时，来源 revision 或固定端点变化会自然失效，不能跨用户命中。每个 subject 最多保留 100 个结果集；命中会更新淘汰访问时间但不延长 TTL，写入超额时在 subject 级事务锁内删除最久未访问项，不会挤占其他用户容量。含 PDF 候选时服务端签发绑定当前 subject 和 source 的 15 分钟 `fullTextGrantId`；缓存命中也会重新签发，不缓存授权。`POST /v1/research/external-pdf` 只接受 grant 和 source ID，不接受客户端 URL。下载器逐跳要求 HTTPS，重新解析并固定公网 DNS，拒绝 loopback、私有、链路本地和保留地址，限制重定向、超时和字节数，并同时校验 MIME、`%PDF-` 文件头和 SHA-256，从而不形成通用 URL 抓取器。

管理员模型策略及检索源写入要求 `liteasy-admin`、数据库 `platform_admin`、新鲜 MFA、原因、幂等键和乐观修订号，并与审计事件处于同一事务。模型代理端点不得直接指向已知上游模型 API；检索源只接受不含查询参数、片段或凭据的公开 HTTPS 元数据，并拒绝 loopback、私有、链路本地及保留地址。模型代理策略和检索源元数据接口拒绝密钥字段。上游密钥通过专用后台接口写入加密存储。

IdP 管理边界使用独立 confidential client，通过 `LITEASY_IDP_TOKEN_URL` 的 client credentials 获取仅含 `accounts:write sessions:revoke` 的管理 token，再调用 `LITEASY_IDP_MANAGEMENT_URL/v1/accounts/:subjectId/status`。该管理 client 必须不同于桌面 public client 和 token introspection client。IdP 响应必须返回匹配的 `subjectId`、`status`、`updatedAt`、`allSessionsRevoked: true` 及精确的四个 `revokedAudiences`；少报或多报 audience 都失败关闭。Intuecho 管理地址由 `LITEASY_INTUECHO_ADMIN_API_URL` 配置，Liteasy 只向该内部 HTTPS 边界转交当前已验证的管理员 Bearer token，不共享数据库会话或服务凭据。

删除中途失败时账号保持禁用，操作和删除任务保留最后完成阶段；管理员看到稳定的 `account_lifecycle_pending_retry`，必须使用原幂等键重试。组织负责人冲突、当前管理员自删和身份吊销未确认等禁用前错误保留各自稳定错误码。个人 PDF 引用被删除后，字节仍由既有对象引用垃圾回收处理；存在其他用户或组织引用时不得删除共享对象。安全审计、已撤销平台角色/支持授权以及删除 tombstone 按经批准的保留策略保存，不作为可恢复业务账号使用。

生产首个管理员只通过一次性命令建立，命令接收 IdP 中已经存在的 subject，不创建或保存密码：

```bash
LITEASY_BOOTSTRAP_ADMIN_SUBJECT='idp-subject' \
LITEASY_BOOTSTRAP_REASON='Initial production administrator approved by change record ...' \
LITEASY_BOOTSTRAP_CONFIRM='bootstrap-first-platform-admin' \
npm run bootstrap:admin
```

命令在事务内锁定引导过程；已有未撤销管理员时拒绝再次引导。角色先进入 `pending_activation`，该 subject 首次使用 `liteasy-admin` token 和新鲜 MFA 访问 `/v1/admin/me` 后才激活。密码首次修改策略仍必须由真实 IdP 强制执行，本服务不会假装能够验证 IdP 密码状态。

`npm run maintain:storage` 先分批补齐历史 PDF 安全扫描证明，再原子清理过期回收站、推荐候选、推荐缓存、外部检索缓存、PDF grants 和幂等记录，最后把无引用对象标为 `deleting`，删除 S3 字节后才删除数据库对象记录。过期记录按有界批次和 `SKIP LOCKED` 清理；扫描拒绝、扫描不可用、仍有待补扫对象或对象删除失败时命令以失败退出，部署方必须重试或人工处置并告警。

## 尚未完成

- 统一 IdP 的实际部署、正式 MFA 设备、首次改密策略，以及独立管理前端与 Liteasy/Intuecho 的 staging CORS 联调。
- Windows Credential Manager 上的桌面 OAuth 2.1 Authorization Code + PKCE 实机登录、恢复、轮换和撤销证据；开发账号的 opaque session 仍不能冒充正式 OIDC access token。
- 真实 IdP management API、staging 三 audience 全会话吊销、失败重试和最终删除证据；仓库内适配器及本机 PostgreSQL 测试不能替代这些证据。
- 固定检索连接器已有仓库实现，但 staging 的真实 Crossref/OpenAlex/Semantic Scholar 连通、上游限流/故障演练和可选 Semantic Scholar secret 轮换尚无证据；后台密钥轮换和审计仍需目标环境验收。
- PDF 扫描协议和失败关闭已有仓库实现，但 staging 尚未连接真实扫描引擎，也没有病毒库/规则更新、恶意样本拒绝、超时、部署网络、secret 轮换和告警证据。
- 在 staging 使用部署所有的 Crossref 联系邮箱完成真实外部连通、限流和故障演练。
- 正式审计独立归档目标和维护任务的部署调度、监控与告警。
- Intuecho 独立 PostgreSQL 目标环境部署、备份与恢复证据。
- 目标环境的 PITR、跨故障域复制、KMS、恢复演练和经批准 SLA。

这些项目完成并取得发布证据前，本包不得描述为生产就绪。

完成身份删除时，现有 `account_deletion_jobs.result` 保存已校验的 `identityDeletionReceipt`（主体、状态、四个受众、吊销确认和时间，不含 token 或凭据）。阶段恢复和完成重放均检查该回执；旧记录仅有时间戳或缺少移动端受众时，调用现有幂等身份适配器重新核实，失败以 `account_lifecycle_pending_retry` 返回，不能据时间戳声明全部会话已吊销。此兼容核实不重做业务数据清理，也不改变公开正文留存政策。

### 统一云端额度与管理端统计

云端对话和可视化共享平台及账号的北京时间每日 Token 额度。可视化的用户授权默认为开启，显式管理员覆盖和用户偏好继续生效。结构化路由的供应商需要支持 Responses API 和同源的 `/responses/input_tokens`。生成前先核对输入上界，并限制输出。供应商用量未知时预留继续保留，由后台核对。可视化专用旧账本仅用于历史审计。

迁移 040 首次执行时可通过 `LITEASY_MODEL_STATISTICS_START` 指定已核实的统计起点，格式为带时区的 ISO 时间，例如 `2026-12-05T08:49:00Z`。省略时从数据库已有最早的平台用量日期开始，无平台记录时从迁移时间开始。指定起点前应核对当天汇总已从该时刻起计算，迁移沿用现存汇总且不会清零。账号日汇总长期保留，原始已完成请求保留 30 天，待确认请求不按 30 天清理。账号删除仍清除个人汇总及快照记录并匿名化请求。

管理端用户数和用户明细使用身份服务的有效账号快照。同步分批读取账号，前后核对源账号数量，遇到部分结果或失败继续显示上次成功快照。可使用仅连接本机 `_test` 数据库的 `scripts/verify-usage-statistics-performance.mjs` 重跑统计查询的合成数据性能检查。
