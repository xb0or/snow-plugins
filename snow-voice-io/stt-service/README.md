# stt-service — 本地 whisper 转写服务

`snow-voice-io` 使用的本机语音转写服务，仅监听回环地址，音频不出本机。v2.1.0 起支持 CUDA 后端自动安装（`POST /backends/install`）、单飞后端探测与常驻推理进程空闲自动回收；v2.1.1 起转写与安装 / 切换串行化、模型下载锁内占位去重、POST 请求体统一限额并补全代理凭据脱敏。

服务端代码已内嵌在 `snow-voice-io.user.js` 中：脚本每次启动本地服务时会把 `stt_server.py` 写入服务目录（默认 `%USERPROFILE%\.snowapp\stt-service`，即 `~/.snowapp/stt-service`）并拉起 `python stt_server.py`。原独立面板已下架，服务管理（启动 / 停止 / 重启 / 模型 / 后端 / GPU 部署 / CUDA 安装）都在脚本设置弹层。本目录是 `stt_server.py` 与手动启动脚本 `start.ps1` 的源码存放处。

## 目录

```
stt-service/
  stt_server.py              服务本体（接收 base64 WAV → whisper.cpp → 返回文本）
  start.ps1                  命令行启动脚本（手动方式）
  README.md
```

运行时服务目录（默认 `%USERPROFILE%\.snowapp\stt-service`）首次启动后还会包含：

```
whisper/
  backends/cpu/whisper-cli.exe   自动下载的 CPU 运行时
  backends/cuda/                 可选：CUDA 后端（设置弹层「CUDA 加速」自动安装，或「让 AI 一键部署」/手动放入）
  backends/vulkan/               可选：Vulkan 后端（自行编译或「让 AI 一键部署」，官方无 Windows 预编译包）
  ggml-*.bin                     下载的模型
```

## 启动

**方式一：脚本设置（推荐）** — 在 `snow-voice-io` 设置弹层「本地服务」区点「启动」。脚本自动写出 `stt_server.py`；服务缺少后端时自动下载 CPU 运行时（约 8 MB），目录中没有模型时脚本自动下载内置推荐模型 `ggml-small-q5_1.bin`（约 190 MB）。GPU 后端可在「GPU 部署」用 AI 一键部署，或在「CUDA 加速」点「安装 CUDA 后端」自动安装（需要服务运行中）。

**方式二：命令行** — 在服务目录（或本目录）运行：

```powershell
.\start.ps1                       # 自动查找 whisper-cli 与 ggml 模型
.\start.ps1 -Port 8791
.\start.ps1 -Model "D:\whisper\ggml-small.bin"
```

## 接口

仅绑定 `127.0.0.1`，无鉴权，请求与响应均为 UTF-8 JSON，响应带 `Access-Control-Allow-Origin: *`。POST 请求体上限：`/transcribe` 16 MiB，其余 POST（`/backends`、`/backends/install`、`/models/*`）1 MiB；超限返回 413，`Content-Length` 缺失、非整数或负数返回 400，均为中文 `error`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/ping`、`/health` | 健康检查，返回 `ok` / `service` / `engine` / `backend` / `backendLabel` / `backendPreference` / `cli` / `server` / `resident` / `device` / `gpuBackends` / `model` / `modelPath` / `threads` / `t2s` / `models` / `proxy`（凭据脱敏为 `//***@`，覆盖密码含未转义 `@` 的 URL 与无 scheme 的 `user:pass@host:port`）/ `backendError` / `backendDetails`（`{cuda,vulkan,cpu}`）/ `gpu`（`{detected,name?,driver?,vramMiB?}`） |
| GET | `/backends` | 推理后端总览：`active` / `activeLabel` / `preference` / `resolved` / `probing` / `order` / `backends`（每项 `name` / `label` / `installed` / `gpuDll` / `probe` / `cudaFamily` / `missingDlls` / `hint` / `installable` / `installState` / `installVariant` / `installError`）/ `install`（`state` / `backend` / `variant` / `phase` / `received` / `total` / `files` / `error` / `verified` / `probe` / `startedAt` / `finishedAt`）/ `installable`（`cuda` 变体，`recommended` 按检测到的驱动动态选择：≥528.33 → `cuda12`，452.39–528.32 → `cuda11`，无 NVIDIA 或 <452.39 默认 `cuda12`；`vulkan.installable=false` 与 `reason`、`cpu`）/ `gpu` / `lastError` |
| GET | `/backends/install` | 当前后端安装任务状态：`{"install":{...}}` |
| POST | `/backends` | `{"mode":"auto|cuda|vulkan|cpu"}` 切换推理后端并重新探测 |
| POST | `/backends/install` | `{"backend":"cuda","variant":"auto|cuda12|cuda11","proxy":"","mirror":"official|ghproxy","reinstall":false}` 后台安装 CUDA 后端。启动返回 `{started:true,backend,variant,total,files}`；已安装 `cuda`、未传 `reinstall` 且非 `error` 时只重探并返回 `{reprobed:true,status}`；参数/显卡/驱动/磁盘不满足返回 400 中文 `error`；进行中 409 附 `install` 快照 |
| GET | `/models/catalog` | 可下载模型清单（9 项）与下载源列表 |
| GET | `/models/status` | 下载任务状态（`downloads` 下每项含 `state` / `received` / `total` / `error`）；`error` 文本中的代理凭据脱敏为 `//***@` |
| POST | `/models/download` | `{"name":"ggml-small-q5_1.bin","mirror":"official|hf-mirror|modelscope","proxy":"http://..."}` 启动下载；`modelscope` 未传 `proxy` 时直连；同模型下载中返回 409（handler 锁内先预留 `downloading` 状态，并发不会双启动） |
| POST | `/models/download-custom` | `{"url":"https://.../ggml-x.bin","name":"可选","proxy":"可选"}` 下载任意 ggml 模型 |
| POST | `/models/delete` | `{"name":"ggml-x.bin"}` 删除已装模型，返回 `fallbackModel` |
| POST | `/transcribe` | `{"audio_b64":"...","lang":"zh"}` → `{"text":"...","audioBytes":0,"exitCode":0,"mode":"resident|cli","backend":"cpu|cuda|vulkan"}`。请求体上限 16 MiB（`Content-Length` 超限返回 413 中文 `error`）；转写整段与后端切换、CUDA 安装的目录替换共用开关锁串行执行（安装或切换期间到达的转写会等待完成）；无模型 / 无可用后端（`error` 带后端诊断摘要）/ 转写失败返回 500 |

### 下载源

| 源 | 地址 | 备注 |
| --- | --- | --- |
| `official` | `huggingface.co/ggerganov/whisper.cpp` | 国内通常需代理 |
| `hf-mirror` | `hf-mirror.com/ggerganov/whisper.cpp` | 国内镜像 |
| `modelscope` | `modelscope.cn/models/iceCream2025/whisper.cpp` | **国内直连，默认不走代理** |

### 代理规则

`显式传入 > 环境变量 > Snow App 代理配置（~/.snow/proxy-config.json） > Windows 系统代理`。
`modelscope` 源在未显式指定代理时强制直连。CUDA 后端安装同样走该代理解析（`POST /backends/install` 的 `proxy` 为空时自动解析；`/ping` 返回的 `proxy` 已脱敏为 `//***@`）。脱敏同时覆盖密码含未转义 `@` 的 URL 与无 scheme 的 `user:pass@host:port` 形式，不误伤邮箱；模型下载与 CUDA 安装的错误信息同样脱敏。

### 模型生效规则

每次请求动态解析当前模型（`SNOW_WHISPER_MODEL` 指定且存在 → `whisper/` 子目录与自身目录中按文件名排序首个 `ggml-*.bin`），因此**删除或新增模型后无需重启服务**；若删除的是生效模型，会自动回退到下一个可用模型。服务启动早期即创建 `whisper/` 目录，模型统一下载到该目录。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `SNOW_STT_PORT` | 监听端口（默认 8791；命令行参数 `<port>` 优先） |
| `SNOW_STT_BACKEND` | 推理后端偏好（默认 `auto`，按 `cuda > vulkan > cpu` 自动择优；也可 `cuda` / `vulkan` / `cpu` 强制） |
| `SNOW_WHISPER_MODEL` | ggml 模型文件路径（该文件存在时优先） |
| `SNOW_STT_THREADS` | 推理线程数（默认逻辑核数 − 2，钳制在 4~16） |
| `SNOW_STT_T2S` | 繁体输出转简体：`auto`（默认，出现繁体专用字才转换）/ `off` / `force` |
| `SNOW_STT_IDLE_STOP` | 常驻 `whisper-server` 空闲自动退出秒数，默认 180，`0` 禁用（非法值或负数回落 180）；每 15 秒 watchdog 检查一次；推理进行中（`inflight > 0`）跳过回收 |

服务端不读取 `SNOW_WHISPER_CLI`：whisper-cli 由后端目录自动探测（`whisper/backends/<后端>/`，CPU 兼容旧布局 `whisper/bin/Release/`、`whisper/bin/` 或服务目录根）；`start.ps1` 的 `-WhisperCli` 仅会设置该环境变量，不改变后端选择。未设置 `SNOW_WHISPER_MODEL` 时，服务自动在 `whisper/` 子目录与自身目录中查找 `ggml-*.bin`。

## 模型

目录中默认没有模型；脚本自动下载内置推荐模型 `ggml-small-q5_1.bin`（约 190 MB）。`/models/catalog` 提供 9 个可选模型（顺序与文案）：

| 模型 | 体积 | 说明 |
| --- | --- | --- |
| `ggml-small-q5_1.bin` | 约 190 MB | 推荐：体积小、中文准，默认内置模型 |
| `ggml-medium-q5_0.bin` | 约 539 MB | 备选：中文最准，体积/内存/耗时约 small 量化版 2.5~3 倍 |
| `ggml-base-q5_1.bin` | 约 57 MB | 备选：体积最小、速度最快，中文错字明显 |
| `ggml-small.bin` | 约 488 MB | small 原版：实测识别与 q5_1 相同，体积约 2.6 倍 |
| `ggml-medium.bin` | 约 1.5 GB | medium 原版，更高精度，速度慢 |
| `ggml-large-v3-turbo-q5_0.bin` | 约 574 MB | turbo 量化版：直接输出简体，CPU 上比 small 慢约 4~5 倍 |
| `ggml-large-v3-turbo.bin` | 约 1.6 GB | 大模型加速版：实测精度与 q5_0 相同，内存约 1.8 GB |
| `ggml-large-v3.bin` | 约 3.1 GB | 最高精度，很慢 |
| `ggml-large-v3-q5_0.bin` | 约 1.1 GB | large-v3 量化版 |

推荐保持默认 `ggml-small-q5_1.bin`；需要更高中文准确率时选 `ggml-medium-q5_0.bin`（体积、内存与耗时约 2.5~3 倍）；磁盘或内存极度受限可选 `ggml-base-q5_1.bin`（错字明显）。繁简由 `SNOW_STT_T2S` 处理（默认 `auto`）。

可在脚本「模型库」下载或删除模型；也可手工把 `ggml-*.bin` 放到 `whisper/` 目录。服务按文件名排序取第一个 `ggml-*.bin`，或用 `SNOW_WHISPER_MODEL` 显式指定。模型下载源见上表；也可直接调用 `POST /models/download` 或 `POST /models/download-custom`。

## 内存与并发

- HTTP 层为 `ThreadingHTTPServer`，转写串行（全局 `_lock`，同一时刻只跑一个 whisper 推理）；`/transcribe` 整段与后端切换、CUDA 安装的目录替换共用开关锁 `_switch_lock`，串行执行且无死锁（安装或切换期间到达的转写会等待完成）；模型下载与 CUDA 安装各自在后台线程执行。
- 后端探测单飞：同一时刻只跑一个 whisper-cli，`resolve_backend` / `ensure_backend_probing` 通过 Condition 等待并复用结果；探测失败后 10 秒节流，避免反复拉起 whisper-cli；等待探测上限 600 秒，超时返回失败摘要；探测线程启动失败自动复位 `probing` 并通知等待方；显式 `cpu` / `vulkan` 偏好下安装后的探测同样经单飞协调。启动内存峰值约 515 MB WS（此前双并发约 994 MB），探测耗时在空闲机器上约 5–10 秒，高负载时可能 20–30 秒以上（此前 13–44 秒）。
- 常驻 `whisper-server` 空闲超过 `SNOW_STT_IDLE_STOP`（默认 180 秒，0 禁用）由 15 秒 watchdog 调用 `reap_if_idle` 回收；`_Resident` 维护 `inflight` 计数（推理入口递增、`finally` 递减），推理进行中 `reap_if_idle` 直接跳过，不会误杀在途推理；空闲时只保留 python 服务（约 38 MB WS / 25 MB Private，此前常驻约 469 MB WS），下一次请求重新加载模型约多 0.8–1.3 秒。
- 探测子进程与常驻 `whisper-server` 均绑定 Windows Job（`KILL_ON_JOB_CLOSE`），停止 python 服务后子进程随之退出，无残留。
- 请求体上限：`/transcribe` 为 16 MiB（`MAX_BODY_BYTES`），其余 POST（`/backends`、`/backends/install`、`/models/*`）为 1 MiB（`MAX_JSON_BYTES`）；超限返回 413，`Content-Length` 缺失、非整数或负数返回 400，读入后再次校验长度，均为中文 `error`。CORS 仍为 `*`。
- 模型下载去重：`/models/download` 与 `/models/download-custom` 在锁内先预留 `downloading` 状态再启动线程，双击或并发请求同名模型只有一个线程执行（另一个 409）；线程启动失败回滚为 `error`。
- CUDA 安装安全：开始前清理 `backends/.tmp/`、旧 `.staging-*` 与 `cuda.old-*` 残留；解压与校验使用 staging + zip-slip / 绝对路径 / 盘符 / commonpath 防护与 2 GB 上限；CPU 运行时自动安装复用同一套安全解压与 staging 替换；安装失败或 `PermissionError` 回滚旧后端目录。
- 线程数：`SNOW_STT_THREADS` 默认逻辑核数 − 2（钳制 4~16）；实测 threads=4 与 10 的常驻内存仅差约 2 MB，但耗时约慢 1.8 倍，不建议为省内存调小线程数。

## 限制与安装说明

- 目录中默认只有 CPU 运行时（首次启动自动下载 `whisper-bin-x64.zip`，约 8 MB）；GPU 后端需安装。
- **CUDA 包差异（whisper.cpp v1.9.2）**：`whisper-cublas-12.4.0-bin-x64.zip`（670,611,449 B，解压约 1.1 GiB）自包含 CUDA 12 运行时与 cuBLAS，最低驱动 528.33；`whisper-cublas-11.8.0-bin-x64.zip`（269,446,789 B，解压约 1.24 GB）缺 cuBLAS，需补 `cublas64_11.dll` / `cublasLt64_11.dll` / `nvblas64_11.dll`（来自 PyPI `nvidia-cublas-cu11` 11.11.3.6 wheel，427,234,740 B），最低驱动 452.39。`POST /backends/install` 的 `variant=auto` 按 `nvidia-smi` 驱动版本选择（≥528.33 → `cuda12`，≥452.39 → `cuda11`），`GET /backends` 的 `installable.cuda.recommended` 同样按驱动动态选择（无 NVIDIA 或驱动 <452.39 默认 `cuda12`），自动完成下载、抽取 DLL、校验、替换与重新探测。
- **CUDA 安装要求**：服务运行中、检测到 NVIDIA 显卡与满足阈值的驱动；服务目录所在磁盘可用空间 ≥ 下载字节 + 解压字节 + 200 MB（`cuda12` 实际需求约 1.92 GiB，`cuda11` 约 2.00 GiB，建议预留约 2.0 GiB）；下载走 `mirror`（`official` 或 `ghproxy`）与代理（优先级同上），wheel 先直连清华镜像、失败回退 `files.pythonhosted.org` 经代理；下载与安装校验期望字节与 zip CRC，失败清理临时文件并回滚旧后端目录。Windows 下文件被占用会返回中文提示（`PermissionError`）。安装成功但模型缺失时 `verified` 为 `null`，模型就绪后自动重探。
- **Vulkan**：whisper.cpp 官方无 Windows 预编译包，`installable:false`，需自行编译（`cmake -B build -DGGML_VULKAN=ON -DCMAKE_BUILD_TYPE=Release`，需 Vulkan SDK 的 glslc 与 CMake + Visual Studio 生成器，系统需 `vulkan-1.dll`）或使用插件「让 AI 一键部署」。Vulkan 目录若已有 `ggml-vulkan.dll` 与 `whisper-cli.exe`，仍按既有探测流程验证。
- **许可**：whisper.cpp 为 MIT；CUDA 运行时与 cuBLAS 来自 NVIDIA 官方发布包与 PyPI wheel，适用 NVIDIA CUDA EULA。
- 仅绑定 `127.0.0.1`，不对外暴露；服务无状态：不写配置 / 状态文件，删除进程即停止；下载的运行时与模型保存在服务目录。
