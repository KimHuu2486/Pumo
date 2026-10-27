"""Validate current HTML artifacts and stage selected Chromium PDFs."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from reporting import digest, local_path, output_directory, write_output


def export_pdfs(root: Path, key: str, *, stems: tuple[str, ...] = ("report", "ai-usage", "commit-history")) -> None:
    """Print current report HTML and record PDF provenance without losing other formats.

    Args:
        root: Checked project root with installed Node/Playwright/Chromium.
        key: Template to export.
        stems: Artifacts to print; defaults to the complete submission set.
    Returns:
        None; creates selected PDFs and updates the existing source snapshot.
    Raises:
        ValueError: If HTML is stale, a tool is missing or a PDF cannot be produced.
    """
    output = output_directory(root, key)
    state_path = local_path(root, (output / "source-snapshot.json").relative_to(root))
    if not state_path.is_file():
        raise ValueError("PDF cần source-snapshot.json; build các HTML cần xuất trước")
    state = json.loads(state_path.read_text(encoding="utf-8"))
    if not stems or len(set(stems)) != len(stems) or any(stem not in ("report", "ai-usage", "commit-history") for stem in stems):
        raise ValueError("Chỉ xuất PDF cho report, ai-usage hoặc commit-history, không lặp tên")
    expected = {}
    for stem in stems:
        entry = state.get(stem, {})
        html = output / f"{stem}.html"
        relative = html.relative_to(root).as_posix()
        if relative not in entry.get("artifacts", {}):
            raise ValueError(f"PDF cần HTML đã build và có snapshot: {relative}")
        if not entry.get("sources"):
            raise ValueError(f"Thiếu nguồn snapshot cho {stem}")
        for category in ("sources", "artifacts"):
            validate_sources(root, entry.get(category, {}))
            expected.update(entry.get(category, {}))
    helper = local_path(root, "scripts/docs/print-pdf.mjs")
    stylesheet = local_path(root, "scripts/docs/templates/report.css")
    for source in (helper, stylesheet):
        if not source.is_file():
            raise ValueError(f"Thiếu nguồn xuất PDF: {source.relative_to(root)}")
        expected[source.relative_to(root).as_posix()] = digest(source)
    validate_sources(root, expected)
    node = shutil.which("node")
    if not node:
        raise ValueError("PDF Chromium cần Node đã cài; không tự cài công cụ")
    with tempfile.TemporaryDirectory(prefix=".pdf-", dir=output) as temporary:
        folder = Path(temporary)
        try:
            selection = [argument for stem in stems for argument in ("--stem", stem)]
            result = subprocess.run([node, str(helper), "--root", str(root), "--input", str(output), "--output", str(folder), *selection],
                                    text=True, capture_output=True, cwd=root, timeout=120)
        except subprocess.TimeoutExpired as error:
            raise ValueError("PDF Chromium vượt thời gian chờ 120 giây") from error
        if result.returncode:
            raise ValueError(result.stderr.strip() or "PDF Chromium thất bại")
        for stem in stems:
            pdf = local_path(root, (folder / f"{stem}.pdf").relative_to(root))
            if not pdf.is_file() or not pdf.read_bytes().startswith(b"%PDF-") or pdf.stat().st_size < 1000:
                raise ValueError(f"Chromium chưa tạo PDF hợp lệ: {stem}.pdf")
        # Reject source/HTML changes that happened while the browser was printing.
        validate_sources(root, expected)
        for stem in stems:
            pdf = local_path(root, (output / f"{stem}.pdf").relative_to(root))
            (folder / pdf.name).replace(pdf)
            entry = state[stem]
            entry["artifacts"][pdf.relative_to(root).as_posix()] = digest(pdf)
            for source in (helper, stylesheet):
                relative = source.relative_to(root).as_posix()
                entry["sources"][relative] = expected[relative]
            entry.setdefault("details", {})["pdfRenderer"] = "Chromium A4 from recorded HTML"
        write_output(root, state_path, json.dumps(state, ensure_ascii=False, indent=2) + "\n")
    print("Đã xuất " + ", ".join(f"{stem}.pdf" for stem in stems) + " từ HTML hiện tại.")


def validate_sources(root: Path, expected: dict[str, str]) -> None:
    """Reject stale or redirected inputs before they are printed and snapshotted.

    Args:
        root: Checked project root.
        expected: Relative source/artifact paths and their recorded SHA-256 hashes.
    Returns:
        None.
    Raises:
        ValueError: If any input differs from the recorded build.
    """
    for relative, checksum in expected.items():
        path = local_path(root, relative)
        if not path.is_file() or digest(path) != checksum:
            raise ValueError(f"Nguồn/artifact thay đổi sau build: {relative}; build lại HTML trước khi xuất PDF")
