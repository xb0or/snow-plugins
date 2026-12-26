"""snow-voice-io 本地语音转写服务

接收 base64 WAV 的 JSON 请求，调用本地 whisper.cpp 转写，返回文本。
仅监听回环地址（127.0.0.1），不对外暴露。

用法：
    python stt_server.py [端口]
    # 环境变量覆盖：
    #   SNOW_STT_PORT      监听端口（默认 8791）
    #   SNOW_STT_BACKEND   推理后端：auto（默认，按 cuda > vulkan > cpu 自动择优）| cuda | vulkan | cpu
    #   SNOW_WHISPER_MODEL ggml 模型文件路径
    #   SNOW_STT_THREADS   线程数（默认自动：逻辑核数 - 2，钳制在 4~16）
    #   SNOW_STT_T2S       繁简输出策略：auto（默认，出现繁体专用字才转简体）| off | force
    #   SNOW_STT_IDLE_STOP 常驻 whisper-server 空闲自动退出秒数（默认 180，0 禁用）
    #   HTTPS_PROXY/HTTP_PROXY/ALL_PROXY  下载模型时使用的代理（可选）

推理后端：
    后端以运行时目录隔离，放在 whisper/backends/<名字>/ 下，各自含一套
    whisper-cli / whisper-server 与 ggml-*.dll：
      cuda    NVIDIA（官方预编译包；v1.9.2 的 11.8.0 包缺 cuBLAS，自动安装从 PyPI 补 cublas64_11.dll；12.4.0 包自包含）
      vulkan  AMD / Intel / NVIDIA 通用（需自行编译，见 README）
      cpu     兜底，永远可用（兼容旧的 whisper/bin/Release 布局）
    启动时按 cuda > vulkan > cpu 顺序探测：每个候选都真跑一次转写，并检查日志里
    是否出现对应后端的加载行与设备行——whisper 在 GPU 后端失败时会静默回退 CPU，
    只看文件存在或退出码会误判。第一个通过的就是当前后端，全部失败则报错而非假装成功。
    单个后端内部仍优先常驻 whisper-server（模型只加载一次），不可用时回退逐次调用 whisper-cli。

接口：
    GET  /ping              健康检查 + 后端/模型/线程/常驻状态（含 backendError/backendDetails/gpu，proxy 已脱敏）
    GET  /backends          后端总览（当前后端、各后端安装/探测/诊断结果、可安装信息、安装状态）
    GET  /backends/install  后端安装任务状态
    POST /backends           {"mode":"auto|cuda|vulkan|cpu"} 切换推理后端偏好
    POST /backends/install  {"backend":"cuda","variant":"auto|cuda12|cuda11","proxy":"","mirror":"official|ghproxy","reinstall":false} 后台安装 CUDA 后端
    GET  /models/catalog    可下载模型清单
    GET  /models/status     下载任务状态
    POST /models/download   {"name":"ggml-small.bin","mirror":"official|hf-mirror|modelscope"} 启动下载
    POST /models/download-custom {"url":"...","name":"...","proxy":"..."} 按 URL 下载
    POST /models/delete     {"name":"ggml-small.bin"} 删除已安装模型
    POST /transcribe        {"audio_b64":"...","lang":"zh"} → {"text":"...","mode":"resident|cli","backend":"cuda"}

并发：HTTP 层多线程（ThreadingHTTPServer），转写与下载各自串行；后端探测单飞（同一时刻只跑一个 probe）。
"""
import os
import re
import sys
import json
import time
import uuid
import socket
import struct
import base64
import shutil
import tempfile
import threading
import subprocess
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))


def _model_dirs():
    """模型可放置的目录（优先 whisper/ 子目录）。"""
    sub = os.path.join(HERE, "whisper")
    return [sub, HERE] if os.path.isdir(sub) else [HERE]


# ---------------------------------------------------------------- 推理后端
#
# whisper.cpp 的后端以"运行时目录"为单位隔离：每个目录里各放一套
# whisper-cli / whisper-server + ggml-*.dll。这样同一份模型可以在
# CUDA（NVIDIA）、Vulkan（AMD / Intel / NVIDIA 通用）与 CPU 之间切换。
#
# 优先级：cuda > vulkan > cpu；CPU 永远作为兜底。
BACKEND_ORDER = ("cuda", "vulkan", "cpu")
BACKEND_LABEL = {
    "cuda": "CUDA（NVIDIA）",
    "vulkan": "Vulkan（AMD / Intel / NVIDIA 通用）",
    "cpu": "CPU",
}
# 判定"是否真的用上了这个后端"的判据：设备标识。
#   CUDA 成功：whisper_backend_init_gpu: found GPU device 0: CUDA0 (type: 1, cnt: 0)
#   Vulkan 成功：whisper_backend_init_gpu: using Vulkan0 backend
#   失败回退：whisper_backend_init_gpu: no GPU found
# 刻意不依赖 "load_backend: loaded X backend"：CUDA 版是动态加载 ggml-cuda.dll 才有那行，
# 而 Vulkan 版把 ggml-vulkan 静态链入，那一行根本不存在（实测确认），用它当判据会误判。
BACKEND_DEVICE_MARK = {"cuda": "CUDA0", "vulkan": "Vulkan0"}
# 仅供信息展示：目录里出现这些 DLL 才说明装了这个后端的运行时
BACKEND_PROBE_DLL = {"cuda": "ggml-cuda.dll", "vulkan": "ggml-vulkan.dll"}


def _exe(name):
    return name + (".exe" if os.name == "nt" else "")


def backends_root():
    return os.path.join(HERE, "whisper", "backends")


def _usable_runtime(d):
    """目录里是否有可用的 whisper 运行时（以 whisper-cli 是否存在为准）。"""
    return bool(d) and os.path.isdir(d) and os.path.isfile(os.path.join(d, _exe("whisper-cli")))


def backend_dir(name):
    """某个后端的运行时目录；cpu 兼容旧的 whisper/bin/Release 布局。"""
    d = os.path.join(backends_root(), name)
    if _usable_runtime(d):
        return d
    if name == "cpu":
        for legacy in (os.path.join(HERE, "whisper", "bin", "Release"),
                       os.path.join(HERE, "whisper", "bin"),
                       HERE):
            if _usable_runtime(legacy):
                return legacy
    return None


def installed_backends():
    """本机已安装的后端名（按优先级排序）。"""
    return [n for n in BACKEND_ORDER if backend_dir(n)]


def find_model():
    env = os.environ.get("SNOW_WHISPER_MODEL")
    if env and os.path.isfile(env):
        return env
    for d in _model_dirs():
        for name in sorted(os.listdir(d)):
            if name.startswith("ggml-") and name.endswith(".bin"):
                return os.path.join(d, name)
    return None


def active_model():
    """当前生效模型：显式指定且存在 > 目录中首个可用模型。

    动态解析而非固定启动时的取值，因此删除或新增模型后无需重启服务。
    """
    env = os.environ.get("SNOW_WHISPER_MODEL")
    if env and os.path.isfile(env):
        return env
    return find_model()


def list_models():
    """列出已安装模型（文件名 / 绝对路径 / 字节大小）。"""
    found = []
    seen = set()
    for d in _model_dirs():
        if os.path.isdir(d):
            for name in sorted(os.listdir(d)):
                if name.startswith("ggml-") and name.endswith(".bin") and name not in seen:
                    seen.add(name)
                    path = os.path.join(d, name)
                    try:
                        size = os.path.getsize(path)
                    except Exception:
                        size = None
                    found.append({"name": name, "path": path, "size": size})
    return found


def find_model_path(name):
    """按文件名查找已安装模型的绝对路径（防止路径穿越，只认已安装清单）。"""
    for m in list_models():
        if m["name"] == name:
            return m["path"]
    return None


def default_threads():
    """默认线程数：逻辑核数 - 2（钳制 4~16）。

    实测编码阶段耗时（Ryzen 5 5600 / 12 逻辑核 / large-v3-turbo / 20 s 音频）：
    6 线程 7.62 s，8 线程 6.57 s，10 线程 6.42 s，12 线程 6.37 s。
    留 2 个逻辑核给界面线程，收益已接近跑满而系统更跟手。
    """
    n = os.cpu_count() or 4
    return max(4, min(16, n - 2))


MODEL = find_model()
THREADS = os.environ.get("SNOW_STT_THREADS") or str(default_threads())

# 运行时目录里出现这些 DLL 才说明装了这个 GPU 后端（仅供展示，不代表一定可用）
GPU_DLLS = ("ggml-cuda.dll", "ggml-vulkan.dll", "ggml-sycl.dll", "ggml-hip.dll", "ggml-opencl.dll")

WHISPER_RELEASE = "v1.9.2"
_GITHUB_RELEASE = "https://github.com/ggml-org/whisper.cpp/releases/download/" + WHISPER_RELEASE + "/"
_CUBLAS_CU11_PATH = "packages/0b/1d/7a78cd36fd5e3da4021b3ac2c2c8b2651dd72345b7c3ecc0d3e051884f50/nvidia_cublas_cu11-11.11.3.6-py3-none-win_amd64.whl"

BACKEND_INSTALL_SPECS = {
    "cuda12": {
        "backend": "cuda",
        "label": "CUDA 12.4（推荐，单包）",
        "minDriver": "528.33",
        "downloadBytes": 670611449,
        "diskBytes": 1182142976,
        "files": [
            {
                "name": "whisper-cublas-12.4.0-bin-x64.zip",
                "kind": "zip",
                "size": 670611449,
                "url": _GITHUB_RELEASE + "whisper-cublas-12.4.0-bin-x64.zip",
                "mirrorUrl": "https://gh-proxy.com/" + _GITHUB_RELEASE + "whisper-cublas-12.4.0-bin-x64.zip",
            },
        ],
        "wheelDlls": [],
        "required": {
            "whisper-cli.exe": 100000,
            "whisper-server.exe": 100000,
            "whisper.dll": 100000,
            "ggml-cuda.dll": 100000000,
            "cudart64_12.dll": 100000,
            "cublas64_12.dll": 90000000,
            "cublasLt64_12.dll": 400000000,
            "nvblas64_12.dll": 100000,
        },
    },
    "cuda11": {
        "backend": "cuda",
        "label": "CUDA 11.8（旧驱动）",
        "minDriver": "452.39",
        "downloadBytes": 696681529,
        "diskBytes": 1241056256,
        "files": [
            {
                "name": "whisper-cublas-11.8.0-bin-x64.zip",
                "kind": "zip",
                "size": 269446789,
                "url": _GITHUB_RELEASE + "whisper-cublas-11.8.0-bin-x64.zip",
                "mirrorUrl": "https://gh-proxy.com/" + _GITHUB_RELEASE + "whisper-cublas-11.8.0-bin-x64.zip",
            },
            {
                "name": "nvidia_cublas_cu11-11.11.3.6-py3-none-win_amd64.whl",
                "kind": "wheel",
                "size": 427234740,
                "urls": [
                    {"url": "https://pypi.tuna.tsinghua.edu.cn/" + _CUBLAS_CU11_PATH, "direct": True},
                    {"url": "https://files.pythonhosted.org/" + _CUBLAS_CU11_PATH, "direct": False},
                ],
            },
        ],
        "wheelDlls": [
            "nvidia/cublas/bin/cublas64_11.dll",
            "nvidia/cublas/bin/cublasLt64_11.dll",
            "nvidia/cublas/bin/nvblas64_11.dll",
        ],
        "required": {
            "whisper-cli.exe": 100000,
            "whisper-server.exe": 100000,
            "whisper.dll": 100000,
            "ggml-cuda.dll": 100000000,
            "cudart64_110.dll": 100000,
            "cublas64_11.dll": 80000000,
            "cublasLt64_11.dll": 500000000,
            "nvblas64_11.dll": 100000,
        },
    },
}

MAX_BODY_BYTES = 16 * 1024 * 1024
MAX_JSON_BYTES = 1024 * 1024
MAX_EXTRACT_BYTES = 2 * 1024 * 1024 * 1024

_backend_lock = threading.Condition()
_switch_lock = threading.Lock()
_BACKEND_WAIT_TIMEOUT = 600.0
_backend = {"resolved": False, "probing": False, "name": None, "dir": None, "detail": {}, "last_fail": 0.0}
_backend_pref = None   # 面板运行时覆盖；None 表示按环境变量/Snow 默认（auto）
_probe_wav_path = None
_PROBE_RETRY_INTERVAL = 10.0

_gpu_cache = {"at": 0.0, "data": None}
_gpu_cache_lock = threading.Lock()

_SCHEME_CRED_RE = re.compile(r"([A-Za-z][A-Za-z0-9+.\-]*://)([^\s/?#]+)@")
_HOST_PATTERN = r"(?:[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?)*|\[[0-9A-Fa-f:]+\])"
_NO_SCHEME_CRED_RE = re.compile(
    r"(?<![A-Za-z0-9+.\-:/@])"
    r"([A-Za-z0-9._~%!$&*+\-]+:[^\s/]*?)"
    r"@(" + _HOST_PATTERN + r"(?::\d+)(?![\w.])|" + _HOST_PATTERN + r"/(?=\S))"
)


def redact_text(value):
    text = str(value or "")
    if not text:
        return text
    text = _SCHEME_CRED_RE.sub(lambda m: m.group(1) + "***@", text)
    return _NO_SCHEME_CRED_RE.sub(lambda m: "***@" + m.group(2), text)


def redact_proxy(value):
    if not value:
        return value
    return redact_text(value)


def _version_tuple(value):
    return tuple(int(x) for x in re.findall(r"\d+", str(value or ""))[:4])


def _version_ge(a, b):
    ta, tb = _version_tuple(a), _version_tuple(b)
    if not ta or not tb:
        return False
    n = max(len(ta), len(tb))
    return ta + (0,) * (n - len(ta)) >= tb + (0,) * (n - len(tb))


def detect_nvidia_driver(force=False):
    """检测 NVIDIA 显卡与驱动（nvidia-smi，结果缓存 60 秒）；未检测到返回 {detected: false}。"""
    now = time.time()
    with _gpu_cache_lock:
        if not force and _gpu_cache["data"] is not None and now - _gpu_cache["at"] < 60:
            return dict(_gpu_cache["data"])
    result = {"detected": False}
    exe = shutil.which("nvidia-smi")
    if not exe:
        sys32 = os.path.join(os.environ.get("SystemRoot") or r"C:\Windows", "System32", "nvidia-smi.exe")
        if os.path.isfile(sys32):
            exe = sys32
    if exe:
        try:
            flags = 0x08000000 if os.name == "nt" else 0
            proc = subprocess.run(
                [exe, "--query-gpu=name,driver_version,memory.total", "--format=csv,noheader"],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                creationflags=flags, timeout=5,
            )
            lines = [l.strip() for l in (proc.stdout or "").splitlines() if l.strip()]
            if proc.returncode == 0 and lines:
                parts = [p.strip() for p in lines[0].split(",")]
                if len(parts) >= 2 and parts[0]:
                    vram = 0
                    if len(parts) >= 3:
                        m = re.search(r"(\d+)", parts[2])
                        if m:
                            vram = int(m.group(1))
                    result = {"detected": True, "name": parts[0], "driver": parts[1], "vramMiB": vram or None}
        except Exception:
            pass
    with _gpu_cache_lock:
        _gpu_cache["at"] = time.time()
        _gpu_cache["data"] = dict(result)
    return result


def backend_dll_diagnostics(name):
    """静态检查后端目录的运行时 DLL，返回 cudaFamily/missingDlls/hint。"""
    out = {"cudaFamily": None, "missingDlls": [], "hint": None}
    raw = os.path.join(backends_root(), name)
    d = backend_dir(name) or (raw if os.path.isdir(raw) else None)
    if name == "cuda":
        if not d:
            out["hint"] = "CUDA 后端未安装"
            return out

        def has(f):
            return os.path.isfile(os.path.join(d, f))

        missing = []
        if not has("ggml-cuda.dll"):
            missing.append("ggml-cuda.dll")
        if has("cudart64_12.dll"):
            family = "12"
        elif has("cudart64_110.dll"):
            family = "11"
        else:
            family = None
        out["cudaFamily"] = family
        if family == "12":
            for f in ("cublas64_12.dll", "cublasLt64_12.dll"):
                if not has(f):
                    missing.append(f)
        elif family == "11":
            for f in ("cublas64_11.dll", "cublasLt64_11.dll"):
                if not has(f):
                    missing.append(f)
        else:
            for f in ("cudart64_12.dll", "cudart64_110.dll"):
                if not has(f):
                    missing.append(f)
        out["missingDlls"] = missing
        if not has("ggml-cuda.dll"):
            out["hint"] = "CUDA 后端未安装（缺 ggml-cuda.dll）"
        elif family is None:
            out["hint"] = "CUDA 运行时不完整：缺少 cudart64_12.dll / cudart64_110.dll"
        elif family == "12" and missing:
            if any(has(f) for f in ("cublas64_11.dll", "cublasLt64_11.dll")):
                out["hint"] = "CUDA 运行时版本不匹配：12 需要 cublas64_12.dll / cublasLt64_12.dll"
            else:
                out["hint"] = "CUDA 12 缺少 cuBLAS：%s 缺失，请重新安装 CUDA 后端" % " / ".join(missing)
        elif family == "11" and missing:
            out["hint"] = "CUDA 11 缺少 cuBLAS：%s 缺失（v1.9.2 官方 11.8.0 包不含，请用自动安装补全）" % " / ".join(missing)
        return out
    if name == "vulkan":
        if not d:
            out["hint"] = "Vulkan 未安装（官方无 Windows 预编译包，需自编译或让 AI 一键部署）"
            return out
        missing = []
        if not os.path.isfile(os.path.join(d, "ggml-vulkan.dll")):
            missing.append("ggml-vulkan.dll")
        sys32 = os.path.join(os.environ.get("SystemRoot") or r"C:\Windows", "System32")
        if not os.path.isfile(os.path.join(sys32, "vulkan-1.dll")):
            missing.append("vulkan-1.dll")
        out["missingDlls"] = missing
        if missing:
            out["hint"] = "Vulkan 运行库/驱动不支持：缺少 " + " / ".join(missing)
        return out
    return out


def _close_job(job):
    if not job or os.name != "nt":
        return
    try:
        import ctypes
        ctypes.WinDLL("kernel32", use_last_error=True).CloseHandle(job)
    except Exception:
        pass


def _kill_on_close(proc):
    """Windows：把子进程绑到 KILL_ON_JOB_CLOSE 作业对象，父进程消失即被回收。"""
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class _BasicLimit(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", wintypes.LARGE_INTEGER),
                ("PerJobUserTimeLimit", wintypes.LARGE_INTEGER),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class _IOCounters(ctypes.Structure):
            _fields_ = [(n, ctypes.c_ulonglong) for n in (
                "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

        class _ExtendedLimit(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", _BasicLimit),
                ("IoInfo", _IOCounters),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        job = k32.CreateJobObjectW(None, None)
        if not job:
            return None
        info = _ExtendedLimit()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
            k32.CloseHandle(job)
            return None
        if not k32.AssignProcessToJobObject(job, wintypes.HANDLE(int(proc._handle))):
            k32.CloseHandle(job)
            return None
        return job
    except Exception:
        return None


def backend_preference():
    """生效的后端偏好：面板覆盖 > SNOW_STT_BACKEND 环境变量 > auto。

    auto 表示按 cuda > vulkan > cpu 自动择优；其余值强制指定单个后端。
    """
    if _backend_pref:
        return _backend_pref
    return (os.environ.get("SNOW_STT_BACKEND") or "auto").strip().lower()


def set_backend_preference(mode):
    """运行时切换后端偏好：回收常驻进程 → 重新探测。返回 (ok, 实际偏好)。"""
    global _backend_pref
    m = (mode or "auto").strip().lower()
    if m not in ("auto",) + BACKEND_ORDER:
        return False, "未知后端：%s" % m
    with _switch_lock:
        _backend_pref = None if m == "auto" else m
        _resident.stop()                       # 换后端必须重启常驻推理进程
        with _backend_lock:
            was_probing = _backend["probing"]
            _backend["resolved"] = False
            _backend["last_fail"] = 0.0
        resolve_backend(refresh=True)
        if was_probing:
            with _backend_lock:
                done = _backend_lock.wait_for(lambda: not _backend["probing"], timeout=_BACKEND_WAIT_TIMEOUT)
            if done:
                resolve_backend(refresh=True)
    return True, m


def runtime_dir():
    """当前生效后端的运行时目录。"""
    d = _backend["dir"] or backend_dir("cpu")
    return d or os.path.join(HERE, "whisper", "bin", "Release")


def whisper_cli():
    d = _backend["dir"]
    if not d:
        return None
    p = os.path.join(d, _exe("whisper-cli"))
    return p if os.path.isfile(p) else None


def whisper_server():
    d = _backend["dir"]
    if not d:
        return None
    p = os.path.join(d, _exe("whisper-server"))
    return p if os.path.isfile(p) else None


def gpu_backends():
    """当前后端目录里的 GPU 后端 DLL 列表（信息展示用）。"""
    d = runtime_dir()
    if not os.path.isdir(d):
        return []
    return [n for n in GPU_DLLS if os.path.isfile(os.path.join(d, n))]


def compute_device():
    name = _backend["name"]
    if name in ("cuda", "vulkan"):
        return "gpu"
    return "gpu" if gpu_backends() else "cpu"


def probe_wav():
    """生成并缓存一个 0.4 秒静音 WAV，用于后端可用性探测。"""
    global _probe_wav_path
    if _probe_wav_path and os.path.isfile(_probe_wav_path):
        return _probe_wav_path
    path = os.path.join(tempfile.gettempdir(), "snow-stt-probe.wav")
    rate, count = 16000, 6400
    pcm = b"\x00\x00" * count
    header = (b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVE"
              + b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16)
              + b"data" + struct.pack("<I", len(pcm)))
    with open(path, "wb") as fh:
        fh.write(header + pcm)
    _probe_wav_path = path
    return path


def _probe_log_line(text, limit=160):
    for raw in (text or "").splitlines():
        line = raw.strip()
        if line and re.search(r"error|failed|runtimeerror", line, re.IGNORECASE):
            return line[:limit]
    return None


def _probe_fail(name, why):
    print("[stt] 后端 %s 探测失败: %s" % (name, why), flush=True)
    return False, why


def probe_backend(name, timeout=180):
    """真跑一次转写来确认后端可用，返回 (ok, detail)。

    GPU 后端不仅要能启动，还必须确认日志里出现了对应后端的加载行与设备行——
    whisper 在 GPU 后端加载失败时会静默回退 CPU（实测官方 CUDA 包缺 cuBLAS 时
    就是这样），只看退出码或 DLL 是否存在都会误判。
    """
    d = backend_dir(name)
    if not d:
        return False, "未安装"
    model = active_model()
    if not model:
        return False, "等待识别模型（在「语音输入」设置中下载后自动重试）"
    cli = os.path.join(d, _exe("whisper-cli"))
    flags = 0x08000000 if os.name == "nt" else 0
    job = None
    proc = None
    try:
        try:
            proc = subprocess.Popen(
                [cli, "-m", model, "-f", probe_wav(), "-l", "zh", "-nt", "-t", THREADS],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=d, creationflags=flags,
            )
        except Exception as exc:
            return _probe_fail(name, str(exc))
        job = _kill_on_close(proc)
        try:
            ob, eb = proc.communicate(timeout=timeout)
            out = (ob or b"").decode("utf-8", "replace")
            err = (eb or b"").decode("utf-8", "replace")
            rc = proc.returncode
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                proc.communicate(timeout=10)
            except Exception:
                pass
            return _probe_fail(name, "%s 探测超时（%ds）" % (name.upper(), timeout))
        finally:
            if job:
                _close_job(job)
                job = None
        log = out + "\n" + err
        if rc != 0:
            if rc in (-1073741515, 3221225781, 0xC0000135):
                return _probe_fail(name, "%s 启动失败：0xC0000135 缺依赖 DLL（多为 VC++ 运行库或 CUDA DLL）" % name.upper())
            line = _probe_log_line(log)
            if line:
                return _probe_fail(name, "退出码 %d：%s" % (rc, line))
            return _probe_fail(name, "退出码 %d" % rc)
        mark = BACKEND_DEVICE_MARK.get(name)
        if mark:
            # 仅 GPU 后端做这两项检查：CPU 后端的日志里本来就有 "no GPU found"
            if mark not in log:
                lines = [l.strip() for l in log.splitlines() if "ggml_cuda_init:" in l or "Device 0:" in l]
                diag = backend_dll_diagnostics(name) if name == "cuda" else {"missingDlls": [], "hint": None}
                if lines:
                    return _probe_fail(name, "%s 未启用：%s" % (name.upper(), "；".join(lines)[:240]))
                if diag.get("missingDlls") and diag.get("hint"):
                    return _probe_fail(name, diag["hint"])
                if name == "cuda":
                    return _probe_fail(name, "CUDA 未启用：ggml-cuda.dll 未能加载（检查驱动与 VC++ 运行库）")
                return _probe_fail(name, diag.get("hint") or "%s 未启用（缺运行库/依赖 DLL，或无可用设备）" % name.upper())
            if "no GPU found" in log:
                return _probe_fail(name, "%s 已加载但回退到 CPU" % name.upper())
        return True, "可用"
    finally:
        if job:
            _close_job(job)


def _probe_all():
    """按优先级探测，返回 (name, dir, detail)。"""
    pref = backend_preference()
    names = installed_backends()
    if pref not in ("", "auto"):
        names = [pref] if pref in names else []
        if not names:
            return None, None, {pref: "未安装该后端"}
    detail = {}
    for n in names:
        ok, why = probe_backend(n)
        detail[n] = why
        if ok:
            return n, backend_dir(n), detail
    return None, None, detail


def _probe_worker():
    try:
        name, d, detail = _probe_all()
    except Exception as exc:
        name, d, detail = None, None, {"error": "探测异常：%s" % exc}
    with _backend_lock:
        _backend.update({
            "resolved": bool(name),
            "probing": False,
            "name": name,
            "dir": d,
            "detail": detail,
            "last_fail": 0.0 if name else time.time(),
        })
        _backend_lock.notify_all()
    if name:
        print("[stt] 推理后端: %s" % name, flush=True)
    else:
        print("[stt] 无可用推理后端: %s" % detail, flush=True)


def _start_probe_locked():
    _backend["probing"] = True
    try:
        threading.Thread(target=_probe_worker, daemon=True).start()
    except Exception as exc:
        _backend["probing"] = False
        try:
            _backend["detail"]["error"] = "探测线程启动失败：%s" % exc
        except Exception:
            _backend["detail"] = {"error": "探测线程启动失败：%s" % exc}
        _backend["last_fail"] = time.time()
        _backend_lock.notify_all()


def _mark_probe_timeout():
    try:
        _backend["detail"]["error"] = "等待后端探测超时（%ds）" % int(_BACKEND_WAIT_TIMEOUT)
    except Exception:
        _backend["detail"] = {"error": "等待后端探测超时（%ds）" % int(_BACKEND_WAIT_TIMEOUT)}


def resolve_backend(refresh=False, blocking=True):
    """解析当前生效后端；结果缓存，refresh=True 时重新探测。

    同一时刻只允许一个探测：已有探测进行时等待其结束并复用结果；
    探测失败后 10 秒内非 refresh 调用不再重探，避免反复拉起 whisper-cli。
    """
    with _backend_lock:
        if not refresh and _backend["resolved"]:
            return _backend["name"], _backend["dir"]
        if _backend["probing"]:
            if not blocking:
                return _backend["name"], _backend["dir"]
            if not _backend_lock.wait_for(lambda: not _backend["probing"], timeout=_BACKEND_WAIT_TIMEOUT):
                _mark_probe_timeout()
                return None, None
            return _backend["name"], _backend["dir"]
        if not refresh and time.time() - _backend["last_fail"] < _PROBE_RETRY_INTERVAL:
            return _backend["name"], _backend["dir"]
        _start_probe_locked()
        if not blocking:
            return _backend["name"], _backend["dir"]
        if not _backend_lock.wait_for(lambda: not _backend["probing"], timeout=_BACKEND_WAIT_TIMEOUT):
            _mark_probe_timeout()
            return None, None
        return _backend["name"], _backend["dir"]


def ensure_backend_probing():
    """/ping 时调用：尚未解析就后台探测，不阻塞请求。"""
    with _backend_lock:
        if _backend["resolved"] or _backend["probing"]:
            return
        if time.time() - _backend["last_fail"] < _PROBE_RETRY_INTERVAL:
            return
        _start_probe_locked()


def backend_details_map():
    with _backend_lock:
        detail = dict(_backend["detail"])
    out = {}
    for n in BACKEND_ORDER:
        val = detail.get(n)
        if not val:
            val = backend_dll_diagnostics(n).get("hint")
        out[n] = val
    return out


def backend_error_summary():
    with _backend_lock:
        active = _backend["name"]
        probing = _backend["probing"]
        detail = dict(_backend["detail"])
    with _backend_install_lock:
        inst_state = _backend_install.get("state")
        inst_backend = _backend_install.get("backend")
        inst_error = _backend_install.get("error")
    if active:
        return None
    parts = []
    for n in BACKEND_ORDER:
        val = detail.get(n)
        if not val:
            val = backend_dll_diagnostics(n).get("hint")
        if val:
            parts.append("%s：%s" % (n.upper(), val))
    if inst_state == "error" and inst_error:
        parts.insert(0, "%s：%s" % ((inst_backend or "CPU").upper(), inst_error))
    if not parts:
        return "正在探测推理后端…" if probing else "没有可用的推理后端"
    return "；".join(parts)


def _recommended_cuda_variant():
    gpu = detect_nvidia_driver()
    if gpu.get("detected") and _version_ge(gpu.get("driver"), "452.39"):
        return "cuda12" if _version_ge(gpu.get("driver"), "528.33") else "cuda11"
    return "cuda12"


def backend_installable_info():
    variants = []
    for vid in ("cuda12", "cuda11"):
        spec = BACKEND_INSTALL_SPECS[vid]
        variants.append({
            "id": vid,
            "label": spec["label"],
            "downloadBytes": spec["downloadBytes"],
            "diskBytes": spec["diskBytes"],
            "minDriver": spec["minDriver"],
        })
    return {
        "cuda": {"installable": True, "recommended": _recommended_cuda_variant(), "variants": variants},
        "vulkan": {"installable": False, "reason": "whisper.cpp 官方无 Windows Vulkan 预编译包，需自行编译（可用「让 AI 一键部署」）"},
        "cpu": {"installable": False, "reason": "首次启动自动安装"},
    }


def backend_status():
    """面板用的后端总览。"""
    with _backend_lock:
        active = _backend["name"]
        detail = dict(_backend["detail"])
        info = {"resolved": _backend["resolved"], "probing": _backend["probing"]}
    installed = installed_backends()
    install = _install_snapshot()
    gpu = detect_nvidia_driver()
    items = []
    for n in BACKEND_ORDER:
        d = backend_dir(n)
        diag = backend_dll_diagnostics(n)
        if n == "cuda":
            inst_state = install["state"] if install.get("backend") == "cuda" else "idle"
            inst_variant = install.get("variant") if install.get("backend") == "cuda" else None
            inst_error = install.get("error") if install.get("backend") == "cuda" else None
        elif n == "cpu":
            inst_state = install["state"] if install.get("backend") == "cpu" else "idle"
            inst_variant = "cpu" if install.get("backend") == "cpu" else None
            inst_error = install.get("error") if install.get("backend") == "cpu" else None
        else:
            inst_state = "idle"
            inst_variant = None
            inst_error = None
        items.append({
            "name": n,
            "label": BACKEND_LABEL[n],
            "installed": n in installed,
            "gpuDll": bool(d and os.path.isfile(os.path.join(d, BACKEND_PROBE_DLL.get(n, "")))),
            "probe": detail.get(n),
            "cudaFamily": diag.get("cudaFamily"),
            "missingDlls": diag.get("missingDlls") or [],
            "hint": diag.get("hint"),
            "installable": n == "cuda",
            "installState": inst_state,
            "installVariant": inst_variant,
            "installError": inst_error,
        })
    last_error = None
    if install.get("state") == "error":
        last_error = install.get("error")
    elif not active:
        last_error = backend_error_summary()
    return {
        "active": active,
        "activeLabel": BACKEND_LABEL.get(active) if active else None,
        "preference": backend_preference(),
        "resolved": info["resolved"],
        "probing": info["probing"],
        "order": list(BACKEND_ORDER),
        "backends": items,
        "install": install,
        "installable": backend_installable_info(),
        "gpu": gpu,
        "lastError": last_error,
    }


def system_proxy():
    """读取 Windows 系统代理（WinINET 设置）。非 Windows 或未启用时返回 None。"""
    if os.name != "nt":
        return None
    try:
        import winreg
        key = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        )
        enabled, _ = winreg.QueryValueEx(key, "ProxyEnable")
        if not enabled:
            return None
        server, _ = winreg.QueryValueEx(key, "ProxyServer")
        if not server:
            return None
        if "=" in server:  # 形如 http=host:port;https=host:port
            parts = dict(p.split("=", 1) for p in server.split(";") if "=" in p)
            server = parts.get("https") or parts.get("http") or ""
        if server and not server.startswith("http"):
            server = "http://" + server
        return server or None
    except Exception:
        return None


def snow_app_proxy():
    """读取 Snow App 自身的代理配置（~/.snow/proxy-config.json）。"""
    try:
        path = os.path.join(os.path.expanduser("~"), ".snow", "proxy-config.json")
        with open(path, "r", encoding="utf-8") as fh:
            cfg = json.load(fh)
        if not cfg.get("enabled"):
            return None
        host = str(cfg.get("host") or "127.0.0.1")
        port = cfg.get("port")
        if not port:
            return None
        return "http://%s:%d" % (host, int(port))
    except Exception:
        return None


# 明确表示"不使用代理"的哨兵值（区别于 None = 按优先级自动解析）
DIRECT = "__direct__"


def resolve_proxy(explicit=None):
    """代理优先级：显式传入 > 环境变量 > Snow App 代理 > Windows 系统代理。

    传入 DIRECT 时强制直连（用于国内源，避免绕过一圈代理反而更慢）。
    """
    if explicit == DIRECT:
        return None
    if explicit:
        return explicit
    for k in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"):
        v = os.environ.get(k)
        if v:
            return v
    return snow_app_proxy() or system_proxy()


_CJK = r"\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af"
_CJK_PUNCT_R = r"，。！？；：、）】》」』…"
_CJK_PUNCT_L = r"（【《「『"
_HALF_PUNCT = r",.;:!?"


def normalize_text(raw):
    """规范化转写文本，保证插入输入框时格式干净。

    处理：换行/制表/连续空格 → 单空格；中文字符之间的空格删除；
    中文标点（含半角）前后的空格删除；过滤 whisper 的非语音标记；去首尾空白。

    多段转写时 whisper-cli 每段一行、行首带一个空格（whisper-server 还会在末尾补换行），
    因此这里必须先折叠空白，再按"中文—标点"邻接关系删掉残留空格。
    """
    if not raw:
        return ""
    t = str(raw).replace("\r\n", "\n").replace("\r", "\n")
    # 过滤 whisper 对静音/音乐的标记性输出
    t = re.sub(r"\[(?:blank_audio|music|sound|silence|inaudible|no speech|noise)\]", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\((?:music|silence|applause|laughter|noise|buzzing|beep)\)", "", t, flags=re.IGNORECASE)
    t = t.replace("♪", "").replace("♫", "")
    # 所有空白序列（换行、制表、多空格）压成单空格
    t = re.sub(r"\s+", " ", t)
    # 中文字符之间的空格直接删掉
    t = re.sub(r"(?<=[" + _CJK + r"])\s+(?=[" + _CJK + r"])", "", t)
    # 中文标点前后的空格删掉
    t = re.sub(r"\s+(?=[" + _CJK_PUNCT_R + r"])", "", t)
    t = re.sub(r"(?<=[" + _CJK_PUNCT_L + r"])\s+", "", t)
    t = re.sub(r"(?<=[" + _CJK_PUNCT_R + r"])\s+(?=[" + _CJK + r"])", "", t)
    # 半角标点贴着中文时的空格删掉（"面板, 点击" → "面板,点击"），英文语境不动
    t = re.sub(r"(?<=[" + _CJK + r"])\s+(?=[" + _HALF_PUNCT + r"])", "", t)
    t = re.sub(r"(?<=[" + _CJK + r"][" + _HALF_PUNCT + r"])\s+(?=[" + _CJK + r"])", "", t)
    return t.strip()


_lock = threading.Lock()          # 转写串行
_download_lock = threading.Lock()  # 下载状态读写

# ---------------------------------------------------------------- 模型下载

DOWNLOAD_MIRRORS = {
    "official": "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/",
    "hf-mirror": "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/",
    # 魔搭社区镜像（国内直连可用，无需代理）：iceCream2025/whisper.cpp 托管全套 ggml 模型
    "modelscope": "https://www.modelscope.cn/models/iceCream2025/whisper.cpp/resolve/master/",
}

MODELS_CATALOG = [
    {"name": "ggml-small-q5_1.bin", "size": "约 190 MB", "note": "推荐：体积小、中文准，默认内置模型"},
    {"name": "ggml-medium-q5_0.bin", "size": "约 539 MB", "note": "备选：中文最准，体积/内存/耗时约 small 量化版 2.5~3 倍"},
    {"name": "ggml-base-q5_1.bin", "size": "约 57 MB", "note": "备选：体积最小、速度最快，中文错字明显"},
    {"name": "ggml-small.bin", "size": "约 488 MB", "note": "small 原版：实测识别与 q5_1 相同，体积约 2.6 倍"},
    {"name": "ggml-medium.bin", "size": "约 1.5 GB", "note": "medium 原版，更高精度，速度慢"},
    {"name": "ggml-large-v3-turbo-q5_0.bin", "size": "约 574 MB", "note": "turbo 量化版：直接输出简体，CPU 上比 small 慢约 4~5 倍"},
    {"name": "ggml-large-v3-turbo.bin", "size": "约 1.6 GB", "note": "大模型加速版：实测精度与 q5_0 相同，内存约 1.8 GB"},
    {"name": "ggml-large-v3.bin", "size": "约 3.1 GB", "note": "最高精度，很慢"},
    {"name": "ggml-large-v3-q5_0.bin", "size": "约 1.1 GB", "note": "large-v3 量化版"},
]

_downloads = {}  # name -> {state, received, total, error}


def _download_model(name, mirror, proxy=None, source_url=None):
    if source_url:
        url = source_url
    else:
        base = DOWNLOAD_MIRRORS.get(mirror) or DOWNLOAD_MIRRORS["official"]
        url = base + name
    target_dir = _model_dirs()[0]
    os.makedirs(target_dir, exist_ok=True)
    target = os.path.join(target_dir, name)
    tmp = target + ".part"

    with _download_lock:
        cur = _downloads.get(name)
        if not cur or cur.get("state") != "downloading":
            _downloads[name] = {"state": "downloading", "received": 0, "total": 0, "error": None}

    try:
        proxy = resolve_proxy(proxy)
        handlers = [urllib.request.ProxyHandler({"http": proxy, "https": proxy})] if proxy else []
        opener = urllib.request.build_opener(*handlers)
        req = urllib.request.Request(url, headers={"User-Agent": "snow-stt/1.0"})
        with opener.open(req, timeout=60) as resp:
            total = int(resp.headers.get("Content-Length") or 0)
            with _download_lock:
                cur = _downloads.get(name)
                if cur is not None:
                    cur["total"] = total
            received = 0
            with open(tmp, "wb") as fh:
                while True:
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    fh.write(chunk)
                    received += len(chunk)
                    with _download_lock:
                        cur = _downloads.get(name)
                        if cur is not None:
                            cur["received"] = received
        # 服务器提前断流时长度会小于 Content-Length：此时不得把残缺文件当成模型
        if total > 0 and received != total:
            raise IOError("下载不完整：%d / %d 字节" % (received, total))
        if not total:
            total = received
        os.replace(tmp, target)
        with _download_lock:
            cur = _downloads.get(name)
            if cur is not None:
                cur["state"] = "done"
                cur["received"] = received
                cur["total"] = total
        # 模型就绪后重探后端（此前可能因缺模型而未解析）
        try:
            if find_model():
                resolve_backend(refresh=True)
        except Exception:
            pass
    except Exception as exc:
        msg = redact_text(str(exc))
        with _download_lock:
            cur = _downloads.get(name)
            if cur is None:
                _downloads[name] = {"state": "error", "received": 0, "total": 0, "error": msg}
            else:
                cur["state"] = "error"
                cur["error"] = msg
        try:
            os.remove(tmp)
        except Exception:
            pass


# ---------------------------------------------------------------- 推理后端自动安装

_ACTIVE_INSTALL_STATES = ("downloading", "extracting", "verifying", "swapping", "probing")
_backend_install_lock = threading.Lock()
_backend_install = {
    "state": "idle",
    "backend": None,
    "variant": None,
    "phase": "",
    "received": 0,
    "total": 0,
    "files": [],
    "error": None,
    "verified": None,
    "probe": None,
    "startedAt": None,
    "finishedAt": None,
}


def _install_set(**kw):
    with _backend_install_lock:
        _backend_install.update(kw)


def _install_snapshot():
    with _backend_install_lock:
        snap = dict(_backend_install)
        snap["files"] = [dict(f) for f in (_backend_install.get("files") or [])]
        return snap


def _install_progress(name, received):
    with _backend_install_lock:
        total_received = 0
        for f in _backend_install.get("files") or []:
            if f.get("name") == name:
                f["received"] = received
            total_received += int(f.get("received") or 0)
        _backend_install["received"] = total_received


def _install_add_file_total(name, total):
    if not total:
        return
    with _backend_install_lock:
        for f in _backend_install.get("files") or []:
            if f.get("name") == name:
                f["total"] = total
                break
        _backend_install["total"] = sum(int(f.get("total") or 0) for f in (_backend_install.get("files") or []))


def _file_url_candidates(fspec, mirror):
    if fspec.get("urls"):
        return list(fspec["urls"])
    url = fspec["url"]
    if mirror == "ghproxy" and fspec.get("mirrorUrl"):
        return [{"url": fspec["mirrorUrl"], "direct": False}, {"url": url, "direct": False}]
    return [{"url": url, "direct": False}]


def _open_url(url, proxy=None, direct=False, timeout=60, headers=None):
    use_proxy = None if direct else proxy
    if use_proxy:
        handlers = [urllib.request.ProxyHandler({"http": use_proxy, "https": use_proxy})]
    elif direct:
        handlers = [urllib.request.ProxyHandler({})]
    else:
        handlers = []
    opener = urllib.request.build_opener(*handlers)
    h = {"User-Agent": "snow-stt/1.0"}
    if headers:
        h.update(headers)
    return opener.open(urllib.request.Request(url, headers=h), timeout=timeout)


def _download_single(url, part, expected_size, proxy, progress, direct=False):
    with _open_url(url, proxy=proxy, direct=direct, timeout=60) as resp:
        cl = int(resp.headers.get("Content-Length") or 0)
        if expected_size and cl and cl != expected_size:
            raise IOError("服务器文件大小 %d 与期望 %d 不符" % (cl, expected_size))
        total = expected_size or cl
        received = 0
        with open(part, "wb") as fh:
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
                received += len(chunk)
                progress(received, total)
    if received <= 0:
        raise IOError("下载内容为空")
    if total and received != total:
        raise IOError("下载不完整：%d / %d 字节" % (received, total))
    if expected_size and received != expected_size:
        raise IOError("文件大小不符：%d / 期望 %d 字节" % (received, expected_size))
    return received


def _download_range(url, part, expected_size, proxy, progress, direct=False, parts=4):
    ranges = []
    step = (expected_size + parts - 1) // parts
    for i in range(parts):
        start = i * step
        if start >= expected_size:
            break
        ranges.append((i, start, min(expected_size - 1, start + step - 1)))
    part_files = [part + ".r%d" % i for i, _, _ in ranges]
    got = [0] * len(ranges)
    errors = []
    lock = threading.Lock()

    def worker(idx, start, end):
        path = part_files[idx]
        try:
            with _open_url(url, proxy=proxy, direct=direct, timeout=120,
                            headers={"Range": "bytes=%d-%d" % (start, end)}) as resp:
                code = getattr(resp, "status", None) or resp.getcode()
                if code != 206:
                    raise IOError("服务器不支持 Range 分块下载（HTTP %s）" % code)
                with open(path, "wb") as fh:
                    while True:
                        chunk = resp.read(256 * 1024)
                        if not chunk:
                            break
                        fh.write(chunk)
                        with lock:
                            got[idx] += len(chunk)
                            progress(sum(got), expected_size)
            if os.path.getsize(path) != end - start + 1:
                raise IOError("分块大小不符")
        except Exception as exc:
            with lock:
                errors.append(str(exc))

    threads = [threading.Thread(target=worker, args=(idx, start, end)) for idx, start, end in ranges]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    try:
        if errors:
            raise IOError(errors[0])
        with open(part, "wb") as out:
            for p in part_files:
                with open(p, "rb") as src:
                    while True:
                        buf = src.read(256 * 1024)
                        if not buf:
                            break
                        out.write(buf)
        if os.path.getsize(part) != expected_size:
            raise IOError("文件大小不符：%d / 期望 %d 字节" % (os.path.getsize(part), expected_size))
    finally:
        for p in part_files:
            try:
                os.remove(p)
            except Exception:
                pass
    return expected_size


def _download_backend_file(fspec, dest_dir, proxy, mirror):
    name = fspec["name"]
    dest = os.path.join(dest_dir, name)
    part = dest + ".part"
    expected = int(fspec.get("size") or 0)
    last_err = None
    for cand in _file_url_candidates(fspec, mirror):
        url = cand["url"]
        direct = bool(cand.get("direct"))
        try:
            try:
                os.remove(part)
            except Exception:
                pass
            _install_progress(name, 0)

            def progress(received, total=expected):
                _install_progress(name, received)

            try:
                if expected > 16 * 1024 * 1024:
                    _download_range(url, part, expected, proxy, progress, direct=direct)
                else:
                    _download_single(url, part, expected, proxy, progress, direct=direct)
            except Exception:
                try:
                    os.remove(part)
                except Exception:
                    pass
                _install_progress(name, 0)
                _download_single(url, part, expected, proxy, progress, direct=direct)
            if expected and os.path.getsize(part) != expected:
                raise IOError("文件大小不符：%d / 期望 %d 字节" % (os.path.getsize(part), expected))
            os.replace(part, dest)
            _install_progress(name, expected)
            return dest
        except Exception as exc:
            last_err = exc
            try:
                os.remove(part)
            except Exception:
                pass
    raise IOError("下载 %s 失败：%s" % (name, redact_text(str(last_err))))


def _download_backend_files(variant, proxy, mirror):
    spec = BACKEND_INSTALL_SPECS[variant]
    tmp_dir = os.path.join(backends_root(), ".tmp")
    os.makedirs(tmp_dir, exist_ok=True)
    files = {}
    for fspec in spec["files"]:
        _install_set(phase="下载 %s…" % fspec["name"])
        files[fspec["name"]] = _download_backend_file(fspec, tmp_dir, proxy, mirror)
    return files


def _zip_member_parts(name):
    rel = str(name or "").replace("\\", "/")
    while rel.startswith("./"):
        rel = rel[2:]
    if not rel or rel.endswith("/"):
        return None
    if rel.startswith("/") or re.match(r"^[A-Za-z]:", rel):
        raise IOError("压缩包内路径非法：%s" % name)
    parts = []
    for seg in rel.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            raise IOError("压缩包内路径非法：%s" % name)
        parts.append(seg)
    if not parts:
        return None
    return parts


def _safe_dest(base, parts):
    base_abs = os.path.abspath(base)
    dest = os.path.abspath(os.path.join(base_abs, *parts))
    if os.path.commonpath([base_abs, dest]) != base_abs:
        raise IOError("压缩包内路径越界：%s" % "/".join(parts))
    return dest


def _extract_zip_flat(zip_path, staging, max_total, extracted_total=0):
    with zipfile.ZipFile(zip_path) as zf:
        exe = _exe("whisper-cli")
        prefix = None
        for n in zf.namelist():
            base = n.replace("\\", "/").rstrip("/")
            if os.path.basename(base).lower() == exe.lower():
                prefix = os.path.dirname(base)
                break
        if prefix is None:
            raise IOError("包内未找到 %s，官方包布局可能已变化" % exe)
        plen = len(prefix) + 1 if prefix else 0
        for info in zf.infolist():
            parts = _zip_member_parts(info.filename)
            if not parts:
                continue
            norm = "/".join(parts)
            if prefix and not norm.startswith(prefix + "/"):
                continue
            rel = norm[plen:] if prefix else norm
            rel_parts = _zip_member_parts(rel)
            if not rel_parts:
                continue
            extracted_total += info.file_size
            if extracted_total > max_total:
                raise IOError("解压体积超过上限（%d 字节）" % max_total)
            dest = _safe_dest(staging, rel_parts)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with zf.open(info) as src, open(dest, "wb") as out:
                while True:
                    buf = src.read(256 * 1024)
                    if not buf:
                        break
                    out.write(buf)
    return extracted_total


def _extract_wheel_dlls(wheel_path, staging, dll_members, max_total, extracted_total=0):
    with zipfile.ZipFile(wheel_path) as zf:
        by_norm = {n.replace("\\", "/"): n for n in zf.namelist()}
        for member in dll_members:
            norm = member.replace("\\", "/")
            if norm not in by_norm:
                raise IOError("wheel 内未找到 %s" % norm)
            parts = _zip_member_parts(norm)
            dest = _safe_dest(staging, [parts[-1]])
            info = zf.getinfo(by_norm[norm])
            extracted_total += info.file_size
            if extracted_total > max_total:
                raise IOError("解压体积超过上限（%d 字节）" % max_total)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with zf.open(info) as src, open(dest, "wb") as out:
                while True:
                    buf = src.read(256 * 1024)
                    if not buf:
                        break
                    out.write(buf)
    return extracted_total


def _build_staging(variant, local_files, staging):
    spec = BACKEND_INSTALL_SPECS[variant]
    os.makedirs(staging, exist_ok=True)
    total = 0
    for fspec in spec["files"]:
        path = local_files.get(fspec["name"])
        if not path or not os.path.isfile(path):
            raise IOError("缺少安装包：%s" % fspec["name"])
        if fspec["kind"] == "zip":
            total = _extract_zip_flat(path, staging, MAX_EXTRACT_BYTES, total)
        elif fspec["kind"] == "wheel":
            total = _extract_wheel_dlls(path, staging, spec.get("wheelDlls") or [], MAX_EXTRACT_BYTES, total)
    return total


def _verify_staging(variant, staging):
    spec = BACKEND_INSTALL_SPECS[variant]
    problems = []
    for name, min_size in spec["required"].items():
        path = os.path.join(staging, name)
        if not os.path.isfile(path):
            problems.append("缺少 %s" % name)
        else:
            size = os.path.getsize(path)
            if size < min_size:
                problems.append("%s 大小异常（%d < %d）" % (name, size, min_size))
    if problems:
        raise IOError("CUDA 后端校验失败：" + "；".join(problems))
    return True


def _swap_backend_dir(staging, target):
    with _switch_lock:
        _resident.stop()
        old = None
        try:
            if os.path.exists(target):
                old = "%s.old-%d" % (target, int(time.time()))
                os.replace(target, old)
            os.replace(staging, target)
        except PermissionError as exc:
            if old and not os.path.exists(target):
                try:
                    os.replace(old, target)
                except Exception:
                    pass
            raise IOError("CUDA 后端文件被占用（可能常驻进程未退出），请重试或先停止本地服务：%s" % exc)
        except Exception:
            if old and not os.path.exists(target):
                try:
                    os.replace(old, target)
                except Exception:
                    pass
            raise
        if old:
            shutil.rmtree(old, ignore_errors=True)
        return target


def _stage_and_swap(variant, local_files=None, proxy=None, mirror="official"):
    os.makedirs(backends_root(), exist_ok=True)
    if local_files is None:
        local_files = _download_backend_files(variant, proxy, mirror)
    staging = os.path.join(backends_root(), ".staging-cuda-%s" % uuid.uuid4().hex[:8])
    try:
        _install_set(state="extracting", phase="解压 CUDA 后端…")
        _build_staging(variant, local_files, staging)
        _install_set(state="verifying", phase="校验 CUDA 后端文件…")
        _verify_staging(variant, staging)
        _install_set(state="swapping", phase="切换到 CUDA 后端…")
        target = os.path.join(backends_root(), "cuda")
        _swap_backend_dir(staging, target)
        return target
    finally:
        if os.path.isdir(staging):
            shutil.rmtree(staging, ignore_errors=True)


def _refresh_probe_sync():
    with _backend_lock:
        while _backend["probing"]:
            if not _backend_lock.wait_for(lambda: not _backend["probing"], timeout=_BACKEND_WAIT_TIMEOUT):
                _mark_probe_timeout()
                return None, None
    return resolve_backend(refresh=True)


def _probe_single_sync(name):
    with _backend_lock:
        while _backend["probing"]:
            if not _backend_lock.wait_for(lambda: not _backend["probing"], timeout=_BACKEND_WAIT_TIMEOUT):
                return False, "等待后端探测超时（%ds）" % int(_BACKEND_WAIT_TIMEOUT)
        _backend["probing"] = True
    ok, why = False, "探测异常"
    try:
        ok, why = probe_backend(name)
    except Exception as exc:
        ok, why = False, str(exc)
    finally:
        with _backend_lock:
            try:
                _backend["detail"][name] = "可用" if ok else why
            except Exception:
                _backend["detail"] = {name: "可用" if ok else why}
            _backend["probing"] = False
            _backend_lock.notify_all()
    return ok, why


def _cleanup_stale_install_artifacts():
    root = backends_root()
    try:
        names = os.listdir(root)
    except Exception:
        return
    for name in names:
        path = os.path.join(root, name)
        try:
            if name == ".tmp" and os.path.isdir(path):
                for child in os.listdir(path):
                    cpath = os.path.join(path, child)
                    try:
                        if os.path.isdir(cpath) and not os.path.islink(cpath):
                            shutil.rmtree(cpath, ignore_errors=True)
                        else:
                            os.remove(cpath)
                    except Exception:
                        pass
            elif (name.startswith(".staging-") or name.startswith("cuda.old-")) and os.path.isdir(path):
                shutil.rmtree(path, ignore_errors=True)
        except Exception:
            pass


def _install_backend(variant, explicit_proxy=None, mirror="official"):
    spec = BACKEND_INSTALL_SPECS[variant]
    proxy = resolve_proxy(explicit_proxy)
    started = time.time()
    tmp_dir = os.path.join(backends_root(), ".tmp")
    downloaded = [os.path.join(tmp_dir, f["name"]) for f in spec["files"]]
    files = [{"name": f["name"], "received": 0, "total": int(f.get("size") or 0)} for f in spec["files"]]
    _install_set(
        state="downloading", backend="cuda", variant=variant, phase="准备下载…",
        received=0, total=spec["downloadBytes"], files=files, error=None,
        verified=None, probe=None, startedAt=int(time.time()), finishedAt=None,
    )
    try:
        _cleanup_stale_install_artifacts()
        os.makedirs(tmp_dir, exist_ok=True)
        _download_backend_files(variant, proxy, mirror)
        local_files = {f["name"]: os.path.join(tmp_dir, f["name"]) for f in spec["files"]}
        _stage_and_swap(variant, local_files=local_files, proxy=proxy, mirror=mirror)
        _install_set(state="probing", phase="探测 CUDA 后端…")
        pref = backend_preference()
        if pref not in ("", "auto") and pref != "cuda":
            ok, why = _probe_single_sync("cuda")
            probe_text = "可用" if ok else why
            with _backend_lock:
                active_name = _backend["name"]
        else:
            _refresh_probe_sync()
            with _backend_lock:
                active_name = _backend["name"]
                probe_text = _backend["detail"].get("cuda")
        model = active_model()
        if not model or (probe_text and probe_text.startswith("等待识别模型")):
            _install_set(state="done", phase="已安装，等待识别模型后自动校验", verified=None,
                         probe=probe_text or "等待识别模型", error=None)
        elif active_name == "cuda" or probe_text == "可用":
            _install_set(state="done", phase="安装完成", verified=True, probe="可用", error=None)
        else:
            msg = probe_text or "CUDA 探测失败"
            _install_set(state="done", phase="已安装，但 CUDA 探测未通过", verified=False, probe=msg, error=msg)
    except Exception as exc:
        _install_set(state="error", phase="安装失败", error=redact_text(str(exc)), verified=False)
    finally:
        for p in downloaded:
            for path in (p, p + ".part"):
                try:
                    if os.path.isfile(path):
                        os.remove(path)
                except Exception:
                    pass
        try:
            if os.path.isdir(tmp_dir):
                for name in os.listdir(tmp_dir):
                    if name.endswith(".part"):
                        try:
                            os.remove(os.path.join(tmp_dir, name))
                        except Exception:
                            pass
                if not os.listdir(tmp_dir):
                    os.rmdir(tmp_dir)
        except Exception:
            pass
        _install_set(finishedAt=int(time.time()))
        snap = _install_snapshot()
        print("[stt] CUDA 后端安装结束（%s，%.1fs，state=%s，verified=%s）"
              % (variant, time.time() - started, snap.get("state"), snap.get("verified")), flush=True)


# ---------------------------------------------------------------- CPU 运行时自动安装

# 本机一个推理后端都没有时（全新安装），自动下载 whisper.cpp 官方 CPU 预编译包，
# 解压到 whisper/backends/cpu/，保证零配置可用。GPU 后端（CUDA/Vulkan）仍需手动安装
# （面板提供「让 AI 帮装 GPU 后端」指引）。
CPU_RUNTIME_URL = "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip"

_runtime_ready = threading.Event()
_runtime_auto_tried = False


def _install_cpu_runtime():
    """下载官方 CPU 预编译包并解压到 whisper/backends/cpu/（平铺布局，与 backend_dir 约定一致）。"""
    proxy = resolve_proxy()
    handlers = [urllib.request.ProxyHandler({"http": proxy, "https": proxy})] if proxy else []
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(CPU_RUNTIME_URL, headers={"User-Agent": "snow-stt/1.0"})
    os.makedirs(backends_root(), exist_ok=True)
    tmp = os.path.join(backends_root(), "cpu-runtime.zip.part")
    try:
        _install_set(phase="下载 CPU 运行时…")
        with opener.open(req, timeout=60) as resp, open(tmp, "wb") as fh:
            total = int(resp.headers.get("Content-Length") or 0)
            if total:
                _install_add_file_total("whisper-bin-x64.zip", total)
            received = 0
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
                received += len(chunk)
                _install_progress("whisper-bin-x64.zip", received)
        if total > 0 and received != total:
            raise IOError("下载不完整：%d / %d 字节" % (received, total))
        _install_set(phase="解压 CPU 运行时…")
        target = os.path.join(backends_root(), "cpu")
        exe = _exe("whisper-cli")
        staging = os.path.join(backends_root(), ".staging-cpu-%s" % uuid.uuid4().hex[:8])
        try:
            os.makedirs(staging, exist_ok=True)
            _extract_zip_flat(tmp, staging, MAX_EXTRACT_BYTES)
            if not _usable_runtime(staging):
                raise IOError("解压完成但未找到可用的 %s" % exe)
            with _switch_lock:
                if os.path.exists(target):
                    shutil.rmtree(target, ignore_errors=True)
                os.replace(staging, target)
        finally:
            if os.path.isdir(staging):
                shutil.rmtree(staging, ignore_errors=True)
    finally:
        try:
            os.remove(tmp)
        except Exception:
            pass


def auto_cpu_runtime():
    """无任何已装后端时自动安装 CPU 运行时；后台执行，不阻塞 HTTP 服务起监听。"""
    global _runtime_auto_tried
    try:
        if installed_backends() or _runtime_auto_tried:
            return
        _runtime_auto_tried = True
        with _backend_install_lock:
            if _backend_install["state"] not in _ACTIVE_INSTALL_STATES:
                _backend_install.update({
                    "state": "downloading",
                    "backend": "cpu",
                    "variant": "cpu",
                    "phase": "下载 CPU 运行时…",
                    "received": 0,
                    "total": 0,
                    "files": [{"name": "whisper-bin-x64.zip", "received": 0, "total": 0}],
                    "error": None,
                    "verified": None,
                    "probe": None,
                    "startedAt": int(time.time()),
                    "finishedAt": None,
                })
        print("[stt] 未检测到任何推理后端，自动下载 CPU 运行时（whisper.cpp 官方包）…", flush=True)
        _install_cpu_runtime()
        _install_set(state="done", phase="安装完成", verified=None)
        print("[stt] CPU 运行时安装完成: %s" % backend_dir("cpu"), flush=True)
    except Exception as exc:
        msg = redact_text(str(exc))
        _install_set(state="error", phase="安装失败", error="CPU 运行时自动安装失败：" + msg, verified=False)
        print("[stt] CPU 运行时自动安装失败: %s" % msg, flush=True)
    finally:
        _install_set(finishedAt=int(time.time()))
        _runtime_ready.set()
        name = None
        if installed_backends():
            name, _ = resolve_backend(refresh=True)
        with _backend_lock:
            detail = dict(_backend["detail"])
        with _backend_install_lock:
            if _backend_install.get("backend") == "cpu" and _backend_install.get("state") != "error":
                if name == "cpu":
                    _backend_install.update({"state": "done", "verified": True, "probe": "可用", "error": None,
                                             "finishedAt": int(time.time())})
                elif detail.get("cpu"):
                    _backend_install["probe"] = detail.get("cpu")


def _initial_probe():
    """首次后端探测：若正在自动安装 CPU 运行时，先等它结束再探测，避免空结果被缓存。"""
    try:
        if not installed_backends():
            _runtime_ready.wait(timeout=900)
        ensure_backend_probing()
    except Exception as exc:
        print("[stt] 初始后端探测异常: %s" % exc, flush=True)


# ---------------------------------------------------------------- 繁简转换

# 策略：auto（默认，只在检测到繁体专用字时转换）| off | force
_T2S_MODE = (os.environ.get("SNOW_STT_T2S") or "auto").strip().lower()
# 这些字在简体里同样合法，不能当作繁体判据
_T2S_AMBIGUOUS = set("著乾臺裡")
# LCMapStringW 是逐字表，遇到"一对多"的繁体字不转换（实测 後/麪/徵 保持不变）。
# 这三个字简体里不会出现（徵 仅在乐音 徵(zhǐ) 有极罕见保留），既当判据也补进映射。
_T2S_EXTRA = {"後": "后", "麪": "面", "徵": "征"}
_t2s_ready = False
_t2s_trigger = set(_T2S_EXTRA)


def _lcmap_simplified(text):
    """用 Windows 内置 NLS 表做繁→简（LCMapStringW），无第三方依赖。"""
    try:
        import ctypes
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        src = ctypes.c_wchar_p(text)
        need = k32.LCMapStringW(0x0804, 0x02000000, src, -1, None, 0)
        if need <= 0:
            return text
        buf = ctypes.create_unicode_buffer(need)
        if k32.LCMapStringW(0x0804, 0x02000000, src, -1, buf, need) <= 0:
            return text
        return buf.value
    except Exception:
        return text


def _t2s_prepare():
    """按系统 NLS 表生成"繁体判据"字符集：会被表改成别的字的即是繁体变体。

    实测（0x3400~0x9FFF）：命中 2473 个，其中只有 著/乾/臺/裡 四个在简体里也合法，
    已单独排除；常见简体句子命中数为 0，不会误转。
    """
    global _t2s_ready, _t2s_trigger
    if _t2s_ready:
        return
    chars = set()
    for cp in range(0x3400, 0xA000):
        ch = chr(cp)
        if _lcmap_simplified(ch) != ch:
            chars.add(ch)
    _t2s_trigger = (chars - _T2S_AMBIGUOUS) | set(_T2S_EXTRA)
    _t2s_ready = True


def to_simplified(text):
    """按 SNOW_STT_T2S 策略把繁体输出转成简体；简体文本原样返回。"""
    if not text or _T2S_MODE == "off" or os.name != "nt":
        return text
    if _T2S_MODE != "force":
        _t2s_prepare()
        for ch in text:
            if ch in _t2s_trigger:
                break
        else:
            return text
    out = _lcmap_simplified(text)
    if any(ch in out for ch in _T2S_EXTRA):
        out = "".join(_T2S_EXTRA.get(ch, ch) for ch in out)
    return out


# ---------------------------------------------------------------- 常驻推理进程

class _Resident:
    """常驻 whisper-server 管理。

    whisper-cli 每次调用都要重新加载模型（实测 large-v3-turbo 约 1.2 s），
    常驻后模型只加载一次，单次请求省掉这部分开销。
    子进程绑定 KILL_ON_JOB_CLOSE 作业对象：本服务被强杀时子进程随之退出，不留残留进程。
    """

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.port = None
        self.model = None
        self.server = None   # 该常驻进程所用的 whisper-server 路径（换后端需重启）
        self.job = None
        self.last_used = 0.0
        self.inflight = 0

    # ---- 以下三个方法由调用方持锁 ----
    def _kill(self):
        proc = self.proc
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        job = self.job
        self.proc = None
        self.port = None
        self.model = None
        self.server = None
        self.job = None
        self.last_used = 0.0
        self.inflight = 0
        if job:
            _close_job(job)

    @staticmethod
    def _healthy(base, timeout=1.5):
        try:
            with urllib.request.urlopen(base + "/health", timeout=timeout) as resp:
                return resp.status == 200
        except Exception:
            return False

    @staticmethod
    def _pick_port():
        s = socket.socket()
        try:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]
        finally:
            s.close()

    _kill_on_close = staticmethod(_kill_on_close)

    # ---- 对外接口 ----
    def stop(self):
        with self.lock:
            self._kill()

    def reap_if_idle(self, ttl):
        """空闲超过 ttl 秒时回收常驻进程（调用方不得持 _lock）。"""
        if not ttl or ttl <= 0:
            return False
        with self.lock:
            if self.inflight > 0:
                return False
            proc = self.proc
            if proc is not None and proc.poll() is None:
                if time.time() - (self.last_used or 0.0) >= ttl:
                    self._kill()
                    return True
        return False

    def ready(self, model_path):
        """确保常驻进程已按当前后端加载 model_path，返回服务地址；不可用时返回 None。"""
        server = whisper_server()
        if not server:
            return None
        rt_dir = runtime_dir()
        with self.lock:
            self.inflight += 1
            self.last_used = time.time()
            try:
                if (self.proc is not None and self.proc.poll() is None and self.port
                        and self.model == model_path and self.server == server):
                    base = "http://127.0.0.1:%d" % self.port
                    if self._healthy(base):
                        self.last_used = time.time()
                        return base
                self._kill()
                self.inflight = max(self.inflight, 1)
                self.last_used = time.time()
                port = self._pick_port()
                args = [server, "-m", model_path, "-nt", "-t", THREADS,
                        "--host", "127.0.0.1", "--port", str(port)]
                flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
                try:
                    proc = subprocess.Popen(args, cwd=rt_dir, stdout=subprocess.DEVNULL,
                                            stderr=subprocess.DEVNULL, creationflags=flags)
                except Exception:
                    return None
                self.proc, self.port, self.model, self.server = proc, port, model_path, server
                self.job = self._kill_on_close(proc)
                self.last_used = time.time()
                base = "http://127.0.0.1:%d" % port
                deadline = time.time() + 90  # 首次加载大模型需要时间
                while time.time() < deadline:
                    if proc.poll() is not None:
                        self._kill()
                        self.inflight = max(self.inflight, 1)
                        return None
                    if self._healthy(base):
                        self.last_used = time.time()
                        return base
                    time.sleep(0.25)
                self._kill()
                self.inflight = max(self.inflight, 1)
                return None
            finally:
                self.inflight = max(0, self.inflight - 1)
                self.last_used = time.time()

    def transcribe(self, model_path, lang, wav_bytes):
        """经常驻进程转写；返回文本，不可用时返回 None（调用方回退 whisper-cli）。"""
        with self.lock:
            self.inflight += 1
            self.last_used = time.time()
        try:
            base = self.ready(model_path)
            if not base:
                return None
            with self.lock:
                if self.inflight <= 0:
                    self.inflight = 1
                self.last_used = time.time()
            fields = {"language": lang or "auto", "response_format": "json", "no_timestamps": "true"}
            body, content_type = build_multipart(fields, "audio.wav", wav_bytes)
            req = urllib.request.Request(base + "/inference", data=body,
                                         headers={"Content-Type": content_type})
            try:
                with urllib.request.urlopen(req, timeout=300) as resp:
                    data = json.loads(resp.read().decode("utf-8", "replace"))
                with self.lock:
                    self.inflight = max(self.inflight, 1)
                    self.last_used = time.time()
                return str(data.get("text") or "")
            except Exception:
                self.stop()  # 常驻进程异常，回收后由下次请求重建
                return None
        finally:
            with self.lock:
                self.inflight = max(0, self.inflight - 1)
                self.last_used = time.time()


_resident = _Resident()


def idle_stop_ttl():
    raw = os.environ.get("SNOW_STT_IDLE_STOP")
    if raw is None or not str(raw).strip():
        return 180.0
    try:
        value = float(str(raw).strip())
    except Exception:
        return 180.0
    if value < 0:
        return 180.0
    return value


def _resident_watchdog():
    while True:
        time.sleep(15)
        try:
            ttl = idle_stop_ttl()
            if ttl > 0 and _resident.reap_if_idle(ttl):
                print("[stt] 常驻推理进程空闲超过 %g 秒，已自动退出" % ttl, flush=True)
        except Exception:
            pass


def build_multipart(fields, filename, content):
    """手工拼 multipart/form-data（仅用标准库，不引入新依赖）。"""
    boundary = "----snowstt" + uuid.uuid4().hex
    parts = []
    for key, value in fields.items():
        parts.append(("--%s\r\nContent-Disposition: form-data; name=\"%s\"\r\n\r\n%s\r\n"
                      % (boundary, key, value)).encode("utf-8"))
    parts.append(("--%s\r\nContent-Disposition: form-data; name=\"file\"; filename=\"%s\"\r\n"
                  "Content-Type: application/octet-stream\r\n\r\n"
                  % (boundary, filename)).encode("utf-8"))
    parts.append(content)
    parts.append(("\r\n--%s--\r\n" % boundary).encode("utf-8"))
    return b"".join(parts), "multipart/form-data; boundary=" + boundary


# ---------------------------------------------------------------- HTTP

class _BodyTooLarge(ValueError):
    pass


class _BadRequest(ValueError):
    pass


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.close_connection = True
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self, max_bytes=MAX_JSON_BYTES):
        header = self.headers.get("Content-Length")
        if header is None or not str(header).strip():
            raise _BadRequest("请求体非法：缺少 Content-Length")
        try:
            length = int(str(header).strip())
        except Exception:
            raise _BadRequest("请求体非法：Content-Length 不是整数")
        if length < 0:
            raise _BadRequest("请求体非法：Content-Length 为负数")
        if length > max_bytes:
            raise _BodyTooLarge("请求体过大：%d 字节，上限 %d 字节" % (length, max_bytes))
        raw = self.rfile.read(length)
        if len(raw) > max_bytes:
            raise _BodyTooLarge("请求体过大：%d 字节，上限 %d 字节" % (len(raw), max_bytes))
        if len(raw) != length:
            raise _BadRequest("请求体不完整：%d / %d 字节" % (len(raw), length))
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise _BadRequest("请求体非法：" + str(exc))
        if not isinstance(data, dict):
            raise _BadRequest("请求体非法：JSON 必须是对象")
        return data

    def _transcribe_request(self, data, lang):
        try:
            with _switch_lock:
                model_path = active_model()
                if not model_path:
                    return 500, {"error": "whisper 未就绪：未找到可用的 ggml 模型，请先在「语音输入」设置中下载模型"}
                resolve_backend()  # 首次请求会同步探测，之后走缓存
                cli = whisper_cli()
                srv = whisper_server()
                if not cli and not srv:
                    details = backend_details_map()
                    summary = "；".join("%s：%s" % (k.upper(), v) for k, v in details.items() if v)
                    if not summary:
                        summary = "已尝试 GPU 与 CPU"
                    return 500, {"error": "whisper 未就绪：没有可用的推理后端（%s）" % summary}
                if len(data) < 44:
                    return 400, {"error": "audio too small", "bytes": len(data)}
                mode = "cli"
                exit_code = 0
                text = None
                with _lock:  # whisper 单实例串行，避免并发抢占
                    if srv:
                        text = _resident.transcribe(model_path, lang, data)
                        if text is not None:
                            mode = "resident"
                    if text is None:
                        if not cli:
                            raise RuntimeError("当前后端没有可用的 whisper-cli")
                        fd, path_tmp = tempfile.mkstemp(suffix=".wav")
                        os.close(fd)
                        try:
                            with open(path_tmp, "wb") as fh:
                                fh.write(data)
                            proc = subprocess.run(
                                [cli, "-m", model_path, "-f", path_tmp,
                                 "-l", lang, "-nt", "-t", THREADS],
                                capture_output=True, text=True, encoding="utf-8",
                                errors="replace", timeout=300, cwd=runtime_dir(),
                            )
                            text = proc.stdout or ""
                            exit_code = proc.returncode
                        finally:
                            try:
                                os.remove(path_tmp)
                            except Exception:
                                pass
                return 200, {"text": to_simplified(normalize_text(text)), "audioBytes": len(data),
                             "exitCode": exit_code, "mode": mode, "backend": _backend["name"]}
        except subprocess.TimeoutExpired:
            return 500, {"error": "whisper timeout"}
        except Exception as exc:
            return 500, {"error": str(exc)}

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def do_GET(self):
        path = self.path
        if path.startswith("/ping") or path.startswith("/health"):
            ensure_backend_probing()  # 后台探测后端，不阻塞本次响应
            st = backend_status()
            self._send(200, {
                "ok": True,
                "service": "snow-stt",
                "engine": "whisper.cpp",
                "backend": st["active"],
                "backendLabel": st["activeLabel"],
                "backendPreference": st["preference"],
                "cli": whisper_cli() or None,
                "server": whisper_server() or None,
                "resident": bool(_resident.proc is not None and _resident.proc.poll() is None),
                "device": compute_device(),
                "gpuBackends": gpu_backends(),
                "model": os.path.basename(active_model()) if active_model() else None,
                "modelPath": active_model() or None,
                "threads": THREADS,
                "t2s": _T2S_MODE,
                "models": list_models(),
                "proxy": redact_proxy(resolve_proxy()),
                "backendError": backend_error_summary(),
                "backendDetails": backend_details_map(),
                "gpu": st.get("gpu"),
            })
        elif path.startswith("/backends/install"):
            self._send(200, {"install": _install_snapshot()})
        elif path.startswith("/backends"):
            self._send(200, backend_status())
        elif path.startswith("/models/catalog"):
            self._send(200, {"catalog": MODELS_CATALOG, "mirrors": list(DOWNLOAD_MIRRORS.keys())})
        elif path.startswith("/models/status"):
            with _download_lock:
                snapshot = {k: dict(v) for k, v in _downloads.items()}
            self._send(200, {"downloads": snapshot})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        path = self.path
        if path.startswith("/backends/install"):
            self._handle_backend_install()
            return
        if path.startswith("/backends"):
            self._handle_backend_set()
            return
        if path.startswith("/models/download-custom"):
            self._handle_custom_download()
            return
        if path.startswith("/models/delete"):
            self._handle_delete()
            return
        if path.startswith("/models/download"):
            self._handle_download()
            return
        if not path.startswith("/transcribe"):
            self._send(404, {"error": "not found"})
            return

        try:
            content_length = int(self.headers.get("Content-Length") or "0")
        except Exception:
            content_length = 0
        if content_length > MAX_BODY_BYTES:
            self._send(413, {"error": "请求体过大：%d 字节，上限 16 MiB（请缩短录音或降低采样率）" % content_length})
            return
        try:
            req = self._read_json(MAX_BODY_BYTES)
        except _BodyTooLarge as exc:
            self._send(413, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(400, {"error": str(exc)})
            return
        b64 = req.get("audio_b64", "")
        lang = req.get("lang", "auto") or "auto"
        try:
            data = base64.b64decode(b64)
        except Exception as exc:
            self._send(400, {"error": "bad base64: " + str(exc)})
            return
        status, payload = self._transcribe_request(data, lang)
        self._send(status, payload)

    def _handle_backend_install(self):
        """后台安装 CUDA 推理后端：{"backend":"cuda","variant":"auto|cuda12|cuda11","proxy":"","mirror":"official|ghproxy","reinstall":false}。"""
        try:
            req = self._read_json()
        except _BodyTooLarge as exc:
            self._send(413, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(400, {"error": str(exc)})
            return
        backend = str(req.get("backend") or "cuda").strip().lower()
        variant = str(req.get("variant") or "auto").strip().lower()
        proxy = str(req.get("proxy") or "").strip() or None
        mirror = str(req.get("mirror") or "official").strip().lower()
        reinstall = bool(req.get("reinstall"))
        if backend == "vulkan":
            self._send(400, {"error": "Vulkan 暂不支持自动安装：whisper.cpp 官方无 Windows 预编译包，请使用「让 AI 一键部署」或自行编译"})
            return
        if backend != "cuda":
            self._send(400, {"error": "仅支持自动安装 CUDA 后端（backend=cuda），未知后端：" + backend})
            return
        if mirror not in ("official", "ghproxy"):
            self._send(400, {"error": "未知下载源：" + mirror})
            return
        if variant == "auto":
            gpu = detect_nvidia_driver(force=True)
            if not gpu.get("detected"):
                self._send(400, {"error": "未检测到 NVIDIA 显卡或驱动（nvidia-smi 不可用）"})
                return
            driver = gpu.get("driver")
            if not _version_ge(driver, "452.39"):
                self._send(400, {"error": "NVIDIA 驱动过旧（当前 %s，至少需要 452.39），请先升级显卡驱动" % driver})
                return
            variant = "cuda12" if _version_ge(driver, "528.33") else "cuda11"
        elif variant not in BACKEND_INSTALL_SPECS:
            self._send(400, {"error": "未知 CUDA 变体：" + variant})
            return
        else:
            gpu = detect_nvidia_driver(force=True)
            if not gpu.get("detected"):
                self._send(400, {"error": "未检测到 NVIDIA 显卡或驱动（nvidia-smi 不可用）"})
                return
            if not _version_ge(gpu.get("driver"), BACKEND_INSTALL_SPECS[variant]["minDriver"]):
                self._send(400, {"error": "NVIDIA 驱动过旧（当前 %s，%s 需要 >= %s），请先升级显卡驱动"
                                  % (gpu.get("driver"), variant, BACKEND_INSTALL_SPECS[variant]["minDriver"])})
                return
        spec = BACKEND_INSTALL_SPECS[variant]
        os.makedirs(backends_root(), exist_ok=True)
        try:
            free = shutil.disk_usage(backends_root()).free
        except Exception:
            free = None
        need = spec["downloadBytes"] + spec["diskBytes"] + 200 * 1024 * 1024
        if free is not None and free < need:
            self._send(400, {"error": "磁盘空间不足：需要约 %.1f GB，可用 %.1f GB" % (need / 1073741824.0, free / 1073741824.0)})
            return
        with _backend_install_lock:
            cur_state = _backend_install["state"]
            busy = cur_state in _ACTIVE_INSTALL_STATES
            snap = None
            if busy:
                snap = dict(_backend_install)
                snap["files"] = [dict(f) for f in (_backend_install.get("files") or [])]
        if busy:
            self._send(409, {"error": "已有后端安装任务进行中（%s）" % cur_state, "install": snap})
            return
        if backend_dir("cuda") and not reinstall and cur_state != "error":
            resolve_backend(refresh=True, blocking=False)
            self._send(200, {"reprobed": True, "status": backend_status()})
            return
        files = [{"name": f["name"], "received": 0, "total": int(f.get("size") or 0)} for f in spec["files"]]
        with _backend_install_lock:
            if _backend_install["state"] in _ACTIVE_INSTALL_STATES:
                busy2 = True
            else:
                busy2 = False
                _backend_install.update({
                    "state": "downloading",
                    "backend": "cuda",
                    "variant": variant,
                    "phase": "准备下载…",
                    "received": 0,
                    "total": spec["downloadBytes"],
                    "files": files,
                    "error": None,
                    "verified": None,
                    "probe": None,
                    "startedAt": int(time.time()),
                    "finishedAt": None,
                })
        if busy2:
            self._send(409, {"error": "已有后端安装任务进行中"})
            return
        try:
            threading.Thread(target=_install_backend, args=(variant, proxy, mirror), daemon=True).start()
        except Exception as exc:
            msg = redact_text(str(exc))
            _install_set(state="error", phase="安装失败", error="启动安装线程失败：" + msg,
                         verified=False, finishedAt=int(time.time()))
            self._send(500, {"error": "启动安装线程失败：" + msg})
            return
        self._send(200, {"started": True, "backend": "cuda", "variant": variant,
                         "total": spec["downloadBytes"], "files": files})

    def _handle_backend_set(self):
        """切换推理后端：{"mode":"auto|cuda|vulkan|cpu"}。切换会重新探测并重启常驻进程。"""
        try:
            req = self._read_json()
        except _BodyTooLarge as exc:
            self._send(413, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(400, {"error": str(exc)})
            return
        ok, info = set_backend_preference(str(req.get("mode") or "auto"))
        if not ok:
            self._send(400, {"error": info})
            return
        self._send(200, {"switched": True, "mode": info, "status": backend_status()})

    def _handle_delete(self):
        """删除一个已安装的模型文件。仅接受已安装清单中的文件名，杜绝路径穿越。"""
        try:
            req = self._read_json()
        except _BodyTooLarge as exc:
            self._send(413, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(400, {"error": str(exc)})
            return
        name = str(req.get("name") or "").strip()
        if not name:
            self._send(400, {"error": "缺少模型名"})
            return
        path = find_model_path(name)
        if not path:
            self._send(404, {"error": "未找到该模型：" + name})
            return
        with _download_lock:
            cur = _downloads.get(name)
            if cur and cur.get("state") == "downloading":
                self._send(409, {"error": "该模型正在下载中，无法删除"})
                return
        try:
            os.remove(path)
        except Exception as exc:
            # Windows 下若模型正被 whisper-cli 占用会失败，如实回报
            self._send(500, {"error": "删除失败：" + str(exc)})
            return
        with _download_lock:
            _downloads.pop(name, None)
        self._send(200, {"deleted": True, "name": name, "fallbackModel": os.path.basename(active_model()) if active_model() else None})

    def _handle_download(self):
        try:
            req = self._read_json()
        except _BodyTooLarge as exc:
            self._send(413, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(400, {"error": str(exc)})
            return
        name = str(req.get("name") or "")
        mirror = str(req.get("mirror") or "official")
        proxy = str(req.get("proxy") or "").strip() or None
        # 魔搭为国内源，未显式指定代理时直连（走代理反而更慢）
        effective_proxy = proxy if proxy else (DIRECT if mirror == "modelscope" else None)
        if not any(m["name"] == name for m in MODELS_CATALOG):
            self._send(400, {"error": "unknown model: " + name})
            return
        with _download_lock:
            cur = _downloads.get(name)
            if cur and cur.get("state") == "downloading":
                busy = True
            else:
                busy = False
                _downloads[name] = {"state": "downloading", "received": 0, "total": 0, "error": None}
        if busy:
            self._send(409, {"error": "already downloading", "name": name})
            return
        try:
            threading.Thread(target=_download_model, args=(name, mirror, effective_proxy), daemon=True).start()
        except Exception as exc:
            msg = redact_text(str(exc))
            with _download_lock:
                _downloads[name] = {"state": "error", "received": 0, "total": 0, "error": msg}
            self._send(500, {"error": "启动下载线程失败：" + msg, "name": name})
            return
        self._send(200, {"started": True, "name": name, "mirror": mirror, "direct": effective_proxy == DIRECT})

    def _handle_custom_download(self):
        """下载任意 URL 提供的 ggml 模型。"""
        try:
            req = self._read_json()
        except _BodyTooLarge as exc:
            self._send(413, {"error": str(exc)})
            return
        except Exception as exc:
            self._send(400, {"error": str(exc)})
            return
        url = str(req.get("url") or "").strip()
        name = str(req.get("name") or "").strip()
        proxy = str(req.get("proxy") or "").strip() or None
        if not url.lower().startswith(("http://", "https://")):
            self._send(400, {"error": "地址必须是 http(s)"})
            return
        if not name:
            name = url.split("?")[0].rstrip("/").split("/")[-1] or "custom-model.bin"
        if not name.lower().endswith(".bin"):
            name = name + ".bin"
        if ("/" in name) or ("\\" in name) or name.startswith("."):
            self._send(400, {"error": "文件名非法"})
            return
        with _download_lock:
            cur = _downloads.get(name)
            if cur and cur.get("state") == "downloading":
                busy = True
            else:
                busy = False
                _downloads[name] = {"state": "downloading", "received": 0, "total": 0, "error": None}
        if busy:
            self._send(409, {"error": "already downloading", "name": name})
            return
        try:
            threading.Thread(target=_download_model, args=(name, "custom", proxy, url), daemon=True).start()
        except Exception as exc:
            msg = redact_text(str(exc))
            with _download_lock:
                _downloads[name] = {"state": "error", "received": 0, "total": 0, "error": msg}
            self._send(500, {"error": "启动下载线程失败：" + msg, "name": name})
            return
        self._send(200, {"started": True, "name": name, "url": url})

    def log_message(self, *args):
        pass


def main():
    try:
        os.makedirs(os.path.join(HERE, "whisper"), exist_ok=True)
    except Exception:
        pass
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("SNOW_STT_PORT", "8791"))
    print("snow-stt listening on 127.0.0.1:%d" % port, flush=True)
    print("  model  : %s" % (MODEL or "<未找到，请设置 SNOW_WHISPER_MODEL>"), flush=True)
    print("  threads: %s" % THREADS, flush=True)
    print("  backend: 首选 %s（可用 SNOW_STT_BACKEND 强制，自动模式按 cuda > vulkan > cpu）"
          % backend_preference(), flush=True)
    for n in BACKEND_ORDER:
        d = backend_dir(n)
        print("    - %-7s %s" % (n, d if d else "<未安装>"), flush=True)
    print("  models : %s" % ", ".join(m["name"] for m in list_models()), flush=True)
    print("  t2s    : %s" % _T2S_MODE, flush=True)
    if _T2S_MODE != "off" and os.name == "nt":
        threading.Thread(target=_t2s_prepare, daemon=True).start()  # 预热繁简判据表（约 0.4 s）
    threading.Thread(target=_resident_watchdog, daemon=True).start()
    if not installed_backends():
        # 全新安装：后台自动下载 CPU 运行时（服务先起监听，/ping 不受影响）
        threading.Thread(target=auto_cpu_runtime, daemon=True).start()
    threading.Thread(target=_initial_probe, daemon=True).start()  # 启动即探测后端（必要时等运行时就绪）
    try:
        ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
    finally:
        _resident.stop()


if __name__ == "__main__":
    main()
