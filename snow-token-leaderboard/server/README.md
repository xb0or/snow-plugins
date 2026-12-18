# Snow Token 用量排行榜 · 服务端

Snow App「Token 用量排行榜」的远端服务端。Go 1.27 + chi + SQLite（modernc.org/sqlite，纯 Go，无 CGO），单二进制内嵌前端产物。

线上实例：<https://snow-token-leaderboard.fly.dev>

## Fly.io 部署

`fly.toml` 已配置新加坡区域、8080 内部端口、强制 HTTPS、常驻单机、`/data` 持久卷与健康检查。

```powershell
flyctl apps create snow-token-leaderboard
flyctl volumes create data --region sin --size 1 --app snow-token-leaderboard
cd server
flyctl deploy --remote-only --app snow-token-leaderboard --config fly.toml
```

写入演示数据（不占用主进程端口）：

```powershell
flyctl ssh console --app snow-token-leaderboard -C "sh -c 'timeout 8 /usr/local/bin/server --seed --addr 127.0.0.1:18089'"
```

查看日志与状态：

```powershell
flyctl logs --app snow-token-leaderboard --no-tail
flyctl status --app snow-token-leaderboard
```

卷 `data` 是唯一数据源，备份用 Fly 快照；单机 SQLite 不适合多实例水平扩容。

## 功能

- `POST /api/v1/usage/report`：按 `(date, modelName)` 聚合的用量上报，首次上报自动注册，重复上报整体覆盖（幂等）。
- `POST /api/v1/usage/retire`：删除当前账号在指定设备上的用量与设备记录，需 secret + deviceId。
- `GET /api/v1/usage/rank`：当前用户排名、上一名/下一名与差值。
- `GET /api/v1/leaderboard`：分页榜单，支持搜索与四种排序。
- `GET /api/v1/stats/global`：全站汇总与按日趋势（补零）。
- `GET /api/v1/health`：健康检查。
- `GET /`、`GET /assets/*`：内嵌前端静态站点，未知路径回退 `index.html`（SPA），支持 `HEAD`。

字段、路径、状态码、统计口径以 `../docs/CONTRACT.md` 为准，逐端点示例见 `API_SPEC.md`。

## 目录

```
server/
  cmd/server/main.go        进程入口：配置、seed、HTTP 服务、优雅关闭
  internal/config           环境变量与监听地址、时区
  internal/store            SQLite 打开/迁移/查询/UPSERT
  internal/api              路由、校验、鉴权、限流、CORS、响应
  internal/seed             固定随机种子的演示数据
  internal/web              embed + SPA 回退
  embed.go                  //go:embed all:web/dist
  web/dist                 前端构建产物（由 web/ 的 npm run build 生成）
  Dockerfile
  docker-compose.yml
  API_SPEC.md
```

## 本地运行

Go 未加入 PATH 时使用绝对路径：

```powershell
$env:Path="C:\Tools\go1.27.4\go\bin;$env:Path"
$env:GOPROXY="https://goproxy.cn,direct"
cd F:\desktop\code\snow-plugins\snow-token-leaderboard\server
go build ./...
go test ./...
go run ./cmd/server --seed --addr 127.0.0.1:8080
```

默认监听 `:8080`，数据库写入 `./data/leaderboard.db`（目录自动创建）。启动日志包含监听地址、DB 路径、时区、CORS 与 seed 统计，不输出任何 clientSecret。

`--seed` 生成 15 个固定身份（`seed-user-01` 至 `seed-user-15`，中文昵称，固定 secret）与最近 30 天、每人 2-5 个模型的数据，每用户使用独立设备 `seed-device-NN`。随机种子固定，可重复执行：`(client_id, device_id, date, model_name)` 整体覆盖，不新增用户，重复执行后总量不变。seed 完成后继续启动服务。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | 监听端口 |
| `DB_PATH` | `./data/leaderboard.db` | SQLite 文件路径，父目录自动创建 |
| `PUBLIC_URL` | 空 | `leaderboardUrl` 的站点根；空则按请求 `Host` + `X-Forwarded-Proto`（无则按 TLS）推断 |
| `ALLOWED_ORIGINS` | `*` | CORS 允许来源，逗号分隔；`*` 表示全部 |
| `TZ` | 系统时区 | 日期边界与时间输出所用时区，例如 `Asia/Shanghai` |

`TZ` 非法时回退系统本地时区并在日志中告警。二进制内嵌 `time/tzdata`，容器内无需额外安装时区库。

## 生成前端产物

`go:embed all:web/dist` 要求 `web/dist` 非空。仓库内保留了一个最小占位页用于编译；正式部署前在 `web/` 执行：

```powershell
cd F:\desktop\code\snow-plugins\snow-token-leaderboard\server\web
npm install
npm run build
```

产物覆盖 `web/dist` 后重新 `go build` 即内嵌进二进制。

## Docker

```powershell
cd F:\desktop\code\snow-plugins\snow-token-leaderboard\server
docker build -t snow-token-leaderboard:local .
docker run --rm -p 8080:8080 -v ${PWD}/data:/data -e TZ=Asia/Shanghai snow-token-leaderboard:local
```

或使用 compose：

```powershell
docker compose up -d --build
docker compose logs -f
```

Linux 宿主首次使用 bind mount 前先创建数据目录并交给容器内 UID 10001：

```bash
mkdir -p data && sudo chown -R 10001:10001 data
```

镜像三阶段：`node:22-alpine` 构建前端（有 `package-lock.json` 用 `npm ci`，否则 `npm install`，失败即构建失败）→ `golang:1.27` 以 `CGO_ENABLED=0` 编译 → `alpine:3.21` 运行。容器以 UID 10001 非 root 运行，`/data` 为持久化卷，暴露 8080。

## 单二进制构建

```powershell
$env:CGO_ENABLED="0"
go build -trimpath -ldflags="-s -w" -o dist/server.exe ./cmd/server
./dist/server.exe --addr 127.0.0.1:8080
```

交叉编译示例：

```powershell
$env:GOOS="linux"; $env:GOARCH="amd64"; go build -trimpath -ldflags="-s -w" -o dist/server ./cmd/server
```

无 CGO 依赖，二进制可直接拷贝到目标机器运行；SQLite 数据目录需要可写。

## 时区与日期

- `range` 的边界按服务端时区的自然日计算：`today` 为当天，`yesterday` 为前一天，`7d` 为今天与之前 6 天，`30d` 为今天与之前 29 天，`all` 上限为今天。
- 上报记录中的 `date` 由客户端按本地自然日生成，服务端只校验格式与范围（`2000-01-01` 至明天）。
- 时间字段（`updatedAt`、`lastReportedAt`、`time`）为 RFC3339，带服务端时区偏移，例如 `2026-12-09T18:30:00+08:00`。
- 建议服务端与客户端统一 `TZ=Asia/Shanghai`，避免跨日边界统计偏差。

## 反向代理

- 置于 Nginx/Caddy 之后时，建议显式设置 `PUBLIC_URL=https://your-domain.com`，`leaderboardUrl` 才不会依赖请求头推断。
- 未设置 `PUBLIC_URL` 时使用 `Host` 与 `X-Forwarded-Proto` 推断协议与站点根；请让代理传递 `Host` 与 `X-Forwarded-Proto`。
- 限流按 `Fly-Client-IP`（Fly 代理覆盖，客户端无法伪造）识别真实客户端，非 Fly 环境回退 `RemoteAddr`；每 IP 每分钟 30 次上报、每 clientId 每分钟 20 次。
- 请求体上限 8 MiB，由 `http.MaxBytesReader` 强制执行，超限返回 413。

## 数据库

- 表结构见 `../docs/CONTRACT.md` 第 5 节：`users`、`devices`、`usage_daily_models`（主键含 `device_id`），启动时幂等迁移；旧表自动重建并把历史行标记为 `legacy` 设备。
- WAL 模式、`busy_timeout=5000`、`foreign_keys=ON`、`synchronous=NORMAL`；连接池固定为单连接，写入串行化。
- 备份：停止写入后复制 `leaderboard.db`（及同目录 `-wal`、`-shm`），或使用 SQLite 在线备份工具。
- 同一 `(client_id, device_id, date, model_name)` 为整体覆盖写入；同一请求内同日同模型多行先求和；不同设备的数据按行累加。

## 限流与错误

| 端点 | 限制 |
| --- | --- |
| `POST /usage/report` | 每 IP 30 次/分钟、每 clientId 20 次/分钟 |
| `GET /usage/rank` | 每 IP 120 次/分钟 |

超限返回 `429`，响应头 `Retry-After: 30`。所有错误体为 `{"error":"code","message":"..."}`，完整错误码见 `API_SPEC.md`。

## 测试

```powershell
go test ./... -count=1
go vet ./...
```

覆盖：注册与重复上报幂等、同一请求同日同模型多行合并、多设备按账号叠加、legacy 行被设备上报替换、retire 只删本设备并清理空账号、排行榜 topModel、错误 secret 403、负值/小数/非法日期/超 2000 条 400、四种排序与分页搜索、rank 相邻用户与差值、四种 range 过滤、`stats/global` 补零与比率、限流 429 与窗口重置、seed 15 用户且重复执行不增长、embed 静态站点与 SPA 回退。旧表迁移已在线上部署时实测。
