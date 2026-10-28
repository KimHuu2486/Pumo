"""Verify the teacher layout and Letter PDF without changing the real Git repository."""

import json
from html.parser import HTMLParser
from pathlib import Path
import shutil
import subprocess
import unittest

import test_reports


class Template0PresentationTests(unittest.TestCase):
    """Exercise the approved presentation using the existing isolated fixtures."""

    def setUp(self):
        """Create a teacher-layout fixture. Returns: None."""
        self.fixture = test_reports.ReportToolsTest()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.root = self.fixture.root
        self.fixture.config["templates"]["template0"].update({
            "presentation": "teacher", "pdfRenderer": "weasyprint", "historyScope": "range",
        })
        self.fixture.save_config()

    def test_teacher_layout_preserves_numbering_and_four_level_toc(self):
        """A new cover must not remove or renumber deep content links. Returns: None."""
        self.fixture.nested_sections()
        result = self.fixture.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        content = (self.root / "build/reports/template0/report.html").read_text()
        self.assertIn('class="cover-banner"', content)
        self.assertIn("PUMO – NHÓM 9", content)
        self.assertIn("Times New Roman", content)
        self.assertIn("size: Letter", content)
        self.assertIn('class="sec-number"', content)
        self.assertIn("3.1.1", content)
        self.assertNotIn("MONEY LOVER", content)

    def test_teacher_styles_and_logo_are_snapshot_sources(self):
        """Changing a layout asset must require rebuilding its report. Returns: None."""
        result = self.fixture.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)
        state = json.loads((self.root / "build/reports/template0/source-snapshot.json").read_text())
        sources = state["report"]["sources"]
        self.assertIn("scripts/docs/templates/template0.css", sources)
        self.assertIn("scripts/docs/templates/assets/hcmus-logo.jpeg", sources)

    def test_user_story_html_exposes_column_widths(self):
        """Story tables must emit columns so fixed-layout CSS can size them. Returns: None."""
        source = self.root / "docs/template0-proposal/03-proposed-solution.md"
        source.write_text(
            "# Giải pháp đề xuất\n\n"
            "| STT | Nhu cầu (User Story) | Yêu cầu |\n"
            "| :-: | :--- | :--- |\n"
            "| 1 | Là người dùng, tôi muốn xem lịch để chuẩn bị thanh toán. | Xem lịch |\n"
        )
        result = self.fixture.run_cli("scripts/docs/report.py", "build")
        self.assertEqual(result.returncode, 0, result.stderr)

        class StoryColumns(HTMLParser):
            """Read column sizing from the generated story table."""

            def __init__(self):
                """Initialize story-table tracking and collected widths. Returns: None."""
                super().__init__()
                self.in_story = False
                self.widths = []

            def handle_starttag(self, tag, attrs):
                """Track tag and attrs to collect story-column widths. Returns: None."""
                attributes = dict(attrs)
                if tag == "table":
                    self.in_story = "table-functions" in attributes.get("class", "").split()
                elif tag == "col" and self.in_story:
                    self.widths.append(attributes.get("style"))

            def handle_endtag(self, tag):
                """Stop tracking when tag closes the current table. Returns: None."""
                if tag == "table":
                    self.in_story = False

        parser = StoryColumns()
        parser.feed((self.root / "build/reports/template0/report.html").read_text())
        self.assertEqual(parser.widths, ["width: 7%", "width: 62%", "width: 31%"])

    def test_custom_ai_title_keeps_ownership_and_existing_links(self):
        """Custom source headings must not shift another member's identity. Returns: None."""
        for index, member in enumerate(self.fixture.config["members"]):
            path = self.root / f"docs/ai-logs/template0/{member['studentId']}/AIlog.md"
            path.parent.mkdir(parents=True)
            heading = "Nhật ký riêng" if index == 0 else "AI Usage Log"
            path.write_text(f"# {heading}\n\nUnique content {member['studentId']}.\n")
        first = self.root / "docs/ai-logs/template0/24120011/AIlog.md"
        with first.open("a") as stream:
            stream.write("\n[Đầu nhật ký](#nhật-ký-riêng)\n")
        result = self.fixture.run_cli("scripts/docs/report.py", "ai")
        self.assertEqual(result.returncode, 0, result.stderr)
        content = (self.root / "build/reports/template0/ai-usage.html").read_text()
        self.assertLess(content.index("Nguyễn Đắc Nhất — 24120011", content.index('<main')), content.index("Unique content 24120011"))
        self.assertIn('href="#section-2-nhật-ký-riêng"', content)
        self.assertIn('id="section-2-nhật-ký-riêng"', content)

    def test_ai_export_refuses_surplus_cells_instead_of_dropping_content(self):
        """A malformed log must fail before Pandoc discards extra text. Returns: None."""
        for member in self.fixture.config["members"]:
            path = self.root / f"docs/ai-logs/template0/{member['studentId']}/AIlog.md"
            path.parent.mkdir(parents=True)
            path.write_text("# Log\n\n| A | B | C | D | E | F |\n| --- | --- | --- | --- | --- | --- |\n| 1 | 2 | 3 | 4 | 5 | 6 | KEEP THIS TEXT |\n")
        result = self.fixture.run_cli("scripts/docs/report.py", "ai")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "build/reports/template0/ai-usage.html").exists())

    def test_all_refs_readiness_uses_refs_and_six_column_logs(self):
        """All-ref submissions need current refs rather than artificial start/end refs. Returns: None."""
        self.fixture.seed_repository()
        settings = self.fixture.config["templates"]["template0"]
        settings.update(historyScope="all-refs", reviewConfirmed=True)
        columns = "| Công cụ, phiên bản, nền tảng | Thời gian truy cập | Prompt | Mục đích sử dụng | Nội dung AI tạo | Phần sinh viên tự thực hiện, chỉnh sửa và kiểm chứng |\n"
        for index, member in enumerate(self.fixture.config["members"]):
            member["gitAuthors"] = ["fixture@example.invalid" if index == 0 else f"member{index}@example.invalid"]
            log = self.root / f"docs/ai-logs/template0/{member['studentId']}/AIlog.md"
            log.parent.mkdir(parents=True)
            log.write_text(f"# AI Usage Log\n\n- Thành viên: {member['name']}\n- MSSV: {member['studentId']}\n- Đợt nộp: template0\n\n" + columns + "| --- | --- | --- | --- | --- | --- |\n| Tool | Time | Input | Goal | Output | Verified |\n")
        self.fixture.save_config()
        for command in ("build", "ai"):
            result = self.fixture.run_cli("scripts/docs/report.py", command)
            self.assertEqual(result.returncode, 0, result.stderr)
        result = self.fixture.run_cli("scripts/contributions/history.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        result = self.fixture.run_cli("scripts/submission/package.py", "check")
        self.assertEqual(result.returncode, 0, result.stderr)
        ai = (self.root / "build/reports/template0/ai-usage.html").read_text()
        self.assertIn("Nguyễn Đắc Nhất — 24120011", ai)
        self.assertIn('class="table-ai-log"', ai)
        self.fixture.git_command("update-ref", "refs/remotes/origin/new-member", "HEAD")
        result = self.fixture.run_cli("scripts/submission/package.py", "check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("refs", result.stderr)
        result = self.fixture.run_cli("scripts/submission/package.py", "zip", "--draft")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "submissions/template0/9.zip").exists())

    @unittest.skipUnless((test_reports.ROOT / ".tools/reporting-venv/bin/python").is_file() and shutil.which("pdfinfo"), "Local WeasyPrint/Poppler unavailable")
    def test_pdf_is_letter_and_body_numbering_starts_after_toc(self):
        """Verify actual paper dimensions and page counters in the PDF. Returns: None."""
        result = self.fixture.run_cli("scripts/docs/report.py", "build", "--format", "pdf")
        self.assertEqual(result.returncode, 0, result.stderr)
        pdf = self.root / "build/reports/template0/report.pdf"
        info = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True, check=True).stdout
        self.assertIn("612 x 792", info)
        first = subprocess.run(["pdftotext", "-f", "1", "-l", "1", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
        self.assertIn("PUMO", first)
        self.assertNotIn("HCMUS |", first)
        third = subprocess.run(["pdftotext", "-f", "3", "-l", "3", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
        self.assertIn("HCMUS |", third)
        self.assertTrue(third.rstrip("\n\f ").endswith("1"), third)


if __name__ == "__main__":
    unittest.main()
