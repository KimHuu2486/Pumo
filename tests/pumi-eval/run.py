"""Run the paired recognition benchmark from the repository root with an isolated loopback Agent."""

import argparse
import hashlib
import json
import math
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import uvicorn


def run():
    """Start a private server, run bounded adapter samples and save only aggregate diagnostics.

    Returns: A nonzero exit code for missing samples, failures or mismatches.
    """
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--real", action="store_true", help="Allow up to 120 paid Gemini requests"
    )
    parser.add_argument(
        "--tls-dir", type=Path, help="Folder with ca.pem, server.pem and server.key"
    )
    args = parser.parse_args()
    real = args.real
    os.environ.pop("PUMI_EVAL_CA", None)
    tls = {}
    if args.tls_dir:
        os.environ["PUMI_EVAL_CA"] = str(args.tls_dir / "ca.pem")
        tls = {
            "ssl_certfile": str(args.tls_dir / "server.pem"),
            "ssl_keyfile": str(args.tls_dir / "server.key"),
        }
    if real and (
        not os.getenv("PUMI_GEMINI_KEY", "").strip()
        or not re.fullmatch(
            r"gemini-[a-zA-Z0-9.-]+", os.getenv("PUMI_GEMINI_MODEL", "")
        )
    ):
        parser.error("Set PUMI_GEMINI_KEY and PUMI_GEMINI_MODEL for --real")

    sys.path.insert(0, str(Path("apps/pumi-agent/src").resolve()))
    os.environ["PUMI_SERVICE_TOKEN"] = secrets.token_hex(32)
    if real:
        from pumi.main import app
    else:
        os.environ["LIVE_TOKEN"] = os.environ["PUMI_SERVICE_TOKEN"]
        sys.path.insert(0, str(Path("tests/pumi-live").resolve()))
        from agent import app

    mode = "real" if real else "offline"
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    config = uvicorn.Config(app, access_log=False, log_level="warning", **tls)
    server = uvicorn.Server(config)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        thread = threading.Thread(
            target=server.run, kwargs={"sockets": [sock]}, daemon=True
        )
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError("Agent did not start")
            result = subprocess.run(
                ["dotnet", "tests/pumi-eval/bin/Debug/net10.0/Eval.dll", "--" + mode],
                env={**os.environ, "PUMI_EVAL_PORT": str(port)},
                capture_output=True,
                text=True,
                timeout=660,
                check=False,
            )
        finally:
            server.should_exit = True
            thread.join(timeout=5)

    rows = [
        json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")
    ]
    groups = {}
    passed = result.returncode == 0
    for provider in ("dotnet", "python"):
        for op in ("interpret", "text", "receipt"):
            samples = [
                r for r in rows if r["provider"] == provider and r["operation"] == op
            ]
            times = sorted(r["ms"] for r in samples)
            errors = sum(r["outcome"] != "ok" for r in samples)
            passed &= len(times) == (20 if real else 1) and not errors
            groups[f"{provider}/{op}"] = {
                "count": len(times),
                "errors": errors,
                "p50Ms": times[math.ceil(len(times) * 0.5) - 1] if times else None,
                "p95Ms": times[math.ceil(len(times) * 0.95) - 1] if times else None,
            }
    report = {
        "sha": sha,
        "mode": mode,
        "model": os.environ["PUMI_GEMINI_MODEL"],
        "promptSources": {
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in (
                Path("apps/pumi-agent/src/pumi/prompts.py"),
                Path("apps/modules/Pumi/Pumi.Infrastructure/GeminiRecognizer.cs"),
            )
        },
        "tls": bool(tls),
        "concurrency": 1,
        "adapterChecksPassed": passed,
        "groups": groups,
        "samples": rows,
    }
    target = Path("build/pumi-eval") / f"{mode}-{sha}-{time.time_ns()}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(target, json.dumps(groups))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(run())
