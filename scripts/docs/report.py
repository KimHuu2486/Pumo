"""Kiểm tra và xuất báo cáo Markdown theo thứ tự section đã cấu hình."""

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reporting import (SECTIONS, check_links, load_config, local_path, output_directory,
                       prepare_sections, record_artifacts, render, report_styles, section_paths,
                       template_config)


def build_report(root: Path, key: str, format_name: str, engine: str | None) -> None:
    """Ghép báo cáo dự án; không bổ sung nội dung học thuật.

    Args:
        root: Root workspace.
        key: Đợt báo cáo.
        format_name: md, html hoặc pdf.
        engine: PDF engine tùy chọn.
    Returns:
        None.
    """
    paths = section_paths(root, key)
    config = load_config(root)
    output = output_directory(root, key)
    merged, assets = prepare_sections(root, paths, output, report=True)
    settings = template_config(root, key)
    metadata = {
        "title": settings["title"], "project": config["name"],
        "assistant": config["assistant"], "institution": config["institution"],
        "course": config["course"], "class": config["class"], "group": str(config["group"]),
        "members": [{"student-id": member["studentId"], "name": member["name"]} for member in config["members"]],
        "draft": not settings.get("reviewConfirmed", False),
    }
    # JSON is a YAML subset: preserve Vietnamese and quote configuration values safely.
    content = "---\n" + json.dumps(metadata, ensure_ascii=False, indent=2) + "\n---\n\n" + merged
    chromium_pdf = format_name == "pdf" and engine is None
    rendered_format = "html" if chromium_pdf else format_name
    artifacts = render(root, output, "report", content, rendered_format, engine, report=True, template_key=key)
    artifacts += [output / "assets" / path.relative_to(root) for path in assets]
    sources = [root / "project.config.json", paths[0].parent / "index.md", *paths, *assets]
    if rendered_format == "html":
        sources += report_styles(root, key)
    record_artifacts(root, key, "report", sources, artifacts)
    if chromium_pdf:
        from pdf_export import export_pdfs
        export_pdfs(root, key, stems=("report",))
    print(f"Đã xuất bản nháp báo cáo tại {output.relative_to(root)}; chưa xác nhận hoàn thành.")


def build_ai_report(root: Path, key: str, format_name: str, engine: str | None) -> None:
    """Tổng hợp nguyên văn AI Log đã có, không khai báo thay thành viên.

    Args:
        root: Root workspace.
        key: Đợt nộp.
        format_name: Định dạng xuất.
        engine: PDF engine tùy chọn.
    Returns:
        None.
    Raises:
        ValueError: Nếu thiếu AI Log của thành viên.
    """
    config = load_config(root)
    template_config(root, key)
    paths = []
    for member in config["members"]:
        path = local_path(root, Path("docs/ai-logs") / key / member["studentId"] / "AIlog.md")
        if not path.is_file():
            raise ValueError(f"Thiếu AI Log: {path.relative_to(root)}")
        paths.append(path)
    output = output_directory(root, key)
    teacher = template_config(root, key).get("presentation") == "teacher"
    linked_sources = []
    if teacher:
        from ai_logs import table_structure_errors
        errors = [error for path in paths for error in table_structure_errors(root, path)]
        if errors:
            raise ValueError("\n".join(errors))
        assessment = section_paths(root, key)[0]
        titles = {path: f"{member['name']} — {member['studentId']}" for path, member in zip(paths, config["members"])}
        content, assets = prepare_sections(root, [assessment, *paths], output, heading_titles=titles, linked_template=key, linked_sources=linked_sources)
    else:
        content, assets = prepare_sections(root, paths, output, linked_template=key, linked_sources=linked_sources)
        content = "# Pumo — AI Usage\n\n" + content
    chromium_pdf = format_name == "pdf" and engine is None
    rendered_format = "html" if chromium_pdf and teacher else format_name
    artifacts = render(root, output, "ai-usage", content, rendered_format, engine, report=teacher, template_key=key)
    artifacts += [output / "assets" / path.relative_to(root) for path in assets]
    sources = [root / "project.config.json", *paths, *assets]
    if linked_sources:
        manifest = local_path(root, Path(template_config(root, key)["directory"]) / "index.md")
        sources += [manifest, *linked_sources]
    if teacher:
        sources += [assessment, *report_styles(root, key)]
    record_artifacts(root, key, "ai-usage", sources, artifacts)
    if chromium_pdf and teacher:
        from pdf_export import export_pdfs
        export_pdfs(root, key, stems=("ai-usage",))
    print(f"Đã tổng hợp {len(paths)} biểu mẫu; nội dung và việc kiểm chứng do thành viên khai báo.")


def main() -> int:
    """Xử lý CLI báo cáo.

    Args:
        None; nhận tham số từ argv.
    Returns:
        0 nếu thao tác thành công, 1 khi đầu vào/công cụ không hợp lệ.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "build", "ai"))
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--template", choices=tuple(SECTIONS), default="template0")
    parser.add_argument("--format", choices=("html", "pdf", "md"), default="html")
    parser.add_argument("--pdf-engine", help="Engine Pandoc tùy chọn; PDF báo cáo chính mặc định in từ HTML bằng Chromium")
    parser.add_argument("--links", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    try:
        if args.command == "check":
            for key in SECTIONS:
                section_paths(root, key)
            if args.links:
                errors = check_links(root)
                if errors:
                    raise ValueError("\n".join(errors))
            print("Cấu trúc 4 template hợp lệ; đây không phải xác nhận hồ sơ sẵn sàng nộp.")
        elif args.command == "build":
            build_report(root, args.template, args.format, args.pdf_engine)
        else:
            build_ai_report(root, args.template, args.format, args.pdf_engine)
        return 0
    except (ValueError, OSError, KeyError) as error:
        print(f"LỖI: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
