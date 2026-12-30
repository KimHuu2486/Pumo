"""Serve the Render private service with mounted TLS credentials and no public routes."""

import os
import socket
import ssl
from http.client import HTTPResponse

import uvicorn

from pumi.settings import Settings


def probe():
    """Check readiness with hostname verification over the container's loopback connection.

    Returns: None on success. Raises on failure.
    """
    context = ssl.create_default_context(cafile="/etc/secrets/ca.pem")
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    with socket.create_connection(("127.0.0.1", 8000), timeout=2) as raw:
        with context.wrap_socket(raw, server_hostname=os.environ["PUMI_TLS_HOST"]) as conn:
            conn.sendall(
                b"GET /health/ready HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
            )
            with HTTPResponse(conn) as response:
                response.begin()
                if response.status != 200:
                    raise RuntimeError("Agent not ready")


if __name__ == "__main__":
    if not Settings.from_environment().configured or not os.getenv("PUMI_TLS_HOST"):
        raise SystemExit("Missing private Agent configuration")
    uvicorn.run(
        "pumi.main:app",
        host="0.0.0.0",
        port=8000,
        ssl_keyfile="/etc/secrets/server.key",
        ssl_certfile="/etc/secrets/server.pem",
        access_log=False,
        proxy_headers=False,
    )
