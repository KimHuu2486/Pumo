"""Validate AI Log source tables against temporary, independent fixtures."""

import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import ai_logs


HEADER = (
    "| Công cụ, phiên bản, nền tảng | Thời gian truy cập | Prompt | Mục đích sử dụng | "
    "Nội dung AI tạo | Phần sinh viên tự thực hiện, chỉnh sửa và kiểm chứng |\n"
    "| --- | --- | --- | --- | --- | --- |\n"
)
ROW = "| Codex, GPT-6.1 Sol | 14h 21/10/2026 | Prompt tóm tắt: giải thích | Học Git | Giải thích | Tự đối chiếu |\n"


class AILogValidationTest(unittest.TestCase):
    """Exercise readiness checks through the same Pandoc reader as reporting."""

    def setUp(self):
        """Prepare a disposable log fixture; Returns: None."""
        self.module = ai_logs
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.path = self.root / "AIlog.md"
        self.environment = patch.dict(os.environ, {"PATH": str(ROOT / ".tools/pandoc/bin") + os.pathsep + os.environ["PATH"]})
        self.environment.start()
        self.addCleanup(self.environment.stop)

    def errors(self, content):
        """Validate content through a temporary source; Returns: readiness errors."""
        self.path.write_text(content, encoding="utf-8")
        return self.module.table_ai_errors(self.root, self.path)

    def test_complete_table_accepts_escaped_pipes_and_inline_code(self):
        """Keep escaped separators inside cell content; Returns: None."""
        row = ROW.replace("giải thích |", "giải thích `left\\|right` và A\\|B |")
        self.assertEqual(self.errors("# AI Usage Log\n\n" + HEADER + row), [])

    def test_missing_log_is_unready(self):
        """Reject an absent log without raising an I/O error; Returns: None."""
        self.assertTrue(self.module.table_ai_errors(self.root, self.path))

    def test_prose_does_not_replace_required_table(self):
        """Require a table even when prose is nonempty; Returns: None."""
        self.assertTrue(self.errors("# AI Usage Log\n\nNội dung đã ghi bằng đoạn văn.\n"))

    def test_wrong_header_or_seventh_column_is_unready(self):
        """Reject changed headers or a seventh header cell; Returns: None."""
        for header in (
            HEADER.replace("Thời gian truy cập", "Ngày dùng"),
            HEADER.replace("kiểm chứng |", "kiểm chứng | Khác |").replace("| --- |\n", "| --- | --- |\n"),
        ):
            with self.subTest(header=header):
                self.assertTrue(self.errors(header + ROW))

    def test_header_without_interactions_is_unready(self):
        """Require at least one interaction row; Returns: None."""
        self.assertTrue(self.errors(HEADER))

    def test_empty_or_truncated_cells_are_unready(self):
        """Reject fully blank, partial, and truncated rows; Returns: None."""
        for row in ("| | | | | | |\n", ROW.replace("Tự đối chiếu", " "), "| Codex | 14h |\n"):
            with self.subTest(row=row):
                self.assertTrue(self.errors(HEADER + row))

    def test_placeholder_in_any_interaction_is_unready(self):
        """Check placeholders beyond the first interaction; Returns: None."""
        for placeholder in ("TODO", "tbd"):
            with self.subTest(placeholder=placeholder):
                self.assertTrue(self.errors(HEADER + ROW + ROW.replace("Tự đối chiếu", placeholder)))

    def test_second_empty_table_cannot_hide_behind_complete_table(self):
        """Validate every table in the log; Returns: None."""
        self.assertTrue(self.errors(HEADER + ROW + "\n" + HEADER + "| | | | | | |\n"))

    def test_legacy_heading_schema_remains_available(self):
        """Preserve heading-based validation for later templates; Returns: None."""
        self.path.write_text("# AI Usage Log\n\n### Prompt\nNội dung đã ghi.\n\n### Kiểm chứng\nĐối chiếu.\n", encoding="utf-8")
        self.assertEqual(self.module.ai_log_errors(self.root, self.path), [])
        self.path.write_text("### Prompt\n\n### Kiểm chứng\nTODO\n", encoding="utf-8")
        self.assertTrue(self.module.ai_log_errors(self.root, self.path))

    def test_surplus_body_cell_is_rejected_before_pandoc_drops_it(self):
        """Reject an otherwise complete seven-cell interaction; Returns: None."""
        row = ROW.rstrip() + " Additional evidence |\n"
        self.assertTrue(self.errors(HEADER + row))

    def test_source_check_allows_known_empty_six_cell_draft(self):
        """Keep intentional blank draft cells structurally valid; Returns: None."""
        self.assertEqual(self.module.table_source_errors(HEADER + "| | | | | | |\n", "fixture"), [])

    def test_source_check_ignores_fenced_and_indented_examples_and_prose(self):
        """Avoid interpreting unrelated pipe text as AI Log tables; Returns: None."""
        malformed = HEADER + ROW.rstrip() + " Additional evidence |\n"
        for content in (
            "```markdown\n" + malformed + "```\n",
            "~~~~\n" + malformed + "~~~~\n",
            "\n".join("    " + line for line in malformed.splitlines()),
            "Some | prose | with | arbitrary | pipe | count | here.\n",
            HEADER + ROW + "\nSome | prose | with | arbitrary | pipe | count | here.\n",
        ):
            with self.subTest(content=content):
                self.assertEqual(self.module.table_source_errors(content, "fixture"), [])

    def test_source_check_matches_gfm_escaped_pipes_even_inside_code(self):
        """Require pipe escaping in inline code just as Pandoc GFM does; Returns: None."""
        for code in ("`left\\|right`", "left\\\\|right", "``left\\|right``"):
            with self.subTest(code=code):
                self.assertEqual(self.errors(HEADER + ROW.replace("Học Git", code)), [])
        self.assertTrue(self.errors(HEADER + ROW.replace("Học Git", "`left|right`")))

    def test_source_check_supports_table_without_outer_pipes(self):
        """Count cells with optional outer separators; Returns: None."""
        content = "\n".join(line.strip().removeprefix("|").removesuffix("|").strip() for line in (HEADER + ROW).splitlines())
        self.assertEqual(self.module.table_source_errors(content, "fixture"), [])
        self.assertTrue(self.module.table_source_errors(content + " | Additional evidence\n", "fixture"))

    def test_nested_tables_are_rejected_even_when_container_hides_extra_cells(self):
        """Reject blockquoted and list-nested tables before content is lost; Returns: None."""
        malformed = HEADER + ROW.rstrip() + " Additional evidence |\n"
        for content in (
            "\n".join("> " + line for line in malformed.splitlines()),
            "- Interaction\n\n" + "\n".join("    " + line for line in malformed.splitlines()),
        ):
            with self.subTest(content=content):
                self.assertTrue(self.errors(content))
                self.assertTrue(self.module.table_structure_errors(self.root, self.path))

    def test_structure_check_allows_blank_drafts_and_code_examples(self):
        """Keep top-level drafts and code-only pipe examples structurally valid; Returns: None."""
        for content in (HEADER + "| | | | | | |\n", "```markdown\n" + HEADER + ROW + "```\n"):
            with self.subTest(content=content):
                self.path.write_text(content, encoding="utf-8")
                self.assertEqual(self.module.table_structure_errors(self.root, self.path), [])


if __name__ == "__main__":
    unittest.main()
