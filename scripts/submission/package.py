"""Kiểm tra hồ sơ và đóng ZIP; dung lượng vượt ngưỡng chỉ là cảnh báo."""

import argparse
import json
from pathlib import Path
import re
import sys
import tempfile
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reporting import SECTIONS, digest, load_config, local_path, section_paths


def required_artifacts(output: Path) -> tuple[list[Path], list[str]]:
    """Tìm Markdown và bản xuất tương ứng của ba báo cáo.

    Args:
        output: Thư mục báo cáo đợt.
    Returns:
        Tuple file bắt buộc đã có và lỗi thiếu file.
    """
    files = []
    errors = []
    for stem in ("report", "ai-usage", "commit-history"):
        markdown = output / f"{stem}.md"
        if markdown.is_file():
            files.append(markdown)
        else:
            errors.append(f"Thiếu {stem}.md")
        presentation = [output / f"{stem}.{suffix}" for suffix in ("html", "pdf")]
        available = [path for path in presentation if path.is_file()]
        if not available:
            errors.append(f"Thiếu {stem}.html hoặc {stem}.pdf")
        files.extend(available)
    return files, errors


def readiness(root: Path, key: str) -> list[str]:
    """Kiểm tra hồ sơ độc lập với kích thước ZIP.

    Args:
        root: Root workspace.
        key: Đợt nộp.
    Returns:
        Danh sách điều kiện chưa đạt; không có lỗi dung lượng.
    """
    config = load_config(root)
    settings = config["templates"][key]
    output = local_path(root, Path("build/reports") / key)
    files, errors = required_artifacts(output)
    paths = section_paths(root, key)
    if not settings.get("reviewConfirmed"):
        errors.append("Nhóm chưa xác nhận review nội dung và bản xuất (reviewConfirmed)")
    if not settings.get("endRef"):
        errors.append("Chưa cấu hình endRef đã được nhóm xác nhận")
    if not settings.get("startRef") and not settings.get("fromRoot", False):
        errors.append("Chưa cấu hình startRef hoặc fromRoot cho đợt đầu")
    for member in config["members"]:
        if not member.get("github") or not member.get("gitAuthors"):
            errors.append(f"Chưa đủ GitHub/Git author mapping: {member['studentId']}")
        log = local_path(root, Path("docs/ai-logs") / key / member["studentId"] / "AIlog.md")
        if not log.is_file():
            errors.append(f"Thiếu AI Log: {member['studentId']}")
        else:
            text = log.read_text(encoding="utf-8")
            fields = re.split(r"^### .+$", text, flags=re.MULTILINE)[1:]
            if not fields or any(not field.strip() for field in fields):
                errors.append(f"AI Log còn trường trống: {member['studentId']}")
            if re.search(r"\bTODO\b|\bTBD\b", text, re.IGNORECASE):
                errors.append(f"AI Log còn placeholder: {member['studentId']}")
    for path in paths:
        text = path.read_text(encoding="utf-8")
        if re.search(r"\bTODO\b|\bTBD\b", text, re.IGNORECASE):
            errors.append(f"Section còn placeholder: {path.name}")
    history = output / "commit-history.md"
    if history.exists() and "Chưa ánh xạ" in history.read_text(encoding="utf-8"):
        errors.append("Commit history còn author chưa ánh xạ")
    state_path = local_path(root, (output / "source-snapshot.json").relative_to(root))
    if not state_path.is_file():
        errors.append("Thiếu source-snapshot.json; cần build lại từ công cụ báo cáo")
    else:
        state = json.loads(state_path.read_text())
        recorded = set()
        for stem in ("report", "ai-usage", "commit-history"):
            item = state.get(stem)
            if not item:
                errors.append(f"Thiếu snapshot cho {stem}")
                continue
            for category in ("sources", "artifacts"):
                for relative, expected in item[category].items():
                    path = local_path(root, relative)
                    if category == "artifacts":
                        recorded.add(path)
                    if not path.is_file() or digest(path) != expected:
                        errors.append(f"Nguồn/artifact thay đổi sau build: {relative}")
        for path in files:
            if path not in recorded:
                errors.append(f"Artifact chưa có snapshot hợp lệ: {path.name}")
        history_state = state.get("commit-history", {})
        actual_scope = history_state.get("details", {}).get("scope")
        if actual_scope and settings.get("endRef") and (settings.get("startRef") or settings.get("fromRoot")):
            from contributions.history import resolve_ref
            try:
                expected_scope = {
                    "startSha": resolve_ref(root, settings["startRef"]) if settings.get("startRef") else None,
                    "endSha": resolve_ref(root, settings["endRef"]),
                }
                if actual_scope != expected_scope:
                    errors.append("Git history không khớp phạm vi nộp đã xác nhận; cần build lại")
            except ValueError as error:
                errors.append(f"Không xác minh được phạm vi Git: {error}")
        elif history_state and not actual_scope:
            errors.append("Snapshot Git history thiếu phạm vi commit đã xác minh")
    if key == "template3":
        # Only final template3 checks enforce the official coverage requirement.
        specification = "\n".join(path.read_text(encoding="utf-8") for path in paths)
        cases = re.findall(r"^\|\s*(TC-\d+)\s*\|\s*(FR-\d+)\s*\|", specification, re.MULTILINE)
        groups = {}
        for case, function in cases:
            groups.setdefault(function, set()).add(case)
        if sum(len(cases) >= 5 for cases in groups.values()) < 5:
            errors.append("Template3 cần ít nhất 5 chức năng, mỗi chức năng ít nhất 5 Test Case; dùng bảng TC ID | Requirement ID trong danh sách")
    return errors


def create_archive(root: Path, key: str, draft: bool) -> Path:
    """Tạo GroupID.zip trong đợt được chọn, không chặn vì dung lượng.

    Args:
        root: Root workspace.
        key: Đợt nộp.
        draft: Cho phép hồ sơ chưa đầy đủ và ghi cảnh báo rõ ràng.
    Returns:
        File ZIP được tạo thành công.
    Raises:
        ValueError: Nếu GroupID sai, đường dẫn không an toàn hoặc hồ sơ chưa đủ.
    """
    config = load_config(root)
    group_id = str(config.get("groupId", ""))
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", group_id):
        raise ValueError("GroupID phải được nhóm xác nhận, không để trống hoặc chứa đường dẫn")
    errors = readiness(root, key)
    if errors and not draft:
        raise ValueError("Hồ sơ chưa sẵn sàng:\n" + "\n".join(errors))
    output = local_path(root, Path("build/reports") / key)
    files, _ = required_artifacts(output)
    if not files:
        raise ValueError("Chưa có artifact để đóng gói; build báo cáo trước")
    state_path = output / "source-snapshot.json"
    if state_path.is_file():
        state = json.loads(state_path.read_text())
        for item in state.values():
            for relative in item.get("artifacts", {}):
                path = local_path(root, relative)
                if path.is_relative_to(output / "assets") and path.is_file():
                    files.append(path)
    files = [local_path(root, path.relative_to(root)) for path in files]
    destination = local_path(root, Path("submissions") / key / f"{group_id}.zip")
    destination.parent.mkdir(parents=True, exist_ok=True)
    if draft:
        print("CẢNH BÁO: ZIP bản nháp, không xác nhận hồ sơ sẵn sàng nộp.")
        for error in errors:
            print(f"- {error}")
    with tempfile.NamedTemporaryFile(dir=destination.parent, suffix=".zip", delete=False) as stream:
        temporary = Path(stream.name)
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(set(files)):
                archive.write(path, arcname=path.relative_to(output).as_posix())
            if draft:
                archive.writestr("DRAFT.txt", "Bản nháp, chưa sẵn sàng nộp.\n" + "\n".join(errors) + "\n")
        temporary.replace(destination)
    finally:
        if temporary.exists():
            temporary.unlink()
    print(f"Đã tạo {destination.relative_to(root)} ({destination.stat().st_size} byte)")
    if destination.stat().st_size > config["sizeLimitBytes"]:
        print(f"CẢNH BÁO: ZIP vượt {config['sizeLimitBytes']} byte; tự chia file trước khi nộp. ZIP vẫn được tạo.")
    return destination


def main() -> int:
    """Chạy CLI kiểm tra hoặc đóng ZIP.

    Args:
        None; đọc argv.
    Returns:
        0 nếu thao tác thành công; 1 nếu hồ sơ/đầu vào không hợp lệ.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "zip"))
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--template", choices=tuple(SECTIONS), default="template0")
    parser.add_argument("--draft", action="store_true")
    args = parser.parse_args()
    try:
        root = args.root.resolve()
        if args.command == "zip":
            create_archive(root, args.template, args.draft)
        else:
            errors = readiness(root, args.template)
            if errors:
                raise ValueError("Hồ sơ chưa sẵn sàng:\n" + "\n".join(errors))
            print("Hồ sơ đủ kiểm tra tự động; nhóm vẫn phải đọc và xác nhận chất lượng trình bày.")
        return 0
    except (ValueError, OSError, KeyError) as error:
        print(f"LỖI: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
