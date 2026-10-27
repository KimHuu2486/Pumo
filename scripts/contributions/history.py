"""Trích xuất lịch sử Git thật theo author và phạm vi đợt nộp được xác nhận."""

import argparse
from pathlib import Path
import re
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reporting import SECTIONS, load_config, local_path, output_directory, record_artifacts, render


def git(root: Path, arguments: list[str]) -> str:
    """Đọc Git bằng argv an toàn.

    Args:
        root: Root repository.
        arguments: Tham số Git chỉ đọc.
    Returns:
        Output UTF-8 của Git.
    Raises:
        ValueError: Nếu Git chưa có repository hoặc tham số không hợp lệ.
    """
    result = subprocess.run(["git", "-C", str(root), *arguments], capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise ValueError(f"Git: {result.stderr.strip()}")
    return result.stdout.strip()


def resolve_ref(root: Path, reference: str) -> str:
    """Đổi ref được xác nhận thành commit SHA.

    Args:
        root: Root repository.
        reference: Tag, branch hoặc SHA, không phải option.
    Returns:
        SHA commit đầy đủ.
    Raises:
        ValueError: Khi ref có cú pháp không an toàn hoặc không tồn tại.
    """
    if not reference or reference.startswith("-") or not re.fullmatch(r"[A-Za-z0-9_./~^{}@+-]+", reference):
        raise ValueError("Mốc Git không hợp lệ; dùng tag hoặc commit SHA thật")
    return git(root, ["rev-parse", "--verify", "--end-of-options", f"{reference}^{{commit}}"])


def escape_cell(value: str) -> str:
    """Escape nội dung Git khi đưa vào bảng Markdown.

    Args:
        value: Chuỗi author/message không tin cậy.
    Returns:
        Nội dung một ô không thể phá bảng hoặc chèn HTML.
    """
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("|", "&#124;").replace("\n", " ").replace("\r", " ")


def build_history(root: Path, key: str, start: str | None, end: str | None, from_root: bool, format_name: str, engine: str | None) -> None:
    """Sinh danh sách commit thật, kể cả author chưa ánh xạ.

    Args:
        root: Root repository.
        key: Đợt nộp.
        start: Mốc loại trừ đầu kỳ.
        end: Mốc cuối kỳ được bao gồm.
        from_root: Bao gồm toàn bộ lịch sử đến end.
        format_name: md, html hoặc pdf.
        engine: PDF engine tùy chọn.
    Returns:
        None.
    Raises:
        ValueError: Nếu phạm vi/author mapping không hợp lệ.
    """
    config = load_config(root)
    settings = config["templates"][key]
    repository = Path(git(root, ["rev-parse", "--show-toplevel"])).resolve()
    if repository != root.resolve():
        raise ValueError("Git repository phải bắt đầu tại project root, không dùng repo cha")
    if not from_root and start is None:
        from_root = bool(settings.get("fromRoot", False))
    end_ref = end or settings.get("endRef")
    start_ref = start or settings.get("startRef")
    if not end_ref or (not start_ref and not from_root):
        raise ValueError("Cần --from/--to hoặc cấu hình mốc; dùng --from-root cho đợt đầu")
    if from_root and start_ref:
        raise ValueError("Chỉ chọn --from-root hoặc mốc đầu, không đồng thời")
    end_sha = resolve_ref(root, end_ref)
    start_sha = resolve_ref(root, start_ref) if start_ref else None
    if start_sha:
        result = subprocess.run(["git", "-C", str(root), "merge-base", "--is-ancestor", start_sha, end_sha], capture_output=True, text=True)
        if result.returncode:
            raise ValueError("Mốc đầu phải là tổ tiên của mốc cuối")
    revision = f"{start_sha}..{end_sha}" if start_sha else end_sha
    # Only form web links from a recognized GitHub remote; never expose remote credentials.
    try:
        remote = git(root, ["remote", "get-url", "origin"])
    except ValueError:
        remote = ""
    match = re.fullmatch(r"(?:https://github\.com/|git@github\.com:)([\w.-]+/[\w.-]+?)(?:\.git)?/?", remote)
    repository_url = f"https://github.com/{match[1]}" if match else None
    mapping = {}
    for member in config["members"]:
        for identity in member["gitAuthors"]:
            normalized = identity.strip().casefold()
            if not normalized or normalized in mapping:
                raise ValueError("Git author identity trống hoặc ánh xạ trùng")
            mapping[normalized] = member["studentId"]
    raw = git(root, ["log", "--reverse", "--format=%H%x00%an%x00%ae%x00%aI%x00%s", revision, "--"])
    rows = []
    unknown = False
    for line in raw.splitlines():
        sha, name, email, timestamp, subject = line.split("\0", 4)
        owners = {mapping[value.casefold()] for value in (name, email, f"{name} <{email}>") if value.casefold() in mapping}
        if len(owners) > 1:
            raise ValueError(f"Author có ánh xạ mâu thuẫn: {name} <{email}>")
        student = next(iter(owners)) if owners else "Chưa ánh xạ"
        unknown |= not owners
        commit = f"[{sha[:10]}]({repository_url}/commit/{sha})" if repository_url else sha
        cells = [escape_cell(student), commit, *(escape_cell(cell) for cell in (name, email, timestamp, subject))]
        rows.append("| " + " | ".join(cells) + " |")
    roster = "\n".join(f"- {member['studentId']} — {member['name']} — {member['github']}" for member in config["members"])
    content = f"# Pumo — Git commit history\n\n{roster}\n\nPhạm vi: {'từ commit đầu tiên' if not start_sha else start_sha + ' (loại trừ)'} → {end_sha} (bao gồm).\n\n"
    content += "Số lượng commit không đại diện đầy đủ cho chất lượng đóng góp hoặc mức tham gia SDLC.\n\n"
    content += "| MSSV | Commit | Author | Email | Thời gian | Mô tả |\n| --- | --- | --- | --- | --- | --- |\n" + "\n".join(rows) + "\n"
    if not rows:
        content += "\nKhông có commit trong phạm vi đã chọn.\n"
    output = output_directory(root, key)
    artifacts = render(root, output, "commit-history", content, format_name, engine)
    sources = [root / "project.config.json"]
    if format_name == "html":
        sources += [local_path(root, f"scripts/docs/templates/history.{extension}") for extension in ("html", "css")]
    record_artifacts(root, key, "commit-history", sources, artifacts, {"scope": {"startSha": start_sha, "endSha": end_sha}})
    print(f"Đã trích xuất {len(rows)} commit thật; phạm vi {revision}.")
    if unknown:
        print("CẢNH BÁO: có author chưa ánh xạ; kiểm tra sẵn sàng nộp sẽ thất bại.")


def main() -> int:
    """Chạy CLI trích xuất Git.

    Args:
        None; đọc argv.
    Returns:
        0 nếu xuất được lịch sử, 1 khi thiếu Git hoặc đầu vào.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--template", choices=tuple(SECTIONS), default="template0")
    parser.add_argument("--from", dest="start")
    parser.add_argument("--to", dest="end")
    parser.add_argument("--from-root", action="store_true")
    parser.add_argument("--format", choices=("html", "pdf", "md"), default="html")
    parser.add_argument("--pdf-engine")
    args = parser.parse_args()
    try:
        build_history(args.root.resolve(), args.template, args.start, args.end, args.from_root, args.format, args.pdf_engine)
        return 0
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        print(f"LỖI: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
