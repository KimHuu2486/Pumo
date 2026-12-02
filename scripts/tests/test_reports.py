"""Kiểm thử hành vi công cụ báo cáo bằng dữ liệu tạm, không dùng hồ sơ nhóm."""

import json
import html
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))


class ReportToolsTest(unittest.TestCase):
    """Kiểm tra CLI, output an toàn và cảnh báo nộp bài trên fixture riêng."""

    def setUp(self):
        """Tạo workspace thử nghiệm; input: none; Returns: None."""
        (ROOT / "build" / "tests").mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / "build" / "tests")
        self.root = Path(self.temp.name)
        self.config = json.loads((ROOT / "project.config.json").read_text())
        # These fixtures exercise the unchanged legacy renderer and range contracts.
        for settings in self.config["templates"].values():
            settings.update(presentation="legacy", pdfRenderer="chromium", historyScope="range")
        sections = {
            "template0": ["member-assessment", "problem-statement", "proposed-solution", "development-plan", "staffing-and-costs"],
            "template1": ["member-assessment", "problem-description", "requirements-overview", "requirements-specification", "prototype"],
            "template2": ["member-assessment", "conceptual-model", "architecture-design", "data-design", "ui-ux-design"],
            "template3": ["member-assessment", "test-plan", "test-cases"],
        }
        for key, names in sections.items():
            folder = self.root / self.config["templates"][key]["directory"]
            folder.mkdir(parents=True)
            links = []
            for number, name in enumerate(names, 1):
                filename = f"{number:02}-{name}.md"
                (folder / filename).write_text(f"# {name}\n\nNội dung thử nghiệm riêng.\n")
                links.append(f"{number}. [{name}]({filename})")
            if key == "template3":
                cases = folder / "03-test-cases"
                cases.mkdir()
                for number, name in enumerate(("test-case-list", "test-case-specifications"), 1):
                    filename = f"{number:02}-{name}.md"
                    (cases / filename).write_text(f"## {name}\n\nNội dung thử nghiệm riêng.\n")
                    links.append(f"   {number}. [{name}](03-test-cases/{filename})")
            (folder / "index.md").write_text("# Sections\n\n" + "\n".join(links) + "\n")
        self.save_config()
        styles = ROOT / "scripts/docs/templates"
        if styles.is_dir():
            shutil.copytree(styles, self.root / "scripts/docs/templates")
        pdf_helper = ROOT / "scripts/docs/print-pdf.mjs"
        if pdf_helper.is_file():
            shutil.copyfile(pdf_helper, self.root / "scripts/docs/print-pdf.mjs")
        shutil.copyfile(ROOT / "scripts/docs/print-weasy.py", self.root / "scripts/docs/print-weasy.py")

    def tearDown(self):
        """Dọn fixture do test tạo; input: none; Returns: None."""
        self.temp.cleanup()

    def save_config(self):
        """Ghi cấu hình fixture hiện tại; input: none; Returns: None."""
        (self.root / "project.config.json").write_text(json.dumps(self.config))

    def run_cli(self, script, *args):
        """Chạy script với workspace thử nghiệm.

        Args:
            script: Đường dẫn script tương đối từ root thật.
            args: Các tham số CLI bổ sung.
        Returns:
            CompletedProcess chứa mã thoát và output.
        """
        return subprocess.run(
            [sys.executable, "-B", str(ROOT / script), *args, "--root", str(self.root)],
            capture_output=True, text=True, timeout=30,
            env={**os.environ, "PATH": str(ROOT / ".tools/pandoc/bin") + os.pathsep + os.environ["PATH"],
                 "PLAYWRIGHT_BROWSERS_PATH": str(ROOT / ".tools/ms-playwright")},
        )

    def make_artifacts(self):
        """Tạo artifact riêng để thử ZIP; input: none; Returns: thư mục output."""
        output = self.root / "build/reports/template0"
        output.mkdir(parents=True)
        for name in ("report", "ai-usage", "commit-history"):
            for extension in ("md", "html"):
                (output / f"{name}.{extension}").write_text("Fixture content\n")
        return output

    def test_structure_requires_all_official_sections(self):
        """Không cho manifest bỏ mục bắt buộc; input: none; Returns: None."""
        result = self.run_cli("scripts/docs/report.py", "check")
        self.assertEqual(result.returncode, 0, result.stderr)
        folder = self.root / self.config["templates"]["template0"]["directory"]
        (folder / "index.md").write_text("# Sections\n\n1. [Only](01-member-assessment.md)\n")
        result = self.run_cli("scripts/docs/report.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("02-problem-statement.md", result.stderr)

    def test_markdown_build_obeys_manifest_order(self):
        """Ghép Markdown đúng thứ tự manifest; input: none; Returns: None."""
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "md")
        self.assertEqual(result.returncode, 0, result.stderr)
        report = (self.root / "build/reports/template0/report.md").read_text()
        self.assertLess(report.index("problem-statement"), report.index("proposed-solution"))

    def test_design_table_widths_apply_only_to_template2_report(self):
        """Verify column widths in the rendered Template 2 report.

        Returns:
            None. Checks the selected widths and their scope across templates.
        """
        tables = (
            "# Thiết kế\n\n"
            "| STT | Thao tác | Phạm vi | Ràng buộc | Mô tả |\n"
            "| --- | --- | --- | --- | --- |\n"
            "| 1 | AddPumoAuthentication | public | static | Đăng ký JWT Bearer. |\n\n"
            "| STT | Tên thuộc tính | Kiểu dữ liệu | Khóa | Ràng buộc và giá trị | Diễn giải |\n"
            "| --- | --- | --- | --- | --- | --- |\n"
            "| 1 | `GoogleSubject` | `text` | | Nullable; Unique | Mã tài khoản Google. |\n\n"
            "| Vai trò | Sáng | Tối |\n"
            "| --- | --- | --- |\n"
            "| Màu nhấn | `#00583B` | `#4FD694` |\n\n"
            "| STT | Màn hình | Mô tả |\n"
            "| --- | --- | --- |\n"
            "| 1 | Đăng nhập | Đăng nhập bằng email và mật khẩu. |\n"
        )
        for key, section, expected in (
            ("template2", "03-architecture-design.md",
             [[7, 29, 11, 20, 33], [7, 25, 16, 7, 23, 22], [], [7, 28, 65]]),
            ("template1", "03-requirements-overview.md", [[], [], [], [7, 62, 31]]),
        ):
            with self.subTest(template=key):
                settings = self.config["templates"][key]
                settings["presentation"] = "teacher"
                self.save_config()
                (self.root / settings["directory"] / section).write_text(tables, encoding="utf-8")
                result = self.run_cli("scripts/docs/report.py", "build", "--template", key)
                self.assertEqual(result.returncode, 0, result.stderr)
                report = (self.root / "build/reports" / key / "report.html").read_text(encoding="utf-8")
                rendered_tables = re.findall(r"<table\b[^>]*>.*?</table>", report, re.S)
                widths = [list(map(int, re.findall(r'<col style="width: (\d+)%"', table)))
                          for table in rendered_tables]
                self.assertEqual(widths, expected)
                if key == "template2":
                    self.assertNotIn("table-functions", rendered_tables[-1])

    def test_template2_groups_screenshots_and_preserves_figure_order(self):
        """Check the exported groups, captions and links. Returns: None."""
        import base64

        image = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=")
        figures = (
            ("## Sơ đồ màn hình", "Sơ đồ màn hình", "screen-map.png"),
            ("## Màu sắc", "Giao diện Sáng", "design-system-overview-light.png"),
            ("", "Giao diện Tối", "design-system-overview-dark.png"),
            ("## Khoảng cách", "Giao diện điện thoại", "design-system-mobile-light.png"),
            ("## Màn hình chính\n\n### Quản lý tài khoản\n\n#### Đăng nhập",
             "Đăng nhập", "screen-epic1-login.png"),
            ("#### Tài khoản", "Tài khoản", "screen-epic1-account.png"),
            ("### Ví và giao dịch\n\n#### Ví nguồn", "Ví nguồn", "screen-epic2-sources.png"),
            ("#### Lịch sử giao dịch", "Lịch sử giao dịch", "screen-epic2-transactions.png"),
        )
        for key, section in (("template2", "05-ui-ux-design.md"), ("template1", "05-prototype.md")):
            with self.subTest(template=key):
                settings = self.config["templates"][key]
                settings["presentation"] = "teacher"
                self.save_config()
                folder = self.root / settings["directory"]
                (folder / "assets").mkdir()
                markdown = ["# Thiết kế giao diện người dùng"]
                for heading, caption, filename in figures:
                    if heading:
                        markdown.append(heading)
                    (folder / "assets" / filename).write_bytes(image)
                    markdown.append(f"![{caption}](assets/{filename})")
                (folder / section).write_text("\n\n".join(markdown), encoding="utf-8")
                result = self.run_cli("scripts/docs/report.py", "build", "--template", key)
                self.assertEqual(result.returncode, 0, result.stderr)
                report = (self.root / "build/reports" / key / "report.html").read_text(encoding="utf-8")
                self.assertEqual(re.findall(r"<figcaption><strong>Hình (\d+)\.</strong>", report),
                                 ["1", "2", "3", "4", "5", "6", "7", "8"])
                self.assertIn('href="#section-5-lịch-sử-giao-dịch"', report)
                self.assertIn('href="#section-5-tài-khoản"', report)
                self.assertRegex(report, r'<figure>\s*<img[^>]+alt="Sơ đồ màn hình"')
                comparisons = re.findall(r'<div class="ui-screenshot-comparison">(.*?)</div>', report, re.S)
                stacked = re.findall(r'<div class="ui-screenshot-group">(.*?)</div>', report, re.S)
                if key == "template1":
                    self.assertEqual(comparisons, [])
                    self.assertEqual(stacked, [])
                    continue
                self.assertEqual(len(comparisons), 2)
                self.assertEqual(re.findall(r'alt="([^"]+)"', comparisons[0]),
                                 ["Giao diện Sáng", "Giao diện Tối"])
                columns = re.findall(r'<div class="ui-screenshot-column">(.*?)</div>', report, re.S)
                self.assertEqual([re.findall(r'alt="([^"]+)"', column) for column in columns],
                                 [["Đăng nhập"], ["Tài khoản"]])
                self.assertEqual([re.findall(r'alt="([^"]+)"', group) for group in stacked],
                                 [["Ví nguồn", "Lịch sử giao dịch"]])
                self.assertIn('<figure class="ui-screenshot ui-screenshot-mobile">', report)
                self.assertIn('<figure class="ui-screenshot ui-screenshot-wide">', report)

    def test_manifest_cannot_escape_template(self):
        """Từ chối include ngoài thư mục báo cáo; input: none; Returns: None."""
        folder = self.root / self.config["templates"]["template0"]["directory"]
        with (folder / "index.md").open("a") as stream:
            stream.write("6. [Secret](../../outside.md)\n")
        (self.root / "outside.md").write_text("private")
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "md")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "build/reports/template0/report.md").exists())

    def test_missing_group_id_prevents_archive(self):
        """Không tự đoán tên ZIP khi thiếu GroupID; input: none; Returns: None."""
        self.make_artifacts()
        self.config["groupId"] = ""
        self.save_config()
        result = self.run_cli("scripts/submission/package.py", "zip", "--template", "template0", "--draft")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("GroupID", result.stderr)

    def test_oversize_zip_warns_and_is_created(self):
        """Vượt dung lượng không chặn ZIP; input: none; Returns: None."""
        self.make_artifacts()
        self.config["sizeLimitBytes"] = 1
        self.save_config()
        result = self.run_cli("scripts/submission/package.py", "zip", "--template", "template0", "--draft")
        self.assertEqual(result.returncode, 0, result.stderr)
        archive = self.root / f"submissions/template0/{self.config['groupId']}.zip"
        self.assertTrue(archive.is_file())
        self.assertIn("CẢNH BÁO", result.stdout)
        with zipfile.ZipFile(archive) as zipped:
            self.assertIsNone(zipped.testzip())
            self.assertIn("report.md", zipped.namelist())
            self.assertFalse(any(name.endswith(".zip") for name in zipped.namelist()))

    def test_missing_artifacts_fail_readiness(self):
        """Hồ sơ thiếu artifact phải thất bại độc lập dung lượng; input: none; Returns: None."""
        result = self.run_cli("scripts/submission/package.py", "check", "--template", "template0")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("report.md", result.stderr)

    def test_template3_coverage_counts_distinct_cases_per_full_requirement_id(self):
        """Exercise both FR formats and the 5 × 5 boundary. Returns: None."""
        from submission.package import readiness

        folder = self.root / self.config["templates"]["template3"]["directory"]
        case_list = folder / "03-test-cases/01-test-case-list.md"
        for requirement_format in ("FR-{:02d}", "FR-1-{:02d}"):
            rows = [f"| TC-{number:03d} | {requirement_format.format(requirement)} |\n"
                    for requirement in range(1, 6)
                    for number in range(requirement * 5 - 4, requirement * 5 + 1)]
            header = "| TC ID | Requirement ID |\n| --- | --- |\n"
            for cases, insufficient in ((rows, False), (rows[:-1] + [rows[-2]], True)):
                with self.subTest(requirement_format=requirement_format, insufficient=insufficient):
                    case_list.write_text(header + "".join(cases), encoding="utf-8")
                    errors = readiness(self.root, "template3")
                    self.assertEqual(any(error.startswith("Template3 cần ít nhất") for error in errors), insufficient)

    def test_template3_uses_teacher_cover_and_test_case_columns(self):
        """Build both specification table variants with the production settings. Returns: None."""
        settings = json.loads((ROOT / "project.config.json").read_text())["templates"]["template3"]
        self.config["templates"]["template3"] = settings
        self.save_config()
        folder = self.root / settings["directory"]
        specifications = folder / "03-test-cases/02-test-case-specifications.md"
        with specifications.open("a", encoding="utf-8") as stream:
            for label in ("Trường", "Thuộc tính"):
                stream.write(f"\n| {label} | Nội dung |\n| --- | --- |\n| Test Case ID | TC-001 |\n")
            stream.write("\n| Trường | Nội dung |\n| --- | --- |\n| Ghi chú | Bảng chung |\n")

        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template3")
        self.assertEqual(result.returncode, 0, result.stderr)
        content = (self.root / "build/reports/template3/report.html").read_text(encoding="utf-8")
        with self.subTest(presentation="cover"):
            self.assertIn('<div class="cover-banner-text">Software Testing</div>', content)
            self.assertEqual(settings.get("pdfRenderer"), "weasyprint")
        with self.subTest(presentation="tables"):
            tables = re.findall(r"<table\b[^>]*>[\s\S]*?</table>", content)
            self.assertEqual(len(tables), 3)
            for table in tables[:2]:
                self.assertIn('class="table-use-case"', table)
                self.assertIn('<col style="width: 30%"', table)
                self.assertIn('<col style="width: 70%"', table)
            self.assertIn('class="table-data"', tables[2])

    def test_template3_report_nests_the_list_and_specifications_under_test_cases(self):
        """Verify section levels, numbering and internal links from real sources. Returns: None."""
        directory = self.config["templates"]["template3"]["directory"]
        shutil.copytree(ROOT / directory, self.root / directory, dirs_exist_ok=True)
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template3")
        self.assertEqual(result.returncode, 0, result.stderr)
        content = (self.root / "build/reports/template3/report.html").read_text(encoding="utf-8")
        headings = re.findall(r'<h([12])[^>]*id="([^"]+)"[^>]*>(.*?)</h[12]>', content, re.S)
        case_headings = [(level, anchor, self.heading_text(label)) for level, anchor, label in headings
                         if self.heading_text(label).startswith(("3 ", "3.", "4 "))]
        self.assertEqual([(level, label) for level, _, label in case_headings], [
            ("1", "3 Test case"), ("2", "3.1 Danh sách các test case"), ("2", "3.2 Đặc tả các test case"),
        ])
        for _, anchor, _ in case_headings:
            self.assertIn(f'href="#{anchor}"', content)
        self.assertRegex(content, r"<th[^>]*>TC ID</th>\s*<th[^>]*>Requirement ID</th>")

    def test_symlink_cannot_redirect_output(self):
        """Không ghi artifact qua symlink ra ngoài output; input: none; Returns: None."""
        outside = self.root / "private"
        outside.mkdir()
        (self.root / "build").symlink_to(outside, target_is_directory=True)
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "md")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((outside / "reports/template0/report.md").exists())

    def test_history_requires_real_repository(self):
        """Từ chối workspace không có repo riêng, kể cả khi có repo cha.

        Args:
            None.
        Returns:
            None.
        """
        environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        environment.update({"LC_ALL": "C", "GIT_DISCOVERY_ACROSS_FILESYSTEM": "1"})
        for parent_repository in (False, True):
            with self.subTest(parent_repository=parent_repository):
                environment["GIT_CEILING_DIRECTORIES"] = str(ROOT.parent if parent_repository else ROOT)
                with patch.dict(os.environ, environment, clear=True):
                    discovery = subprocess.run(
                        ["git", "-C", str(self.root), "rev-parse", "--show-toplevel"],
                        capture_output=True, text=True, timeout=30,
                    )
                    if parent_repository:
                        self.assertEqual(discovery.returncode, 0, discovery.stderr)
                        self.assertEqual(Path(discovery.stdout.strip()).resolve(), ROOT)
                    else:
                        self.assertNotEqual(discovery.returncode, 0)
                    result = self.run_cli(
                        "scripts/contributions/history.py", "--template", "template0",
                        "--from-root", "--to", "HEAD", "--format", "md",
                    )
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertRegex(result.stderr, r"(?i)\bgit\b.*\brepository\b")
                self.assertEqual(result.stdout, "")
                self.assertFalse((self.root / "build").exists())

    def git_command(self, *args):
        """Thao tác Git chỉ trong fixture do test tạo.

        Args:
            args: Tham số Git cho repository tạm.
        Returns:
            Output Git đã thành công.
        """
        result = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True, check=True)
        return result.stdout.strip()

    def seed_repository(self):
        """Tạo hai commit trong fixture, không sửa Git dự án.

        Returns:
            SHA commit đầu và cuối.
        """
        self.git_command("init", "--quiet")
        self.git_command("config", "user.name", "Fixture Author")
        self.git_command("config", "user.email", "fixture@example.invalid")
        self.git_command("config", "commit.gpgsign", "false")
        (self.root / "sample.txt").write_text("first")
        self.git_command("add", "sample.txt")
        self.git_command("commit", "--quiet", "-m", "test: fixture first")
        first = self.git_command("rev-parse", "HEAD")
        (self.root / "sample.txt").write_text("second")
        self.git_command("add", "sample.txt")
        self.git_command("commit", "--quiet", "-m", "test: fixture second")
        return first, self.git_command("rev-parse", "HEAD")

    def test_git_history_honors_author_mapping_and_exclusive_start(self):
        """Mốc đầu bị loại, mốc cuối có mặt và email ánh xạ đúng.

        Returns:
            None.
        """
        first, last = self.seed_repository()
        self.config["members"][0]["gitAuthors"] = ["fixture@example.invalid"]
        self.save_config()
        result = self.run_cli("scripts/contributions/history.py", "--template", "template0", "--from", first, "--to", last, "--format", "md")
        self.assertEqual(result.returncode, 0, result.stderr)
        content = (self.root / "build/reports/template0/commit-history.md").read_text()
        self.assertIn("| 24120011 | " + last, content)
        self.assertIn("test: fixture second", content)
        self.assertNotIn("test: fixture first", content)

    def test_history_links_short_sha_to_full_commit_and_has_single_heading(self):
        """Keep full commit evidence in links while avoiding a duplicate title.

        Returns:
            None.
        """
        _, last = self.seed_repository()
        self.git_command("remote", "add", "origin", "git@github.com:fixture/repository.git")
        result = self.run_cli("scripts/contributions/history.py", "--from-root", "--to", last)
        self.assertEqual(result.returncode, 0, result.stderr)
        rendered = (self.root / "build/reports/template0/commit-history.html").read_text()
        self.assertIn(f'href="https://github.com/fixture/repository/commit/{last}"', rendered)
        self.assertIn(f'>{last[:10]}</a>', rendered)
        self.assertEqual(len(re.findall(r'<h1\b', rendered)), 1)

    def test_history_style_changes_require_rebuild_before_packaging(self):
        """Do not package history built with an obsolete layout.

        Returns:
            None.
        """
        self.complete_fixture()
        stylesheet = self.root / "scripts/docs/templates/history.css"
        with stylesheet.open("a") as stream:
            stream.write("\n/* fixture layout change */\n")
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("history.css", result.stderr)

    def test_html_embeds_rebased_local_image_and_checks_anchor(self):
        """Bản xuất offline dùng đúng ảnh local và anchor section.

        Returns:
            None.
        """
        import base64
        folder = self.root / self.config["templates"]["template0"]["directory"]
        asset = folder / "assets/dot.png"
        asset.parent.mkdir()
        asset.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="))
        with (folder / "02-problem-statement.md").open("a") as stream:
            stream.write("\n![Fixture](assets/dot.png)\n\n[Next](03-proposed-solution.md)\n")
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0")
        self.assertEqual(result.returncode, 0, result.stderr)
        output = self.root / "build/reports/template0"
        self.assertIn("data:image/png;base64,", (output / "report.html").read_text())
        self.assertIn("(#section-3-proposed-solution)", (output / "report.md").read_text())
        asset_copy = output / "assets" / asset.relative_to(self.root)
        self.assertEqual(asset_copy.read_bytes(), asset.read_bytes())

    def test_missing_pdf_engine_is_explained(self):
        """Thiếu PDF engine không tạo thành công giả.

        Returns:
            None.
        """
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "pdf", "--pdf-engine", "missing-pumo-pdf-engine")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("PDF", result.stderr)
        self.assertFalse((self.root / "build/reports/template0/report.pdf").exists())

    def test_local_link_checker_finds_missing_anchor(self):
        """AST kiểm tra fragment thực tế, không chỉ file tồn tại.

        Returns:
            None.
        """
        folder = self.root / self.config["templates"]["template0"]["directory"]
        with (folder / "02-problem-statement.md").open("a") as stream:
            stream.write("\n[Broken](03-proposed-solution.md#missing-anchor)\n")
        result = self.run_cli("scripts/docs/report.py", "check", "--links")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("anchor", result.stderr)

    def test_missing_pandoc_is_explained(self):
        """Không giả render khi chưa có executable Pandoc.

        Returns:
            None.
        """
        result = subprocess.run([sys.executable, "-B", str(ROOT / "scripts/docs/report.py"), "build", "--root", str(self.root)], env={**os.environ, "PATH": "/no-tools-here"}, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Thiếu Pandoc", result.stderr)

    def test_build_rejects_remote_image_in_raw_html(self):
        """Không âm thầm tải ảnh thông qua raw HTML.

        Returns:
            None.
        """
        folder = self.root / self.config["templates"]["template0"]["directory"]
        with (folder / "02-problem-statement.md").open("a") as stream:
            stream.write('\n<img src="https://example.invalid/image.png">\n')
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0")
        self.assertEqual(result.returncode, 0, result.stderr)
        output = (self.root / "build/reports/template0/report.html").read_text()
        self.assertNotIn('<img src="https://example.invalid', output)

    def test_blank_logs_fail_readiness_without_review_confirmation_gate(self):
        """Không coi biểu mẫu AI trống là khai báo đã hoàn tất.

        Returns:
            None.
        """
        self.make_artifacts()
        for member in self.config["members"]:
            log = self.root / "docs/ai-logs/template0" / member["studentId"] / "AIlog.md"
            log.parent.mkdir(parents=True)
            log.write_text("# Log\n\n### Công cụ\n\n### Prompt\n\n")
        result = self.run_cli("scripts/submission/package.py", "check", "--template", "template0")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("AI Log còn trường trống", result.stderr)
        self.assertNotIn("reviewConfirmed", result.stderr)

    def linked_ai_fixture(self, presentation="legacy"):
        """Create linked Template 1 logs using presentation. Returns: log and section paths."""
        self.config["members"] = self.config["members"][:2]
        self.config["templates"]["template1"]["presentation"] = presentation
        self.save_config()
        folder = self.root / self.config["templates"]["template1"]["directory"]
        section = folder / "04-requirements-specification/use-case-23.md"
        section.parent.mkdir()
        section.write_text("### Budget plan\n\nBudget specification only.\n\n#### Details\n\nDetails fixture.\n")
        with (folder / "04-requirements-specification.md").open("a") as stream:
            stream.write("\n## Use cases\n")
        manifest = folder / "index.md"
        manifest.write_text(manifest.read_text().replace(
            "5. [prototype]", "   1. [Budget plan](04-requirements-specification/use-case-23.md)\n5. [prototype]",
        ))
        header = (
            "| Công cụ, phiên bản, nền tảng | Thời gian truy cập | Prompt | Mục đích sử dụng | "
            "Nội dung AI tạo | Phần sinh viên tự thực hiện, chỉnh sửa và kiểm chứng |\n"
            "| --- | --- | --- | --- | --- | --- |\n"
        )
        for member in self.config["members"]:
            log = self.root / "docs/ai-logs/template1" / member["studentId"] / "AIlog.md"
            log.parent.mkdir(parents=True)
            log.write_text("# Log\n\n" + header + "| Fixture tool | Fixture time | Fixture prompt | Review | Notes | Checked |\n")
        with log.open("a") as stream:
            stream.write(
                "\n[Budget](../../../template1-analysis/04-requirements-specification/use-case-23.md)\n\n"
                "[Details](../../../template1-analysis/04-requirements-specification/use-case-23.md#details)\n\n"
                "[Self](#log)\n"
            )
        return log, section

    def test_ai_links_open_report_sections_without_merging_specifications(self):
        """Catch rejection, wrong anchors and accidental inclusion of referenced specifications. Returns: None."""
        log, section = self.linked_ai_fixture("teacher")
        original = log.read_bytes()
        result = self.run_cli("scripts/docs/report.py", "ai", "--template", "template1")
        self.assertEqual(result.returncode, 0, result.stderr)
        output = self.root / "build/reports/template1"
        rendered = (output / "ai-usage.html").read_text()
        for anchor in ("section-5-budget-plan", "section-5-details"):
            self.assertIn(f'href="report.html#{anchor}"', rendered)
        self.assertIn('href="#section-3-log"', rendered)
        self.assertNotIn("Budget specification only.", rendered)
        self.assertEqual(log.read_bytes(), original)
        state = json.loads((output / "source-snapshot.json").read_text())["ai-usage"]
        self.assertIn(section.relative_to(self.root).as_posix(), state["sources"])
        self.assertIn("docs/template1-analysis/index.md", state["sources"])
        self.assertNotIn("docs/template1-analysis/02-problem-description.md", state["sources"])
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template1")
        self.assertEqual(result.returncode, 0, result.stderr)
        report = (output / "report.html").read_text()
        for anchor in ("section-5-budget-plan", "section-5-details"):
            self.assertIn(f'id="{anchor}"', report)

    def test_legacy_ai_links_open_report_sections(self):
        """Keep legacy AI output compatible with links to report sections. Returns: None."""
        self.linked_ai_fixture()
        result = self.run_cli("scripts/docs/report.py", "ai", "--template", "template1")
        self.assertEqual(result.returncode, 0, result.stderr)
        rendered = (self.root / "build/reports/template1/ai-usage.html").read_text()
        self.assertIn('href="report.html#section-5-details"', rendered)

    def test_legacy_ai_without_report_links_does_not_require_report_sections(self):
        """Keep standalone legacy AI logs exportable while the main report is incomplete. Returns: None."""
        log, section = self.linked_ai_fixture()
        log.write_text(log.read_text().split("\n[Budget]", 1)[0])
        section.unlink()
        result = self.run_cli("scripts/docs/report.py", "ai", "--template", "template1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.root / "build/reports/template1/ai-usage.html").is_file())

    def test_ai_report_link_rejects_missing_fragment(self):
        """Reject an invalid report anchor instead of emitting a broken link. Returns: None."""
        log, _ = self.linked_ai_fixture()
        log.write_text(log.read_text().replace(".md#details", ".md#missing-anchor"))
        result = self.run_cli("scripts/docs/report.py", "ai", "--template", "template1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Thiếu anchor", result.stderr)

    def test_ai_report_link_rejects_unlisted_markdown(self):
        """Do not turn an unlisted Markdown file into an invented report anchor. Returns: None."""
        _, section = self.linked_ai_fixture()
        manifest = section.parent.parent / "index.md"
        manifest.write_text("\n".join(line for line in manifest.read_text().splitlines() if "use-case-23.md" not in line))
        result = self.run_cli("scripts/docs/report.py", "ai", "--template", "template1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("use-case-23.md", result.stderr)

    def complete_fixture(self):
        """Tạo hồ sơ fixture đầy đủ để kiểm tra độ mới, không dùng dữ liệu nhóm.

        Returns:
            Thư mục output và SHA cuối của repository tạm.
        """
        first, last = self.seed_repository()
        settings = self.config["templates"]["template0"]
        settings.update({"startRef": first, "endRef": last, "fromRoot": False, "reviewConfirmed": True})
        for index, member in enumerate(self.config["members"]):
            member["gitAuthors"] = ["fixture@example.invalid" if index == 0 else f"fixture{index}@example.invalid"]
            log = self.root / "docs/ai-logs/template0" / member["studentId"] / "AIlog.md"
            log.parent.mkdir(parents=True)
            log.write_text("# Fixture log\n\n### Công cụ\nFixture-only tool\n\n### Prompt\nFixture-only input\n\n")
        folder = self.root / settings["directory"]
        table = "\n| MSSV | Tên | Đóng góp | Chữ ký |\n| --- | --- | --- | --- |\n"
        table += "\n".join(f"| {member['studentId']} | Fixture | Fixture | Fixture |" for member in self.config["members"])
        with (folder / "01-member-assessment.md").open("a") as stream:
            stream.write(table + "\n")
        self.save_config()
        for command in ("build", "ai"):
            result = self.run_cli("scripts/docs/report.py", command)
            self.assertEqual(result.returncode, 0, result.stderr)
        result = self.run_cli("scripts/contributions/history.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.root / "build/reports/template0", last

    def test_changed_copied_asset_fails_readiness(self):
        """Thay output asset phải bị phát hiện dù nguồn không đổi.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        folder = self.root / self.config["templates"]["template0"]["directory"]
        image = folder / "assets/fixture.svg"
        image.parent.mkdir()
        image.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>')
        with (folder / "02-problem-statement.md").open("a") as stream:
            stream.write("\n![Fixture](assets/fixture.svg)\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        copied = output / "assets" / image.relative_to(self.root)
        copied.write_text("tampered fixture")
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("fixture.svg", result.stderr)

    def test_history_must_match_confirmed_configured_scope(self):
        """CLI scope khác mốc đã chốt không được coi sẵn sàng nộp.

        Returns:
            None.
        """
        _, last = self.complete_fixture()
        result = self.run_cli("scripts/contributions/history.py", "--from", last, "--to", last)
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("phạm vi", result.stderr)

    def test_rebuild_does_not_package_stale_assets(self):
        """Không kèm asset cũ không còn được báo cáo sử dụng.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        unused = output / "assets/unused.txt"
        unused.parent.mkdir()
        unused.write_text("fixture private stale file")
        result = self.run_cli("scripts/submission/package.py", "zip")
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(self.root / f"submissions/template0/{self.config['groupId']}.zip") as archive:
            self.assertNotIn("assets/unused.txt", archive.namelist())

    def test_duplicate_headings_keep_cross_section_links_correct(self):
        """Heading trùng ở hai file vẫn có đích link đúng section.

        Returns:
            None.
        """
        folder = self.root / self.config["templates"]["template0"]["directory"]
        for filename in ("02-problem-statement.md", "03-proposed-solution.md"):
            with (folder / filename).open("a") as stream:
                stream.write("\n## Details\n\nFixture details.\n")
        with (folder / "02-problem-statement.md").open("a") as stream:
            stream.write("\n[Target fixture](03-proposed-solution.md#details)\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        content = (self.root / "build/reports/template0/report.html").read_text()
        target = re.search(r'href="#([^"]+)">Target fixture</a>', content).group(1)
        headings = re.findall(r'<h2[^>]*id="([^"]+)"[^>]*>(.*?)</h2>', content, re.S)
        details = [(anchor, self.heading_text(label)) for anchor, label in headings]
        self.assertEqual([label for _, label in details], ["2.1 Details", "3.1 Details"])
        self.assertEqual(target, details[1][0])

    def nested_sections(self):
        """Create nested report sources with a cross-file link and a local image.

        Returns:
            Template directory containing hand-ordered child sections.
        """
        import base64
        folder = self.root / self.config["templates"]["template0"]["directory"]
        child = folder / "03-proposed-solution"
        child.mkdir()
        (child / "01-software.md").write_text("## Software\n\nSoftware fixture.\n")
        (child / "02-features.md").write_text("### Features\n\nFeature fixture.\n\n[Hardware](03-hardware.md)\n\n![Local pixel](../assets/pixel.png)\n")
        (child / "03-hardware.md").write_text("## Hardware\n\nHardware fixture.\n")
        (folder / "assets").mkdir()
        (folder / "assets/pixel.png").write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="))
        manifest = folder / "index.md"
        content = manifest.read_text().replace(
            "3. [proposed-solution](03-proposed-solution.md)",
            "3. [proposed-solution](03-proposed-solution.md)\n"
            "   1. [Software](03-proposed-solution/01-software.md)\n"
            "   2. [Features](03-proposed-solution/02-features.md)\n"
            "   3. [Hardware](03-proposed-solution/03-hardware.md)",
        )
        manifest.write_text(content)
        return folder

    def heading_text(self, markup):
        """Read visible text without tying tests to Pandoc's attribute order.

        Args:
            markup: HTML heading or link markup.
        Returns:
            Normalized visible text.
        """
        return " ".join(html.unescape(re.sub(r"<[^>]+>", "", markup)).split())

    def test_nested_manifest_preserves_order_links_and_assets(self):
        """Catch skipped nested includes, wrong source rebasing and duplicate headings.

        Returns:
            None.
        """
        self.nested_sections()
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        output = self.root / "build/reports/template0"
        markdown = (output / "report.md").read_text()
        self.assertIn("Software fixture.", markdown)
        self.assertLess(markdown.index("Software fixture."), markdown.index("Feature fixture."))
        self.assertLess(markdown.index("Hardware fixture."), markdown.index("# 4 development-plan"))
        rendered = (output / "report.html").read_text()
        target = re.search(r'<a href="#([^"]+)">Hardware</a>', rendered).group(1)
        self.assertRegex(rendered, rf'<h2[^>]*id="{target}"')
        self.assertIn("data:image/png;base64,", rendered)
        self.assertEqual(len(re.findall(r'<h1[^>]*id="section-', rendered)), 5)
        self.assertEqual(len(list((output / "assets").rglob("pixel.png"))), 1)

    def test_children_cannot_be_merged_under_another_primary_section(self):
        """Reject a manifest that silently assigns solution text to development.

        Returns:
            None.
        """
        folder = self.nested_sections()
        path = folder / "index.md"
        content = path.read_text().replace("   1. [Software](03-proposed-solution/01-software.md)\n", "")
        path.write_text(content + "\n6. [Misplaced](03-proposed-solution/01-software.md)\n")
        result = self.run_cli("scripts/docs/report.py", "check")
        self.assertNotEqual(result.returncode, 0)

    def test_duplicate_normalized_manifest_path_is_rejected(self):
        """Catch an alias that would otherwise repeat a source or hide a duplicate.

        Returns:
            None.
        """
        folder = self.root / self.config["templates"]["template0"]["directory"]
        with (folder / "index.md").open("a") as stream:
            stream.write("6. [Duplicate](./05-staffing-and-costs.md)\n")
        result = self.run_cli("scripts/docs/report.py", "check")
        self.assertNotEqual(result.returncode, 0)

    def test_child_cannot_add_a_sixth_primary_heading(self):
        """Keep the official heading structure when a contributor edits a child.

        Returns:
            None.
        """
        folder = self.nested_sections()
        (folder / "03-proposed-solution/01-software.md").write_text("# Incorrect primary\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertNotEqual(result.returncode, 0)

    def test_heading_level_cannot_skip_software_parent(self):
        """Reject a structure that would produce numbering such as 3.0.1.

        Returns:
            None.
        """
        folder = self.nested_sections()
        (folder / "03-proposed-solution/01-software.md").write_text("### Missing parent\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertNotEqual(result.returncode, 0)

    def test_cover_and_numbered_toc_match_content_on_all_templates(self):
        """Catch title-as-section errors and numbering that differs from the TOC.

        Returns:
            None.
        """
        self.nested_sections()
        for key in self.config["templates"]:
            with self.subTest(template=key):
                result = self.run_cli("scripts/docs/report.py", "build", "--template", key)
                self.assertEqual(result.returncode, 0, result.stderr)
                rendered = (self.root / f"build/reports/{key}/report.html").read_text()
                self.assertIn('class="report-cover"', rendered)
                self.assertIn("Nguyễn Đắc Nhất", rendered)
                self.assertIn("24120011", rendered)
                self.assertIn("Pumi", rendered)
                self.assertIn(self.config["templates"][key]["title"], rendered)
                toc = re.search(r'<nav[^>]*id="TOC"[^>]*>(.*?)</nav>', rendered, re.S)
                self.assertIsNotNone(toc)
                links = re.findall(r'<a href="#([^"]+)"[^>]*>(.*?)</a>', toc.group(1), re.S)
                headings = re.findall(r'<h([1-4])[^>]*id="([^"]+)"[^>]*>(.*?)</h[1-4]>', rendered, re.S)
                self.assertEqual([(anchor, self.heading_text(label)) for anchor, label in links],
                                 [(anchor, self.heading_text(label)) for _, anchor, label in headings])
                self.assertEqual(self.heading_text(headings[0][2]), "1 member-assessment")
                self.assertIn("@page", rendered)
                self.assertNotRegex(rendered, r'<(?:script|link)\b[^>]*(?:src|href)="https?://')
                if key == "template0":
                    self.assertEqual([self.heading_text(label) for _, _, label in headings], [
                        "1 member-assessment", "2 problem-statement", "3 proposed-solution",
                        "3.1 Software", "3.1.1 Features", "3.2 Hardware",
                        "4 development-plan", "5 staffing-and-costs",
                    ])

    def test_html_toc_includes_five_epics_with_matching_anchors_and_numbers(self):
        """Catch missing level-four TOC links without shifting later sections.

        Returns:
            None.
        """
        self.epic_sections()
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "html")
        self.assertEqual(result.returncode, 0, result.stderr)
        rendered = (self.root / "build/reports/template0/report.html").read_text()
        toc = re.search(r'<nav[^>]*id="TOC"[^>]*>(.*?)</nav>', rendered, re.S)
        self.assertIsNotNone(toc)
        links = re.findall(r'<a href="#([^"]+)"[^>]*>(.*?)</a>', toc.group(1), re.S)
        headings = re.findall(r'<h([1-4])[^>]*id="([^"]+)"[^>]*>(.*?)</h[1-4]>', rendered, re.S)
        expected = [
            "1 member-assessment", "2 problem-statement", "3 proposed-solution",
            "3.1 Software", "3.1.1 Features",
            "3.1.1.1 Accounts", "3.1.1.2 Wallets", "3.1.1.3 Budgets",
            "3.1.1.4 Recurring", "3.1.1.5 Pumi",
            "3.1.2 Architecture", "3.2 Hardware",
            "4 development-plan", "5 staffing-and-costs",
        ]
        self.assertEqual([self.heading_text(label) for _, _, label in headings], expected)
        self.assertEqual([self.heading_text(label) for _, label in links], expected)
        self.assertEqual([(anchor, self.heading_text(label)) for anchor, label in links],
                         [(anchor, self.heading_text(label)) for _, anchor, label in headings])

    def epic_sections(self):
        """Create five level-four Epics followed by architecture and hardware.

        Returns:
            None; writes only isolated fixture sources.
        """
        folder = self.nested_sections()
        manifest = folder / "index.md"
        entries = ""
        for number, title in enumerate(("Accounts", "Wallets", "Budgets", "Recurring", "Pumi"), 1):
            filename = f"03-proposed-solution/epic-{number}.md"
            (folder / filename).write_text(f"#### {title}\n\nEpic fixture.\n")
            entries += f"         {number}. [{title}]({filename})\n"
        architecture = "03-proposed-solution/architecture.md"
        (folder / architecture).write_text("### Architecture\n\nArchitecture fixture.\n")
        manifest.write_text(manifest.read_text().replace(
            "   2. [Features](03-proposed-solution/02-features.md)\n",
            "      1. [Features](03-proposed-solution/02-features.md)\n"
            + entries + f"      2. [Architecture]({architecture})\n",
        ))

    def test_markdown_and_html_share_numbered_headings_and_toc_on_all_templates(self):
        """Catch unnumbered Markdown, duplicate numbering and broken TOC anchors.

        Returns:
            None.
        """
        from reporting import pandoc
        self.epic_sections()
        for key in self.config["templates"]:
            with self.subTest(template=key):
                result = self.run_cli("scripts/docs/report.py", "build", "--template", key, "--format", "md")
                self.assertEqual(result.returncode, 0, result.stderr)
                output = self.root / f"build/reports/{key}"
                markdown = (output / "report.md").read_text()
                preview = pandoc(ROOT, ["--from=markdown", "--to=html5"], markdown)
                headings = re.findall(r'<h[1-4][^>]*id="([^"]+)"[^>]*>(.*?)</h[1-4]>', preview, re.S)
                toc_part = preview.split('<h1', 1)[0]
                links = re.findall(r'<a href="#([^"]+)"[^>]*>(.*?)</a>', toc_part, re.S)
                expected = [(anchor, self.heading_text(label)) for anchor, label in headings]
                self.assertEqual([(anchor, self.heading_text(label)) for anchor, label in links], expected)
                self.assertEqual(expected[0][1], "1 member-assessment")
                if key == "template0":
                    self.assertIn("3.1.1.5 Pumi", [label for _, label in expected])
                    self.assertIn("3.1.2 Architecture", [label for _, label in expected])
                    self.assertIn("3.2 Hardware", [label for _, label in expected])
                result = self.run_cli("scripts/docs/report.py", "build", "--template", key, "--format", "html")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual((output / "report.md").read_text(), markdown)
                rendered = (output / "report.html").read_text()
                html_headings = re.findall(r'<h[1-4][^>]*id="([^"]+)"[^>]*>(.*?)</h[1-4]>', rendered, re.S)
                self.assertEqual([(anchor, self.heading_text(label)) for anchor, label in html_headings], expected)
                self.assertEqual(rendered.count('id="TOC"'), 1)

    @unittest.skipUnless((ROOT / ".tools/ms-playwright").is_dir() and shutil.which("node") and shutil.which("pdftotext"), "Chromium/Node/Poppler not available")
    def test_standalone_pdf_uses_html_toc_without_auxiliary_reports(self):
        """Catch a separate PDF layout or a dependency on AI/Git artifacts.

        Returns:
            None.
        """
        self.epic_sections()
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "pdf")
        self.assertEqual(result.returncode, 0, result.stderr)
        output = self.root / "build/reports/template0"
        pdf = output / "report.pdf"
        self.assertTrue(pdf.read_bytes().startswith(b"%PDF-"))
        text = subprocess.run(["pdftotext", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
        text = " ".join(text.split())
        labels = ("3.1.1.1 Accounts", "3.1.1.2 Wallets", "3.1.1.3 Budgets", "3.1.1.4 Recurring", "3.1.1.5 Pumi")
        for label in (*labels, "3.1.2 Architecture", "3.2 Hardware"):
            self.assertEqual(text.count(label), 2, label)
        if shutil.which("pdftohtml"):
            from xml.etree import ElementTree
            converted = subprocess.run(["pdftohtml", "-xml", "-i", "-stdout", str(pdf)], capture_output=True, text=True, check=True)
            pages = ElementTree.fromstring(converted.stdout).findall("page")
            targets = {page.attrib["number"]: " ".join(" ".join(page.itertext()).split()) for page in pages}
            found = []
            for page in pages:
                for link in page.findall(".//a"):
                    label = " ".join("".join(link.itertext()).split())
                    if label not in labels:
                        continue
                    destination = link.attrib["href"].rsplit("#", 1)[-1]
                    self.assertNotEqual(destination, page.attrib["number"])
                    self.assertIn(label, targets[destination])
                    found.append(label)
            self.assertEqual(found, list(labels))
        self.assertFalse((output / "ai-usage.html").exists())
        self.assertFalse((output / "commit-history.html").exists())
        state = json.loads((output / "source-snapshot.json").read_text())["report"]
        self.assertIn(pdf.relative_to(self.root).as_posix(), state["artifacts"])
        self.assertEqual(state["details"]["pdfRenderer"], "Chromium A4 from recorded HTML")

    def test_auxiliary_reports_remain_unnumbered(self):
        """Prevent the report's cover/numbering options from leaking into AI/Git output.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        for stem in ("ai-usage", "commit-history"):
            rendered = (output / f"{stem}.html").read_text()
            self.assertNotIn('class="header-section-number"', rendered)
            self.assertNotIn('class="report-cover"', rendered)

    def test_style_changes_invalidate_report_snapshot(self):
        """Require a rebuild after CSS changes instead of packaging stale report HTML.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        state = json.loads((output / "source-snapshot.json").read_text())
        self.assertIn("scripts/docs/templates/report.css", state["report"]["sources"])
        with (self.root / "scripts/docs/templates/report.css").open("a") as stream:
            stream.write("\n/* changed fixture style */\n")
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("report.css", result.stderr)

    def test_official_text_reference_is_packaged_offline(self):
        """Allow the course's text requirement without allowing private text sources.

        Returns:
            None.
        """
        reference = self.root / "references/Requirement.txt"
        reference.parent.mkdir()
        reference.write_text("Course requirement fixture.\n")
        folder = self.root / self.config["templates"]["template0"]["directory"]
        section = folder / "02-problem-statement.md"
        with section.open("a") as stream:
            stream.write("\n[Requirement](../../references/Requirement.txt)\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        output = self.root / "build/reports/template0"
        self.assertEqual((output / "assets/references/Requirement.txt").read_text(), "Course requirement fixture.\n")
        self.assertIn('href="assets/references/Requirement.txt"', (output / "report.html").read_text())
        private = self.root / "private.txt"
        private.write_text("Do not package this.")
        with section.open("a") as stream:
            stream.write("\n[Private](../../private.txt)\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((output / "assets/private.txt").exists())

    def test_replacement_folder_and_zip_have_identical_contents(self):
        """Remove stale files only from the exact group folder being replaced.

        Returns:
            None.
        """
        self.make_artifacts()
        old = self.root / "submissions/template0" / self.config["groupId"]
        old.mkdir(parents=True)
        (old / "stale.txt").write_text("old output")
        neighbor = old.parent / f"{self.config['groupId']} (2)"
        neighbor.mkdir()
        (neighbor / "keep.txt").write_text("unrelated output")
        archive = old.with_suffix(".zip")
        archive.write_bytes(b"previous archive")
        result = self.run_cli("scripts/submission/package.py", "zip", "--draft")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((old / "stale.txt").exists())
        self.assertEqual((neighbor / "keep.txt").read_text(), "unrelated output")
        with zipfile.ZipFile(archive) as zipped:
            files = {p.relative_to(old).as_posix(): p.read_bytes() for p in old.rglob("*") if p.is_file()}
            self.assertEqual(files, {name: zipped.read(name) for name in zipped.namelist()})
            self.assertIn("DRAFT.txt", files)

    def test_submission_publication_error_restores_both_old_outputs(self):
        """A failed ZIP replacement must roll back a newly published directory.

        Returns:
            None.
        """
        from submission.package import create_archive
        self.make_artifacts()
        folder = self.root / "submissions/template0" / self.config["groupId"]
        folder.mkdir(parents=True)
        (folder / "keep.txt").write_text("old folder")
        archive = folder.with_suffix(".zip")
        archive.write_bytes(b"old ZIP")
        original = Path.replace

        def fail_new_zip(path, target):
            """Fail only publication, allowing rollback of the saved old ZIP.

            Args:
                path: Source of the rename.
                target: Destination of the rename.
            Returns:
                Renamed path when this is not the simulated publication failure.
            """
            if path.name == f"{self.config['groupId']}.zip" and path.parent != archive.parent and Path(target) == archive:
                raise OSError("fixture ZIP publish failure")
            return original(path, target)

        with patch.object(Path, "replace", fail_new_zip):
            with self.assertRaises(OSError):
                create_archive(self.root, "template0", True)
        self.assertEqual((folder / "keep.txt").read_text(), "old folder")
        self.assertEqual(archive.read_bytes(), b"old ZIP")
        self.assertFalse((folder / "report.md").exists())

    def test_submission_refuses_symlink_in_old_folder(self):
        """Do not recursively replace a group folder containing a redirected asset.

        Returns:
            None.
        """
        self.make_artifacts()
        folder = self.root / "submissions/template0" / self.config["groupId"]
        folder.mkdir(parents=True)
        outside = self.root / "private.txt"
        outside.write_text("preserve me")
        (folder / "link.txt").symlink_to(outside)
        result = self.run_cli("scripts/submission/package.py", "zip", "--draft")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(outside.read_text(), "preserve me")
        self.assertTrue((folder / "link.txt").is_symlink())

    def test_failed_rollback_retains_the_only_old_copies_for_recovery(self):
        """Keep backups if publication and restoration both fail.

        Returns:
            None.
        """
        from submission.package import create_archive
        self.make_artifacts()
        folder = self.root / "submissions/template0" / self.config["groupId"]
        folder.mkdir(parents=True)
        (folder / "keep.txt").write_text("old directory content")
        archive = folder.with_suffix(".zip")
        archive.write_bytes(b"old archive content")
        original = Path.replace

        def fail_publication_and_restore(path, target):
            """Simulate a ZIP publish failure followed by a directory restore failure.

            Args:
                path: Source being renamed.
                target: Destination being replaced.
            Returns:
                Renamed path outside the two simulated failures.
            """
            if path.name == "previous-folder" or (path.name == f"{self.config['groupId']}.zip" and path.parent != archive.parent):
                raise OSError("fixture rollback failure")
            return original(path, target)

        with patch.object(Path, "replace", fail_publication_and_restore):
            with self.assertRaisesRegex(ValueError, "giữ bản cũ"):
                create_archive(self.root, "template0", True)
        backups = list(folder.parent.glob(f".{self.config['groupId']}-*/previous-folder/keep.txt"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), "old directory content")
        self.assertEqual((backups[0].parent.parent / "previous.zip").read_bytes(), b"old archive content")

    @unittest.skipUnless((ROOT / ".tools/ms-playwright").is_dir() and shutil.which("node"), "Local Chromium/Node not available")
    def test_pdf_export_packages_three_real_pdfs_and_records_freshness(self):
        """Exercise Chromium output and its inclusion in the folder, ZIP and snapshot.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        result = self.run_cli("scripts/submission/package.py", "zip", "--pdf")
        self.assertEqual(result.returncode, 0, result.stderr)
        folder = self.root / "submissions/template0" / self.config["groupId"]
        state = json.loads((output / "source-snapshot.json").read_text())
        with zipfile.ZipFile(folder.with_suffix(".zip")) as zipped:
            for stem in ("report", "ai-usage", "commit-history"):
                pdf = output / f"{stem}.pdf"
                self.assertTrue(pdf.read_bytes().startswith(b"%PDF-"))
                self.assertGreater(pdf.stat().st_size, 1000)
                self.assertEqual(pdf.read_bytes(), zipped.read(f"{stem}.pdf"))
                self.assertEqual(pdf.read_bytes(), (folder / pdf.name).read_bytes())
                self.assertIn(pdf.relative_to(self.root).as_posix(), state[stem]["artifacts"])
                self.assertIn("scripts/docs/print-pdf.mjs", state[stem]["sources"])
                if stem != "report" and shutil.which("pdftotext"):
                    first_page = subprocess.run(["pdftotext", "-f", "1", "-l", "1", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
                    self.assertIn("AI Usage" if stem == "ai-usage" else "Git commit history", first_page)
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertEqual(result.returncode, 0, result.stderr)
        with (output / "report.pdf").open("ab") as stream:
            stream.write(b"tampered fixture")
        result = self.run_cli("scripts/submission/package.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("report.pdf", result.stderr)

    def test_pdf_failure_preserves_submission_and_does_not_register_partial_pdfs(self):
        """A missing browser must fail before touching either old submission output.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        folder = self.root / "submissions/template0" / self.config["groupId"]
        folder.mkdir(parents=True)
        (folder / "keep.txt").write_text("original folder")
        archive = folder.with_suffix(".zip")
        archive.write_bytes(b"original ZIP")
        before = (output / "source-snapshot.json").read_bytes()
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "scripts/submission/package.py"), "zip", "--pdf", "--root", str(self.root)],
            capture_output=True, text=True, timeout=30,
            env={**os.environ, "PLAYWRIGHT_BROWSERS_PATH": str(self.root / "missing-browsers")},
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Chromium", result.stderr)
        self.assertEqual((folder / "keep.txt").read_text(), "original folder")
        self.assertEqual(archive.read_bytes(), b"original ZIP")
        self.assertEqual((output / "source-snapshot.json").read_bytes(), before)
        self.assertFalse(any(output.glob("*.pdf")))

    def test_pdf_refuses_stale_html_even_in_draft_mode(self):
        """Do not print an outdated HTML report into a new draft submission.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        (output / "report.html").write_text("modified after build")
        result = self.run_cli("scripts/submission/package.py", "zip", "--draft", "--pdf")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("report.html", result.stderr)
        self.assertFalse((self.root / f"submissions/template0/{self.config['groupId']}.zip").exists())

    def test_pdf_rejects_reports_built_with_different_configuration_versions(self):
        """Do not combine an old report with newly rebuilt history after a config edit.

        Returns:
            None.
        """
        from pdf_export import export_pdfs
        self.complete_fixture()
        self.config["course"] = "Changed fixture course"
        self.save_config()
        result = self.run_cli("scripts/contributions/history.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        with patch("pdf_export.subprocess.run", side_effect=AssertionError("Browser must not print mixed builds")):
            with self.assertRaisesRegex(ValueError, "project.config.json"):
                export_pdfs(self.root, "template0")

    def test_link_check_skips_submission_outputs_but_checks_submission_readme(self):
        """Generated Markdown has Pandoc IDs, while maintained submission docs still need validation.

        Returns:
            None.
        """
        folder = self.root / "submissions/template0" / self.config["groupId"]
        folder.mkdir(parents=True)
        (folder / "report.md").write_text("# Rendered heading {#section-1-rendered}\n\n[Self](#section-1-rendered)\n")
        result = self.run_cli("scripts/docs/report.py", "check", "--links")
        self.assertEqual(result.returncode, 0, result.stderr)
        (self.root / "submissions/README.md").write_text("[Broken](missing.md)\n")
        result = self.run_cli("scripts/docs/report.py", "check", "--links")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("submissions/README.md", result.stderr)

    @unittest.skipUnless((ROOT / ".tools/ms-playwright").is_dir() and shutil.which("node") and shutil.which("pdfinfo") and shutil.which("pdftotext"), "Chromium/Node/Poppler not available")
    def test_pdf_attachment_references_do_not_embed_absolute_workspace_urls(self):
        """Printed references must remain usable after the submission moves to another machine.

        Returns:
            None.
        """
        output, _ = self.complete_fixture()
        reference = self.root / "references/Requirement.txt"
        reference.parent.mkdir()
        reference.write_text("Requirement fixture")
        folder = self.root / self.config["templates"]["template0"]["directory"]
        with (folder / "02-problem-statement.md").open("a") as stream:
            stream.write("\n[Course requirement](../../references/Requirement.txt)\n")
        result = self.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.run_cli("scripts/submission/package.py", "zip", "--pdf")
        self.assertEqual(result.returncode, 0, result.stderr)
        pdf = output / "report.pdf"
        links = subprocess.run(["pdfinfo", "-url", str(pdf)], capture_output=True, text=True, check=True).stdout
        self.assertNotIn("file://", links)
        text = subprocess.run(["pdftotext", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
        self.assertIn("Course requirement", text)
        self.assertIn("assets/references/Requirement.txt", text)


if __name__ == "__main__":
    unittest.main()
