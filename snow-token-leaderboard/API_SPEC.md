# API 规格

线上服务：<https://snow-token-leaderboard.fly.dev>（Fly.io，新加坡）。服务端实现位于 `server/`，部署说明见 `server/README.md`。本文件是前后端与脚本共同遵守的对外接口契约。

服务前缀：`/api/v1`。所有 API 响应 `Content-Type: application/json; charset=utf-8`；错误统一为 `{"error":"code","message":"人类可读说明"}`。时间字段为 RFC3339，带服务端时区偏移。

统计口径、表结构与字段命名以 `docs/CONTRACT.md` 为准，本文件是其对外接口表现形式。

## 通用语义

- `range` 取值：`today` | `yesterday` | `7d` | `30d` | `all`。GET 接口省略时默认 `7d`；非法值一律 `400 invalid_range`。`POST /usage/report` 必须显式提供合法 `range`。
- 日期边界按服务端 `TZ` 的自然日计算：`today` 当天；`yesterday` 今天前一天；`7d` = 今天与之前 6 天；`30d` = 今天与之前 29 天；`all` 上限今天、下限为最早记录日（`stats/global` 最多回看 366 天）。
- CORS：`ALLOWED_ORIGINS` 逗号分隔，默认 `*`。命中时回写 `Access-Control-Allow-Origin`、`Vary: Origin`、`Access-Control-Allow-Methods: GET,POST,OPTIONS`、`Access-Control-Allow-Headers: Content-Type`；`OPTIONS` 一律 `204`。
- 所有响应带 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。
- 请求体上限 8 MiB，超限 `413 payload_too_large`。
- 限流为进程内固定窗口：`POST /usage/report` 每 IP 30 次/分钟、每 clientId 20 次/分钟；`GET /usage/rank` 每 IP 120 次/分钟。超限 `429`，带 `Retry-After: 30`。
- `/api/*` 下未匹配路径返回 `404 not_found`；已存在路径的方法不匹配返回 `405 method_not_allowed`（均为 JSON 错误体）。
- 排行榜 `rank` 始终表示按 `total_tokens` 计算的全局名次，不随 `sortBy` 改变。

## 错误码

| 状态 | error | 触发条件 |
| --- | --- | --- |
| 400 | `invalid_request` | 请求体不是合法 JSON，或 JSON 之后还有多余内容 |
| 400 | `invalid_client_id` | `clientId` 不匹配 `^[A-Za-z0-9_-]{8,64}$`；`GET /usage/rank` 缺少该参数 |
| 400 | `invalid_client_secret` | `clientSecret` 不是 16-128 位可见 ASCII（不含空白） |
| 400 | `invalid_device_id` | `deviceId` 不是 8-64 位 `[A-Za-z0-9_-]` |
| 400 | `invalid_display_name` | trim 后不足 1 或超过 32 字符，或含控制字符 |
| 400 | `invalid_hour` | hourly.hour 不是合法小时或超出最近 7 天 |
| 400 | `invalid_hourly` | hourly 超过 72 条或数值超限/缺 requests |
| 400 | `invalid_totals` | totalTokens 与分项不一致、errors > requests 或有 Tokens 无 requests |
| 400 | `record_too_large` | 单条超过 20B Tokens、200k 请求或均次 5M |
| 400 | `daily_limit` | 单批量/单设备单日超过 20B 或单账号单日超过 50B |
| 409 | `device_limit` | 单账号设备数超过 10 |
| 400 | `stale_date` | 已有数据的设备修改 30 天前历史但未使用 replaceDevice |
| 400 | `invalid_range` | `range` 不在 `today` / `yesterday` / `7d` / `30d` / `all` 中 |
| 400 | `invalid_records` | `records` 超过 2000 条 |
| 400 | `invalid_date` | 不匹配 `YYYY-MM-DD`、不是合法日期、早于 `2000-01-01` 或晚于明天 |
| 400 | `invalid_model_name` | `modelName` 不足 1 或超过 128 字符，或含控制字符 |
| 400 | `invalid_number` | 数值含小数/指数、为负、超过 `1e15` |
| 400 | `invalid_sort` | `sortBy` 不在四种取值中 |
| 400 | `invalid_search` | `search` 超过 64 字符 |
| 400 | `invalid_page` | `page` 不是正整数 |
| 400 | `invalid_page_size` | `pageSize` 不在 1-200 |
| 403 | `invalid_secret` | 已注册 clientId 的 `clientSecret` 不匹配 |
| 404 | `not_found` | `/api/*` 下无此路由 |
| 405 | `method_not_allowed` | 路由存在但方法不支持 |
| 413 | `payload_too_large` | 请求体超过 8 MiB |
| 429 | `rate_limited` | 超过限流阈值 |
| 500 | `internal_error` | 服务端异常 |

## POST /api/v1/usage/report

上报一批按 `(date, modelName)` 聚合的用量，并返回上报者排名。首次出现的 `clientId` 自动注册；已注册则校验 secret。

请求体：

```json
{
  "clientId": "8e2f6d0c-1b6a-4c53-9a5f-2f4f2b9c7d11",
  "clientSecret": "64 位十六进制字符串",
  "deviceId": "9a7f2c3e-5b1d-4e8a-9c6f-1d2e3f4a5b6c",
  "displayName": "深夜敲码",
  "range": "7d",
  "records": [
    {
      "date": "2026-12-09",
      "modelName": "deepseek-v4.1-flash",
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

- `records` 1-2000 条；空数组合法（只注册 / 只查排名）。所有数值字段缺失按 0 处理。
- 每个数值必须是整数且 `0 <= n <= 1e15`。
- `date` 匹配 `^\d{4}-\d{2}-\d{2}$` 且为合法日期，范围 `2000-01-01` 至服务端今天 + 1 天。
- `modelName` 1-128 字符，`displayName`（trim 后）1-32 字符，均禁止控制字符。
- 同一 `(clientId, date, modelName)` 重复上报为整体覆盖，不累加；同一请求内同日同模型的多行会先求和再覆盖。同一批数据重复提交不会改变任何统计值。
- 每次成功上报更新昵称、`updated_at` 与 `last_reported_at`。
- 服务端不重算、不改写上报名义上的 `totalTokens`；`requests`/`errors` 按上报值存储。

成功 `200`：

```json
{
  "rank": 5,
  "totalUsers": 42,
  "myTokens": 2460000000,
  "range": "7d",
  "prevUser": {
    "displayName": "星河漫步",
    "tokens": 2472400000,
    "gapTokens": 12400000
  },
  "nextUser": {
    "displayName": "云上钓叟",
    "tokens": 2400000000,
    "leadTokens": 60000000
  },
  "leaderboardUrl": "https://your-domain.com/?me=8e2f6d0c-1b6a-4c53-9a5f-2f4f2b9c7d11",
  "updatedAt": "2026-12-09T18:30:00+08:00"
}
```

- `rank` 从 1 开始，排序规则：`total_tokens` 降序，相同按 `displayName` 升序、`clientId` 升序。
- `prevUser` 第一名时为 `null`；`nextUser` 最后一名时为 `null`。
- `gapTokens = prevUser.tokens - myTokens`；`leadTokens = myTokens - nextUser.tokens`。
- 未进入排名的上报者（本次没有任何正用量）：`rank = totalUsers + 1`、`myTokens = 0`、`prevUser`/`nextUser` 为 `null`。
- `leaderboardUrl` 由 `PUBLIC_URL` 生成；未配置时按请求 `Host` 与 `X-Forwarded-Proto`（无则按是否 TLS）推断。

错误：`400`（见错误码表）、`403 invalid_secret`、`413 payload_too_large`、`429 rate_limited`、`500 internal_error`。

## POST /api/v1/usage/retire

删除当前账号在指定设备上的全部用量与设备记录，用于更换账号或重置设备。需要 clientId、clientSecret 与 deviceId 三者匹配。

请求体：

```json
{
  "clientId": "8e2f6d0c-1b6a-4c53-9a5f-2f4f2b9c7d11",
  "clientSecret": "64 位十六进制字符串",
  "deviceId": "9a7f2c3e-5b1d-4e8a-9c6f-1d2e3f4a5b6c"
}
```

- 只删除 (clientId, deviceId) 的用量行与设备行，同一账号的其他设备不受影响。
- 删除后若该账号已无设备与用量，用户记录一并删除，排行榜不再显示。
- clientSecret 不匹配返回 403；账号不存在返回 200（幂等）。
- 同一 IP 与 clientId 共享上报限流额度。

成功 200：

```json
{ "ok": true }
```
## GET /api/v1/usage/rank

查询参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `clientId` | 是 | 8-64 位 `[A-Za-z0-9_-]` |
| `range` | 否 | 默认 `7d` |

响应结构与上报成功体一致：

```json
{
  "rank": 1,
  "totalUsers": 15,
  "myTokens": 4821300000,
  "range": "7d",
  "prevUser": null,
  "nextUser": {
    "displayName": "星河漫步",
    "tokens": 4310200000,
    "leadTokens": 511100000
  },
  "leaderboardUrl": "http://localhost:8080/?me=seed-user-01",
  "updatedAt": "2026-12-09T18:31:00+08:00"
}
```

`clientId` 未注册时仍返回 `200`：`rank = totalUsers + 1`、`myTokens = 0`、`prevUser`/`nextUser` 为 `null`，`leaderboardUrl` 正常生成。`updatedAt` 为本次计算时间。

错误：`400 invalid_client_id`、`400 invalid_range`、`429 rate_limited`。

## GET /api/v1/leaderboard

查询参数：

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `range` | `7d` | `today` / `yesterday` / `7d` / `30d` / `all` |
| `sortBy` | `total_tokens` | `total_tokens` / `output_tokens` / `requests` / `cache_hit_rate` |
| `search` | 空 | 按 `displayName` 不区分大小写包含匹配，最长 64 字符 |
| `page` | `1` | 大于等于 1 |
| `pageSize` | `50` | 1-200 |

排序规则：主键降序；相同按 `displayName` 升序、`clientId` 升序；`cache_hit_rate` 相同按 `totalTokens` 降序。只包含范围内 `SUM(total_tokens) > 0` 的用户。

```json
{
  "range": "7d",
  "sortBy": "total_tokens",
  "page": 1,
  "pageSize": 50,
  "total": 15,
  "totalUsers": 15,
  "items": [
    {
      "rank": 1,
      "clientId": "seed-user-01",
      "displayName": "星河漫步",
      "totalTokens": 4821300000,
      "inputTokens": 214000000,
      "cacheReadTokens": 4120000000,
      "cacheWriteTokens": 4210000,
      "outputTokens": 483190000,
      "cacheHitRate": 0.9512,
      "requests": 5120,
      "errors": 3,
      "topModel": "deepseek-v4.1-flash",
      "lastReportedAt": "2026-12-09T18:20:00+08:00"
    }
  ]
}
```

- `total` 为命中 `search` 的用户数；`totalUsers` 为范围内全部有正用量的用户数（不受 `search` 影响）。
- `cacheHitRate = cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`，分母为 0 时为 0，保留 6 位小数。
- `lastReportedAt` 无记录时为空字符串。

错误：`400 invalid_range`、`400 invalid_sort`、`400 invalid_search`、`400 invalid_page`、`400 invalid_page_size`。

## GET /api/v1/stats/global

查询参数：`range`（默认 `7d`）。

```json
{
  "range": "7d",
  "days": 7,
  "firstDate": "2026-12-03",
  "lastDate": "2026-12-09",
  "totalTokens": 5210300000,
  "avgDailyTokens": 744328571.43,
  "uncachedInputTokens": 231000000,
  "cacheReadTokens": 4410000000,
  "cacheWriteTokens": 5120000,
  "inputTokens": 4646120000,
  "outputTokens": 564180000,
  "avgDailyOutputTokens": 80597142.86,
  "cacheHitRate": 0.9492,
  "requests": 48210,
  "errors": 37,
  "successRate": 0.9992,
  "users": 15,
  "daily": [
    {
      "date": "2026-12-03",
      "uncachedInputTokens": 32100000,
      "cacheReadTokens": 630000000,
      "cacheWriteTokens": 720000,
      "outputTokens": 80500000,
      "totalTokens": 743420000,
      "requests": 6880,
      "errors": 5
    }
  ]
}
```

- `daily` 覆盖范围内每一天（含 0 值），按日期升序，长度等于 `days`。
- `inputTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens`（KPI「输入 Tokens（含缓存写入）」）。
- `cacheHitRate = cacheReadTokens / inputTokens`，分母 0 时为 0。
- `successRate = (requests - errors) / requests`，`requests` 为 0 时为 1。
- `avgDailyTokens = totalTokens / days`，`avgDailyOutputTokens = outputTokens / days`，保留 2 位小数。
- `users` 为范围内 `SUM(total_tokens) > 0` 的不同 clientId 数。
- `all`：从最早记录日到今天，超过 366 天时截断为最近 366 天，`firstDate` 为截断后首日；范围内无数据时 `days = 1`、`daily` 仅今天一条零值。

错误：`400 invalid_range`。

## GET /api/v1/stats/models

全站模型统计：按 `total_tokens` 降序返回最多 200 个模型，并给出窗口真实总量。

查询参数：`range`（默认 `7d`）。

```json
{
  "range": "7d",
  "totalTokens": 5210300000,
  "totalModels": 24,
  "truncated": false,
  "items": [
    {
      "modelName": "deepseek-v4.1-flash",
      "totalTokens": 3210000000,
      "inputTokens": 180000000,
      "cacheReadTokens": 2500000000,
      "cacheWriteTokens": 3200000,
      "outputTokens": 347000000,
      "cacheHitRate": 0.9346,
      "requests": 30210,
      "errors": 12,
      "users": 9,
      "avgTokensPerRequest": 106256.54,
      "share": 0.6161,
      "firstDate": "2026-12-03",
      "lastDate": "2026-12-09",
      "activeDays": 7
    }
  ]
}
```

- `totalTokens` 为窗口内全部模型（含未进入 `items` 的模型）的总 Tokens；`items` 内 `share` 以该值为分母。
- `totalModels` 为窗口内 `SUM(total_tokens) > 0` 的不同 `modelName` 数；`truncated = totalModels > 200`。
- `items` 最多 200 项，按 `totalTokens` 降序、`modelName` 升序；`truncated` 为 `true` 表示仍有模型未返回。
- `share = 模型 totalTokens / totalTokens`，分母为 0 时为 0，保留 6 位小数。
- `avgTokensPerRequest = 模型 totalTokens / 模型 requests`，分母为 0 时为 0，保留 2 位小数。
- `cacheHitRate = cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`，分母为 0 时为 0，保留 6 位小数。
- `firstDate` / `lastDate` 为该模型在窗口内的最早 / 最晚记录日；`activeDays` 为有记录的自然日数。
- `all` 与 `/stats/global` 同口径，最多回看 365 天。
- 窗口内无模型时返回 `200`：`items` 为空数组，`totalTokens = 0`、`totalModels = 0`、`truncated = false`。

错误：`400 invalid_range`。

## GET /api/v1/users/{clientId}/models

单个用户的模型历史，字段与 `/stats/models` 相同，另带 `clientId`。

查询参数：`range`（默认 `7d`）。

```json
{
  "clientId": "8e2f6d0c-1b6a-4c53-9a5f-2f4f2b9c7d11",
  "range": "7d",
  "totalTokens": 2460000000,
  "totalModels": 3,
  "truncated": false,
  "items": [
    {
      "modelName": "deepseek-v4.1-flash",
      "totalTokens": 2100000000,
      "inputTokens": 120000000,
      "cacheReadTokens": 1650000000,
      "cacheWriteTokens": 2100000,
      "outputTokens": 227000000,
      "cacheHitRate": 0.9320,
      "requests": 20100,
      "errors": 4,
      "users": 1,
      "avgTokensPerRequest": 104477.61,
      "share": 0.8537,
      "firstDate": "2026-12-03",
      "lastDate": "2026-12-09",
      "activeDays": 7
    }
  ]
}
```

- 只统计该 `clientId` 的行，`totalTokens`、`totalModels`、`truncated`、`share` 等字段口径同上。
- `users` 固定为 1；`clientId` 未注册或窗口内无数据时返回 `200` 空 `items`。
- `clientId` 缺失或为空时返回 `400 missing_client_id`。

错误：`400 missing_client_id`、`400 invalid_range`。

## GET /api/v1/health

```json
{
  "ok": true,
  "time": "2026-12-09T18:30:00+08:00"
}
```

## 静态站点

- `GET /` 返回内嵌的 `web/dist/index.html`。
- `GET /assets/*` 返回构建产物，`Content-Type` 按扩展名推断。
- 非 `/api/*` 的未知路径回退 `index.html`（SPA 路由）。
- 支持 `HEAD`；其他方法返回 `405`，带 `Allow: GET, HEAD`。

## 示例请求

```powershell
curl.exe -s http://127.0.0.1:8080/api/v1/health
curl.exe -s "http://127.0.0.1:8080/api/v1/leaderboard?range=7d&page=1&pageSize=50"
curl.exe -s "http://127.0.0.1:8080/api/v1/usage/rank?clientId=seed-user-01&range=7d"
curl.exe -s -X POST http://127.0.0.1:8080/api/v1/usage/report -H "Content-Type: application/json" --data-binary @report.json
```
