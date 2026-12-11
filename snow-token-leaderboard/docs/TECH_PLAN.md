# 技术方案（调研结论）

## 0. v1.1 变更

- 移除 ESM 面板插件，交付收敛为单个客户端脚本；配置、状态、排名、设置全部在脚本浮层内完成。
- 服务端部署到 Fly.io（`snow-token-leaderboard`，新加坡，单机 + 1 GB 卷），`fly.toml` 与远程构建随仓库提交。
- 脚本内置默认服务端 `https://snow-token-leaderboard.fly.dev`；旧配置中的 `http://localhost:8080` 自动迁移。
- 胶囊不再依赖 `topbar.actions` 插槽，改为挂载到 `document.body` 的固定定位，水平居中于顶栏同一行；窄窗口退化为 `#5`。
- 首次启动自动生成身份并保存默认配置，约 15 秒后首次上报。

## 0.1 v1.2 变更

- 去掉模型维度：服务端表收敛为 `usage_daily(client_id, date)`，删除 `/api/v1/stats/models` 与前端模型统计区块，排行榜去掉主力模型列。
- 上报 records 只含日期与数值；服务端对同一请求内同一天的多行先求和，再按 `(client_id, date)` 整体覆盖，兼容旧客户端。
- 服务端地址编译为常量并在校验层强制归一，脚本设置里只读展示，不允许修改。
- 线上旧库在启动时自动迁移并删除 `usage_daily_models`。

## 0.2 v1.3 变更

- 恢复模型名维度用于「主力模型」展示：表 `usage_daily_models`，上报 records 带 `modelName`，排行榜与领奖台按区间计算最大模型。
- 全站模型统计仍移除：无 `/api/v1/stats/models`、无前端模型统计区块（v1.5 恢复接口，见 0.4）。
- 旧的无模型 `usage_daily` 表在启动时删除，依赖客户端全量重报重建。

## 0.3 v1.4 变更

- 账号固定 + 设备维度：clientId 首次创建/绑定后只读；deviceId 每机独立，服务端表主键 (client_id, device_id, date, model_name)，排行榜按账号 SUM。
- 首次运行必须选择新建或绑定；账号密钥为 snow-lb:v1: + base64url(clientId:clientSecret)。
- 新增 POST /api/v1/usage/retire，切换账号前删除本机旧设备数据。
- 旧数据迁移为 legacy 设备，新设备首次上报时清除并按设备重建。

## 0.4 v1.5 变更

- 恢复 `/api/v1/stats/models` 与 `/api/v1/users/{clientId}/models`，补全模型维度对外接口；前端仍不设模型统计区块。
- 响应返回真实窗口 `totalTokens`、`totalModels` 与 `truncated`，模型列表上限 200，`share` 以真实总量为分母。
- `all` 与 `/stats/global` 共用 `statsBounds`，最多回看 365 天。

## 1. 调研核实的事实

| 问题 | 结论 | 依据 |
| --- | --- | --- |
| 插件目录与清单 | `plugin.json` + 入口文件；`id`、`entry`、`panels`、`privacy.scopes`、`styles`、`locales` | `snow-usage-cost/plugin.json`、官方《24-插件开发与安装》 |
| 面板运行时 | ESM 入口 `mount(container, api)`，宿主提供 `SnowAppPlugin.React` / `icons`；`api.metadata` 只读域、`api.storage` 私有存储、`api.net.fetch` 需声明 `network` | 同上；`snow-usage-cost/index.js` |
| 顶栏挂载点 | 官方可写插槽 `[data-snow-slot="topbar.actions"]`，位于 `.top-bar-main-trailing > .top-bar-global-actions`，与配额、通知同排；**只能由客户端脚本写入**，面板插件没有顶栏插槽 | `src/renderer/components/TopBar.tsx:1019`、官方《22-油猴脚本》插槽表 |
| 用量数据 | `usage_records` SQLite 表；域 `usage` 暴露 `summary/daily/models/records`；只有 `records` 带 `model` 与 `createdAt`，可按 `limit/offset` 分页全量读取，排序 `created_at DESC, id DESC` | `src/renderer/plugins/metadata/domains.ts:480`、`native/crates/snow-storage/src/usage_records.rs:204` |
| 聚合维度缺口 | `daily` 无模型、`models` 无日期，无法直接得到「日期 × 模型」二维；`summary/daily/models` 还要求 `since/until`，而 `records` 不支持时间过滤 | 同上 |
| 用量口径 | `input_tokens` 已含缓存读；`total_tokens = input + output`；`nonCachedInput = input - min(cacheRead,input)`；cache write 单列 | `usage_records.rs:712` |
| 脚本能力 | `@snow-scope global` 常驻；`GM_getValue/GM_setValue`；`snow.metadata.get`；沙箱档全局 `fetch` 已替换为跨域实现（`snow.fetch`）；`GM_addStyle`；`snow.onCleanup` | 官方《22-油猴脚本》 |
| 脚本与面板数据共享 | 两者同页面 origin；`snow-usage-cost` 已用 localStorage/DOM 属性把数据从面板桥给客户端脚本（脚本读不到 `app_plugin_values`） | `snow-usage-cost/index.js` 顶部注释与 `BRIDGE_KEY` |
| 设置页能力 | 面板插件自带面板即设置页；客户端脚本无官方设置面板，需自绘浮层；`snow.client.openSettings` 只能打开应用设置页，不能直达插件面板 | `src/preload/clientScriptHost.ts:717`、官方文档 |
| 工具链 | Go 1.27.4 在 `C:\Tools\go1.27.4\go\bin`（未入 PATH）；Node v24.21.0 / npm 11.19.0；npm 与 goproxy.cn 可直连 | 本机实测 |

## 2. 方案与取舍

### 2.1 双件套：面板插件 + 客户端脚本

- 顶栏徽标必须走客户端脚本（宿主只提供 `topbar.actions` 给脚本）。
- 配置与详情用 ESM 面板插件承载（表单、状态卡、排名详情、打开网页）。
- 脚本负责常驻自动同步与顶栏展示；面板不保证常驻，不承担定时任务。
- 两者共享 `localStorage` 配置与排名缓存，用 `window` 自定义事件通知刷新。这是 `snow-usage-cost` 已验证的桥路线。

### 2.2 「日期 × 模型」幂等上报

- 插件分页读取 `usage_records` 全量明细（`limit=500`，按 `offset` 翻页），本地按 `(date, modelName)` 聚合后上报。
- 服务端 `INSERT ... ON CONFLICT(client_id,date,model_name) DO UPDATE`，重复上报覆盖同一行，不累加，天然幂等；任意时间区间都由服务端按 `date` 现算，避免多套预聚合表。
- 首次全量同步可能较慢：分页在空闲回调后执行、页间让出主线程；聚合后行数通常只有「天数 × 模型数」量级，POST 很小。

### 2.3 统计口径固定为宿主口径

- `totalTokens = input + output`（input 已含 cache read），cache write 单列展示。
- 未缓存输入、缓存读取、缓存写入、输出四列独立存储；KPI「输入 Tokens（含缓存写入）」按 `未缓存 + 缓存读 + 缓存写` 计算。
- 缓存命中率 = 缓存读 / 输入总量；趋势图堆叠只用未缓存输入、缓存读、输出，三者之和严格等于 total。

### 2.4 服务端

- Go 1.27 + `net/http`/Chi + `modernc.org/sqlite`（纯 Go，无 CGO，单文件部署）。
- WAL + 单文件 `/data/leaderboard.db`；多阶段 Docker 镜像内嵌前端产物。
- 鉴权：首次上报注册，`sha256` 域分离哈希保存 secret；后续校验失败 403。
- 限流：进程内固定窗口计数（IP 30/min、clientId 20/min），不引入 Redis。
- 公开接口只暴露昵称、clientId、数值与时间，不暴露 secret、档案名、项目路径。

### 2.5 前端

- React + TypeScript + Vite + TailwindCSS + ECharts；构建产物 `web/dist` 由 Go `embed.FS` 内嵌。
- 单页：区间切换驱动全部区块（KPI、领奖台、排行榜、趋势、模型）；`?me=` 高亮本人；主题跟随系统并可手动切换。
- 请求失败显示可重试的错误条，不清空已有数据；空数据给出引导文案。

## 3. 数据流

```mermaid
flowchart LR
    A[usage_records SQLite] -->|snow.metadata usage.records 分页| B[客户端脚本]
    B -->|按 date+model 聚合| C[POST /api/v1/usage/report]
    C --> D[(users / usage_daily_models)]
    D --> E[排名 / 全站 / 模型聚合]
    E -->|响应| B
    B -->|localStorage rank 缓存 + 事件| F[顶栏徽标]
    B -->|localStorage config| G[面板插件]
    G -->|事件 sync-now| B
    E -->|GET /api/v1/*| H[React Web]
    H -->|embed.FS| I[单一 Go 二进制]
```

## 4. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 全量 records 很多，首次同步慢 | 500/页、200k 条硬上限、页间 30ms、空闲启动；面板显示同步中状态 |
| 脚本读不到面板 `api.storage` | 统一用 localStorage，面板与脚本共写同一 key |
| 顶栏 React 重建导致节点丢失 | MutationObserver 监听插槽与父节点，重挂；根节点幂等 |
| 服务端被刷 | secret 校验 + IP/clientId 双限流 + 8 MiB 体上限 + 数值范围校验 |
| 昵称 XSS | 服务端只存纯文本并过滤控制字符，前端一律文本节点渲染，不用 innerHTML |
| 本地时间与服务器时区不一致 | date 由客户端本地自然日生成；README 提示服务端设 `TZ=Asia/Shanghai` |
| 清除应用数据后变成新用户 | 面板展示 clientId 并提供复制；README 说明 |
