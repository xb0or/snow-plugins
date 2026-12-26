# 语音输入（Voice Input）

Snow App 客户端脚本，提供语音输入。v2.0.0 起为单插件：已移除 AI 回复朗读（TTS），原「本地语音服务」面板已下架，服务管理并入本脚本设置弹层。v2.1.0 起提供 GPU 推理后端一键部署（AI 指引）与 CUDA 后端自动安装；v2.1.1 修复长录音本地转写超时、安装与转写并发、下载竞态等问题。

转写引擎二选一：本地 whisper（脚本内嵌服务，首次启动自动下载运行时与内置推荐模型，推理后端支持 CPU / CUDA / Vulkan）或外部语音识别 API（OpenAI 兼容 / JSON，自带 API Key）。

## 功能

- **语音输入**：点击输入栏麦克风按钮开始录音，再次点击（或点浮标按钮）结束；录音在本地编码为 16kHz 单声道 WAV，发送到当前引擎转写，文本回填输入框。
- **转写引擎**：设置弹层里切换「本地 whisper」或「外部 API」。
- **录音快捷键**（可自定义，默认不设置）：在设置里点按钮后直接按键即可改键，支持任意组合键，也支持**单键**（如 `F2`、`\``）。默认留空以免与 Snow App 自带快捷键冲突。单键只在焦点不在输入框、且设置弹层未打开时生效，因此不会吃掉正常打字。
- **静音自动停止**：能量式 VAD，识别到人声后连续静音达到设定时长即自动结束录音并转写；一直没说话则给更长的思考时间（8 秒起）再收工。
- **分段实时出字**（可关）：在静音边界把已录语音切段送识别，边录边插入，不必等整段结束。切段只在静音处发生，避免把词切两半；上一段没识别完就继续攒着，不会堆任务。
- **设置弹层**：输入栏齿轮按钮或 `GM_registerMenuCommand`（脚本菜单）打开，分为「语音输入」「本地服务」「模型库」「外部 API」区块；配色跟随宿主主题，图标为内嵌官方 Lucide SVG。本地服务区提供启动 / 停止 / 重启 / 状态检测与推理后端切换，并新增「GPU 部署」（`让 AI 一键部署`、`复制指引`）与「CUDA 加速」（`安装 CUDA 后端` / `重新安装 CUDA`，显示安装阶段、进度与诊断）；模型库提供模型下载、进度与删除；外部 API 区提供协议、接口地址、API Key、模型与测试按钮。

## 架构

```
录音(getUserMedia + ScriptProcessor) → 降采样 16kHz → WAV
  ├ 本地引擎：base64 → 原生 XMLHttpRequest POST http://127.0.0.1:8791/transcribe（按最长录音动态超时）→ 本机 whisper.cpp
  └ 外部引擎：协议 openai（multipart）/ json（audio_b64 + Bearer）→ 外部识别接口
  → {"text":"..."} → snow.client.insertInputText(text)
```

本地引擎的 whisper 服务由脚本管理：`stt_server.py` 内嵌在用户脚本中，每次启动本地服务时写到服务目录（默认 `~/.snowapp/stt-service`，Windows 下 `%USERPROFILE%\.snowapp\stt-service`）并拉起 `python stt_server.py`。本地 `/transcribe` 使用原生 `XMLHttpRequest`，超时按 `min(600, max(120, 最长录音秒数 + 120))` 秒动态设置（60 秒录音 180 秒，300 秒录音 420 秒，上限 600 秒），避免宿主 `snow.fetch` 固定 30 秒超时导致长录音或大模型丢字。外部引擎的 `openai` 协议使用原生 `XMLHttpRequest` + `FormData`（宿主 `snow.fetch` 只接受字符串或 `URLSearchParams` 请求体），`json` 协议使用 `snow.fetch` POST JSON（`audio_b64`、`lang`、`model`，`Authorization: Bearer`）。

## 安装

1. 插件 → 插件列表 → 脚本插件 → 导入文件，选择 `snow-voice-io.user.js`；或等插件市场索引刷新后一键安装。
2. 会话中也可用 `config-manage` 安装：`action=set`、`scope=userscripts`、`key=new`、`value={"sourcePath":"<snow-voice-io.user.js 绝对路径>"}`。
3. 已安装旧版时，以原 `scriptId` 作为 `key` 并传 `value={"sourcePath":"<绝对路径>"}` 覆盖更新；原 `svo.config` 保留并自动迁移（旧转写地址解析为本地服务端口）。

## 首次使用

前置条件：系统 PATH 中有 Python 3（本地服务通过 `python stt_server.py` 运行）。使用外部 API 引擎不需要 Python 与本地服务。

1. 点输入栏麦克风旁的齿轮打开设置 →「本地服务」→「启动」。
   - 脚本把内嵌的 `stt_server.py` 写入服务目录（默认 `%USERPROFILE%\.snowapp\stt-service`，可在设置里修改）。
   - 服务启动后没有可用后端时，会自动下载 CPU 版 whisper 运行时（`whisper-bin-x64.zip`，约 8 MB，来自 whisper.cpp GitHub 发布页 v1.9.2）。
   - 服务就绪且目录中没有模型时，脚本自动下载内置推荐模型 `ggml-small-q5_1.bin`（约 190 MB，默认走 modelscope 国内直连，下载进度显示在模型库）。
2. 在「模型库」可以切换下载源（`modelscope` / `hf-mirror` / `official`）与下载代理、下载其他模型或删除已装模型。删除当前生效模型后，服务会自动回退到目录中下一个可用模型，无需重启。
3. 在「本地服务」区「检测」确认推理后端与模型就绪。
4. 需要 GPU 加速时，在「本地服务」区使用「CUDA 加速」自动安装 NVIDIA CUDA 后端，或使用「GPU 部署」的 `让 AI 一键部署` / `复制指引`（见「推理后端与 GPU 部署」）。

模型库（以服务端 `/models/catalog` 为准，共 9 项，按目录顺序）：

| 模型 | 体积 | 说明 |
| --- | --- | --- |
| `ggml-small-q5_1.bin` | 约 190 MB | 推荐：体积小、中文准，默认内置模型（首次启动自动下载） |
| `ggml-medium-q5_0.bin` | 约 539 MB | 备选：中文最准，体积/内存/耗时约 small 量化版 2.5~3 倍 |
| `ggml-base-q5_1.bin` | 约 57 MB | 备选：体积最小、速度最快，中文错字明显 |
| `ggml-small.bin` | 约 488 MB | small 原版：实测识别与 q5_1 相同，体积约 2.6 倍 |
| `ggml-medium.bin` | 约 1.5 GB | medium 原版，更高精度，速度慢 |
| `ggml-large-v3-turbo-q5_0.bin` | 约 574 MB | turbo 量化版：直接输出简体，CPU 上比 small 慢约 4~5 倍 |
| `ggml-large-v3-turbo.bin` | 约 1.6 GB | 大模型加速版：实测精度与 q5_0 相同，内存约 1.8 GB |
| `ggml-large-v3.bin` | 约 3.1 GB | 最高精度，很慢 |
| `ggml-large-v3-q5_0.bin` | 约 1.1 GB | large-v3 量化版 |

推荐结论：默认保持 `ggml-small-q5_1.bin`。实测（7 条中文语音、174 参考字，T2S 转简后）`ggml-medium-q5_0.bin` 实质错字 2 处（最准，但体积、常驻内存与耗时约为 small 量化版的 2.5~3 倍）；`ggml-small-q5_1.bin` 与 `ggml-large-v3-turbo-q5_0.bin` 同为 4 处（turbo 在 CPU 上慢约 4~5 倍、常驻内存约 630 MB）；`ggml-base-q5_1.bin` 11 处。`ggml-small.bin`（f16）与 `ggml-small-q5_1.bin` 7/7 条输出逐字相同，`ggml-large-v3-turbo.bin`（f16）与 `ggml-large-v3-turbo-q5_0.bin` 逐字相同，仅更占内存。繁简转换由 `SNOW_STT_T2S=auto` 负责，模型本身输出繁体时会自动转简。

下载按 `Content-Length` 校验完整性，断流会如实报错而不是留下残缺文件；也可用 `POST /models/download-custom` 下载任意 URL 的 ggml 模型。同一模型下载中再次发起返回 409（服务端在锁内先预留 `downloading` 状态，双击或并发请求只会启动一个下载线程；线程启动失败回滚为 `error`）；错误信息中的代理凭据脱敏为 `//***@`；服务启动早期就创建 `whisper/` 目录，模型统一下载到该目录。

## 外部 API

在设置弹层「外部 API」区把引擎切到「外部 API」后，录音直接发往所填接口，不经过本地服务。

| 项 | 说明 |
| --- | --- |
| 协议 | `openai`：multipart/form-data，字段 `file`（WAV）、`model`、`language`、`response_format=json`，适用于 OpenAI 兼容的 `/audio/transcriptions` 接口。`json`：POST JSON `{"audio_b64":"...","lang":"...","model":"..."}`。 |
| 接口地址 | 外部识别接口完整 URL |
| API Key | 放进请求头 `Authorization: Bearer <API Key>`，只保存在本机配置 |
| 模型 | 接口要求的模型名 |
| 测试按钮 | 发送一段短音频验证配置并显示结果 |

两种协议都从响应 JSON 的 `text` 字段取转写文本。启用外部 API 时，录音音频会发送到所填接口。

## 本地服务 HTTP 接口

供其他程序或脚本调用。服务仅监听回环地址 `127.0.0.1`（默认端口 `8791`），请求与响应均为 UTF-8 JSON，无鉴权，响应带 `Access-Control-Allow-Origin: *`。POST 请求体上限：`/transcribe` 16 MiB，其余 POST（`/backends`、`/backends/install`、`/models/*`）1 MiB；超限返回 413，`Content-Length` 缺失、非整数或负数返回 400，均为中文 `error`。

| 方法 | 路径 | 请求 / 响应 |
| --- | --- | --- |
| GET | `/ping`、`/health` | 返回服务状态：`ok`、`service`、`engine`、`backend`、`backendLabel`、`backendPreference`、`cli`、`server`、`resident`、`device`、`gpuBackends`、`model`、`modelPath`、`threads`、`t2s`、`models`（`[{name,path,size}]`）、`proxy`（凭据脱敏为 `//***@`，覆盖密码含未转义 `@` 的 URL 与无 scheme 的 `user:pass@host:port`）、`backendError`（无可用后端时的原因摘要，或等待识别模型/探测中的提示）、`backendDetails`（`{cuda,vulkan,cpu}` 各后端探测失败或静态诊断说明）、`gpu`（`{detected,name?,driver?,vramMiB?}`，未检测到 NVIDIA 时 `detected:false`）；运行时未就绪时 `cli` / `server` / `backend` 为 `null` |
| GET | `/backends` | 后端总览：`active`、`activeLabel`、`preference`、`resolved`、`probing`、`order`、`backends`（每项 `name`、`label`、`installed`、`gpuDll`、`probe`、`cudaFamily`（`"11"` / `"12"` / `null`）、`missingDlls`、`hint`、`installable`、`installState`（`idle|downloading|extracting|verifying|swapping|probing|done|error`）、`installVariant`、`installError`）、`install`（`{state,backend,variant,phase,received,total,files:[{name,received,total}],error,verified,probe,startedAt,finishedAt}`，时间戳为 epoch 秒）、`installable`（`cuda:{installable:true,recommended, variants:[{id,label,downloadBytes,diskBytes,minDriver}]}`，`recommended` 按检测到的驱动动态选择：≥528.33 为 `cuda12`，452.39–528.32 为 `cuda11`，无 NVIDIA 或 <452.39 默认 `cuda12`；`vulkan:{installable:false,reason}`、`cpu`）、`gpu`、`lastError` |
| GET | `/backends/install` | 当前后端安装任务状态：`{"install":{...}}`（字段同 `/backends` 的 `install`） |
| POST | `/backends` | 请求 `{"mode":"auto|cuda|vulkan|cpu"}`；返回 `{"switched":true,"mode":"...","status":{...}}`，未知后端返回 400 |
| POST | `/backends/install` | 请求 `{"backend":"cuda","variant":"auto|cuda12|cuda11","proxy":"可选","mirror":"official|ghproxy","reinstall":false}`。`variant=auto` 按 `nvidia-smi` 驱动版本选择：≥528.33 选 `cuda12`，≥452.39 选 `cuda11`。启动返回 200 `{"started":true,"backend":"cuda","variant","total","files"}`；已安装 `cuda`、未传 `reinstall:true` 且当前安装状态不是 `error` 时只重新探测并返回 200 `{"reprobed":true,"status":{...}}`；参数不合法、非 NVIDIA、驱动过旧、磁盘不足或 `vulkan` 返回 400 中文 `error`；已有安装任务进行中返回 409 并附 `install` 快照 |
| GET | `/models/catalog` | `{"catalog":[{name,size,note} × 9],"mirrors":["official","hf-mirror","modelscope"]}` |
| GET | `/models/status` | `{"downloads":{"<模型名>":{"state":"downloading|done|error","received":0,"total":0,"error":null}}}`；`done` / `error` 条目保留到删除或重启服务；`error` 文本中的代理凭据脱敏为 `//***@` |
| POST | `/models/download` | 请求 `{"name":"ggml-small-q5_1.bin","mirror":"modelscope","proxy":"可选"}`；`name` 必须来自 catalog；`mirror` 默认 `official`，`modelscope` 未传 `proxy` 时直连；返回 `{"started":true,"name","mirror","direct"}`；同模型下载中返回 409（锁内先占位去重，并发不会双启动） |
| POST | `/models/download-custom` | 请求 `{"url":"https://.../ggml-x.bin","name":"可选","proxy":"可选"}`；`name` 自动补 `.bin`；返回 `{"started":true,"name","url"}` |
| POST | `/models/delete` | 请求 `{"name":"ggml-x.bin"}`；返回 `{"deleted":true,"name","fallbackModel"}`；下载中 409，不存在 404 |
| POST | `/transcribe` | 请求 `{"audio_b64":"<16kHz 单声道 WAV 的 base64>","lang":"zh"}`；请求体上限 16 MiB，`Content-Length` 超限返回 413 与中文 `error`（不读取请求体）；转写整段与后端切换、CUDA 安装的目录替换共用开关锁串行执行（安装或切换期间到达的转写会等待完成）；返回 `{"text":"...","audioBytes":0,"exitCode":0,"mode":"resident|cli","backend":"cpu|cuda|vulkan"}`；无模型 / 无可用后端（`error` 附带后端诊断摘要）/ 转写失败返回 500 与 `error` |

并发与资源：转写串行执行（同一时刻只跑一个 whisper 推理）；`/transcribe` 整段与后端切换、CUDA 安装的目录替换共用开关锁，串行执行且无死锁（转写等待安装/切换完成，不会被杀或返回 500）；后端探测单飞（同一时刻只跑一个 whisper-cli，等待上限 600 秒，探测线程启动失败自动复位状态）；模型下载与服务端 CUDA 安装均在后台线程执行，接口立即返回，模型下载在锁内先占位去重；常驻推理进程空闲 180 秒自动退出，推理进行中不回收（见「内存与常驻行为」）。

## 依赖与边界（实测结论）

- 录音为浏览器标准 API，脚本内完成，无外部依赖。
- 本地转写依赖本机 whisper 服务（默认 `127.0.0.1:8791`，仅回环监听）。脚本内嵌服务代码，不内嵌模型；运行时与模型下载到服务目录。
- **不使用** WebAssembly / Transformers.js：Snow App 构建禁用了 WASM 代码生成（`Wasm code generation disallowed by embedder`），且远程 ESM import 被 CSP 拦截，故浏览器内本地推理不可行。
- **不使用** Web Speech 语音识别：Electron 构建下 `SpeechRecognition` 立即返回 `network` 错误。
- 外部 API 引擎不依赖本地服务；`openai` 协议走原生 `XMLHttpRequest`，能否直连取决于目标接口的 CORS 设置；`json` 协议走宿主 `snow.fetch`。
- `让 AI 一键部署` 只生成并填入/复制部署提示词，实际检查显卡、下载后端包或编译 Vulkan、验证与回滚由 AI 在宿主终端与文件权限下完成，需要 AI 具有本机终端与文件读写权限。
- CUDA 自动安装由本地服务执行，要求服务正在运行、检测到 NVIDIA 显卡与满足阈值的驱动，且服务目录所在磁盘有足够空间：`cuda12` 下载 670,611,449 B（约 640 MiB）+ 解压约 1.1 GiB，建议预留约 2.0 GiB 可用空间（安装前按下载 + 解压 + 200 MB 检查，实际约 1.92 GiB）；`cuda11` 下载 269,446,789 B + 427,234,740 B wheel，解压约同量级，同样预留约 2 GiB（实际约 2.00 GiB）。Vulkan 无官方 Windows 预编译包，不能自动安装。

## 环境变量

服务端读取的环境变量（脚本启动服务时会按设置传入对应值）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SNOW_STT_PORT` | `8791` | 监听端口 |
| `SNOW_STT_BACKEND` | `auto` | 推理后端：`auto` 按 `cuda > vulkan > cpu` 自动择优，也可强制 `cuda` / `vulkan` / `cpu` |
| `SNOW_WHISPER_MODEL` | 空 | 指定 ggml 模型路径，文件存在时优先；未指定或不存在时回退到服务目录扫描 |
| `SNOW_STT_THREADS` | 逻辑核数 − 2 | 推理线程数（钳制 4~16） |
| `SNOW_STT_T2S` | `auto` | 繁体输出转简体：`auto` 只在出现繁体专用字时转换、`off` 关闭、`force` 无条件转换 |
| `SNOW_STT_IDLE_STOP` | `180` | 常驻 `whisper-server` 空闲自动退出秒数，0 禁用（非法值或负数回落 180）；watchdog 每 15 秒检查一次；推理进行中（`inflight > 0`）跳过回收 |

`SNOW_STT_T2S` 走 Windows 内置 NLS 表（`LCMapStringW`）做繁→简，不引入第三方依赖；该逐字表对「一对多」的繁体字（实测 後/麪/徵）不转换，服务端另补了一张 3 条的小映射表。

## 推理后端与 GPU 部署

后端以运行时目录隔离，放在服务目录的 `whisper/backends/<名字>/` 下，各自含一套 `whisper-cli` / `whisper-server` 与 `ggml-*.dll`，共用 `whisper/` 下的 ggml 模型：

| 后端 | 覆盖硬件 | 获取方式 |
| --- | --- | --- |
| `cuda` | NVIDIA | 设置「CUDA 加速」自动安装，或「让 AI 一键部署」，或手动放置官方预编译包。whisper.cpp v1.9.2 的 `whisper-cublas-12.4.0-bin-x64.zip`（约 670 MB）自包含 cuBLAS，最低驱动 528.33；`whisper-cublas-11.8.0-bin-x64.zip`（约 269 MB）缺 cuBLAS，自动安装会另从 PyPI 下载 `nvidia-cublas-cu11` 11.11.3.6 wheel（约 427 MB）并抽取 `cublas64_11.dll` / `cublasLt64_11.dll` / `nvblas64_11.dll`，最低驱动 452.39。缺 cuBLAS 时官方 11.8.0 包会静默回退 CPU |
| `vulkan` | AMD / Intel / NVIDIA 通用 | 官方无 Windows 预编译包（`installable:false`）。用「让 AI 一键部署」编译安装（`-DGGML_VULKAN=ON`，需 Vulkan SDK 提供 glslc 与 CMake + Visual Studio 生成器），或自行编译后把产物平铺到 `whisper/backends/vulkan/`；系统需存在 `vulkan-1.dll` 与可用 Vulkan 设备 |
| `cpu` | 任意 | 兜底，永远可用；首次启动没有可用后端时自动下载（约 8 MB）；兼容旧的 `whisper/bin/Release` 布局 |

启动时按 `cuda > vulkan > cpu` 顺序探测，**每个候选真跑一次转写**，并检查日志里是否出现对应后端的设备标识（`CUDA0` / `Vulkan0`）：whisper 在 GPU 后端失败时会静默回退 CPU，只看文件存在或退出码会误判。第一个通过的即当前后端；全部失败则如实报错，不做假成功。探测单飞并在失败后节流 10 秒（显式 `cpu` / `vulkan` 偏好下安装后的探测也经同一单飞协调；等待上限 600 秒，超时返回失败摘要；探测线程启动失败会复位状态并通知等待方），`/ping` 的 `backendError` / `backendDetails` 与 `/backends` 每后端的 `probe` / `cudaFamily` / `missingDlls` / `hint` 给出具体失败原因（缺 DLL、版本错配、0xC0000135 缺依赖 DLL、驱动/设备问题等）。设置里的「推理后端」可改为自动或强制某个后端，切换会重新探测并重启常驻推理进程（切换与转写共用开关锁）。

### CUDA 自动安装

设置「本地服务」区的「CUDA 加速」行：

- 按钮状态：未安装为 `安装 CUDA 后端`，已安装为 `重新安装 CUDA`，安装中为 `安装中…`（禁用），错误后为 `重试安装 CUDA`；未检测到 NVIDIA、驱动过旧或无法自动安装时按钮禁用并提示改用「让 AI 一键部署」。
- 进度与结果：显示下载中 / 解压中 / 校验中 / 替换后端 / 探测中五个阶段，附百分比、已下载/总字节（MB）与多文件数量；完成后显示「CUDA 后端已安装并通过探测」（`done` 且 `verified:true`），`verified:false` 或 `error` 时显示原因与重试；诊断区显示 `hint`、`missingDlls`、`cudaFamily`；当前推理后端固定为 `cpu` 时提示切换为自动/CUDA。
- 安装流程：清理 `.tmp/`、旧 `.staging-*` 与 `cuda.old-*` 残留 → 按 `variant` 选包 → 4 路 Range 并发下载（服务器不支持 Range 时回退单流）→ 解压拍平到 staging（zip 校验、防路径穿越、2 GB 上限）→ 校验必需文件与大小下限 → 停止常驻推理进程、旧目录改名备份、替换目录（失败还原回滚，与转写共用开关锁串行）→ 单飞重新探测。CPU 运行时自动安装的解压同样复用这套安全解压（zip-slip / 绝对路径 / 盘符 / commonpath 校验与 staging 替换）。安装期间禁用启动 / 停止 / 重启、模型与后端下拉、CUDA 按钮、模型下载 / 删除 / 自定义下载与「检测」按钮，并禁用麦克风按钮、阻止录音与快捷键（提示「CUDA 后端安装中，请稍候再录音」）；轮询 1.2 秒，状态 toast 仅提示一次；安装请求响应异常或超时后自动刷新 `/backends`，服务端仍在安装时恢复轮询与提示；关闭弹层后由后台 1.2 秒 watcher 继续刷新，安装结束后恢复全部按钮。
- 变体与体积：`cuda12`（驱动 ≥528.33 时推荐）单包 670,611,449 B（约 640 MiB），解压约 1.1 GiB（1,182,142,976 B），最低驱动 528.33；`cuda11`（驱动 452.39–528.32 时推荐）为 269,446,789 B 的包 + 427,234,740 B 的 wheel，解压约 1.24 GB（1,241,056,256 B），最低驱动 452.39。安装前检查可用磁盘 ≥ 下载字节 + 解压字节 + 200 MB：`cuda12` 实际需求约 1.92 GiB，`cuda11` 约 2.00 GiB，建议预留约 2.0 GiB 可用空间。
- 下载源与代理：`mirror` 默认 `official`（GitHub 直连或经解析到的代理），可选 `ghproxy`（`gh-proxy.com` 前缀，失败自动回退官方 URL）；package 固定 whisper.cpp v1.9.2，不查询 GitHub API。PyPI wheel 先直连清华镜像，失败回退 `files.pythonhosted.org` 经代理；代理优先级与模型下载相同（显式传入 > 环境变量 > Snow App 代理 > Windows 系统代理），错误信息中的代理凭据脱敏为 `//***@`（覆盖密码含未转义 `@` 的 URL 与无 scheme 的 `user:pass@host:port`，不误伤邮箱）。
- `verified` 语义：`true` 探测通过；`false` 已安装但探测失败（保留文件，`error` / `probe` 带原因）；`null` 尚未有模型、待模型就绪后自动重探。界面在快照 `done` 时仍以实时 `/backends` 的 `installed` 与 `probe` 校验（探测失败或目录被删会如实显示，不沿用陈旧成功状态）。
- 已安装过 `cuda` 时点「重新安装 CUDA」会带 `reinstall:true` 重新下载并替换；只需重新探测可调用 `POST /backends/install` 且不传 `reinstall`，返回 `{"reprobed":true,...}`。
- 许可：whisper.cpp 为 MIT；CUDA 运行时与 cuBLAS 为 NVIDIA CUDA EULA（来自官方发布包与 PyPI `nvidia-cublas-cu11` wheel）。

### 让 AI 一键部署

「GPU 部署」行提供两个按钮：

- `让 AI 一键部署`：把部署指引填入聊天输入框。优先用 `chatInput.insertText` 写入（失败降级 `snow.client.insertInputText`，再用 DOM 哨兵比对插入前后「GPU 推理后端」出现次数与草稿长度/内容变化，避免草稿已含该词时误判成功）；不在聊天视图时先切到聊天视图并等待输入框，失败则复制到剪贴板并提示手动粘贴。空草稿会先清除，已有草稿会前置两个换行后追加。
- `复制指引`：只复制部署指引到剪贴板；`copyText` 返回 `Promise<boolean>`，按 `GM_setClipboard` → `navigator.clipboard.writeText`（等待 Promise 结果，拒绝时回退）→ 临时 textarea + `execCommand("copy")` 逐级确认，全部失败给出错误提示。

提示词填入当前服务目录、端口、模型路径/状态、服务与后端状态及后端偏好（服务未运行时当前模型状态填「未确认（本地服务未运行；默认使用服务目录 whisper 子目录下的 ggml-*.bin）」），要求 AI 检查显卡、优先安装 CUDA（v1.9.2 的 12.4.0 / 11.8.0 包或新版 `whisper-bin-win-cuda-*-x64.zip`，缺 cuBLAS 时从 PyPI 补齐，CUDA 11.8 需 `cublas64_11.dll` / `cublasLt64_11.dll` / `nvblas64_11.dll`）、AMD / Intel 用 Vulkan 自编译或可靠预编译构建、把文件平铺到 `whisper\backends\<backend>\`，并以 `GET /backends`（`installed=true`、`gpuDll=true`、`probe="可用"`）与 `GET /ping`（`backend` 为 `cuda` / `vulkan`、`device="gpu"`）验收，失败按约束清理回滚，最后报告显卡、生效后端、耗时与常驻内存。提示词不含 `/ping` 的 `proxy` 值（代理可能含凭据）。

本机实测（Ryzen 5 5600 + RTX 3060 Ti，large-v3-turbo-q5_0）：

| 后端 | 20s 音频 encode | 常驻后单次请求 |
| --- | --- | --- |
| cuda | 0.80 s | 0.31 s |
| vulkan | 4.97 s | 7.67 s（含首次启动） |
| cpu | 6.59 s | 8.6 s |

> AMD / Intel 的 GPU 走 Vulkan 路径，用的是同一份标准 Vulkan compute 二进制；该路径在 NVIDIA 卡上已验证可跑通，但本机无 A 卡 / I 卡，无法实测那两类硬件。

## 内存与常驻行为

- **探测单飞**：启动探测与 `/ping` 背景探测合并为同一任务，经 Condition 等待复用结果，不再并发两个 whisper-cli；启动内存峰值约 515 MB WS（此前双并发约 994 MB），启动探测耗时在空闲机器上约 5–10 秒，高负载时可能 20–30 秒以上（此前双并发 13–44 秒）。探测失败后 10 秒内不重复探测，避免并发级联；等待探测上限 600 秒，超时返回失败摘要；探测线程启动失败会复位状态并通知等待方；显式 `cpu` / `vulkan` 偏好下安装后的探测同样走单飞协调；失败原因通过 `backendError` / `backendDetails` 返回。
- **空闲自动卸载**：常驻 `whisper-server` 空闲超过 `SNOW_STT_IDLE_STOP`（默认 180 秒，0 禁用）由每 15 秒运行的 watchdog 回收，`/ping` 的 `resident` 随之为 `false`；空闲时仅保留 python 服务（约 38 MB WS，此前常驻约 469 MB WS）。`_Resident` 维护 `inflight` 计数，推理进行中（含流式分段间隔）跳过回收，不会在推理窗口误杀常驻进程。下一次转写重新加载模型，首句约多 0.8–1.3 秒。
- **探测子进程绑定 Job**：探测用 whisper-cli 绑定 Job（`KILL_ON_JOB_CLOSE`），服务停止时子进程同时退出，不留孤儿 whisper-cli。
- **请求体上限**：`/transcribe` 的 JSON 请求体限制 16 MiB，其他 POST（`/backends`、`/backends/install`、`/models/*`）限制 1 MiB；超限返回 413，`Content-Length` 缺失、非整数或负数返回 400，均为中文错误。
- **转写与安装串行**：`/transcribe` 整段与后端切换、CUDA 安装的目录替换共用开关锁，安装或切换期间到达的转写会等待完成（无死锁），不会被杀或返回 500；安装进行中客户端禁用麦克风按钮、阻止录音与快捷键并提示「CUDA 后端安装中，请稍候再录音」。
- **模型下载去重与残留清理**：模型下载在锁内先预留 `downloading` 状态，双击或并发请求只会启动一个下载线程（线程启动失败回滚为 `error`）；CUDA 安装开始前清理 `.tmp/`、旧 `.staging-*` 与 `cuda.old-*` 残留；CPU 运行时解压复用 zip-slip / 绝对路径 / 盘符 / commonpath 校验与 2 GB 上限的安全解压和 staging 替换。
- **本地转写超时**：本地 `/transcribe` 使用原生 `XMLHttpRequest`，超时 `min(600, max(120, 最长录音秒数 + 120))` 秒（60 秒录音 180 秒，300 秒录音 420 秒，上限 600 秒）；连接失败、超时、非 200 均为中文错误（超时提示可改用流式分段或更小的模型）。长录音与 medium / turbo 等大模型不再受宿主 `snow.fetch` 固定 30 秒超时影响。
- **线程数**：默认逻辑核数 − 2（钳制 4~16）。实测 threads=4 与 threads=10 的常驻内存仅差约 2 MB，但推理耗时约慢 1.8 倍，不建议为省内存调小线程数。
- **客户端录音缓冲**：流式分段消费后立即释放已送识别的 `rec.chunks` 前缀（同步修正 `segChunk` / `lastVoiceChunk`），停录后清空缓冲（流式在等待分段识别完成后清空，且不覆盖新录音）。60 秒录音的主线程缓冲由约 11.5 MB 降到 3 MB 以内；识别文本与分段行为不变。

## 配置项

| 项 | 默认 | 说明 |
| --- | --- | --- |
| 启用语音输入 | 开 | 关闭后隐藏输入栏麦克风按钮 |
| 转写引擎 | 本地 whisper | 可切换为外部 API |
| 识别语言 | 中文 | 本地引擎传给 whisper 的 `-l` 参数；外部引擎作为 `language` / `lang` |
| 最长录音秒数 | 60 | 超时自动结束并转写 |
| 静音自动停止 | 开 | 连续静音达到设定时长自动结束录音 |
| 静音判定秒数 | 1.5 | 说过话后的静音阈值；一直没说话时为该值的 4 倍（下限 8 秒） |
| 静音阈值 | 0.012 | RMS 能量阈值，环境噪声大时调高 |
| 分段实时出字 | 关 | 静音边界切段送识别，边录边插入 |
| 单段最长秒数 | 15 | 一直不停顿时强制切段的上限 |
| 插入前加空格 | 关 | 插入文本前加一个前导空格 |
| 启用快捷键 | 开 | 全局快捷键总开关 |
| 录音快捷键 | 未设置 | 开始 / 结束录音；默认留空避免与宿主冲突，可设任意组合键或单键 |
| 本地服务端口 | 8791 | 服务监听 `127.0.0.1` 的端口 |
| 服务目录 | 空 | 留空自动使用 `%USERPROFILE%\.snowapp\stt-service` |
| 当前模型 | 自动 | 指定时通过 `SNOW_WHISPER_MODEL` 下发；未指定按目录扫描；本地服务未运行时界面显示「未确认（本地服务未运行；默认使用服务目录 whisper 子目录下的 ggml-*.bin）」 |
| 推理后端 | 自动 | `auto` 按 `cuda > vulkan > cpu` 择优，也可强制 `cuda` / `vulkan` / `cpu` |
| 下载源 | modelscope | `modelscope` 国内直连、`hf-mirror`、`official` |
| 下载代理 | 空 | 留空按环境变量 → Snow App 代理 → Windows 系统代理回退；`modelscope` 默认直连；CUDA 安装的模型下载也使用此代理 |
| 外部 API 协议 | openai | `openai`（multipart）或 `json`（JSON base64） |
| 外部 API 地址 / API Key / 模型 | 空 | 外部识别接口地址、Bearer 密钥与模型名；有测试按钮 |

> 快捷键说明：`Esc` 取消录制、`Del` / `Backspace` 清除。单键快捷键仅在焦点不在输入框且设置弹层关闭时触发；若与 Snow App 自带快捷键冲突，换一个即可——部分宿主快捷键由系统级注册，页面脚本无法覆盖。

## 数据与隐私

- 脚本元数据声明 `@snow-privacy terminal, filesystem`：
  - `terminal`：创建临时终端执行 PowerShell 命令，用于启动本地服务（`Start-Process python ... -WindowStyle Hidden`）以及按监听端口停止服务。
  - `filesystem`：把内嵌的 `stt_server.py` 写入服务目录。
- 脚本声明的 `@grant`：`GM_getValue`、`GM_setValue`、`GM_registerMenuCommand`、`GM_setClipboard`。`GM_setClipboard` 仅作元数据声明，用于「复制指引」及插入失败回退的剪贴板写入（回退顺序 `GM_setClipboard` → `navigator.clipboard` → `execCommand("copy")`）。
- 配置保存在脚本 GM 值 `svo.config`（Snow App 本地存储），包含本地服务端口 / 服务目录、模型与后端选择、外部 API 地址 / 密钥 / 模型等。
- 「让 AI 一键部署」生成的提示词包含本地服务目录、端口、模型路径与状态、服务/后端状态；不写入 `/ping` 返回的 `proxy` 值（代理可能含凭据）。
- 本地服务目录默认 `%USERPROFILE%\.snowapp\stt-service`，内含写出的 `stt_server.py` 与 `whisper/`（运行时与模型文件）。
- 本地引擎下音频只发往本机回环 `127.0.0.1`；外部 API 引擎下音频会发往你填写的接口。
- 卸载清理：在设置「本地服务」点「停止」（或结束监听端口的 python 进程）；在插件列表卸载本脚本；如不再使用本地引擎，删除 `%USERPROFILE%\.snowapp\stt-service` 目录回收运行时与模型占用的磁盘（CUDA 后端约 1.2 GB、模型约 190 MB 起）。

## 版本说明

- **2.1.1**：本地 `/transcribe` 改用原生 `XMLHttpRequest` 与按最长录音的动态超时（60 秒录音 180 秒、300 秒 420 秒，上限 600 秒），长录音与大模型不再受宿主 30 秒超时影响，超时 / 连接失败 / 非 200 为中文错误；CUDA 安装中禁用麦克风按钮、阻止录音与快捷键，并锁定模型下载 / 删除 / 自定义下载与「检测」；安装请求响应异常或超时后自动刷新 `/backends`，服务端仍在安装时恢复轮询与提示；`done` 状态按实时后端探测校验，不再沿用陈旧成功状态；提示词补齐 `nvblas64_11.dll`，`copyText` 返回真实结果与哨兵比对插入前后变化，服务未运行时当前模型显示「未确认」；服务端推理中跳过空闲回收、`/transcribe` 与安装 / 切换串行化、模型下载锁内占位去重、POST 请求体上限（1 MiB / 16 MiB）、代理凭据脱敏补全（含密码内 `@` 与无 scheme 形式，模型下载错误同样脱敏）、CPU 解压安全校验、显式偏好探测单飞、安装前清理残留、探测线程失败复位与 600 秒等待上限、驱动推荐按阈值动态选择（≥528.33 cuda12 / 452.39–528.32 cuda11）、启动即创建 `whisper/`；文档修正磁盘需求约 2.0 GiB、探测耗时依机器负载与 `stt_server.py` 行数。
- **2.1.0**：新增「GPU 部署」（`让 AI 一键部署` / `复制指引`）与「CUDA 加速」（cuda12 / cuda11 自动安装、阶段与进度、诊断、`verified` 结果）；模型目录 9 项调整（`ggml-small-q5_1.bin` 推荐置顶并保持默认，`ggml-medium-q5_0.bin` 备选中文最准，`ggml-base-q5_1.bin` 备选最小错字明显，`ggml-small.bin` 改原版说明并修正体积为约 488 MB，`ggml-large-v3-turbo-q5_0.bin` 修正为约 574 MB 并注明 CPU 慢 4~5 倍）；服务端探测单飞、常驻空闲 180 秒自动回收（`SNOW_STT_IDLE_STOP`）、探测子进程绑定 Job、`/transcribe` 16 MiB 上限（413）、`/ping` 新增 `backendError` / `backendDetails` / `gpu` 且 `proxy` 脱敏、`/transcribe` 500 带后端摘要、新增 `GET/POST /backends/install` 与 `/backends` 诊断字段；客户端录制缓冲在分段消费与停录后释放。
- **2.0.x**：启停服务改用系统 Windows PowerShell，规避 pwsh 7.6 在宿主 PTY 中启动报 `totalWidth` 错误；卸载时移除输入栏按钮。
- **2.0.0**：合并为单插件，移除 AI 回复朗读（TTS），内嵌本地服务并下架原「本地语音服务」面板插件，新增外部语音识别 API 引擎。
