"""Prepare shared teacher presentation metadata and semantic Pandoc decorations."""

import json
import base64
from html import escape
from math import inf, nextafter
from pathlib import Path

from reporting import ast_nodes, load_config, local_path


SCREEN_MAP_HEADERS = ("STT", "Màn hình", "Mô tả")

TEMPLATE2_TABLE_WIDTHS = {
    ("Thực thể", "Loại", "Thuộc tính chính", "Ý nghĩa nghiệp vụ"): (27, 9, 30, 34),
    ("Quan hệ", "Thực thể tham gia", "Bản số", "Diễn giải ngữ nghĩa & Ràng buộc"): (19, 23, 16, 42),
    ("Tầng", "Trách nhiệm"): (24, 76),
    ("Module", "Epic", "Trách nhiệm"): (22, 13, 65),
    ("Mẫu thiết kế", "Vị trí áp dụng trong Pumo", "Lý do chọn"): (23, 38, 39),
    ("Thành phần", "Công nghệ"): (29, 71),
    ("STT", "Thao tác", "Phạm vi", "Ràng buộc", "Mô tả"): (7, 29, 11, 20, 33),
    ("STT", "Tên", "Phạm vi", "Ràng buộc", "Mô tả"): (7, 23, 11, 29, 30),
    ("Schema", "Bảng", "Dữ liệu lưu trữ"): (18, 32, 50),
    ("STT", "Tên thuộc tính", "Kiểu dữ liệu", "Khóa", "Ràng buộc và giá trị", "Diễn giải"): (7, 25, 16, 7, 23, 22),
    SCREEN_MAP_HEADERS: (7, 28, 65),
    ("Vai trò", "Từ 768 px", "Dưới 768 px", "Độ đậm"): (40, 22, 22, 16),
}

TEMPLATE3_TABLE_WIDTHS = {
    ("Đối tượng", "Cách kiểm tra", "Công cụ"): (22, 56, 22),
    ("Phân hệ", "Use case", "Yêu cầu", "Trọng tâm kiểm thử"): (14, 11, 18, 57),
    ("Yêu cầu", "Nội dung kiểm thử", "Cách kiểm thử"): (14, 46, 40),
    ("Hạng mục", "Lý do"): (33, 67),
    ("Cấp", "Đối tượng", "Công cụ", "Thời điểm chạy"): (13, 42, 17, 28),
    ("Kỹ thuật", "Áp dụng trong Pumo"): (20, 80),
    ("Điều kiện và kết quả", "Luật 1", "Luật 2", "Luật 3", "Luật 4", "Luật 5"): (30, 14, 14, 14, 14, 14),
    ("Đối tượng", "Chuyển đổi hợp lệ", "Chuyển đổi phải bị từ chối"): (14, 58, 28),
    ("Thành phần", "CI trên GitHub Actions", "Kiểm thử hệ thống"): (16, 30, 54),
    ("Công cụ", "Mục đích"): (32, 68),
    ("Tiêu chí", "Nội dung"): (18, 82),
    ("Thành viên", "Mã số sinh viên", "Trách nhiệm kiểm thử", "Phạm vi phụ trách", "Thực thi chéo test case của"): (18, 12, 26, 26, 18),
    ("Mức độ", "Định nghĩa", "Hướng xử lý"): (14, 52, 34),
    ("Hạng mục đo (NFR-02)", "Ngưỡng yêu cầu", "Browser P50", "Browser P95", "Browser Max",
     "OTel Server P50", "OTel Server P95", "OTel Server Max", "Kết luận"): (20, 10, 10, 10, 10, 10, 10, 10, 10),
    ("Cấp", "Bộ test", "Số test", "Kết quả"): (20, 32, 10, 38),
    ("TC ID", "Requirement ID", "Tên test case", "Đối tượng test", "Ý nghĩa"): (12, 12, 25, 23, 28),
}

TEMPLATE2_TABLE_CAPTIONS = {
    ("Tầng", "Trách nhiệm"): "Các tầng bên trong mỗi module nghiệp vụ",
    ("Module", "Epic", "Trách nhiệm"): "Trách nhiệm các module nghiệp vụ theo Epic",
    ("Mẫu thiết kế", "Vị trí áp dụng trong Pumo", "Lý do chọn"): "Các mẫu thiết kế áp dụng ở tầng server",
    ("Schema", "Bảng", "Dữ liệu lưu trữ"): "Danh sách các bảng dữ liệu theo schema",
}

TEMPLATE2_SCREENSHOT_GROUPS = (
    ("ui-screenshot-comparison", ("design-system-overview-light.png", "design-system-overview-dark.png")),
    ("ui-screenshot-group", ("design-system-pumi-disabled-light.png", "design-system-form-states-light.png",
                             "design-system-allocation-table-light.png")),
    ("ui-screenshot-comparison", ("screen-epic1-login.png", "screen-epic1-account.png")),
    ("ui-screenshot-comparison", ("screen-mod-login.png", "screen-mod-accounts.png", "screen-mod-history.png")),
    ("ui-screenshot-group", ("screen-epic2-sources.png", "screen-epic2-transactions.png")),
    ("ui-screenshot-group", ("screen-epic3-budgets.png", "screen-epic3-overview.png")),
    ("ui-screenshot-group", ("screen-epic4-recurring.png", "screen-epic4-notifications.png")),
    ("ui-screenshot-group", ("screen-epic5-pumi.png", "screen-epic5-pumi-request.png")),
)

TEMPLATE2_SCREENSHOT_VARIANTS = {
    "design-system-mobile-light.png": "ui-screenshot-mobile",
    "screen-epic2-transactions.png": "ui-screenshot-wide",
    "screen-epic3-budgets.png": "ui-screenshot-wide",
    "screen-epic5-pumi-request.png": "ui-screenshot-wide",
}


def document_metadata(root: Path, stem: str, content: str, *, template_key: str = "template0") -> str:
    """Add trusted cover data without losing existing front matter.

    Args:
        root: Workspace containing project configuration and the cover logo.
        stem: Artifact name selecting the report, AI usage or history title.
        content: Markdown document with optional JSON front matter.
        template_key: Submission template supplying the main report title.
    Returns:
        Markdown with merged cover metadata and its original body.
    """
    config = load_config(root)
    title = {"report": config["templates"][template_key]["title"],
             "ai-usage": "Báo cáo sử dụng AI", "commit-history": "Git commit history"}[stem]
    metadata = {"title": title, "project": config["name"],
                "cover-project": f"{config['name'].upper()} – NHÓM {config['groupId']}",
                "logo": "data:image/jpeg;base64," + base64.b64encode(local_path(root, "scripts/docs/templates/assets/hcmus-logo.jpeg").read_bytes()).decode("ascii")}
    # Merge existing front matter rather than prepending a second YAML document.
    if content.startswith("---\n"):
        _, old, content = content.split("---", 2)
        previous = json.loads(old)
        previous.update(metadata)
        metadata = previous
    return "---\n" + json.dumps(metadata, ensure_ascii=False) + "\n---\n\n" + content.lstrip()


def plain_text(nodes) -> str:
    """Extract inline text from nodes without interpreting markup. Returns: text."""
    result = []
    for node in ast_nodes(nodes):
        if node["t"] == "Str":
            result.append(node["c"])
        elif node["t"] in ("Space", "SoftBreak", "LineBreak"):
            result.append(" ")
        elif node["t"] == "Code":
            result.append(node["c"][1])
    return "".join(result)


def prepare_markdown(document: dict) -> None:
    """Adapt document captions and anchors for GFM. Returns: None; edits Markdown AST only."""

    def rewrite(value):
        """Rewrite block lists within value for GFM. Returns: adapted AST value."""
        if isinstance(value, dict):
            return {key: rewrite(child) for key, child in value.items()}
        if not isinstance(value, list):
            return value
        result = []
        for child in value:
            node = rewrite(child)
            kind = node.get("t") if isinstance(node, dict) else None
            if kind == "Header":
                anchor = node["c"][1][0]
                if anchor:
                    result.append({"t": "RawBlock", "c": ["html", f'<a id="{escape(anchor, quote=True)}"></a>']})
                    node["c"][1][0] = ""
            elif kind == "Table":
                caption = node["c"][1][1]
                result.extend({"t": "Para", "c": block["c"]} if block["t"] == "Plain" else block
                              for block in caption)
                node["c"][1] = [None, []]
            elif kind == "Figure":
                result.extend({"t": "Para", "c": block["c"]} if block["t"] == "Plain" else block
                              for block in [*node["c"][2], *node["c"][1][1]])
                continue
            result.append(node)
        return result

    document["blocks"] = rewrite(document["blocks"])


def decorate_requirements_table(table: list) -> None:
    """Turn dash-separated detail cells into lists and merge consecutive groups.

    Source cells start with ``- ``; a standalone dash separates each next item.
    Work with inline nodes so emphasis, links and punctuation remain intact.

    Args:
        table: Pandoc Table contents with group, function and detail columns.
    Returns:
        None; updates detail lists and consecutive group cells in place.
    """
    def is_item_boundary(inline):
        """Identify spacing or break markup in inline. Returns: boundary status."""
        return (inline['t'] in ('Space', 'SoftBreak', 'LineBreak')
                or (inline['t'] == 'Code'
                    and inline['c'][1] in ('<br>', '<br/>', '<br />')))

    for body in table[4]:
        previous_group = None
        group_cell = None
        for _, cells in body[3]:
            if len(cells) != 3:
                continue
            detail = cells[2][-1]
            if len(detail) == 1 and detail[0]['t'] in ('Plain', 'Para'):
                inlines = detail[0]['c']
                if inlines and inlines[0] == {'t': 'Str', 'c': '-'}:
                    items = []
                    current = []
                    for index, inline in enumerate(inlines[1:], 1):
                        separator = (inline == {'t': 'Str', 'c': '-'}
                                     and inlines[index - 1]['t'] == 'Space'
                                     and index + 1 < len(inlines)
                                     and inlines[index + 1]['t'] == 'Space')
                        if separator:
                            while current and is_item_boundary(current[-1]):
                                current.pop()
                            if current:
                                items.append([{'t': 'Plain', 'c': current}])
                            current = []
                        elif current or not is_item_boundary(inline):
                            current.append(inline)
                    while current and is_item_boundary(current[-1]):
                        current.pop()
                    if current:
                        items.append([{'t': 'Plain', 'c': current}])
                    if items:
                        detail[:] = [{'t': 'BulletList', 'c': items}]
            group = plain_text(cells[0][-1])
            if group and group == previous_group:
                group_cell[2] += 1
                cells.pop(0)
            else:
                previous_group = group
                group_cell = cells[0]
                group_cell[0][1].append('requirement-group')


def group_template2_screenshots(blocks: list) -> None:
    """Style UI screenshots and group them with their original descriptions.

    Args:
        blocks: Top-level blocks from the numbered report.
    Returns:
        None. Adds HTML wrappers and figure classes in place.
    """
    positions = {}
    in_ui_section = False
    heading_index = 0
    previous_screenshot = -1
    for index, block in enumerate(blocks):
        if block["t"] == "Header":
            level, _, label = block["c"]
            if level == 1:
                in_ui_section = plain_text(label).partition(" ")[2] == "Thiết kế giao diện người dùng"
            heading_index = index
        if not in_ui_section or block["t"] != "Figure":
            continue
        attrs, _, content = block["c"]
        image = next((node for node in ast_nodes(content) if node["t"] == "Image"), None)
        if image is None:
            continue
        filename = Path(image["c"][-1][0]).name
        if filename == "screen-map.png" or not filename.startswith(("design-system-", "screen-")):
            continue
        attrs[1].append("ui-screenshot")
        variant = TEMPLATE2_SCREENSHOT_VARIANTS.get(filename)
        if variant:
            attrs[1].append(variant)
        positions[filename] = (max(heading_index, previous_screenshot + 1), index)
        previous_screenshot = index

    screenshots = tuple(positions)
    groups = []
    for style, filenames in TEMPLATE2_SCREENSHOT_GROUPS:
        if filenames[0] not in positions:
            continue
        offset = screenshots.index(filenames[0])
        if screenshots[offset:offset + len(filenames)] != filenames:
            continue
        start, first_figure = positions[filenames[0]]
        _, last_figure = positions[filenames[-1]]
        columns = []
        if style == "ui-screenshot-comparison":
            if last_figure - first_figure + 1 == len(filenames):
                start = first_figure
            else:
                columns = [positions[filename][0] - start for filename in filenames]
                if any(blocks[start + offset]["t"] != "Header" for offset in columns):
                    continue
        groups.append((start, last_figure + 1, style, columns))

    for start, end, style, columns in sorted(groups, key=lambda group: group[0], reverse=True):
        # Keep headers visible to Pandoc's HTML table of contents.
        close = {"t": "RawBlock", "c": ["html", "</div>"]}
        content = blocks[start:end]
        if columns:
            column = {"t": "RawBlock", "c": ["html", '<div class="ui-screenshot-column">']}
            column_blocks = []
            for left, right in zip(columns, [*columns[1:], len(content)]):
                column_blocks.extend([column, *content[left:right], close])
            content = column_blocks
        opening = {"t": "RawBlock", "c": ["html", f'<div class="{style}">']}
        blocks[start:end] = [opening, *content, close]


def decorate_document(document: dict, stem: str, *, headings: bool = True, template_key: str | None = None) -> None:
    """Decorate headings, tables and figures in document for stem. Returns: None; edits AST in place.

    headings controls visual spans; Markdown keeps its original numbered headings.
    template_key selects any template-specific presentation rules.
    """
    caption_number = 0
    figure_number = 0
    section = "Bảng dữ liệu"
    template2_report = template_key == "template2" and stem == "report"
    template3_report = template_key == "template3" and stem == "report"
    if headings and template2_report:
        group_template2_screenshots(document["blocks"])
    if headings and stem == 'report':
        active_section = ''
        for index, block in enumerate(document['blocks']):
            if block['t'] == 'Header':
                active_section = plain_text(block['c'][2])
            elif block['t'] == 'BulletList' and active_section.endswith('Đặc tả yêu cầu phi chức năng'):
                document['blocks'][index] = {'t': 'Div', 'c': [['', ['requirements-nfr'], []], [block]]}
    for node in ast_nodes(document["blocks"]):
        kind = node["t"]
        if kind == "Header":
            level, attributes, label = node["c"]
            section = plain_text(label)
            if stem == "commit-history" and level == 1 and "Lịch sử commit" in section:
                attributes[1].append("git-section")
            if not headings or not label or label[0]["t"] != "Str":
                continue
            number = label[0]
            if number["c"].replace(".", "").isdigit():
                rest = label[2:]
                cls = "sec-number" if level == 1 else "h-number"
                label[:] = [{"t": "Span", "c": [["", [cls], []], [number]]}, {"t": "Space"},
                            {"t": "Span", "c": [["", ["sec-text"], []], rest]}]
        elif kind == "Figure":
            figure_number += 1
            caption = node["c"][1][1]
            prefix = [{"t": "Strong", "c": [{"t": "Str", "c": f"Hình {figure_number}."}]},
                      {"t": "Space"}]
            if caption and caption[0]["t"] in ("Plain", "Para"):
                caption[0]["c"][:0] = prefix
            else:
                caption.insert(0, {"t": "Plain", "c": prefix})
        elif kind == "Table":
            caption_number += 1
            attrs, caption, colspec, head, bodies, foot = node["c"]
            headers = plain_text(head)
            header_cells = tuple(plain_text(cell[-1]) for cell in head[1][0][1]) if len(head[1]) == 1 else ()
            if "Git username" in headers:
                variant = "table-git-members"
                title = "Thông tin thành viên và Git username"
            elif "MSSV" in headers:
                variant = "table-members"
                title = "Bảng đánh giá đóng góp của thành viên"
            elif len(colspec) == 6 and "Prompt" in headers:
                variant = "table-ai-log"
                title = f"Nhật ký sử dụng AI — {section.partition(' ')[2]}"
            elif len(colspec) == 4 and "Thời gian" in headers:
                variant = "table-plan"
                title = section.partition(" ")[2]
            elif len(colspec) == 4 and "STT" in headers:
                variant = "table-epics"
                title = section.partition(" ")[2]
            elif len(colspec) == 3 and "Nhóm chức năng" in headers and "Chi tiết" in headers:
                variant = "table-requirements"
                title = section.partition(" ")[2]
                decorate_requirements_table(node['c'])
            elif len(colspec) == 3 and "STT" in headers and "Stakeholder" in headers and "Mô tả" in headers:
                variant = "table-stakeholders"
                title = section.partition(" ")[2]
            elif (len(colspec) == 3 and "STT" in headers and "Thành phần" in headers
                  and "Công nghệ và ràng buộc" in headers):
                variant = "table-design-constraints"
                title = section.partition(" ")[2]
            elif template2_report and header_cells == SCREEN_MAP_HEADERS:
                variant = "table-screen-map"
                title = section.partition(" ")[2]
            elif len(colspec) == 3 and ("User Story" in headers or "STT" in headers):
                variant = "table-functions"
                title = section.partition(" ")[2]
            elif (len(colspec) == 2 and header_cells in (("Thuộc tính", "Nội dung"), ("Trường", "Nội dung"))
                  and any(plain_text(cells[0][-1]) in ("Use case ID", "Test Case ID")
                          for body in bodies for _, cells in body[3] if cells)):
                variant = "table-use-case"
                title = section.partition(" ")[2] or section
            else:
                variant = "table-data"
                custom_caption = TEMPLATE2_TABLE_CAPTIONS.get(header_cells) if template2_report else None
                title = custom_caption or section.partition(" ")[2] or section
            attrs[1].append(variant)
            if not caption[1]:
                caption[1] = [{"t": "Plain", "c": [
                    {"t": "Strong", "c": [{"t": "Str", "c": f"Bảng {caption_number}."}]},
                    {"t": "Space"}, {"t": "Emph", "c": [{"t": "Str", "c": title}]},
                ]}]
            if variant == "table-members" and len(colspec) == 4:
                colspec[:] = [[{"t": "AlignCenter"}, {"t": "ColWidth", "c": width}]
                              for width in (0.24, 0.28, 0.25, 0.23)]
            if variant == "table-functions":
                colspec[:] = [[alignment, {"t": "ColWidth", "c": width}]
                              for (alignment, _), width in zip(colspec, (0.07, 0.62, 0.31))]
            if variant == "table-stakeholders":
                colspec[:] = [[{'t': 'AlignLeft'}, {'t': 'ColWidth', 'c': nextafter(width, inf)}]
                              for width in (0.07, 0.28, 0.65)]
                colspec[0][0] = {'t': 'AlignCenter'}
            if variant == "table-design-constraints":
                colspec[:] = [[{'t': 'AlignLeft'}, {'t': 'ColWidth', 'c': nextafter(width, inf)}]
                              for width in (0.07, 0.25, 0.68)]
                colspec[0][0] = {'t': 'AlignCenter'}
            if variant == "table-requirements":
                # Pandoc truncates HTML percentages; avoid 0.58 becoming 57%.
                colspec[:] = [[{'t': 'AlignLeft'}, {'t': 'ColWidth', 'c': nextafter(width, inf)}]
                              for width in (0.18, 0.24, 0.58)]
            if variant == "table-use-case":
                colspec[:] = [[{'t': 'AlignLeft'}, {'t': 'ColWidth', 'c': nextafter(width, inf)}]
                              for width in (0.30, 0.70)]
            if variant == "table-ai-log":
                colspec[:] = [[{"t": "AlignLeft"}, {"t": "ColWidth", "c": width}]
                              for width in (0.13, 0.08, 0.27, 0.14, 0.22, 0.16)]
            if variant == "table-epics":
                colspec[:] = [[{"t": "AlignLeft"}, {"t": "ColWidth", "c": width}]
                              for width in (0.07, 0.30, 0.44, 0.19)]
                colspec[0][0] = {"t": "AlignCenter"}
            if variant == "table-plan":
                colspec[:] = [[{"t": "AlignLeft"}, {"t": "ColWidth", "c": width}]
                              for width in (0.07, 0.52, 0.16, 0.25)]
                colspec[0][0] = {"t": "AlignCenter"}
                colspec[2][0] = {"t": "AlignCenter"}
            if template2_report or template3_report:
                widths = (TEMPLATE2_TABLE_WIDTHS if template2_report else TEMPLATE3_TABLE_WIDTHS).get(header_cells)
                if widths and len(widths) == len(colspec):
                    colspec[:] = [[alignment, {"t": "ColWidth", "c": nextafter(width / 100, inf)}]
                                  for (alignment, _), width in zip(colspec, widths)]
        elif kind == "CodeBlock" and stem == "commit-history":
            node["c"][0][1].append("git-full-log")
        elif kind == "Code" and node["c"][1] in ("<br>", "<br/>", "<br />"):
            node.clear()
            node["t"] = "LineBreak"
    if stem == "commit-history" and headings:
        # A containing block is necessary for a whole multi-page landscape appendix.
        blocks = document["blocks"]
        for index, block in enumerate(blocks):
            if block["t"] == "Header" and "git-section" in block["c"][1][1]:
                blocks[index:] = [{"t": "Div", "c": [["", ["landscape"], []], blocks[index:]]}]
                break
