# 冻结契约（实现必须逐条遵守）

本文件是并行实现的唯一事实源。前端、后端、脚本在命名、字段、路径、口径上不得自行发挥。

## 0.5 v1.5 变更

- 恢复 `/api/v1/stats/models` 与 `/api/v1/users/{clientId}/models`，全站模型统计与单用户模型历史回归；前端仍不设模型统计区块。
- 两个接口按 `total_tokens` 降序最多返回 200 个模型；响应同时给出窗口真实 `totalTokens`、`totalModels` 与 `truncated`，`share` 分母使用真实窗口总量，超过 200 个模型时 `truncated = true`。
- `all` 区间与 `/stats/global` 共用 `statsBounds`，最多回看 365 天。

## 0.1 v1.1 变更

- 交付物只有客户端脚本 `plugin/snow-token-leaderboard.user.js`；不再有 `plugin.json`、面板入口、`style.css`、`locales`。
- 经典模式：胶囊挂载到 `document.body`，`position:fixed; left:50%; transform:translateX(-50%); top:9px`，不依赖 `topbar.actions`；工作台模式：挂载到 `.top-bar-main-tabs` 项目标签栏右端（inline，禁用拖拽），不遮挡项目标签；宽度小于 720px 时文案退化为 `第 N 名`。
- `DEFAULT_SERVER_URL = https://snow-token-leaderboard.fly.dev`；旧值 `http://localhost:8080` 在启动时自动迁移。
- 首次启动自动生成身份并落盘，不要求用户先打开设置保存。
- 服务端部署于 Fly.io，`server/fly.toml` 为部署配置，`PUBLIC_URL` 固定为线上域名。

## 0.2 v1.2 变更

- 移除模型维度：上报 records 不再包含 `modelName`，服务端表改为 `usage_daily(client_id, date)`，删除 `/api/v1/stats/models`、`topModel` 字段与前端模型统计区块。
- 同一请求内同一天的多行先求和再整体覆盖，兼容旧客户端按模型拆分的上报。
- 脚本的服务端地址编译为常量，`validateConfig` 强制归一为内置域名；设置浮层只读展示，不提供修改入口。
- 旧库启动时自动把 `usage_daily_models` 按 `(client_id, date)` 聚合迁移到 `usage_daily` 并删除旧表。

## 0.3 v1.3 变更

- 恢复模型名收集：表为 `usage_daily_models(client_id, date, model_name)`，上报 records 带 `modelName`，排行榜与领奖台展示主力模型（窗口内总 Tokens 最大的模型）。
- 仍不提供全站模型统计：`/api/v1/stats/models` 保持 404，前端无模型统计区块（v1.5 恢复接口，见 0.5）。
- 启动时若存在无模型数据的 `usage_daily`，直接删除；客户端全量重报后按模型重建。
- 同一请求内同日同模型的多行先求和再覆盖。

## 0.4 v1.4 变更

- 多设备：usage_daily_models 增加 device_id，主键改为 (client_id, device_id, date, model_name)；排行榜与统计仍按 client_id 汇总。
- 新增 devices(client_id, device_id)；旧数据迁移为 device_id='legacy'，新设备首次上报时清除该账号的 legacy 行并重建。
- 首次启动不自动建号：用户选择「新建账号」或粘贴账号密钥「绑定已有账号」，绑定后 clientId 只读。
- 新增 POST /api/v1/usage/retire：凭 secret + deviceId 删除本设备数据；同账号其他设备不受影响。
- 移除「生成新身份」；设备切换账号前先 retire 旧设备数据。

## 0.5 v1.5 变更

- 胶囊文案改为中文名次：`第 5 名 · 距上名 12.4M`、`第 1 名 · 领先 8.2M`、仅一人时 `第 1 名`；宽度小于 720px 时退化为 `第 N 名`。
- 历史缓存绑定 `clientId` 与 `deviceId`；加载时与当前配置不一致直接丢弃并重建，新建/绑定账号时同步清除历史缓存。
- 增量同步读取 records 失败时直接用历史缓存记录上报，不落 daily 回退、不清缓存；仅在无缓存且 records 为空或不可用时才回退 daily 汇总，回退成功后清除历史缓存。
- 读取成功仍按 `(date, modelName)` 聚合增量记录并与缓存合并，聚合口径不变。

## 0.6 v1.5.1 变更

- 胶囊按界面布局自适应：经典模式保持 `document.body` 固定居中；工作台模式挂载到 `.top-bar-main-tabs` 项目标签栏右端，作为标签栏尾部 inline 徽标。
- 工作台模式下胶囊不参与拖拽/双击复位/位置记忆，避免破坏标签栏布局；切回经典模式恢复原有位置与拖拽行为。
- 标签栏容器加 `data-stl-host`，胶囊加 `data-stl-inline`，模式切换时自动迁移节点。

## 0.7 v1.5.2 变更

- 自动同步：窗口从最小化/隐藏恢复可见时 2 秒内补一次同步；后台隐藏期间跳过，但不丢失后续调度。
- records 读取失败（usage 或 usage.records 缺失）时判定为读取失败并回退缓存上报，不再当作「空增量」。
- 增量合并按 `(date, modelName)` 覆盖，缓存中当天数据不会被空增量删除；只有成功读取的增量才覆盖同键。

## 0.8 模型名归一化

- 服务端 `topModel` 与网页模型历史按归一化 key 合并：去掉最后一个 `/` 之前的前缀与 `:tag`/`@rev`，`lower` 后把 `.`/`_` 归一为 `-`。
- 网页 `mergeModelStats` 合并 token/requests/errors/share，users/activeDays 取最大值，firstDate/lastDate 取极值，cacheHitRate 与 avgTokensPerRequest 重算；展示名取组内 token 最大的原始写法。
- 模型历史 API 仍返回原始条目，合并只发生在网页展示层。

## 0.13 网页端估算价格

- 仅网页端：`server/web/src/lib/pricing.ts` 内置「成本核算看板」官方刊例价规则；`App.tsx` 拉取区间内用户模型明细后计算每用户与全站估算成本。
- 价格不参与排名权重与排序；服务端 API、数据库与插件不改动。

## 0.12 每小时趋势（v1.6.0）

- 上报 `hourly`：可选数组 `{hour:"YYYY-MM-DD HH", totalTokens, requests}`，最多 72 条，限最近 7 天；按设备覆盖写入 `usage_hourly`。
- 排行榜响应每项新增 `hourly`：近 24 小时每小时 Tokens 数组，长度 24，索引 0 最旧、23 当前小时，多设备 SUM，无数据为 0。

## 0.11 增量同步修复（v1.5.4）

- 增量同步只上报最近 28 天的记录，不再把全部历史缓存重复发给服务端；无缓存、缓存最新日期早于 28 天或主动全量时走 `fullSync`。
- 服务端：非全量请求中的 30 天前历史记录，若与现有行完全一致则跳过，不一致或新增则 `stale_date`；设备尚无数据时首次允许全部历史。

## 0.10 全量重同步分批修复（v1.5.3）

- 全量重同步按 800 条分批，仅第一批带 `replaceDevice=true`，后续批次带 `fullSync=true`；服务端 `fullSync` 跳过 30 天历史限制。
- 兼容旧客户端：一次成功的 `replaceDevice` 后 10 分钟内，同设备后续请求自动视为 `fullSync`。

## 0.9 防作弊与异常标记

- 上报校验：`totalTokens = inputTokens + cacheReadTokens + outputTokens`；`cacheWriteTokens <= inputTokens`；`errors <= requests`；有 Tokens 必须有 requests；单条 20B Tokens / 200k 请求 / 均次 5M；单批单日 20B；单设备单日 20B；单账号单日 50B。
- 设备与历史：单账号最多 10 台设备；已有数据的设备普通上报只允许最近 30 天，更早历史需 `replaceDevice`；`replaceDevice` 每设备每分钟 1 次。
- 排行榜 `flags`：`new_account`（账号 <24h 且区间 >100M）、`high_avg`（均次 >2M），前端显示待核验标签。

## 0. 仓库布局与文件所有权

```
snow-token-leaderboard/
  README.md                  # 主文档（父代理最后写）
  API_SPEC.md                # API 规格（父代理最后写，可参考 server/API_SPEC.md）
  docs/CONTRACT.md           # 本文件
  docs/TECH_PLAN.md          # 调研结论
  plugin/                    # 子代理 C 独占
    package.json
    tsconfig.json
    scripts/build.mjs
    src/core.ts
    src/panel.tsx
    src/userscript.ts
    src/types.ts
    index.js                 # 构建产物（ESM 面板入口）
    snow-token-leaderboard.user.js  # 构建产物（客户端脚本）
    plugin.json
    style.css
    locales/zh-CN.json
    locales/en.json
    test/core.test.ts
    README.md
  server/                    # 子代理 A 独占（web/ 目录除外）
    go.mod
    cmd/server/main.go
    internal/...
    Dockerfile
    docker-compose.yml
    .dockerignore
    README.md
    API_SPEC.md
    web/dist/.gitkeep        # 仅此文件由 A 创建
    web/                     # 子代理 B 独占（含 web/dist 构建产物）
```

禁止跨目录修改。父代理负责根文档与联调修复。

## 1. 宿主事实（已核实，勿再猜）

- Snow App 面板插件：`plugin.json` + ESM 入口（`renderMode` 默认 `esm`），宿主注入 `window.SnowAppPlugin.React`、`.icons`；入口以**默认导出 React 组件**（props：`api`、`locale`、`panelId`、`panel`、`pluginId`、`isActive`、`inputText`）为准，也可用 `mount(container, api)`。`api.metadata.get/subscribe`、`api.storage`、`api.net.fetch`（声明 `network`）可用。入口单文件打包，相对 `import` 与裸模块名不可解析。
- 顶栏右侧有官方可写插槽：`[data-snow-slot="topbar.actions"]`，位于 `.top-bar-main-trailing > .top-bar-global-actions`，与配额/通知按钮同一行。顶栏只有客户端脚本（userscript）可写。
- 客户端脚本：`@snow-target client`、`@snow-scope global`、`@snow-privacy usage`、`@run-at document-idle`；`@grant GM_getValue`、`GM_setValue`、`GM_registerMenuCommand`、`GM_addStyle`。隔离世界可直接操作 DOM，`snow.metadata.get` 读元数据域，`snow.fetch`（或全局 fetch，沙箱档已替换为跨域实现）发请求，`snow.client.openView/openSettings/insertInputText/sendMessage` 为应用动作。卸载时宿主清理插槽、GM_addStyle 样式与 `snow.onCleanup` 回调。
- 用量真源：SQLite `usage_records`，通过 `snow.metadata.get(["usage"], { params: { limit, offset } })` 读 `records` 明细，排序为 `created_at DESC, id DESC`；`records` 返回 `{ items, total }`，item 字段：
  `{ id, conversationId, responseId, model, apiProfileName, requestMethod, inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens, status, isSubAgent, directoryId, createdAt, totalTokens, effectiveCacheReadTokens, nonCachedInputTokens }`。
- `getUsageSummary/Daily/ModelBreakdown` 是聚合结果，插件只按日期聚合 records，不再区分模型。
- 用量口径（宿主 Rust）：`input_tokens` 已包含 cache read；`total_tokens = input_tokens + output_tokens`；`effectiveCacheReadTokens = min(cacheRead, input)`；`nonCachedInputTokens = input - effectiveCacheReadTokens`；`cacheCreationInputTokens` 独立列。
- 宿主 localStorage 与 ESM 面板、客户端脚本共享同一页面 origin（`snow-usage-cost` 已有桥先例）。插件配置与排名缓存放 localStorage，脚本与面板共享。

## 2. 统计口径（全栈唯一）

单条上报记录按 `(date)` 聚合后：

- `totalTokens = totalTokens(宿主记录) ?? inputTokens + outputTokens`
- `inputTokens = nonCachedInputTokens`（未缓存输入，已扣缓存读）
- `cacheReadTokens = effectiveCacheReadTokens`
- `cacheWriteTokens = cacheCreationInputTokens`
- `outputTokens = outputTokens`
- `requests`：聚合行数（每条 usage record 计 1）
- `errors`：`status === "error"` 的记录数

服务端聚合定义：

- 总 Tokens = `SUM(total_tokens)`
- 未缓存输入 = `SUM(input_tokens)`
- 缓存读取 = `SUM(cache_read_tokens)`
- 缓存写入 = `SUM(cache_write_tokens)`
- 输入总量（KPI「输入 Tokens（含缓存写入）」）= `SUM(input_tokens + cache_read_tokens + cache_write_tokens)`
- 输出 = `SUM(output_tokens)`
- 缓存命中率 = `缓存读取 / 输入总量`（分母 0 时为 0）
- 请求数 = `SUM(requests)`；错误数 = `SUM(errors)`；成功率 = `(requests - errors) / requests`（0 时为 1）
- 日均 = 总量 / 范围内自然日数（today=1，yesterday=1，7d=7，30d=30，all=最早记录日到今天，至少 1）
- 参与人数 = 范围内 `SUM(total_tokens) > 0` 的不同 client_id 数
- 模型平均单次 = `模型总 Tokens / 模型请求数`（0 时为 0）
- 模型使用人数 = 范围内该模型记录的不同 client_id 数
- 模型占比 = `模型总 Tokens / 全站总 Tokens`

range 与日期（服务端本地时区）：

- `today`：`date = 今天`
- `yesterday`：`date = 今天-1`
- `7d`：`date >= 今天-6`
- `30d`：`date >= 今天-29`
- `all`：无下限，上限为今天
- 日期字符串一律 `YYYY-MM-DD`；非法 range 返回 400。

## 3. HTTP API（前缀 `/api/v1`）

所有响应 `Content-Type: application/json; charset=utf-8`。错误统一 `{"error":"code","message":"人类可读"}`，并带合适 4xx/5xx。

### 3.1 `POST /api/v1/usage/report`

请求：

```json
{
  "clientId": "8-64 位 [A-Za-z0-9_-]",
  "clientSecret": "16-128 位可见 ASCII（不含空白）",
  "displayName": "1-32 个字符（trim 后）",
  "range": "today|yesterday|7d|30d|all",
  "records": [
    {
      "date": "2026-12-09",
      "totalTokens": 401500000,
      "inputTokens": 6400000,
      "outputTokens": 1300000,
      "cacheReadTokens": 393400000,
      "cacheWriteTokens": 1700000,
      "requests": 1058,
      "errors": 0
    }
  ]
}
```

约束：

- `records` 1~2000 条；超出 400。空数组合法（只注册/只查排名）。
- 数值必须为整数且 `0 <= n <= 1e15`；负数或小数 400。
- `date` 必须匹配 `^\d{4}-\d{2}-\d{2}$` 且为合法日期，范围 `2000-01-01` ~ 今天+1 天。
- `displayName` 1~128 字符，禁止控制字符；`displayName` 同样禁止控制字符。
- `clientId` 首次出现自动注册；已存在则校验 `sha256("snow-token-leaderboard:v1:" + clientSecret)` 与库中一致，不一致 403 `invalid_secret`。
- 同一 `(client_id, date)` 重复上报为**整体覆盖 UPSERT**，不累加，保证多次上报幂等。
- 每次成功上报更新 `users.display_name`、`updated_at`、`last_reported_at`。

成功 200：

```json
{
  "rank": 5,
  "totalUsers": 42,
  "myTokens": 2460000000,
  "range": "7d",
  "prevUser": { "displayName": "大佬A", "tokens": 2472400000, "gapTokens": 12400000 },
  "nextUser": { "displayName": "用户B", "tokens": 2400000000, "leadTokens": 60000000 },
  "leaderboardUrl": "https://your-domain.com/?me=<clientId>",
  "updatedAt": "2026-12-09T18:30:00+08:00"
}
```

`prevUser` 第一名时为 `null`；`nextUser` 最后一名时为 `null`；`rank` 从 1 开始；`totalUsers` 为范围内有正用量的用户数（未进入排名的用户 `rank = totalUsers + 1`、`myTokens = 0`，其余字段 null）。

限流：`POST /usage/report` 每 IP 每分钟 30 次、每 clientId 每分钟 20 次，超限 429 + `Retry-After: 30`。

### 3.2 `GET /api/v1/usage/rank?clientId=...&range=7d`

返回结构同 3.1 成功体。clientId 未注册时 `rank = totalUsers + 1`、`myTokens = 0`、`prevUser/nextUser = null`、`leaderboardUrl` 正常生成。缺少 clientId 400。限流每 IP 每分钟 120 次。

### 3.3 `GET /api/v1/leaderboard?range=7d&sortBy=total_tokens&search=&page=1&pageSize=50`

- `sortBy`：`total_tokens`（默认）| `output_tokens` | `requests` | `cache_hit_rate`
- `page >= 1`，`pageSize` 1~200（默认 50）
- `search`：按 `display_name` 不区分大小写包含匹配，最长 64 字符
- 排序规则：主键降序；tokens 相同按 `display_name` 升序、`client_id` 升序；`cache_hit_rate` 同率按总 Tokens 降序。
- 只返回范围内 `SUM(total_tokens) > 0` 的用户。

响应：

```json
{
  "range": "7d",
  "sortBy": "total_tokens",
  "page": 1,
  "pageSize": 50,
  "total": 42,
  "totalUsers": 42,
  "items": [
    {
      "rank": 1,
      "clientId": "...",
      "displayName": "大佬A",
      "totalTokens": 2472400000,
      "inputTokens": 12000000,
      "cacheReadTokens": 2400000000,
      "cacheWriteTokens": 4000000,
      "outputTokens": 56000000,
      "cacheHitRate": 0.9950,
      "requests": 5120,
      "errors": 3,
      "lastReportedAt": "2026-12-09T18:20:00+08:00"
    }
  ]
}
```

`lastReportedAt` 为该用户范围内 total_tokens 最大的模型，空模型不计，缺失为 `""`。

### 3.4 `GET /api/v1/stats/global?range=7d`

```json
{
  "range": "7d",
  "days": 7,
  "firstDate": "2026-12-03",
  "lastDate": "2026-12-09",
  "totalTokens": 0,
  "avgDailyTokens": 0,
  "uncachedInputTokens": 0,
  "cacheReadTokens": 0,
  "cacheWriteTokens": 0,
  "inputTokens": 0,
  "outputTokens": 0,
  "avgDailyOutputTokens": 0,
  "cacheHitRate": 0,
  "requests": 0,
  "errors": 0,
  "successRate": 1,
  "users": 0,
  "daily": [
    {
      "date": "2026-12-03",
      "uncachedInputTokens": 0,
      "cacheReadTokens": 0,
      "cacheWriteTokens": 0,
      "outputTokens": 0,
      "totalTokens": 0,
      "requests": 0,
      "errors": 0
    }
  ]
}
```

`daily` 必须补全范围内每一天（含 0 值），按日期升序；`all` 从最早记录日到今日，最多返回最近 366 天（超过时 `firstDate` 为截断后首日）。`days` 为 daily 长度。

### 3.6 `GET /api/v1/health`

`{"ok":true,"time":"2026-12-09T18:30:00+08:00"}`。

### 3.7 静态站点

- `GET /` 返回内嵌 `web/dist/index.html`。
- `GET /assets/*` 返回静态资源，带正确 Content-Type。
- 非 `/api/*` 的未知路径回退 `index.html`（SPA）。
- 支持 `HEAD`。

### 3.8 CORS 与安全头

- `ALLOWED_ORIGINS` 逗号分隔，默认 `*`；命中时回写 `Access-Control-Allow-Origin`、`Vary: Origin`、`Access-Control-Allow-Methods: GET,POST,OPTIONS`、`Access-Control-Allow-Headers: Content-Type`，OPTIONS 204。
- 所有响应：`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。
- 请求体上限 8 MiB（`http.MaxBytesReader`）。

## 4. 服务端配置

环境变量：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | 监听端口 |
| `DB_PATH` | `./data/leaderboard.db` | SQLite 文件路径，目录自动创建 |
| `PUBLIC_URL` | 空 | 生成 `leaderboardUrl` 的站点根，空则用请求 Host 推断 `http`/`https` |
| `ALLOWED_ORIGINS` | `*` | CORS |
| `TZ` | 系统 | 日期边界时区（`Asia/Shanghai` 等） |

启动参数：`--seed` 生成 15 个模拟用户 + 30 天多模型数据（固定随机种子，可重复执行，UPSERT 覆盖），随后继续启动服务；`--addr` 可选覆盖监听地址。

Docker：多阶段（node 构建前端 + golang 构建二进制 + distroless/alpine 运行），`/data` 卷持久化 SQLite，暴露 8080。

## 5. 数据库

```sql
CREATE TABLE IF NOT EXISTS users (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_reported_at TEXT
);

CREATE TABLE IF NOT EXISTS usage_daily (
  client_id TEXT NOT NULL,
  date TEXT NOT NULL,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (client_id, date),
  FOREIGN KEY (client_id) REFERENCES users(client_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_usage_date ON usage_daily(date);
```

SQLite：WAL、`busy_timeout=5000`、`foreign_keys=ON`、`synchronous=NORMAL`。驱动用 `modernc.org/sqlite`（纯 Go，无 CGO）。

## 6. 插件 ↔ 脚本共享契约

### 6.1 localStorage

- `snow.tokenLeaderboard.config.v1`：

```json
{
  "clientId": "uuid-v4",
  "clientSecret": "64 位 hex",
  "displayName": "未命名用户",
  "serverUrl": "http://localhost:8080",
  "range": "7d",
  "autoSync": true,
  "intervalMinutes": 10
}
```

- `snow.tokenLeaderboard.rank.v1`：

```json
{
  "rank": 5,
  "totalUsers": 42,
  "myTokens": 2460000000,
  "range": "7d",
  "prevUser": { "displayName": "大佬A", "tokens": 2472400000, "gapTokens": 12400000 },
  "nextUser": { "displayName": "用户B", "tokens": 2400000000, "leadTokens": 60000000 },
  "leaderboardUrl": "http://localhost:8080/?me=...",
  "updatedAt": "2026-12-09T18:30:00+08:00",
  "lastError": ""
}
```

- 两个 key 均为 JSON 字符串。读写失败（隐私模式/异常）必须在内存中降级，不抛到界面。

### 6.2 DOM 事件（`window` 派发）

- `snow-token-leaderboard:config-changed`：配置写入后派发，detail 为空。
- `snow-token-leaderboard:sync-now`：请求脚本立即同步，`detail = { silent?: boolean }`。
- `snow-token-leaderboard:rank-changed`：排名缓存写入后派发。
- `snow-token-leaderboard:open-settings`：请求打开脚本侧设置浮层（面板插件可派发）。

### 6.3 首次启用

`clientId` 用 `crypto.randomUUID()`（不可用时手工 v4），`clientSecret` 用 32 字节随机数的 hex。生成后立即写入 localStorage。

## 7. 插件面板（plugin/index.js）

- 由 esbuild 从 `src/panel.tsx` 打包为 ESM，`plugin.json.entry = "index.js"`；esbuild 配置 `jsxFactory: "h"`、`jsxFragment: "Fragment"`，源码内定义 `h` 调用 `window.SnowAppPlugin.React.createElement`，不打包 React。
- 只使用 `window.SnowAppPlugin.React`，不打包 React；图标用 `window.SnowAppPlugin.icons`（Trophy/RefreshCw/Settings/Crown/ExternalLink/Link2）。
- 面板内容：
  1. 状态卡：当前排名、我的 Tokens、距上一名、上一名昵称与用量、上次同步、错误提示。
  2. 设置表单：昵称（1-32）、服务端地址、展示口径、自动同步、间隔（5-60 分钟）、保存、立即同步、生成新身份（二次确认）。
  3. 只读展示 clientId，可复制；隐私说明（只上报数值与模型名）。
  4. 链接：打开网页排行榜、打开服务端健康检查（可选）。
- 响应式：宽度 280~640 全部可用，卡片与表单纵向排列，字号不溢出。
- 交互不阻塞：保存/同步显示 inline 状态；同步结果通过事件更新。
- 样式写 `style.css`，颜色用宿主 CSS 变量（`--bg-primary` 等），深浅色自适应；不写死白色背景。

## 8. 客户端脚本（plugin/snow-token-leaderboard.user.js）

元数据头（顺序固定）：

```
// ==UserScript==
// @name         排行榜徽标
// @name:en      Token Leaderboard Badge
// @namespace    kedou
// @version      1.0.0
// @description  在顶部右侧状态栏显示 Snow App Token 用量排行与距上一名差值
// @author       kedou
// @license      CC-BY-NC-SA-4.0
// @icon         lucide:Trophy
// @snow-target  client
// @snow-scope   global
// @snow-privacy usage
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// ==/UserScript==
```

- 挂载点：`[data-snow-slot="topbar.actions"]`；用 MutationObserver 在 React 重建后重挂；多次运行只保留一个根节点（`id="snow-token-leaderboard-root"`）。
- Pill 文案（不含 emoji，图标用内联 SVG）：
  - 未配置：`排行榜未配置`
  - 正常：`第 5 名 · 距上名 12.4M`
  - 第一名且多人：`第 1 名 · 领先 8.2M`
  - 第一名且仅 1 人：`第 1 名`
  - 窄窗口（宽度小于 720px）：`第 N 名`
  - 同步失败：保留旧文案，pill 加 `is-stale` 类；无缓存时 `同步失败`
- Tooltip（hover/focus，fixed 定位，不被 top-bar 裁剪）：昵称、区间中文名、我的 Tokens（精确值）、上一名昵称与 Tokens、差值、上次同步时间、服务端地址、同步状态/错误。
- 点击弹出浮层菜单：
  - 打开网页版排行榜（`window.open(leaderboardUrl, "_blank")`；无则提示先同步）
  - 立即同步
  - 打开插件设置（切换到浮层内设置视图：昵称、服务端地址、区间、自动同步、间隔、保存、生成新身份）
- 键盘可达：pill 为 `button`，Escape 关闭浮层；tooltip 用 `aria-describedby` 或 `title` 兜底。
- 同步逻辑：
  1. 读 config；无效则 `未配置`，不请求。
  2. `snow.metadata.get(["usage"], { params: { limit: 2000, offset } })` 分页读 records，上限 500000 条，页间 5ms 间隔，失败重试 2 次（退避 1s/3s）；有历史缓存时以缓存 `latestDate` 为界增量读取。
  3. 读取成功：按 `(date, modelName)` 聚合（口径见第 2 节），与缓存中早于 `latestDate` 的行合并，写回带 `clientId`、`deviceId` 的缓存后上报。
  4. 读取失败：有缓存时直接用缓存记录上报，不清缓存、不落 daily 回退。
  5. 无缓存且 records 为空或不可用时，才回退宿主的 daily/models 汇总生成记录；回退成功清除历史缓存。
  6. `POST {serverUrl}/api/v1/usage/report`，一次最多 800 条，串行分批；取最后一批响应作为排名。
  7. 写 rank 缓存 + 派发 `rank-changed`；失败写 `lastError` 并保留旧排名。
  8. 自动同步：启动后 15s 首次；间隔 `intervalMinutes`；`document.hidden` 时跳过；配置变化立即重排定时器。
  9. 手动同步由事件 / 菜单触发，`silent` 时不动 pill 的 loading 态。
- 隐私：只发 date 与数值；不得读取或发送 profileName、baseURL、apiKey、conversationId、directoryId、对话内容。聚合完成后丢弃原始记录。
- 性能：全量分页在 `requestIdleCallback` 或 `setTimeout(0)` 后启动；单页处理用循环，不生成大中间字符串。
- 常量集中在 `src/core.ts`：`STORAGE_KEYS`、`EVENTS`、`DEFAULT_CONFIG`、`RANGES`、格式化、聚合、范围窗口、配置校验。面板与脚本必须复用，不得复制第二份。

## 9. 格式化

- `formatTokens(n)`：`>=1e9` → 两位小数 `B`；`>=1e6` → 一位小数 `M`；`>=1e3` → 整数 `k`；否则整数。示例：`1.24B`、`12.4M`、`789k`、`42`。去尾零：`12.0M` → `12M`。
- 精确值用 `toLocaleString("zh-CN")`。
- 数值差值取绝对值；`gapTokens` / `leadTokens` 已由服务端算好。
- 排名文案：`第 N 名`（数字与「名」之间一个空格）。

## 10. 构建与验证命令

Go（绝对路径，PATH 未含）：

```powershell
$env:Path="C:\Tools\go1.27.4\go\bin;$env:Path"
$env:GOPROXY="https://goproxy.cn,direct"
cd F:\desktop\code\snow-plugins\snow-token-leaderboard\server
go build ./...
go test ./...
go vet ./...
```

前端：

```powershell
cd F:\desktop\code\snow-plugins\snow-token-leaderboard\server\web
npm install
npm run build
npm run typecheck
```

插件：

```powershell
cd F:\desktop\code\snow-plugins\snow-token-leaderboard\plugin
npm install
npm run build
npm run test
node --check snow-token-leaderboard.user.js
```

## 11. 验收硬条件

1. `go build ./...`、`go test ./...`、`npm run build`（web）、`npm run test`（plugin）全部通过。
2. 服务端 `--seed` 后：`/api/v1/leaderboard` 有 15 人；`/api/v1/stats/global` 的 daily 长度 = range 天数；`/api/v1/usage/rank` 返回合法排名。
3. 用 curl/PowerShell 两次上报同一批记录，`rank.myTokens` 不翻倍。
4. 错误 secret 返回 403；负值返回 400；超限限流返回 429。
5. 前端构建产物被 Go 二进制内嵌，`GET /` 返回 HTML，`GET /assets/*` 200。
6. 插件脚本 `node --check` 通过；core 单测覆盖聚合幂等、格式化、范围窗口、配置校验。
7. 全仓库无 `TODO`/`FIXME`/占位实现；无 emoji 出现在 UI 文案。

## 12. 已知宿主限制（README 必须写明）

- 面板插件不能直接写入顶栏；顶栏徽标由配套客户端脚本提供，需要在「插件列表 → 脚本插件」单独安装一次。
- 脚本与面板共享 localStorage；清除应用数据会丢失 clientId（服务端会视为新用户）。
- 首次全量同步需遍历本机全部 usage_records，历史很长时耗时数十秒，属正常。
