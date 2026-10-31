"""Prepare Template 0 presentation metadata and semantic Pandoc decorations."""

import json
import base64
from html import escape
from pathlib import Path

from reporting import ast_nodes, load_config, local_path


def document_metadata(root: Path, stem: str, content: str) -> str:
    """Add trusted cover data to content for root and artifact stem. Returns: Markdown."""
    config = load_config(root)
    title = {"report": config["templates"]["template0"]["title"],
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


def decorate_document(document: dict, stem: str, *, headings: bool = True) -> None:
    """Decorate headings, tables and figures in document for stem. Returns: None; edits AST in place.

    headings controls visual spans; Markdown keeps its original numbered headings.
    """
    caption_number = 0
    figure_number = 0
    section = "Bảng dữ liệu"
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
            elif len(colspec) == 3 and ("User Story" in headers or "STT" in headers):
                variant = "table-functions"
                title = section.partition(" ")[2]
            else:
                variant = "table-data"
                title = section.partition(" ")[2] or section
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
