import base64
from collections import defaultdict, deque
import hashlib
import hmac
import json
import os
import subprocess
from threading import Lock
import time
from typing import Deque, Dict, Literal

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

app = FastAPI(title="Utilities Ops Agent & Gateway", version="1.0.0")

NETLIFY_PROXY_SECRET = os.getenv("NETLIFY_PROXY_SECRET", "")
OPS_SECRET_KEY = os.getenv("OPS_SECRET_KEY", "")
OPS_ADMIN_EMAIL = os.getenv("OPS_ADMIN_EMAIL", "drishtant.rai2000@gmail.com")
OPS_ADMIN_PASSWORD = os.getenv("OPS_ADMIN_PASSWORD", "")
TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days

ALLOWED_SERVICES: Dict[str, Dict[str, object]] = {
    "notion.service": {
        "label": "Personal Workspace",
        "description": "Notion Clone FastAPI & AI Backend",
        "port": 8002,
    },
    "salary.service": {
        "label": "Salary & TDS Simulator",
        "description": "Indian New Tax Regime Engine",
        "port": 8001,
    },
    "portfolio.service": {
        "label": "Visual Archive",
        "description": "Photography Portfolio Backend",
        "port": 80,
    },
}

ALLOWED_ACTIONS = {"start", "stop", "restart"}


@app.middleware("http")
async def verify_proxy_secret(request: Request, call_next):
    if request.method == "OPTIONS":
        return await call_next(request)

    client_ip = request.client.host if request.client else ""
    if client_ip in ("127.0.0.1", "::1", "localhost"):
        return await call_next(request)

    if NETLIFY_PROXY_SECRET:
        header_secret = request.headers.get("x-netlify-secret", "")
        if header_secret != NETLIFY_PROXY_SECRET:
            return JSONResponse(
                status_code=403,
                content={"detail": "Forbidden: Direct IP access is disabled."},
            )

    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://utilitiesbydrishtant.netlify.app",
        "https://notionbydrishtant.netlify.app",
        "https://salarycalculatorbydrishtant.netlify.app",
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _b64_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_token(email: str) -> str:
    payload = {"sub": email, "exp": int(time.time()) + TOKEN_TTL_SECONDS}
    payload_b64 = _b64_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(OPS_SECRET_KEY.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256).digest()
    return f"{payload_b64}.{_b64_encode(sig)}"


def verify_token(authorization: str = Header(default="")) -> str:
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(
            OPS_SECRET_KEY.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256
        ).digest()
        if not hmac.compare_digest(_b64_decode(sig_b64), expected_sig):
            raise ValueError("Invalid signature")
        payload = json.loads(_b64_decode(payload_b64).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            raise ValueError("Token expired")
        return str(payload["sub"])
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")


class LoginRequest(BaseModel):
    email: str
    password: str


class RollingRateLimiter:
    """Thread-safe in-memory rolling (sliding window) rate limiter."""

    def __init__(self, max_requests: int = 3, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._requests: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def _get_client_ip(self, request: Request) -> str:
        nf_ip = request.headers.get("x-nf-client-connection-ip")
        if nf_ip:
            return nf_ip.strip()
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return request.client.host if request.client else "unknown"

    def check_and_record(self, request: Request, scope: str = "") -> None:
        client_ip = self._get_client_ip(request)
        key = f"{scope}:{client_ip}" if scope else client_ip
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            q = self._requests[key]
            while q and q[0] <= cutoff:
                q.popleft()

            if len(q) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - q[0])) + 1)
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Rate limit exceeded (3 requests/min). Please wait {retry_after}s before trying again.",
                    headers={"Retry-After": str(retry_after)},
                )

            q.append(now)


ops_login_limiter = RollingRateLimiter(max_requests=3, window_seconds=60)


class ActionRequest(BaseModel):
    action: Literal["start", "stop", "restart"]


def _get_vm_metrics() -> Dict[str, object]:
    mem_total_kb = 0
    mem_avail_kb = 0
    swap_total_kb = 0
    swap_free_kb = 0
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                parts = line.split()
                if len(parts) < 2:
                    continue
                key = parts[0].rstrip(":")
                val = int(parts[1])
                if key == "MemTotal":
                    mem_total_kb = val
                elif key == "MemAvailable":
                    mem_avail_kb = val
                elif key == "SwapTotal":
                    swap_total_kb = val
                elif key == "SwapFree":
                    swap_free_kb = val
    except Exception:
        pass

    load_1m = "0.00"
    try:
        with open("/proc/loadavg", "r", encoding="utf-8") as f:
            load_1m = f.read().split()[0]
    except Exception:
        pass

    mem_used_mb = round((mem_total_kb - mem_avail_kb) / 1024)
    mem_total_mb = round(mem_total_kb / 1024)
    swap_used_mb = round((swap_total_kb - swap_free_kb) / 1024)
    swap_total_mb = round(swap_total_kb / 1024)
    return {
        "mem_used_mb": mem_used_mb,
        "mem_total_mb": mem_total_mb,
        "swap_used_mb": swap_used_mb,
        "swap_total_mb": swap_total_mb,
        "load_1m": load_1m,
    }


def _get_service_status(unit_name: str) -> Dict[str, object]:
    meta = ALLOWED_SERVICES[unit_name]
    props = {}
    try:
        res = subprocess.run(
            [
                "systemctl",
                "show",
                unit_name,
                "--property=ActiveState,SubState,MainPID,MemoryCurrent,ActiveEnterTimestamp",
            ],
            capture_output=True,
            text=True,
            timeout=5,
        )
        for line in res.stdout.splitlines():
            if "=" in line:
                k, v = line.split("=", 1)
                props[k] = v
    except Exception:
        pass

    mem_raw = props.get("MemoryCurrent", "")
    memory_mb = None
    if mem_raw.isdigit():
        mem_bytes = int(mem_raw)
        if mem_bytes < 10**15:
            memory_mb = round(mem_bytes / (1024 * 1024), 1)

    pid_raw = props.get("MainPID", "0")
    pid = int(pid_raw) if pid_raw.isdigit() and int(pid_raw) > 0 else None

    return {
        "name": unit_name,
        "label": meta["label"],
        "description": meta["description"],
        "port": meta["port"],
        "active_state": props.get("ActiveState", "unknown"),
        "sub_state": props.get("SubState", "unknown"),
        "pid": pid,
        "memory_mb": memory_mb,
        "since": props.get("ActiveEnterTimestamp", ""),
    }


@app.get("/ops/health")
def ops_health():
    return {"status": "ok", "service": "ops-agent"}


@app.post("/ops/auth/login")
def ops_login(req: LoginRequest, request: Request):
    ops_login_limiter.check_and_record(request, scope="ops-login")
    email_ok = hmac.compare_digest(req.email.strip().lower(), OPS_ADMIN_EMAIL.strip().lower())
    pass_ok = hmac.compare_digest(req.password, OPS_ADMIN_PASSWORD)
    if not (email_ok and pass_ok):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")
    return {"access_token": create_token(OPS_ADMIN_EMAIL), "token_type": "bearer", "user": {"email": OPS_ADMIN_EMAIL}}


@app.get("/ops/auth/me")
def ops_me(email: str = Depends(verify_token)):
    return {"email": email}


@app.get("/ops/services")
def list_services(_: str = Depends(verify_token)):
    services = [_get_service_status(name) for name in ALLOWED_SERVICES]
    return {"vm": _get_vm_metrics(), "services": services}


@app.post("/ops/services/{unit_name}/action")
def run_service_action(unit_name: str, req: ActionRequest, _: str = Depends(verify_token)):
    if unit_name not in ALLOWED_SERVICES:
        raise HTTPException(status_code=404, detail="Service not in allowlist")
    if req.action not in ALLOWED_ACTIONS:
        raise HTTPException(status_code=400, detail="Unsupported action")

    res = subprocess.run(
        ["sudo", "-n", "/bin/systemctl", req.action, unit_name],
        capture_output=True,
        text=True,
        timeout=20,
    )
    if res.returncode != 0:
        raise HTTPException(status_code=500, detail=res.stderr.strip() or f"Failed to {req.action} {unit_name}")

    time.sleep(0.4)
    return {"service": _get_service_status(unit_name), "vm": _get_vm_metrics()}


@app.get("/ops/services/{unit_name}/logs")
def get_service_logs(unit_name: str, _: str = Depends(verify_token)):
    if unit_name not in ALLOWED_SERVICES:
        raise HTTPException(status_code=404, detail="Service not in allowlist")
    res = subprocess.run(
        ["sudo", "-n", "/bin/journalctl", "-u", unit_name, "-n", "35", "--no-pager"],
        capture_output=True,
        text=True,
        timeout=10,
    )
    if res.returncode != 0:
        raise HTTPException(status_code=500, detail=res.stderr.strip() or "Failed to read logs")
    return {"unit": unit_name, "lines": res.stdout.splitlines()}


async def _proxy_request(target_base: str, target_path: str, request: Request) -> Response:
    target_url = f"{target_base}{target_path}"
    if request.url.query:
        target_url = f"{target_url}?{request.url.query}"
    body = await request.body()
    hop_by_hop = {
        "host",
        "content-length",
        "transfer-encoding",
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "upgrade",
    }
    headers = {k: v for k, v in request.headers.items() if k.lower() not in hop_by_hop}
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            upstream = await client.request(
                method=request.method,
                url=target_url,
                headers=headers,
                content=body,
            )
    except httpx.ConnectError:
        return JSONResponse(status_code=503, content={"detail": "Backend service is currently stopped."})

    resp_headers = {
        k: v
        for k, v in upstream.headers.items()
        if k.lower() not in ("content-encoding", "transfer-encoding", "content-length")
    }
    return Response(content=upstream.content, status_code=upstream.status_code, headers=resp_headers)


@app.api_route("/tax-api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
async def proxy_salary(path: str, request: Request):
    return await _proxy_request("http://127.0.0.1:8001", f"/api/{path}", request)


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
async def proxy_notion_api(path: str, request: Request):
    return await _proxy_request("http://127.0.0.1:8002", f"/api/{path}", request)


@app.api_route("/uploads/{path:path}", methods=["GET", "HEAD", "OPTIONS"])
async def proxy_notion_uploads(path: str, request: Request):
    return await _proxy_request("http://127.0.0.1:8002", f"/uploads/{path}", request)
