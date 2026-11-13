"""Trích xuất lịch sử Git thật theo author và phạm vi đợt nộp được xác nhận."""

import argparse
from pathlib import Path
import re
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reporting import SECTIONS, load_config, local_path, output_directory, record_artifacts, render, report_styles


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


def git_scope_snapshot(root: Path) -> dict:
    """Capture full object IDs for every local ref and the current HEAD.

    Args:
        root: Repository whose local refs are captured without fetching.
    Returns:
        Scope metadata containing mode, full headSha and sorted refs.
    """
    head = resolve_ref(root, "HEAD")
    raw = git(root, ["for-each-ref", "--sort=refname", "--format=%(refname)%00%(objectname)"])
    refs = dict(line.split("\0", 1) for line in raw.splitlines())
    return {"mode": "all-refs", "headSha": head, "refs": refs}


def author_mapping(config: dict) -> dict:
    """Use only explicitly configured identities, rejecting ambiguous owners.

    Args:
        config: Project configuration with members and confirmed gitAuthors.
    Returns:
        Case-folded identity to student ID mapping.
    """
    mapping = {}
    for member in config["members"]:
        for identity in member["gitAuthors"]:
            normalized = identity.strip().casefold()
            if not normalized or normalized in mapping:
                raise ValueError("Git author identity trống hoặc ánh xạ trùng")
            mapping[normalized] = member["studentId"]
    return mapping


def author_owner(mapping: dict, name: str, email: str) -> str | None:
    """Resolve an author without inferring GitHub accounts from an email.

    Args:
        mapping: Explicit normalized identity to student ID mapping.
        name: Author name recorded in the commit.
        email: Author email recorded in the commit.
    Returns:
        Configured student ID, or None for an unknown author.
    """
    owners = {mapping[value.casefold()] for value in (name, email, f"{name} <{email}>") if value.casefold() in mapping}
    if len(owners) > 1:
        raise ValueError(f"Author có ánh xạ mâu thuẫn: {name} <{email}>")
    return next(iter(owners)) if owners else None


def literal_cell(value: str) -> str:
    """Keep configured identities literal inside a Markdown table.

    Args:
        value: Untrusted identity text to display without Markdown formatting.
    Returns:
        Escaped text for one Markdown table cell.
    """
    return re.sub(r"([\\`*_\[\]!])", r"\\\1", escape_cell(value))


def build_graph_history(root: Path, key: str, config: dict, format_name: str, engine: str | None,
                        *, revision: str | None = None, start_sha: str | None = None, end_sha: str | None = None) -> None:
    """Render a graph and member counts from all refs or a resolved commit range.

    Args:
        root: Checked project repository.
        key: Submission template receiving the history artifact.
        config: Project configuration containing confirmed member identities.
        format_name: Requested md, html or pdf format.
        engine: Optional explicitly selected Pandoc PDF engine.
        revision: Resolved range; None keeps the all-refs behavior.
        start_sha: Exclusive baseline for range snapshot metadata.
        end_sha: Inclusive endpoint for range snapshot metadata.
    Returns:
        None; records artifacts only if refs and HEAD remain unchanged.
    """
    before = git_scope_snapshot(root)
    scope = before if revision is None else {"startSha": start_sha, "endSha": end_sha}
    selection = ["--all"] if revision is None else [revision]
    mapping = author_mapping(config)
    counts = {member["studentId"]: 0 for member in config["members"]}
    unknown = {}
    raw = git(root, ["-c", "log.showSignature=false", "log", *selection, "--format=%H%x00%an%x00%ae", "--"])
    for line in raw.splitlines():
        _, name, email = line.split("\0", 2)
        owner = author_owner(mapping, name, email)
        if owner is not None:
            counts[owner] += 1
        else:
            identity = (name, email)
            unknown[identity] = unknown.get(identity, 0) + 1
    content = "# Bảng đánh giá thành viên\n\n"
    content += "| MSSV | Họ và tên | Git username | Số commit | Đóng góp (%) | Chữ ký |\n| --- | --- | --- | --- | --- | --- |\n"
    for member in config["members"]:
        cells = [literal_cell(member[field]) for field in ("studentId", "name", "github")]
        contribution = "100%" if revision is None else ""
        content += "| " + " | ".join([*cells, str(counts[member["studentId"]]), contribution, ""]) + " |\n"
    content += "\n"
    if revision is not None:
        if key == "template1":
            content += "Phạm vi: kể từ commit cuối cùng được khai báo trong Template 0 đến commit mới nhất.\n\n"
        elif key != "template0":
            content += f"Phạm vi: {start_sha or 'từ commit đầu tiên'} (loại trừ mốc đầu nếu có) → {end_sha} (bao gồm).\n\n"
        content += "Số commit không thay thế đánh giá chất lượng đóng góp; tỷ lệ và chữ ký chờ nhóm xác nhận.\n\n"
    if unknown:
        content += "Author Chưa ánh xạ (vẫn có mặt trong lịch sử và tổng số commit):\n\n"
        content += "| Author | Email | Số commit |\n| --- | --- | --- |\n"
        for (name, email), count in sorted(unknown.items()):
            content += f"| {literal_cell(name)} | {literal_cell(email)} | {count} |\n"
        content += "\n"
    content += "# Lịch sử commit\n\n"
    selection_label = "--all" if revision is None else revision
    if revision is None:
        content += f"Lệnh thực hiện: `git log --graph {selection_label} --stat`\n\n"
    else:
        content += f"Lệnh thực hiện:\n\n```\ngit log --graph {selection_label} --stat\n```\n\n"
    graph = git(root, ["-c", "log.showSignature=false", "log", "--graph", *selection, "--stat", "--format=medium", "--no-color", "--no-abbrev", "--no-decorate", "--"])
    # Color flags stop Git-generated escapes; remove any terminal controls supplied
    # by an untrusted author/message as well. Fences exceed every embedded run.
    graph = re.sub(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))", "", graph)
    graph = re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", "", graph)
    fence = "`" * max(3, 1 + max((len(run) for run in re.findall(r"`+", graph)), default=0))
    content += f"{fence}\n{graph}\n{fence}\n"
    html_pdf = format_name == "pdf" and engine is None
    rendered_format = "html" if html_pdf else format_name
    artifacts = render(root, output_directory(root, key), "commit-history", content, rendered_format, engine, report=True, template_key=key)
    if git_scope_snapshot(root) != before:
        raise ValueError("Git refs hoặc HEAD đã thay đổi trong khi xuất lịch sử; cần build lại")
    sources = [root / "project.config.json"]
    if rendered_format == "html":
        sources += report_styles(root, key)
    record_artifacts(root, key, "commit-history", sources, artifacts, {"scope": scope})
    if html_pdf:
        from pdf_export import export_pdfs
        export_pdfs(root, key, stems=("commit-history",))
        if git_scope_snapshot(root) != before:
            raise ValueError("Git refs hoặc HEAD đã thay đổi trong khi xuất PDF lịch sử; cần build lại")
    print(f"Đã trích xuất {len(raw.splitlines())} commit thật; phạm vi {selection_label}.")
    if unknown:
        print("CẢNH BÁO: có author chưa ánh xạ; kiểm tra sẵn sàng nộp sẽ thất bại.")


def build_history(root: Path, key: str, start: str | None, end: str | None, from_root: bool, format_name: str, engine: str | None, scope: str | None = None) -> None:
    """Sinh danh sách commit thật, kể cả author chưa ánh xạ.

    Args:
        root: Root repository.
        key: Đợt nộp.
        start: Mốc loại trừ đầu kỳ.
        end: Mốc cuối kỳ được bao gồm.
        from_root: Bao gồm toàn bộ lịch sử đến end.
        format_name: md, html hoặc pdf.
        engine: PDF engine tùy chọn.
        scope: all-refs hoặc range; mốc CLI tường minh giữ hành vi range.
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
    selected_scope = scope or ("range" if start is not None or end is not None or from_root else settings.get("historyScope", "range"))
    if selected_scope not in ("range", "all-refs"):
        raise ValueError("Phạm vi Git phải là range hoặc all-refs")
    if selected_scope == "all-refs":
        if start is not None or end is not None or from_root:
            raise ValueError("Không kết hợp all-refs với --from/--to/--from-root")
        build_graph_history(root, key, config, format_name, engine)
        return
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
    # Preserve the existing explicit-range override of all-refs templates.
    if settings.get("presentation") == "teacher" and settings.get("historyScope", "range") == "range":
        build_graph_history(root, key, config, format_name, engine,
                            revision=revision, start_sha=start_sha, end_sha=end_sha)
        return
    # Only form web links from a recognized GitHub remote; never expose remote credentials.
    try:
        remote = git(root, ["remote", "get-url", "origin"])
    except ValueError:
        remote = ""
    match = re.fullmatch(r"(?:https://github\.com/|git@github\.com:)([\w.-]+/[\w.-]+?)(?:\.git)?/?", remote)
    repository_url = f"https://github.com/{match[1]}" if match else None
    mapping = author_mapping(config)
    raw = git(root, ["log", "--reverse", "--format=%H%x00%an%x00%ae%x00%aI%x00%s", revision, "--"])
    rows = []
    unknown = False
    for line in raw.splitlines():
        sha, name, email, timestamp, subject = line.split("\0", 4)
        owner = author_owner(mapping, name, email)
        student = owner if owner is not None else "Chưa ánh xạ"
        unknown |= owner is None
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
    parser.add_argument("--scope", choices=("range", "all-refs"))
    parser.add_argument("--format", choices=("html", "pdf", "md"), default="html")
    parser.add_argument("--pdf-engine")
    args = parser.parse_args()
    try:
        build_history(args.root.resolve(), args.template, args.start, args.end, args.from_root, args.format, args.pdf_engine, args.scope)
        return 0
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        print(f"LỖI: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
