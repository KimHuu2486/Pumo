"""Tiện ích dùng chung cho nguồn báo cáo, output an toàn và Pandoc."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.parse import unquote, urlsplit


SECTIONS = {
    "template0": ("member-assessment", "problem-statement", "proposed-solution", "development-plan", "staffing-and-costs"),
    "template1": ("member-assessment", "problem-description", "requirements-overview", "requirements-specification", "prototype"),
    "template2": ("member-assessment", "conceptual-model", "architecture-design", "data-design", "ui-ux-design"),
    "template3": ("member-assessment", "test-plan", "test-cases"),
}


def local_path(root: Path, relative: str | Path) -> Path:
    """Giải đường dẫn bên trong workspace, không theo symlink.

    Args:
        root: Root đã được người gọi chọn.
        relative: Đường dẫn tương đối trong root.
    Returns:
        Đường dẫn tuyệt đối hợp lệ.
    Raises:
        ValueError: Nếu đường dẫn thoát root hoặc có symlink.
    """
    root = root.resolve()
    candidate = root / relative
    try:
        resolved = candidate.resolve().relative_to(root)
    except ValueError as error:
        raise ValueError(f"Đường dẫn ngoài workspace: {relative}") from error
    current = root
    # Check the lexical path too: resolving first would hide symlinks.
    for part in candidate.relative_to(root).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f"Không chấp nhận symlink: {relative}")
    return root / resolved


def load_config(root: Path) -> dict:
    """Đọc cấu hình dự án.

    Args:
        root: Root workspace.
    Returns:
        Dictionary cấu hình đã xác nhận.
    """
    return json.loads(local_path(root, "project.config.json").read_text(encoding="utf-8"))


def template_config(root: Path, key: str) -> dict:
    """Lấy cấu hình một đợt hợp lệ.

    Args:
        root: Root workspace.
        key: template0 đến template3.
    Returns:
        Cấu hình riêng của đợt.
    Raises:
        ValueError: Nếu template không được hỗ trợ.
    """
    if key not in SECTIONS:
        raise ValueError(f"Template không hợp lệ: {key}")
    return load_config(root)["templates"][key]


def section_paths(root: Path, key: str) -> list[Path]:
    """Đọc thứ tự section và xác nhận các mục chính thức không bị bỏ.

    Args:
        root: Root workspace.
        key: Đợt báo cáo.
    Returns:
        Danh sách file theo thứ tự index.md.
    Raises:
        ValueError: Nếu manifest sai, thiếu mục hoặc tham chiếu ngoài template.
    """
    folder = local_path(root, template_config(root, key)["directory"])
    content = (folder / "index.md").read_text(encoding="utf-8")
    entries = re.findall(r"^[ \t]*\d+\. \[[^\]]+\]\(([^)]+)\)[ \t]*$", content, re.MULTILINE)
    required = [f"{number:02}-{name}.md" for number, name in enumerate(SECTIONS[key], 1)]
    if key == "template3":
        required.extend(("03-test-cases/01-test-case-list.md", "03-test-cases/02-test-case-specifications.md"))
    missing = [name for name in required if name not in entries]
    if missing:
        raise ValueError(f"{key}: thiếu section trong index.md: {', '.join(missing)}")
    if len(set(entries)) != len(entries):
        raise ValueError(f"{key}: section trùng trong index.md")
    if [name for name in entries if name in required] != required:
        raise ValueError(f"{key}: sai thứ tự section bắt buộc")
    paths = []
    active_section = None
    for entry in entries:
        path = local_path(root, folder.relative_to(root) / entry)
        if not path.is_relative_to(folder) or path.suffix != ".md":
            raise ValueError(f"Section ngoài template hoặc sai định dạng: {entry}")
        if not path.is_file() or not path.read_text(encoding="utf-8").strip():
            raise ValueError(f"Section thiếu hoặc trống: {entry}")
        if path in paths:
            raise ValueError(f"{key}: section trùng trong index.md: {entry}")
        relative = path.relative_to(folder)
        if len(relative.parts) == 1 and entry in required:
            active_section = path.stem
        elif len(relative.parts) < 2 or relative.parts[0] != active_section:
            raise ValueError(f"Section con phải nằm ngay sau mục chính tương ứng: {entry}")
        paths.append(path)
    return paths


def output_directory(root: Path, key: str) -> Path:
    """Tạo output được quản lý cho một template.

    Args:
        root: Root workspace.
        key: Đợt báo cáo.
    Returns:
        Thư mục build/reports/templateN.
    """
    template_config(root, key)
    output = local_path(root, Path("build/reports") / key)
    output.mkdir(parents=True, exist_ok=True)
    return output


def write_output(root: Path, path: Path, content: str) -> None:
    """Ghi nguyên tử trong output, không ghi đè nguồn.

    Args:
        root: Root workspace.
        path: File trong build/reports hoặc submissions.
        content: Nội dung UTF-8.
    Returns:
        None.
    Raises:
        ValueError: Nếu đích không thuộc output cho phép.
    """
    target = local_path(root, path.relative_to(root))
    relative = target.relative_to(root)
    if not (relative.is_relative_to("build/reports") or relative.is_relative_to("submissions")):
        raise ValueError(f"Không ghi ngoài output: {relative}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as stream:
        stream.write(content)
        temporary = Path(stream.name)
    temporary.replace(target)


def digest(path: Path) -> str:
    """Tính SHA-256 cho kiểm tra độ mới.

    Args:
        path: File cần đọc.
    Returns:
        Chuỗi hash hex.
    """
    return hashlib.sha256(path.read_bytes()).hexdigest()


def record_artifacts(root: Path, key: str, stem: str, sources: list[Path], artifacts: list[Path], details: dict | None = None) -> None:
    """Lưu dấu vết nguồn và artifact cho từng lần build.

    Args:
        root: Root workspace.
        key: Đợt nộp.
        stem: report, ai-usage hoặc commit-history.
        sources: Các file nguồn thực tế.
        artifacts: Những file vừa xuất thành công.
        details: Metadata kiểm chứng bổ sung như phạm vi commit đã giải quyết.
    Returns:
        None.
    """
    state_path = output_directory(root, key) / "source-snapshot.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    state[stem] = {
        "sources": {path.relative_to(root).as_posix(): digest(path) for path in sources},
        "artifacts": {path.relative_to(root).as_posix(): digest(path) for path in artifacts},
        "details": details or {},
    }
    write_output(root, state_path, json.dumps(state, ensure_ascii=False, indent=2) + "\n")


def pandoc_path(root: Path) -> str:
    """Tìm Pandoc portable hoặc trong PATH.

    Args:
        root: Root workspace.
    Returns:
        Đường dẫn executable.
    Raises:
        ValueError: Khi chưa có Pandoc.
    """
    portable = root / ".tools/pandoc/bin/pandoc"
    executable = str(portable) if portable.is_file() else shutil.which("pandoc")
    if not executable:
        raise ValueError("Thiếu Pandoc. Cài bản được nhóm duyệt hoặc dùng --format md.")
    return executable


def pandoc(root: Path, args: list[str], content: str) -> str:
    """Chạy Pandoc bằng argv, không qua shell.

    Args:
        root: Root workspace.
        args: Tham số Pandoc.
        content: Nội dung stdin.
    Returns:
        Output UTF-8.
    Raises:
        ValueError: Khi Pandoc lỗi hoặc timeout.
    """
    try:
        result = subprocess.run([pandoc_path(root), *args], input=content, capture_output=True, text=True, cwd=root, timeout=60)
    except subprocess.TimeoutExpired as error:
        raise ValueError("Pandoc vượt thời gian chờ 60 giây") from error
    if result.returncode:
        raise ValueError(f"Pandoc: {result.stderr.strip()}")
    return result.stdout


def ast_nodes(value):
    """Duyệt các node của Pandoc AST.

    Args:
        value: Node, danh sách hoặc giá trị JSON.
    Returns:
        Iterator các node có type.
    """
    if isinstance(value, dict):
        if "t" in value:
            yield value
        for child in value.values():
            yield from ast_nodes(child)
    elif isinstance(value, list):
        for child in value:
            yield from ast_nodes(child)


def markdown_ast(root: Path, content: str) -> dict:
    """Parse Markdown bằng cùng reader với build.

    Args:
        root: Root workspace.
        content: Markdown GFM.
    Returns:
        Pandoc AST.
    """
    document = json.loads(pandoc(root, ["--from=gfm-raw_html", "--to=json"], content))
    # The GFM reader can retain raw HTML even with the extension disabled.
    # Preserve that content as code so rendering cannot load hidden resources.
    for node in ast_nodes(document):
        if node["t"] in ("RawBlock", "RawInline"):
            raw_text = node["c"][1]
            node["t"] = "CodeBlock" if node["t"] == "RawBlock" else "Code"
            node["c"] = [["", [], []], raw_text]
    return document


def resolve_link(root: Path, source: Path, target: str) -> tuple[Path | None, str]:
    """Phân giải link local, giữ nguyên URL mạng không tải xuống.

    Args:
        root: Root workspace.
        source: File Markdown chứa link.
        target: Link từ AST.
    Returns:
        Tuple file local (hoặc None nếu URL), fragment.
    """
    parsed = urlsplit(target)
    if parsed.scheme in ("http", "https", "mailto"):
        return None, ""
    if parsed.scheme or parsed.netloc:
        raise ValueError(f"Link không được hỗ trợ: {target}")
    path = source if not parsed.path else source.parent / unquote(parsed.path)
    return local_path(root, path.relative_to(root)), unquote(parsed.fragment)


def check_links(root: Path) -> list[str]:
    """Kiểm tra link/ảnh và anchor Markdown nội bộ bằng AST.

    Args:
        root: Root workspace.
    Returns:
        Danh sách lỗi, rỗng nếu không có lỗi.
    """
    paths = []
    excluded = {".git", ".tools", ".work", ".superpowers", "node_modules", "build", "dist", "coverage", "playwright-report", "test-results", "prompt"}
    for directory, children, files in os.walk(root):
        children[:] = [name for name in children if name not in excluded]
        relative = Path(directory).relative_to(root)
        if len(relative.parts) == 2 and relative.parts[0] == "submissions" and relative.parts[1] in SECTIONS:
            # Group folders are generated copies, with Pandoc IDs rather than GFM IDs.
            children[:] = []
        for name in files:
            if name.endswith(".md"):
                paths.append(local_path(root, (Path(directory) / name).relative_to(root)))
    cache = {}
    errors = []
    for source in paths:
        document = cache.setdefault(source, markdown_ast(root, source.read_text(encoding="utf-8")))
        for node in ast_nodes(document):
            if node["t"] not in ("Link", "Image"):
                continue
            target = node["c"][-1][0]
            try:
                path, fragment = resolve_link(root, source, target)
                if path is None:
                    continue
                if not path.exists():
                    raise ValueError(f"Thiếu đích: {target}")
                if fragment and path.suffix == ".md":
                    if path not in cache:
                        cache[path] = markdown_ast(root, path.read_text(encoding="utf-8"))
                    anchors = {n["c"][1][0] for n in ast_nodes(cache[path]) if n["t"] == "Header"}
                    if fragment not in anchors:
                        raise ValueError(f"Thiếu anchor: {target}")
            except ValueError as error:
                errors.append(f"{source.relative_to(root).as_posix()}: {error}")
    return errors


def prepare_sections(root: Path, paths: list[Path], output: Path, *, report: bool = False, heading_titles: dict[Path, str] | None = None, linked_template: str | None = None, linked_sources: list[Path] | None = None) -> tuple[str, list[Path]]:
    """Chuẩn hóa link theo nguồn trước khi ghép và sao chép assets local.

    Args:
        root: Root workspace.
        paths: Section theo thứ tự manifest.
        output: Thư mục output đã được kiểm tra.
        report: Kiểm tra cấp heading của báo cáo chính, không áp dụng cho AI Log.
        heading_titles: Tiêu đề thành viên theo file nguồn AI Log, giữ ID và liên kết gốc.
        linked_template: Đợt báo cáo để AI Log liên kết sang các section trong report.html.
        linked_sources: Nhận các section thực sự được liên kết để lưu snapshot nguồn.
    Returns:
        Markdown ghép và danh sách nguồn assets đã sử dụng.
    Raises:
        ValueError: Nếu link hỏng hoặc Markdown liên kết chưa có trong manifest.
    """
    documents = {path: markdown_ast(root, path.read_text(encoding="utf-8")) for path in paths}
    for path, title in (heading_titles or {}).items():
        document = documents[path]
        headers = [node for node in document["blocks"] if node["t"] == "Header" and node["c"][0] == 1]
        if headers:
            headers[0]["c"][2] = [{"t": "Str", "c": title}]
        else:
            document["blocks"].insert(0, {"t": "Header", "c": [1, ["ai-log", [], []], [{"t": "Str", "c": title}]]})
        # Source ownership comes from the configured path, never heading order.
        for block in document["blocks"]:
            if block["t"] == "BulletList":
                from teacher_layout import plain_text
                block["c"][:] = [item for item in block["c"] if not plain_text(item).startswith(("Thành viên:", "MSSV:", "Đợt nộp:"))]
        document["blocks"][:] = [block for block in document["blocks"] if block["t"] != "BulletList" or block["c"]]
    if report:
        previous_level = 0
        for path, document in documents.items():
            levels = [node["c"][0] for node in ast_nodes(document) if node["t"] == "Header"]
            primary = path.parent == paths[0].parent
            if primary and (not levels or levels[0] != 1 or levels.count(1) != 1):
                raise ValueError(f"Section chính cần đúng một heading cấp 1 ở đầu: {path.name}")
            if not primary and 1 in levels:
                raise ValueError(f"Section con chỉ được chứa heading cấp 2 trở xuống: {path.name}")
            for level in levels:
                if level > previous_level + 1:
                    raise ValueError(f"Heading bị nhảy cấp trong {path.name}: H{previous_level} → H{level}")
                previous_level = level
    first_anchors = {}
    anchors = {}
    for index, (path, document) in enumerate(documents.items(), 1):
        headers = [n for n in ast_nodes(document) if n["t"] == "Header"]
        anchors[path] = {}
        for header in headers:
            original = header["c"][1][0]
            unique = f"section-{index}-{original}"
            anchors[path][original] = unique
            header["c"][1][0] = unique
        first_anchors[path] = headers[0]["c"][1][0] if headers else ""
    parts = []
    assets = []
    linked_indices = None
    linked_anchors = {}
    for source, document in documents.items():
        for node in ast_nodes(document):
            if node["t"] not in ("Image", "Link"):
                continue
            target = node["c"][-1][0]
            path, fragment = resolve_link(root, source, target)
            if path is None:
                if node["t"] == "Image":
                    raise ValueError("Ảnh báo cáo phải là asset local; không tự tải ảnh mạng")
                continue
            if not path.is_file():
                raise ValueError(f"Thiếu file nguồn: {target}")
            if path in documents and node["t"] == "Link":
                if fragment and fragment not in anchors[path]:
                    raise ValueError(f"Thiếu anchor: {target}")
                node["c"][-1][0] = "#" + (anchors[path][fragment] if fragment else first_anchors[path])
            elif path.suffix == ".md":
                if node["t"] != "Link" or linked_template is None:
                    raise ValueError(f"Thêm section được liên kết vào index.md: {path.relative_to(root)}")
                if linked_indices is None:
                    linked_indices = {section: index for index, section in enumerate(section_paths(root, linked_template), 1)}
                if path not in linked_indices:
                    raise ValueError(f"Section được liên kết chưa có trong index.md của {linked_template}: {path.relative_to(root)}")
                if path not in linked_anchors:
                    linked_document = markdown_ast(root, path.read_text(encoding="utf-8"))
                    linked_headers = [n for n in ast_nodes(linked_document) if n["t"] == "Header"]
                    linked_anchors[path] = {n["c"][1][0]: f"section-{linked_indices[path]}-{n['c'][1][0]}" for n in linked_headers}
                    linked_anchors[path][""] = next(iter(linked_anchors[path].values()), "")
                    if linked_sources is not None:
                        linked_sources.append(path)
                if fragment not in linked_anchors[path]:
                    raise ValueError(f"Thiếu anchor: {target}")
                node["c"][-1][0] = "report.html#" + linked_anchors[path][fragment]
            else:
                relative = path.relative_to(root)
                text_reference = relative.parts[0] == "references" and path.suffix.lower() == ".txt"
                if relative.parts[0] not in ("docs", "references") or (not text_reference and path.suffix.lower() not in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".pdf", ".docx")):
                    raise ValueError(f"Không đóng gói nguồn ngoài assets/tài liệu: {relative}")
                destination = local_path(root, (output / "assets" / relative).relative_to(root))
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, destination)
                node["c"][-1][0] = destination.relative_to(output).as_posix() + ("#" + fragment if fragment else "")
                if path not in assets:
                    assets.append(path)
        # Pandoc Markdown preserves explicit unique heading IDs; GFM drops them.
        parts.append(pandoc(root, ["--from=json", "--to=markdown", "--wrap=none"], json.dumps(document)))
    return "\n\n".join(parts), assets


def report_styles(root: Path, key: str | None = None) -> list[Path]:
    """Locate shared presentation sources inside the checked workspace.

    Args:
        root: Root workspace containing the local HTML template and CSS.
        key: Optional template whose approved presentation is selected.
    Returns:
        Template and stylesheet paths, also used for source snapshots.
    Raises:
        ValueError: If a presentation source is absent or unsafe.
    """
    teacher = key is not None and template_config(root, key).get("presentation") == "teacher"
    name = "template0" if teacher else "report"
    paths = [local_path(root, f"scripts/docs/templates/{name}.{extension}") for extension in ("html", "css")]
    if teacher:
        paths.append(local_path(root, "scripts/docs/templates/assets/hcmus-logo.jpeg"))
    for path in paths:
        if not path.is_file():
            raise ValueError(f"Thiếu template báo cáo: {path.relative_to(root)}")
    return paths


def numbered_report(root: Path, content: str) -> tuple[dict, dict]:
    """Derive numbered body and Markdown TOC from the same anchored document.

    Args:
        root: Workspace containing an approved Pandoc installation.
        content: Merged Pandoc Markdown with metadata and unique heading IDs.
    Returns:
        Body AST and Markdown AST with a linked TOC through level four.
    """
    from copy import deepcopy
    document = json.loads(pandoc(root, ["--from=markdown-raw_html", "--to=json"], content))
    counters = [0] * 6
    items = []
    stack = [items]
    for header in (node for node in ast_nodes(document) if node["t"] == "Header"):
        level, attributes, label = header["c"]
        if "unnumbered" not in attributes[1]:
            counters[level - 1] += 1
            counters[level:] = [0] * (6 - level)
            number = ".".join(str(value) for value in counters[:level])
            label[:0] = [{"t": "Str", "c": number}, {"t": "Space"}]
        if level > 4 or "unlisted" in attributes[1]:
            continue
        while len(stack) > level:
            stack.pop()
        # A skipped unlisted parent still leaves a valid nested bullet list.
        while len(stack) < level and stack[-1]:
            children = []
            stack[-1][-1].append({"t": "BulletList", "c": children})
            stack.append(children)
        link = {"t": "Link", "c": [["", [], []], deepcopy(label), ["#" + attributes[0], ""]]}
        stack[-1].append([{"t": "Plain", "c": [link]}])
    markdown = deepcopy(document)
    markdown["blocks"][:0] = [
        {"t": "Para", "c": [{"t": "Strong", "c": [{"t": "Str", "c": "Mục lục"}]}]},
        {"t": "BulletList", "c": items},
    ]
    return document, markdown


def render(root: Path, output: Path, stem: str, content: str, format_name: str, engine: str | None, *, report: bool = False, template_key: str | None = None) -> list[Path]:
    """Xuất Markdown và HTML/PDF từ cùng một nguồn.

    Args:
        root: Root workspace.
        output: Thư mục output.
        stem: Tên artifact không có extension.
        content: Markdown đã chuẩn hóa đường dẫn.
        format_name: md, html hoặc pdf.
        engine: PDF engine tùy chọn, phải tồn tại.
        report: Dùng bìa, TOC và numbering cho HTML báo cáo chính của cả bốn đợt.
        template_key: Đợt nộp để chọn giao diện riêng, không đổi các đợt khác.
    Returns:
        Những artifact vừa tạo thành công.
    """
    markdown = output / f"{stem}.md"
    reader = "markdown-raw_html"
    markdown_content = content
    teacher = template_key is not None and template_config(root, template_key).get("presentation") == "teacher"
    if teacher:
        from teacher_layout import document_metadata
        content = document_metadata(root, stem, content, template_key=template_key)
    if report:
        document, markdown_document = numbered_report(root, content)
        if teacher:
            from teacher_layout import decorate_document, prepare_markdown
            decorate_document(document, stem, template_key=template_key)
            # Table captions belong to all representations; header spans are visual only.
            decorate_document(markdown_document, stem, headings=False, template_key=template_key)
            markdown_document["meta"].pop("logo", None)
            prepare_markdown(markdown_document)
        markdown_writer = "gfm" if teacher else "markdown"
        markdown_content = pandoc(root, ["--from=json", f"--to={markdown_writer}", "--standalone", "--wrap=none"], json.dumps(markdown_document))
        content = json.dumps(document)
        reader = "json"
    write_output(root, markdown, markdown_content)
    if format_name == "md":
        return [markdown]
    # Resource path affects embedding, not Markdown link rebasing.
    args = [f"--from={reader}", "--standalone", "--metadata=lang:vi", f"--resource-path={output}"]
    if not report:
        args.append("--metadata=title:Pumo")
    target = output / f"{stem}.{format_name}"
    local_path(root, target.relative_to(root))
    if format_name == "html":
        if report:
            template, stylesheet, *_ = report_styles(root, template_key)
            args.extend(["--template", str(template), "--css", str(stylesheet), "--toc", "--toc-depth=4"])
        elif stem == "commit-history":
            template = local_path(root, "scripts/docs/templates/history.html")
            stylesheet = local_path(root, "scripts/docs/templates/history.css")
            args.extend(["--template", str(template), "--css", str(stylesheet)])
        rendered = pandoc(root, [*args, "--to=html5", "--embed-resources"], content)
        write_output(root, target, rendered)
    else:
        if not engine or not shutil.which(engine):
            raise ValueError("PDF cần --pdf-engine trỏ đến engine đã cài và được duyệt")
        # PDF binary output is first written to a temporary file in the managed output.
        with tempfile.TemporaryDirectory(dir=output) as temporary:
            temporary_pdf = Path(temporary) / "report.pdf"
            pandoc(root, [*args, f"--pdf-engine={engine}", "--output", str(temporary_pdf)], content)
            temporary_pdf.replace(target)
    return [markdown, target]
