# Liteasy 阿里云香港预发布运维手册

本文用于维护已运行的 staging，包括按服务更新镜像、数据库迁移、验收和回滚。以 ECS 的实际编排和服务配置为准。仓库里的 Compose、Keycloak realm 和环境变量文件供核对和重建环境使用。

## 1. 当前环境

| 入口 | 用途 |
| --- | --- |
| [官网](https://staging.liteasyclaw.com/) | 产品介绍、安装包入口和产品视频 |
| [Intuecho](https://community.staging.liteasyclaw.com/) | 论坛 Web 及同域 API |
| [管理端](https://admin.staging.liteasyclaw.com/) | 管理前端，业务请求由 Liteasy API 和 Intuecho API 处理 |
| [Liteasy API](https://api.staging.liteasyclaw.com/readyz) | 桌面及管理端业务 API |
| [Keycloak discovery](https://auth.staging.liteasyclaw.com/realms/liteasy/.well-known/openid-configuration) | `liteasy` realm。管理页面仅对内部来源和配置的运维 CIDR 开放 |
| `identity.staging.liteasyclaw.com` | 产品服务调用的身份管理 API，Caddy 对外网请求返回 404 |

已记录的 ECS Compose 项目是 `liteasy-staging`，编排文件为 `/opt/liteasy/deploy/compose.yaml`，主环境文件为 `/etc/liteasy/staging/config.env`。Caddy 是公网入口，Compose 发布 TCP 80、TCP 443 和 UDP 443。Liteasy、Intuecho 和 Keycloak 使用各自的 RDS PostgreSQL 数据库及凭据。两个业务 API 分别配置运行账号和迁移账号，数据库 TLS 使用 `verify-full`。 [Compose 模板](compose.yaml) · [主环境模板](config.env.example) · [网关路由](Caddyfile)

2026-12-05 公网只读复核中，官网、管理端和 Keycloak discovery 均返回 HTTP 200，Liteasy 和 Intuecho 的 `/readyz` 均返回 `ready`，官网 MP4 的 Range 请求返回 HTTP 206。登录与 MFA、默认通知、PDF 上传下载、供应商结算、邮件投递及安装包下载仍需按发布范围分别验收。

## 2. 在 ECS 核对实际部署

在 ECS 上先确认正在运行的 Compose 项目和编排文件。下文命令使用同一个 `dc` 函数。

```bash
sudo docker compose ls
COMPOSE_PROJECT=liteasy-staging
COMPOSE_FILE=/opt/liteasy/deploy/compose.yaml
CONFIG_ENV=/etc/liteasy/staging/config.env
dc() {
  sudo docker compose -p "$COMPOSE_PROJECT" --env-file "$CONFIG_ENV" -f "$COMPOSE_FILE" "$@"
}

dc ps
dc config --quiet
dc config --images
dc images
```

`dc config --images` 展示配置中的镜像，`dc images` 展示已创建容器使用的镜像。变更前记录两者。核对涉及本次发布的绑定挂载，特别是相对于 Compose 文件解析的 Keycloak realm 路径。核查时只输出所需字段，避免展开含密钥的完整环境。

运行环境文件以 `*_ENV_FILE` 和 `RDS_CA_CERT_FILE` 的实配值为准。按差异合并模板，保留已有 RDS、OSS、扫描服务和 Keycloak 凭据。构建机可用 `node deployment/staging/verify-config.mjs /path/to/config.env` 检查待发布的全 digest 配置。此前为视频派生的 ECS 本机网关使用临时标签，若仍在运行，校验器会报告 `staging_config_unpinned_image`。把该镜像的实际引用记录在回滚清单中。 [Liteasy API 模板](templates/liteasy-api.env.example) · [Intuecho API 模板](templates/intuecho-api.env.example) · [Keycloak 模板](templates/keycloak.env.example)

## 3. 从评审提交构建

在 CI 或构建机检出发布记录指定的 Git SHA，确认工作区干净，并运行涉及模块的测试和构建。Gateway 同时打包管理端、论坛 Web、官网和 Caddyfile。单独更新管理端时，也要核对打入网关的官网和论坛版本。

| 变更 | 镜像 | Dockerfile | 上下文 |
| --- | --- | --- | --- |
| 管理端、论坛 Web、官网或 Caddyfile | `staging-gateway` | `deployment/staging/gateway.Dockerfile` | 仓库根目录 |
| Liteasy API 或其迁移 | `liteasy-api` | `products/liteasy/services/api/Dockerfile` | `products/liteasy` |
| Intuecho API 或其迁移 | `intuecho-api` | `products/intuecho/services/api/Dockerfile` | `products/intuecho` |
| 身份管理适配器 | `identity-management` | `platform/identity-service/Dockerfile` | `platform/identity-service` |

在仓库根目录执行需要的构建命令。下例使用本地标签和 `linux/amd64`，构建前核对目标主机架构。构建 Gateway 前，将 `CADDY_BASE` 设为已评审的 Caddy 基础镜像完整 digest 引用。

```bash
git status --short
git rev-parse HEAD
TAG="$(git rev-parse --short=12 HEAD)"

docker build --platform linux/amd64 -f products/liteasy/services/api/Dockerfile \
  -t "liteasy-local/liteasy-api:$TAG" products/liteasy
docker build --platform linux/amd64 -f products/intuecho/services/api/Dockerfile \
  -t "liteasy-local/intuecho-api:$TAG" products/intuecho
docker build --platform linux/amd64 -f platform/identity-service/Dockerfile \
  -t "liteasy-local/identity-management:$TAG" platform/identity-service
docker build --platform linux/amd64 -f deployment/staging/gateway.Dockerfile \
  --build-arg "CADDY_IMAGE=${CADDY_BASE:?set the reviewed Caddy image}" \
  --build-arg VITE_INTUECHO_API_URL=https://community.staging.liteasyclaw.com \
  --build-arg VITE_LITEASY_CLOUD_URL=https://api.staging.liteasyclaw.com \
  --build-arg VITE_LITEASY_IDENTITY_URL=https://auth.staging.liteasyclaw.com/realms/liteasy \
  -t "liteasy-local/staging-gateway:$TAG" .
```

发布时登录指定 ACR，仅为此次交付的镜像打上仓库标签并推送。逐个记录构建来源、完整 Git SHA、平台、参数及 ACR 返回的 digest。ECS 的发布配置使用 `仓库@sha256:摘要`。本机镜像的 `.Id` 和 ACR 仓库 digest 是不同字段。Liteasy API 镜像还供 `liteasy-migrate`、`liteasy-maintenance` 使用，Intuecho API 镜像也供 `intuecho-migrate` 使用。

## 4. 备份、迁移和按服务更新

1. 保存 ECS 当前 Compose、`config.env`、本次改动的服务环境文件和镜像引用。配置备份仅授权运维读取。确认上一版本的镜像仍可拉取，或把 ECS 本机派生镜像保留到回滚窗口结束。
2. 有数据库变更时，在迁移前为受影响的数据库建立可恢复备份，记录备份标识、恢复点、迁移清单及镜像 digest。涉及文献对象时同时记录对应的 OSS 对象清单或版本。 [存储备份与恢复手册](../../docs/operations/Liteasy-存储备份与恢复运行手册.md)
3. 使用只读连接，分别在相关目标库执行 `SELECT name, checksum_sha256 FROM schema_migrations ORDER BY name;`。与候选镜像里全部迁移文件名和 SHA-256 逐项比较。Liteasy 镜像的迁移目录为 `/app/migrations`，Intuecho 为 `/app/services/api/migrations`。存在校验和差异或镜像未知的已应用迁移时，先核对镜像与发布范围。迁移编号可能不连续，库中存在 `038` 时仍要独立检查 `037`。
4. 替换本次涉及的镜像引用，执行 `dc config --quiet` 并拉取相应服务镜像。评估现运行版本与新 schema 能否共存，必要时安排维护窗口及写入暂停。用对应 migrator 执行实际缺失的迁移，保存首次输出，再复跑确认 `{"applied":[]}`。

```bash
# 只运行本次发布涉及的任务。
dc --profile migration run --rm --no-deps liteasy-migrate
dc --profile migration run --rm --no-deps intuecho-migrate
```

迁移任务中途报错时，重新读取 `schema_migrations`。两个迁移器都逐文件提交事务，前面成功的迁移可能已经生效。先核对实际状态再决定重试或回滚。

### 4.1 统一云端额度迁移 040

统一云端额度的发布记录与线上基线独立。staging 的交接记录显示，北京时间 2026-12-05 16:49 已清零平台及用户的已确认用量，旧待确认请求及其预留继续保留。首次执行 `040_unified_model_usage.sql` 前，先核对目标库的清零起点、当天汇总和待确认账目。核对一致后，用下列命令执行该批次的 Liteasy 迁移。

```bash
dc --profile migration run --rm --no-deps \
  -e LITEASY_MODEL_STATISTICS_START=2026-12-05T08:49:00Z liteasy-migrate
```

迁移回填累计汇总并记录统计起点，保留清零后产生的用量和仍待确认的预留。禁止重复清零。如果 `040` 已应用，查询 `cloud_model_statistics.started_at` 核对，因为复跑迁移不会改写这个值。用测试账号分别产生云端对话和可视化用量，核对两者进入同一北京时间日额度、管理员授权覆盖生效、待确认预留单独展示。结构化路由需支持同源 `/responses/input_tokens`，图片路由验收覆盖有及没有供应商用量回传的两种成功响应。 [Liteasy API 统计说明](../../products/liteasy/services/api/README.md)

### 4.2 启动与验收

按依赖顺序逐个更新涉及的后台服务，通常先身份管理、再 Liteasy API、再 Intuecho API。每一步确认容器健康和相关入口后继续。单服务更新使用 `dc up -d --no-deps <服务名>`，从 `dc config --services` 核对服务名。这个用法适用于依赖已健康的现有部署。

Gateway 最后更新。若本次包含 Gateway，在拉取候选镜像后执行以下检查并替换容器。

```bash
dc run --rm --no-deps --entrypoint caddy gateway validate --config /etc/caddy/Caddyfile
dc up -d --no-deps gateway
dc ps
dc logs --tail 80 gateway
curl -fsS https://api.staging.liteasyclaw.com/readyz
curl -fsS https://community.staging.liteasyclaw.com/readyz
```

逐项记录本次实际替换的镜像、迁移输出、健康检查及业务操作结果。

## 5. Keycloak 与管理端

- 已有的 `liteasy` realm 不会被容器启动时的 `--import-realm` 覆盖。默认通知依赖 `REGISTER` 和 `VERIFY_EMAIL` 用户事件，模板保留 7 天。`liteasy-keycloak-admin` 服务账号需要 `realm-management` 下的 `view-events` 和 `view-realm`。此前事件读取出现过 403。确认实际 realm 设置与事件读取后，用测试账号验证邮件验证、通知预览、发布、首次补发和重复投递控制。 [realm 模板](keycloak/liteasy-staging-realm.json)
- 验证邮件使用仓库自定义主题 `liteasy-zh`，中文主题和 realm 设置位于 `keycloak/themes/liteasy-zh/` 与 realm JSON。Compose 将主题只读挂载进 Keycloak 容器。发布时先将这些文件同步到 ECS 的 `/opt/liteasy/deploy/`，再执行 `dc up -d --force-recreate keycloak`。现有 realm 不会被 realm 导入覆盖，因此还需在 Keycloak 管理控制台选择 `liteasy` realm，进入 `Realm settings → Themes`，将 `Email theme` 设为 `liteasy-zh` 并保存。使用测试账号触发验证邮件，确认中文标题、纯文本和 HTML 正文、注册链接及有效期均正确。主题只覆盖邮箱验证邮件的标题和正文，其他邮件仍继承 Keycloak 主题。 [主题属性](keycloak/themes/liteasy-zh/email/messages/messages_en.properties)
- MFA 新鲜度由 Liteasy 和 Intuecho API 判断，OIDC 令牌有效期与 SSO 空闲超时由 Keycloak 管理。仓库的 `liteasy-admin-public` 客户端令牌和 realm SSO 空闲超时仍为 1800 秒，管理前端关闭自动续期。候选 API 把 MFA 窗口改为 3600 秒。交付完整的一小时窗口时，在现有 realm 的 `Clients → liteasy-admin-public → Advanced → Access Token Lifespan` 同步该客户端的设置。重新认证后核对实际令牌和 SSO 会话表现，分别验证持续操作和空闲 30 分钟后的管理写入，以及超过一小时后的重新认证。 [管理端 OIDC 客户端](../../products/liteasy/apps/admin/src/auth.ts)
- 当前环境已有产品平台管理员时从管理端治理。首次引导使用 `npm run bootstrap:admin`，目标是已经在 IdP 建立的 subject。验证管理写入使用 `liteasy-admin` audience、所需平台角色和新鲜 MFA。 [API 管理员引导](../../products/liteasy/services/api/README.md)

## 6. 官网、联系表单和安装包

- 12 月 5 日的部署记录显示，旧站增加产品视频后继续使用原安装包申请流程。视频位于 ECS 的 `/srv/liteasy/marketing-videos/liteasy-intro-v1.mp4`，Gateway 以只读方式挂载目录，Caddy 提供 `/videos/liteasy-intro-v1.mp4`。用 `dc exec -T gateway test -r /srv/marketing-media/videos/liteasy-intro-v1.mp4` 检查容器内文件，再从外网核对 Range 返回 206、`Content-Range` 和 `video/mp4`，并在浏览器检查播放与拖动。
- 新版官网的联系申请独立于下载入口。启用申请时核对并补跑 `037_marketing_contact_applications.sql`，更新 Liteasy API 与 Gateway，配置 `LITEASY_CONTACT_*`，再用测试申请验证入库、实际 SMTP 送达和失败重试。候选网关把旧站的 `/api/waitlist` 和新版的 `/api/contact-applications` 都交给 Liteasy API。 [营销站配置](../../products/marketing/README.md)
- 桌面安装包从指定提交单独构建。Windows x64 验证 NSIS 安装、启动和 Authenticode 签名。macOS arm64 验证安装、签名、公证和 Gatekeeper。用独立发布对象存储保存安装制品。验证两个稳定 HTTPS 下载地址后填入官网配置 `products/marketing/release-media.json`，再从公开入口下载、核对 SHA-256，并验证安装版能登录目标环境。 [桌面 CI 指南](../../docs/engineering/desktop-ci.md)

## 7. 定时维护与回滚

仓库包含 `liteasy-staging-maintenance.timer`，计划为北京时间 03:20，最多随机延迟 15 分钟，错过时补跑。先核对 ECS 实际安装的脚本、Compose 路径和项目名。仓库的脚本目前仍指向 `/opt/liteasy/repository/deployment/staging/`，与上述 ECS 部署记录的路径不同。安装前需让维护任务使用当前部署的 Compose 和项目名。 [维护脚本](scripts/run-maintenance.sh) · [systemd 定时器](systemd/liteasy-staging-maintenance.timer)

```bash
sudo systemctl cat liteasy-staging-maintenance.service liteasy-staging-maintenance.timer
sudo systemctl list-timers --all liteasy-staging-maintenance.timer
sudo journalctl -u liteasy-staging-maintenance.service --since "2 days ago" --no-pager
```

记录最近任务结果和下一次执行时间，确认维护失败告警能到达值班联系人。手工维护会更新数据库和对象状态，按运维变更执行。

### 7.1 没有新迁移时的应用回滚

从上一发布记录恢复受影响服务的镜像引用和相应配置。若回退到 ECS 本机派生镜像，先确认该引用仍在。运行 `dc config --quiet`，按实际镜像来源拉取，再用 `dc up -d --no-deps` 及目标服务名重建，然后复查容器、入口和业务状态。保留 Caddy 证书卷。纯 Gateway 更新和回退无需恢复数据库。

### 7.2 已应用新迁移时的回滚

Liteasy 和 Intuecho 会在启动时检查迁移文件名与校验和。旧镜像遇到未知的已应用迁移会拒绝启动，应优先发布兼容当前 schema 的前向修复。确需恢复时，暂停相关写入，用迁移前备份或 PITR 恢复到隔离实例，核对迁移清单、权限、对象版本和跨服务账号状态后，再按变更计划切换。保留原实例与变更证据，禁止删除 `schema_migrations` 记录或改写已应用的 SQL。

## 8. 存储与 PDF

### 8.1 创建私有 OSS Bucket

staging 已有文献 Bucket。2026-12-05 核查记录中的 Bucket 为 `liteasy`，位于 `cn-hongkong`，Endpoint 为 `https://oss-cn-hongkong.aliyuncs.com`。使用虚拟主机地址、`documents` 前缀、私有访问、阻止公共访问、默认 AES256 加密和版本控制。核查时非当前版本 7 天清理规则覆盖整个 Bucket，恢复能力以实际规则及演练结果为准。重建环境时使用其专用私有 Bucket。 [Liteasy API 环境模板](templates/liteasy-api.env.example)

`verify:staging-s3` 是写入型探针，当前要求 Bucket 名包含 `staging`，且未向 S3 客户端传入 `aliyun-oss` provider。已有 Bucket 已做只读配置核查。业务写入验收使用有配额的测试账号和合成 PDF，覆盖上传、扫描、私有 OSS 保存及下载，对比上传前后的 SHA-256，并确认跨账号拒绝和组织权限。 [探针实现](../../products/liteasy/services/api/scripts/verify-staging-s3-compatibility.mjs)
