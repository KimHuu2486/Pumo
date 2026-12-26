"""Verify Aspire wiring and .NET publish isolation without starting services or using real keys."""

import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
AGENT = ROOT / "apps/pumi-agent"
MARKER = "pumi-fixture-never-publish-96c201"


def manifest(folder: Path, **settings: str) -> dict:
    """Publish the AppHost model to folder with explicit test settings.

    Returns: Resource definitions without running the API, Docker or Vite.
    """
    path = folder / "manifest.json"
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.lower().startswith(("pumi__", "pumi_"))
    }
    env.update(
        {
            "ConnectionStrings__Pumo": "Host=localhost;Database=fixture",
            "Pumi__Agent__Interpret": "false",
            "Pumi__Agent__Receipt": "false",
            "Pumi__Agent__Text": "false",
            "Pumi__Agent__BaseUrl": "",
            "PUMO_LAN": "true",
            **settings,
        }
    )
    subprocess.run(
        [
            "dotnet",
            "run",
            "--file",
            "apphost.cs",
            "--no-build",
            "--",
            "--publisher",
            "manifest",
            "--output-path",
            str(path),
        ],
        cwd=ROOT,
        env=env,
        check=True,
    )
    raw = path.read_text(encoding="utf-8-sig")
    assert MARKER not in raw, "An Agent secret was written into the manifest"
    return json.loads(raw)["resources"]


def check_aspire(folder: Path) -> None:
    """Check disabled, local and external topologies using folder for temporary manifests.

    Returns: None.
    """
    disabled = manifest(folder)
    assert "pumi-agent" not in disabled and "pumi-token" not in disabled
    assert "Pumi__Agent__BaseUrl" not in disabled["api"]["env"]

    local = manifest(
        folder,
        Pumi__Agent__Text="true",
        PUMI_GEMINI_KEY=MARKER,
        PUMI_GEMINI_MODEL="fixture-model",
    )
    agent = local["pumi-agent"]
    api = local["api"]["env"]
    binding = agent["bindings"]["http"]
    assert binding["targetPort"] == 8000 and not binding.get("external")
    assert (
        agent["build"]["dockerfile"]
        .replace("\\", "/")
        .endswith("pumi-agent/Dockerfile")
    )
    assert api["Pumi__Agent__Text"].lower() == "true"
    assert api["Pumi__Agent__Receipt"].lower() == "false"
    assert api["Pumi__Agent__Interpret"].lower() == "false"
    assert api["Pumi__Agent__BaseUrl"] == "{pumi-agent.bindings.http.url}"
    assert (
        api["Pumi__Agent__ServiceToken"]
        == agent["env"]["PUMI_SERVICE_TOKEN"]
        == "{pumi-token.value}"
    )
    assert agent["env"]["PUMI_GEMINI_KEY"] == "{pumi-gemini-key.value}"
    for name in ("pumi-token", "pumi-gemini-key"):
        assert local[name]["inputs"]["value"]["secret"]
    assert "PUMI_GEMINI_KEY" not in api
    assert "pumi-" not in json.dumps(local["web"]["env"]).lower()

    origin = "https://agent.test"
    external = manifest(
        folder,
        Pumi__Agent__Receipt="true",
        Pumi__Agent__BaseUrl=origin,
        Pumi__Agent__ServiceToken=MARKER,
    )
    assert "pumi-agent" not in external and "pumi-gemini-key" not in external
    assert external["api"]["env"]["Pumi__Agent__BaseUrl"] == origin
    assert external["api"]["env"]["Pumi__Agent__ServiceToken"] == "{pumi-token.value}"


def check_publish(folder: Path) -> None:
    """Publish the API to folder with synthetic Agent files in the source tree.

    Returns: None.
    """
    output = folder / "api"
    with TemporaryDirectory(dir=AGENT, prefix="publish-probe-") as temp:
        probe = Path(temp)
        (probe / ".venv").mkdir()
        (probe / "agent.py").write_text(
            f'"""Synthetic publish probe {MARKER}."""\n', encoding="utf-8"
        )
        (probe / ".env").write_text(f"PUMI_SERVICE_TOKEN={MARKER}\n", encoding="utf-8")
        for name in ("settings.json", ".venv/config.json"):
            (probe / name).write_text(json.dumps({"token": MARKER}), encoding="utf-8")
        subprocess.run(
            [
                "dotnet",
                "publish",
                "apps/Pumo.Api.csproj",
                "-c",
                "Release",
                "-o",
                str(output),
                "-m:3",
            ],
            cwd=ROOT,
            check=True,
        )
    assert (output / "Pumo.Api.dll").is_file()
    for file in output.rglob("*"):
        relative = file.relative_to(output)
        assert not {"pumi-agent", ".venv", "__pycache__"}.intersection(
            relative.parts
        ), relative
        assert file.suffix not in {".py", ".pyc", ".pyo"}, relative
        assert file.name not in {
            "uv.lock",
            "pyproject.toml",
        } and not file.name.startswith(".env"), relative
        if file.is_file():
            assert MARKER.encode() not in file.read_bytes(), relative


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        check_aspire(Path(directory))
        check_publish(Path(directory))
    print("Aspire routing and API publish isolation passed.")
