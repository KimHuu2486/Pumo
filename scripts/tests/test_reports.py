"""Kiểm thử hành vi công cụ báo cáo bằng dữ liệu tạm, không dùng hồ sơ nhóm."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile


ROOT = Path(__file__).resolve().parents[2]


class ReportToolsTest(unittest.TestCase):
    """Kiểm tra CLI, output an toàn và cảnh báo nộp bài trên fixture riêng."""

    def setUp(self):
        """Tạo workspace thử nghiệm; input: none; Returns: None."""
        (ROOT / "build" / "tests").mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / "build" / "tests")
        self.root = Path(self.temp.name)
        self.config = json.loads((ROOT / "project.config.json").read_text())
        sections = {
            "template0": ["member-assessment", "problem-statement", "proposed-solution", "development-plan", "staffing-and-costs"],
            "template1": ["member-assessment", "problem-description", "requirements-overview", "requirements-specification", "prototype"],
            "template2": ["member-assessment", "conceptual-model", "architecture-design", "data-design", "ui-ux-design"],
            "template3": ["member-assessment", "test-plan", "test-case-list", "test-case-specifications"],
        }
        for key, names in sections.items():
            folder = self.root / self.config["templates"][key]["directory"]
            folder.mkdir(parents=True)
            links = []
            for number, name in enumerate(names, 1):
                filename = f"{number:02}-{name}.md"
                (folder / filename).write_text(f"# {number}. {name}\n\nNội dung thử nghiệm riêng.\n")
                links.append(f"{number}. [{name}]({filename})")
            (folder / "index.md").write_text("# Sections\n\n" + "\n".join(links) + "\n")
        self.save_config()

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
            env={**os.environ, "PATH": str(ROOT / ".tools/pandoc/bin") + os.pathsep + os.environ["PATH"]},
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
        archive = self.root / "submissions/template0/9.zip"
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
        self.assertIn("(#section-3-3-proposed-solution)", (output / "report.md").read_text())
        asset_copy = output / "assets" / asset.relative_to(self.root)
        self.assertEqual(asset_copy.read_bytes(), asset.read_bytes())

    def test_missing_pdf_engine_is_explained(self):
        """Thiếu PDF engine không tạo thành công giả.

        Returns:
            None.
        """
        result = self.run_cli("scripts/docs/report.py", "build", "--template", "template0", "--format", "pdf")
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

    def test_blank_logs_and_unverified_review_fail_readiness(self):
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
        self.assertIn("reviewConfirmed", result.stderr)

    def complete_fixture(self):
        """Tạo hồ sơ fixture đầy đủ để kiểm tra độ mới, không dùng dữ liệu nhóm.

        Returns:
            Thư mục output và SHA cuối của repository tạm.
        """
        first, last = self.seed_repository()
        settings = self.config["templates"]["template0"]
        settings.update({"startRef": first, "endRef": last, "reviewConfirmed": True})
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
        with zipfile.ZipFile(self.root / "submissions/template0/9.zip") as archive:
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
        details = re.findall(r'<h2 id="([^"]+)">Details</h2>', content)
        self.assertEqual(len(details), 2)
        self.assertEqual(target, details[1])


if __name__ == "__main__":
    unittest.main()
