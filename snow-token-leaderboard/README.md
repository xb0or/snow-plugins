# Snow Token 排行榜

把 Snow App 的本地 Token 用量变成可比的公开排行榜：客户端脚本读取「用量统计」的全量历史，按日期与模型聚合后上报；顶栏中部常驻显示当前名次与距上一名差值；服务端提供公开排行榜、全站总览与每日趋势。

线上地址：<https://snow-token-leaderboard.fly.dev>

```mermaid
flowchart LR
    A[本机 usage_records] -->|分页读取 + 聚合| B[客户端脚本]
    B -->|POST /api/v1/usage/report| C[Fly.io Go 服务]
    C --> D[(/data SQLite)]
    D --> E[排名 / 全站聚合]
    E -->|响应| B
    B --> F[顶栏居中胶囊]
    E -->|GET /api/v1/*| G[排行榜网页]
```

## 功能

- 顶栏胶囊：`#5 · 距上名 12.4M`、第一名 `#1 · 领先 8.2M`、单人 `#1`、未配置 `未配置`；窄窗口只显示 `#5`；悬停显示昵称、区间、本人用量、上一名与同步时间；点击打开菜单与设置。
- 只装一个脚本：读取用量、上报、顶栏展示、设置浮层全部在 `snow-token-leaderboard.user.js` 内，不需要面板插件。
- 账号与设备：首次启动必须选择「新建账号」或「绑定已有账号」；账号 ID 与设备 ID 由服务端固定，不支持修改。多台电脑用同一账号密钥绑定后，按设备分行存储、按账号汇总排名。
- 服务端：按 `(日期, 模型)` 幂等 UPSERT，任意区间现算；公开排行榜（四种排序、搜索、分页、`?me=` 高亮）、5 列全站 KPI、每日堆叠趋势。
- 固定服务端：域名编译在脚本内（`https://snow-token-leaderboard.fly.dev`），设置里只读展示，不允许修改。
- 恢复全站模型统计与单用户模型历史：`/api/v1/stats/models` 与 `/api/v1/users/{clientId}/models` 按区间返回模型排行，最多 200 个并带 `truncated`。
- 一键演示：`--seed` 生成 15 个模拟用户与 30 天多模型数据。

## 快速开始

### 安装脚本

1. 构建：

```powershell
cd plugin
npm install
npm run build
```

2. Snow App 侧边栏底部「插件」→「插件列表」→「脚本插件」→「导入文件」，选择 `plugin\snow-token-leaderboard.user.js`。
3. 启用后顶栏中部出现胶囊，约 15 秒后自动生成身份并上报；点胶囊把昵称改成自己的名字。

默认配置：

| 配置项 | 默认值 |
| --- | --- |
| 昵称 | `未命名用户` |
| 服务端地址 | `https://snow-token-leaderboard.fly.dev`（固定，只读） |
| 展示口径 | 近 7 天 |
| 自动同步 | 开启，10 分钟 |
| 身份 | 首次启用自动生成 clientId 与 clientSecret |

替换脚本文件后需重启 Snow App，或在脚本插件列表禁用再启用一次。

### 服务端

已部署在 Fly.io（新加坡，单机 + 1 GB 持久卷）：

- 页面：<https://snow-token-leaderboard.fly.dev>
- 健康检查：<https://snow-token-leaderboard.fly.dev/api/v1/health>

重新部署：

```powershell
cd server
flyctl deploy --remote-only --config fly.toml
```

首次创建资源：

```powershell
flyctl apps create snow-token-leaderboard
flyctl volumes create data --region sin --size 1 --app snow-token-leaderboard
flyctl deploy --remote-only --app snow-token-leaderboard --config fly.toml
```

写入演示数据：

```powershell
flyctl ssh console --app snow-token-leaderboard -C "sh -c 'timeout 8 /usr/local/bin/server --seed --addr 127.0.0.1:18089'"
```

本地运行：

```powershell
cd server
$env:Path="C:\Tools\go1.27.4\go\bin;$env:Path"
go build -o snow-leaderboard.exe ./cmd/server
./snow-leaderboard.exe --seed
```

Docker：

```bash
cd server
docker compose up -d --build
```

## 数据口径

| 字段 | 含义 |
| --- | --- |
| `totalTokens` | `input_tokens + output_tokens`（宿主口径，input 已含缓存读取） |
| `inputTokens` | 未缓存输入（已扣缓存读取） |
| `cacheReadTokens` | 缓存读取（`min(cacheRead, input)`） |
| `cacheWriteTokens` | 缓存写入（独立列，不并入 total） |
| `outputTokens` | 输出 |
| `requests` / `errors` | 请求数 / 状态为 `error` 的记录数 |

### 同步策略

- 一次 `usage` 元数据调用同时取宿主的 `daily` 与 `models` 聚合（SQL 完成分组），不再逐条分页读取 `records`；上报行数等于有记录的天数，通常 30~365 行。
- 原方案需要按 500 条/页遍历全部明细（数万到数十万条，页间 30ms），首次同步数十秒；新方案单次聚合调用即可完成，通常低于 1 秒。
- 主力模型采用全量历史口径：`models` 汇总中总 Tokens 最大的模型写入每日记录，因此今日/7 天/30 天/全部显示同一主力模型。

### 模型名归一化

- 排行榜「主力模型」与模型历史统计会去掉渠道前缀（最后一个 `/` 之前的部分）、`:tag`/`@rev` 后缀，并把大小写、`.`、`_`、`-` 归一后合并；例如 `group/deepseek-v4-1-flash`、`deepseek-v4.1-flash`、`zai-org/GLM-5.3` 会分别归入同一模型。
- 展示名取该组内总 Tokens 最大的原始写法；同一模型的不同渠道写法不会再拆成多条。
- 模型历史接口仍返回原始 `modelName`，网页在渲染前合并；主力模型由服务端按归一化 key 计算。

全站「输入 Tokens（含缓存写入）」= 未缓存输入 + 缓存读取 + 缓存写入；缓存命中率 = 缓存读取 / 输入总量；每日趋势堆叠为未缓存输入、缓存读取、输出，三者之和等于总 Tokens。

## 目录

```
snow-token-leaderboard/
  plugin/            Snow App 客户端脚本（TypeScript + esbuild）
  server/            Go 服务端 + React 前端（embed 进单二进制）
  server/fly.toml    Fly.io 部署配置
  docs/CONTRACT.md   数据模型、API、存储与事件契约
  docs/TECH_PLAN.md  调研结论与方案取舍
  scripts/verify.ps1 端到端接口断言
  API_SPEC.md        对外 API 文档
```

## 开发与验证

```powershell
cd server
$env:Path="C:\Tools\go1.27.4\go\bin;$env:Path"
$env:GOPROXY="https://goproxy.cn,direct"
go vet ./...
go test ./...

cd web
npm install
npm run build
npm run typecheck

cd ..\..\plugin
npm install
npm run typecheck
npm run build
npm run test
```

本地服务端起在 18080 后运行端到端断言：

```powershell
cd server
$env:DB_PATH="$env:TEMP\snow-leaderboard-verify.db"
Start-Process -FilePath ".\snow-leaderboard.exe" -ArgumentList "--seed","--addr","127.0.0.1:18080"
..\scripts\verify.ps1 -BaseUrl "http://127.0.0.1:18080"
```

线上环境变量（`server/fly.toml` 已配置）：`PORT=8080`、`DB_PATH=/data/leaderboard.db`、`PUBLIC_URL`、`ALLOWED_ORIGINS`、`TZ=Asia/Shanghai`。

## 隐私与安全

- 上报体只含 `clientId`、`clientSecret`、`deviceId`、`displayName`、`range` 与按日期和模型汇总的数值行；`deviceId` 为随机 UUID，不含硬件指纹。模型名仅用于主力模型展示。
- 服务端保存 `clientSecret` 的 SHA-256 域分离哈希，不保存明文。
- 昵称按纯文本存储与渲染，前端不使用 `innerHTML` 渲染用户内容。
- 上报按 IP 与 clientId 双限流；请求体上限 8 MiB；数值与日期严格校验。
- Fly 部署令牌只在本机 flyctl 中使用，不写入脚本或仓库；脚本内的 `clientSecret` 是每客户端自动生成的鉴权密钥。

### 每小时趋势

- 插件每次同步读取最近 48 小时 `usage.records`，按本地小时聚合后随首批上报 `hourly`；服务端按设备覆盖保存，保留 7 天。
- 排行榜接口为每位用户返回近 24 小时 `hourly`（24 个整数，多设备求和），网页在用户行、移动卡片和领奖台显示每小时趋势柱状图，悬停单柱显示该小时 Tokens。

### 估算价格（网页端）

- 仅网页端计算，不改插件与服务端接口：前端按当前区间拉取每个用户的模型明细（`/api/v1/users/{clientId}/models?range=`），按模型 token 分桶乘以单价估算人民币价格。
- 价格表复用「成本核算看板」内置官方刊例价（元/百万 tokens，2026-12 版）；DeepSeek 峰谷系列按高峰价估算；未命中规则使用默认价（输入 2 / 缓存读 0.2 / 缓存写 4 / 输出 6）。
- 展示：排行榜「估算价格」列、领奖台、移动卡片、用户详情抽屉（总价 + 每个模型估算）以及 KPI「全站估算总成本」。价格不参与排名权重，也不提供价格排序。
- 限制：无逐条时间，DeepSeek 峰谷未按实际时段折算；模型明细接口最多 200 条，超出时标注估算为下限；不读取个人自定义单价。

### 安全边界（已验证）

- 鉴权：`clientId` 首次上报自动注册，`clientSecret` 只存 SHA-256 域分离哈希；用公开的 `clientId` 配错误 secret 写入返回 403，无法覆盖他人记录。
- 多设备：账号（`clientId`）固定，设备（`deviceId`）独立；同一账号下多设备按设备行存储、按账号 SUM 汇总。`POST /api/v1/usage/retire` 需 secret + deviceId，只能删除本设备数据，不影响同账号其他设备。
- 删除：HTTP 路由只有 health / report / retire / rank / leaderboard / stats/global，`DELETE`、`PUT` 返回 405；不存在删除用户或清空全站数据的接口。`cmd/purge-seed` 不在运行镜像内，只能通过 Fly SSH 执行。
- 注入：所有查询参数化，排序字段为白名单；`search` 注入串返回 200 空结果。
- 限流：部署到 Fly 后按 `Fly-Client-IP` 识别真实客户端，伪造该头会被 Fly 覆盖（实测 40 个不同伪造值仍触发 429）；每 IP 每分钟 30 次上报、每 clientId 每分钟 20 次。
- 数据边界：单条数值上限 1e15、负数 400、records 最多 2000、请求体 8 MiB、日期限定 2000-01-01 至明天。
- 防作弊校验：`totalTokens` 必须等于 `inputTokens + cacheReadTokens + outputTokens`；`cacheWriteTokens <= inputTokens`；`errors <= requests`；有 Tokens 时必须有 requests；单条上限 20B Tokens / 200k 请求 / 单请求均次 5M；单设备单日 20B、单账号单日 50B；单账号最多 10 台设备；已有数据的设备普通上报只能改最近 30 天，更早历史必须走 `replaceDevice`；`replaceDevice` 每设备每分钟 1 次。
- 展示：昵称与 `clientId` 公开（`clientId` 仅用于 `?me=` 高亮，不能用于鉴权）；前端只用文本节点渲染，无 `innerHTML`。
- 备份：Fly 卷启用每日快照，保留 5 份；数据库仅 `/data/leaderboard.db`。

### 固有风险

- 任何人仍可注册新身份并构造「阈值内」的合理数据（例如每天 10B Tokens、9k 请求），服务端无宿主签名，无法在密码学上证明数据来自 Snow App。
- 排行榜对可疑数据打标：账号创建不足 24 小时且区间用量超过 100M 标记 `new_account`；单请求均次超过 2M 标记 `high_avg`，前端显示「新账号」「均次异常」待核验标签。
- 彻底防伪需要 Snow App 宿主对 usage 元数据签名，或引入邀请码/人工审核；当前上限与标记只能提高刷榜成本。
- 昵称不唯一，可重复或冒充他人；无邀请制与管理员封禁接口。
- 可写入历史日期（最早 2000-01-01），恶意者能影响任意区间统计，但不能改他人数据。
- NAT 后的多个用户共享同一公网 IP 时会共用每 IP 限流额度；单用户仍受 clientId 20 次/分钟保护。
- Fly 控制台账号是最终权限，建议开启两步验证；`ALLOWED_ORIGINS` 可按需收紧。

## 已知限制

- 宿主只在应用启动或脚本重新匹配时注入脚本；替换 `.user.js` 后需重启应用或禁用再启用一次。
- 清除应用数据或 localStorage 会丢失 clientId，服务端视为新用户。
- Fly 单机 + 单卷 + SQLite，适合个人或小团队；水平扩容需要改用外部数据库。
- Fly 组织当前机器上限为 3，本应用占 1 台；需要更多机器时在控制台申请。
- 本机没有 Docker，`Dockerfile` 与 `docker-compose.yml` 未在本机实际构建；Fly 远程构建已使用同一 Dockerfile 成功部署。
- 首次全量同步遍历本机全部用量记录，历史很长时需要数十秒。

## 许可

CC BY-NC-SA 4.0，非商业使用，衍生作品需以相同方式共享。
