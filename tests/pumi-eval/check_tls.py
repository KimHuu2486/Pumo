"""Exercise the Agent's private trust store with disposable certificates and no model calls."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path


def check():
    """Verify a trusted loopback certificate and reject a mismatched SAN and an unrelated root.

    Returns: None on success. Raises on failure.
    """
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)

        def openssl(*args):
            """Run OpenSSL with args in a disposable test directory.

            Returns: None on success. Raises on failure.
            """
            subprocess.run(
                ["openssl", *args], cwd=root, check=True, stderr=subprocess.PIPE
            )

        def authority():
            """Generate a new test-only root under the same name.

            Returns: None on success. Raises on failure.
            """
            openssl(
                "req",
                "-new",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-keyout",
                "ca.key",
                "-out",
                "ca.pem",
                "-days",
                "1",
                "-subj",
                "/CN=Pumi test CA",
                "-addext",
                "basicConstraints=critical,CA:TRUE",
            )

        def exercise(expect_success):
            """Require exit status to agree with expect_success.

            Returns: None on success. Raises on failure.
            """
            result = subprocess.run(
                [sys.executable, "tests/pumi-eval/run.py", "--tls-dir", folder],
                check=False,
                capture_output=True,
                text=True,
            )
            if result.returncode != (0 if expect_success else 1):
                raise RuntimeError("Unexpected private TLS result")
            report = Path(result.stdout.splitlines()[-1].split(" ", 1)[0])
            samples = json.loads(report.read_text(encoding="utf-8"))["samples"]
            if len(samples) != 6 or any(
                row["outcome"]
                != (
                    "ok"
                    if expect_success or row["provider"] == "dotnet"
                    else "HttpRequestException"
                )
                for row in samples
            ):
                raise RuntimeError("Unexpected TLS sample")
            report.unlink()

        authority()
        openssl(
            "req",
            "-new",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-subj",
            "/CN=agent",
            "-keyout",
            "server.key",
            "-out",
            "server.csr",
        )
        for address in ("127.0.0.2", "127.0.0.1"):
            (root / "san").write_text(
                f"subjectAltName=IP:{address}\nextendedKeyUsage=serverAuth\n",
                encoding="ascii",
            )
            openssl(
                "x509",
                "-req",
                "-in",
                "server.csr",
                "-CA",
                "ca.pem",
                "-CAkey",
                "ca.key",
                "-CAcreateserial",
                "-days",
                "1",
                "-extfile",
                "san",
                "-out",
                "server.pem",
            )
            exercise(address == "127.0.0.1")
        authority()
        exercise(False)


if __name__ == "__main__":
    check()
