"""Run the staging API with a private loopback Agent under one container lifecycle."""

import os
import secrets
import signal
import subprocess
import sys
import time
from http.client import HTTPConnection

HOST = "127.0.0.1"
PORT = 8198
API = ["/usr/share/dotnet/dotnet", "Pumo.Api.dll"]


def ready() -> bool:
    """Check local Agent configuration without making a billable request.

    Returns: True when the Agent is ready.
    """
    connection = HTTPConnection(HOST, PORT, timeout=2)
    try:
        connection.request("GET", "/health/ready")
        return connection.getresponse().status == 200
    except OSError:
        return False
    finally:
        connection.close()


def main() -> int:
    """Forward shutdown and stop the sibling if either child fails.

    Returns: The container exit code.
    """
    if os.getenv("PUMI_COLOCATED", "true").lower() == "false":
        os.execv(API[0], API)
    token = secrets.token_urlsafe(48)
    api = os.environ.copy()
    key = api.pop("Pumi__GeminiKey", "").strip()
    model = api.pop("Pumi__GeminiModel", "").strip()
    if not key or not model:
        raise SystemExit("Missing staging Gemini settings")
    agent = {
        "PATH": os.environ["PATH"],
        "PYTHONPATH": "/service/src",
        "PYTHONDONTWRITEBYTECODE": "1",
        "MALLOC_MMAP_THRESHOLD_": "131072",
        "MALLOC_ARENA_MAX": "2",
        "PUMI_SERVICE_TOKEN": token,
        "PUMI_GEMINI_KEY": key,
        "PUMI_GEMINI_MODEL": model,
        "PUMI_RECEIPT_CONCURRENCY": "4",
        "PUMI_RECEIPT_TIMEOUT_MS": "10000",
        "PUMI_STEP_TIMEOUT_MS": "9000",
        "PUMI_OPTIMIZE_RECEIPTS": "true",
    }
    api.update(
        Pumi__Agent__BaseUrl=f"http://{HOST}:{PORT}",
        Pumi__Agent__ServiceToken=token,
        Pumi__Agent__Interpret="true",
        Pumi__Agent__Text="true",
        Pumi__Agent__Receipt="true",
        Pumi__Agent__ReceiptBudgetMs="10000",
        Pumi__Agent__StepBudgetMs="9000",
        Pumi__ReceiptConcurrency="10",
        Pumi__WarmReceiptQueries="true",
        DOTNET_GCHeapHardLimit="b000000",
        DOTNET_GCConserveMemory="9",
        DOTNET_TieredPGO="0",
        DOTNET_SYSTEM_BUFFERS_SHAREDARRAYPOOL_MAXARRAYSPERPARTITION="1",
        MALLOC_ARENA_MAX="2",
    )
    stopping = False

    def stop(signum, frame):
        """Mark shutdown on signum without using the interrupted frame.

        Returns: None.
        """
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    children = []
    try:
        worker = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "pumi.main:app",
                "--host",
                HOST,
                "--port",
                str(PORT),
                "--timeout-keep-alive",
                "75",
                "--no-access-log",
                "--no-proxy-headers",
            ],
            env=agent,
        )
        children.append(worker)
        deadline = time.monotonic() + 90
        while not ready():
            if stopping:
                return 0
            if worker.poll() is not None or time.monotonic() >= deadline:
                raise SystemExit("Pumi loopback readiness failed")
            time.sleep(0.25)
        print(
            "Pumi loopback ready. Python routes enabled for interpret, text and receipt.",
            flush=True,
        )
        children.append(subprocess.Popen(API, env=api))
        while not stopping:
            if any(child.poll() is not None for child in children):
                print("Pumi container child exited unexpectedly", flush=True)
                return 1
            time.sleep(0.25)
        return 0
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


if __name__ == "__main__":
    raise SystemExit(main())
