"""Validate AI Log source content without inventing missing interaction data."""

from pathlib import Path
import re

from reporting import ast_nodes, markdown_ast


AI_LOG_COLUMNS = (
    "Công cụ, phiên bản, nền tảng",
    "Thời gian truy cập",
    "Prompt",
    "Mục đích sử dụng",
    "Nội dung AI tạo",
    "Phần sinh viên tự thực hiện, chỉnh sửa và kiểm chứng",
)
PLACEHOLDER = re.compile(r"\b(?:TODO|TBD)\b", re.IGNORECASE)


def _source_cells(line: str) -> list[str] | None:
    """Locate GFM pipe separators without splitting escaped content.

    Pandoc GFM treats a pipe immediately preceded by a backslash as escaped,
    including inside inline code; unescaped inline-code pipes still separate cells.

    Args:
        line: One source line with optional outer table separators.
    Returns:
        Source cells, or None when there are no unescaped pipe separators.
    """
    line = line.strip()
    positions = [index for index, char in enumerate(line) if char == "|" and (index == 0 or line[index - 1] != "\\")]
    if not positions:
        return None
    bounds = [-1, *positions, len(line)]
    cells = [line[start + 1:end] for start, end in zip(bounds, bounds[1:])]
    if positions[0] == 0:
        cells = cells[1:]
    if positions[-1] == len(line) - 1:
        cells = cells[:-1]
    return cells


def table_source_errors(text: str, label: str) -> list[str]:
    """Reject table row widths that Pandoc would silently pad or truncate.

    Only a header followed by a matching GFM separator starts a source table.
    Fenced/indented examples and standalone prose containing pipes are ignored.
    Empty cells are allowed here so incomplete drafts remain renderable.

    Args:
        text: Original Markdown before Pandoc normalization.
        label: Source description used in diagnostics.
    Returns:
        Source structure errors with line numbers.
    """
    errors = []
    fence = None
    previous = None
    width = None
    for number, line in enumerate(text.splitlines(), 1):
        if fence:
            if re.fullmatch(r" {0,3}" + re.escape(fence[0]) + "{" + str(len(fence)) + r",}[ \t]*", line):
                fence = None
            continue
        opening = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
        if opening:
            fence = opening[1]
            previous = None
            width = None
            continue
        cells = _source_cells(line)
        if width is not None:
            if cells is not None and not re.match(r"^ {0,3}#{1,6}\s", line):
                if len(cells) != width:
                    errors.append(f"AI Log sai số ô bảng ở dòng {number}: {label} (cần {width}, có {len(cells)})")
                continue
            width = None
        if line.startswith(("    ", "\t")):
            previous = None
            continue
        if previous is not None and cells and all(re.fullmatch(r":?-+:?", cell.strip()) for cell in cells):
            header = _source_cells(previous)
            if header is not None and len(header) == len(cells):
                width = len(header)
                previous = None
                continue
        previous = line if line.strip() else None
    return errors


def _structure_errors(text: str, label: str, document: dict) -> list[str]:
    """Check source widths and require every AI table at document top level.

    Args:
        text: Original Markdown before table normalization.
        label: Source description for diagnostics.
        document: Parsed Pandoc document used to identify nested tables.
    Returns:
        Source errors and any unsupported nested-table diagnostic.
    """
    errors = table_source_errors(text, label)
    top_level = {id(block) for block in document["blocks"] if block["t"] == "Table"}
    if any(node["t"] == "Table" and id(node) not in top_level for node in ast_nodes(document)):
        errors.append(f"AI Log có bảng lồng trong trích dẫn, danh sách hoặc khối khác; cần bảng ở cấp cao nhất: {label}")
    return errors


def table_structure_errors(root: Path, path: Path) -> list[str]:
    """Validate lossless source structure while allowing blank draft fields.

    Args:
        root: Workspace used to find the approved Pandoc executable.
        path: AI Log source file.
    Returns:
        Errors for missing logs, malformed source widths, or nested tables.
    """
    if not path.is_file():
        return [f"Thiếu AI Log: {path}"]
    text = path.read_text(encoding="utf-8")
    try:
        document = markdown_ast(root, text)
    except ValueError as error:
        return [f"Không đọc được bảng AI Log: {path}: {error}"]
    return _structure_errors(text, str(path), document)


def _cell_text(cell: list) -> str:
    """Read visible text from a Pandoc cell, including code and spaces.

    Args:
        cell: Pandoc table-cell tuple.
    Returns:
        Visible cell text with outer whitespace removed.
    """
    fragments = []
    for node in ast_nodes(cell[-1]):
        if node["t"] == "Str":
            fragments.append(node["c"])
        elif node["t"] in ("Code", "Math"):
            fragments.append(node["c"][1])
        elif node["t"] in ("Space", "SoftBreak", "LineBreak"):
            fragments.append(" ")
    return "".join(fragments).strip()


def _table_errors(tables: list, label: str) -> list[str]:
    """Check Pandoc table structure and every interaction's six fields.

    Args:
        tables: Parsed Pandoc Table nodes.
        label: Source description used in diagnostics.
    Returns:
        Readiness errors for absent tables, headers, or interaction fields.
    """
    if not tables:
        return [f"AI Log thiếu bảng sáu cột: {label}"]
    errors = []
    for table in tables:
        content = table["c"]
        head_rows = content[3][1]
        if len(content[2]) != 6 or len(head_rows) != 1 or tuple(_cell_text(cell) for cell in head_rows[0][1]) != AI_LOG_COLUMNS:
            errors.append(f"AI Log sai tiêu đề bảng sáu cột: {label}")
            continue
        rows = [row for body in content[4] for row in (*body[2], *body[3])]
        rows.extend(content[5][1])
        if not rows:
            errors.append(f"AI Log chưa có bản ghi tương tác: {label}")
        for row in rows:
            cells = row[1]
            if len(cells) != 6 or any(not _cell_text(cell) for cell in cells):
                errors.append(f"AI Log còn trường trống: {label}")
                break
    return errors


def table_ai_errors(root: Path, path: Path) -> list[str]:
    """Require the six-column table schema used by Template 0 readiness.

    Args:
        root: Workspace used to find the approved Pandoc executable.
        path: AI Log source file.
    Returns:
        Errors preventing a table-based log from being ready.
    """
    if not path.is_file():
        return [f"Thiếu AI Log: {path}"]
    text = path.read_text(encoding="utf-8")
    try:
        document = markdown_ast(root, text)
    except ValueError as error:
        return [f"Không đọc được bảng AI Log: {path}: {error}"]
    structure_errors = _structure_errors(text, str(path), document)
    if structure_errors:
        return structure_errors
    tables = [node for node in ast_nodes(document) if node["t"] == "Table"]
    errors = _table_errors(tables, str(path))
    if PLACEHOLDER.search(text):
        errors.append(f"AI Log còn placeholder: {path}")
    return errors


def ai_log_errors(root: Path, path: Path) -> list[str]:
    """Validate tables while retaining the legacy heading schema for later templates.

    Args:
        root: Workspace used to find the approved Pandoc executable.
        path: AI Log source file.
    Returns:
        Errors for a table-based log or the legacy heading-based schema.
    """
    if not path.is_file():
        return [f"Thiếu AI Log: {path}"]
    text = path.read_text(encoding="utf-8")
    try:
        document = markdown_ast(root, text)
    except ValueError as error:
        return [f"Không đọc được AI Log: {path}: {error}"]
    structure_errors = _structure_errors(text, str(path), document)
    if structure_errors:
        return structure_errors
    tables = [node for node in ast_nodes(document) if node["t"] == "Table"]
    errors = _table_errors(tables, str(path)) if tables else []
    if not tables:
        fields = re.split(r"^### .+$", text, flags=re.MULTILINE)[1:]
        if not fields or any(not field.strip() for field in fields):
            errors.append(f"AI Log còn trường trống: {path}")
    if PLACEHOLDER.search(text):
        errors.append(f"AI Log còn placeholder: {path}")
    return errors
