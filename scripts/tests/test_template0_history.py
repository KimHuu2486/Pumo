"""All-ref Git evidence uses isolated repositories and real rendering."""

from contextlib import redirect_stdout
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from contributions import history


class TableRows(HTMLParser):
    """Read visible table cells without depending on Markdown table style."""

    def __init__(self, content):
        """Parse content into rows. Args: content: rendered HTML. Returns: None."""
        super().__init__()
        self.rows = []
        self.cell = None
        self.feed(content)

    def handle_starttag(self, tag, attrs):
        """Begin a tag with attrs. Args: tag: HTML name; attrs: attributes. Returns: None."""
        if tag == "tr":
            self.rows.append([])
        elif tag in ("td", "th"):
            self.cell = []

    def handle_data(self, data):
        """Collect data inside a cell. Args: data: visible text. Returns: None."""
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        """Finish tag cells. Args: tag: closing HTML name. Returns: None."""
        if tag in ("td", "th") and self.cell is not None:
            self.rows[-1].append("".join(self.cell).strip())
            self.cell = None


class Template0HistoryTest(unittest.TestCase):
    """Protect graph scope, author evidence, escaping and stale-ref detection."""

    def setUp(self):
        """Prepare isolated Git refs and rendering sources. Returns: None."""
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.config = json.loads((ROOT / "project.config.json").read_text())
        self.config["members"] = [
            {"studentId": "001", "name": "Known Member", "github": "known-user", "gitAuthors": ["known@example.invalid"]},
            {"studentId": "002", "name": "No Commits", "github": "other-user", "gitAuthors": []},
        ]
        self.config["templates"]["template0"]["historyScope"] = "all-refs"
        self.save_config()
        shutil.copytree(ROOT / "scripts/docs/templates", self.root / "scripts/docs/templates")
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, {"PATH": str(ROOT / ".tools/pandoc/bin") + os.pathsep + os.environ["PATH"]}).start()
        self.git("init", "--quiet", "--initial-branch=main")
        self.git("config", "user.name", "Known Author")
        self.git("config", "user.email", "known@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        self.first = self.commit("shared root")
        self.git("branch", "side")
        self.head = self.commit("main tip")
        self.git("checkout", "--quiet", "side")
        self.side = self.commit("side only", "Unknown Author <unknown@example.invalid>")
        self.git("tag", "side-tag")
        self.git("update-ref", "refs/remotes/origin/side", self.side)
        self.git("checkout", "--quiet", "main")

    def save_config(self):
        """Write this fixture's configuration. Returns: None."""
        (self.root / "project.config.json").write_text(json.dumps(self.config))

    def git(self, *args):
        """Run args only in the temporary repository. Returns: Git output."""
        return subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, message, author=None):
        """Commit message with optional author in the fixture. Returns: Full SHA."""
        path = self.root / "sample.txt"
        path.write_text(message)
        self.git("add", "sample.txt")
        args = ["commit", "--quiet", "-m", message]
        if author:
            args += ["--author", author]
        self.git(*args)
        return self.git("rev-parse", "HEAD")

    def build(self, **kwargs):
        """Build history using kwargs in the fixture. Returns: Rendered Markdown."""
        with redirect_stdout(io.StringIO()):
            history.build_history(self.root, kwargs.pop("key", "template0"), kwargs.pop("start", None), kwargs.pop("end", None), kwargs.pop("from_root", False), kwargs.pop("format_name", "md"), None, **kwargs)
        return (self.root / "build/reports/template0/commit-history.md").read_text()

    def test_configured_all_refs_counts_unique_commits_and_retains_unknown_authors(self):
        """Keep off-HEAD author evidence and real deduplicated counts. Returns: None."""
        content = self.build(format_name="html")
        self.assertRegex(content, r"(?m)^# 1 Bảng đánh giá thành viên")
        self.assertRegex(content, r"(?m)^# 2 Lịch sử commit")
        rendered = (self.root / "build/reports/template0/commit-history.html").read_text()
        rows = TableRows(rendered).rows
        self.assertIn(["001", "Known Member", "known-user", "2", "100%", ""], rows)
        self.assertIn(["002", "No Commits", "other-user", "0", "100%", ""], rows)
        self.assertIn(["Unknown Author", "unknown@example.invalid", "1"], rows)
        self.assertIn("Chưa ánh xạ", content)
        self.assertIn("unknown@example.invalid", content)
        self.assertIn("side only", content)
        self.assertEqual(content.count("shared root"), 1)
        self.assertIn(self.side, content)
        self.assertIn("Lệnh thực hiện: `git log --graph --all --stat`", content)
        snapshot = json.loads((self.root / "build/reports/template0/source-snapshot.json").read_text())
        scope = snapshot["commit-history"]["details"]["scope"]
        self.assertEqual(scope["mode"], "all-refs")
        self.assertEqual(scope["headSha"], self.head)
        self.assertEqual(scope["refs"]["refs/remotes/origin/side"], self.side)

    def test_graph_subject_cannot_inject_html_or_break_fence(self):
        """Treat malicious commit subjects as code, without ANSI. Returns: None."""
        malicious = "fence ```` <script>alert(1)</script> ![x](javascript:alert(1)) \x1b[31m RED"
        self.commit(malicious)
        content = self.build(format_name="html")
        rendered = (self.root / "build/reports/template0/commit-history.html").read_text()
        self.assertNotIn("<script>alert(1)</script>", rendered)
        self.assertNotIn('<img src="javascript:', rendered)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", rendered)
        self.assertNotIn("\x1b", content)
        self.assertIn("````", content)
        self.assertIn("sample.txt", rendered)

    def test_snapshot_includes_detached_head_and_sorted_full_ref_values(self):
        """Keep full refs and detached HEAD in scope evidence. Returns: None."""
        self.git("checkout", "--quiet", "--detach", self.first)
        detached = self.commit("detached only")
        snapshot = history.git_scope_snapshot(self.root)
        self.assertEqual(snapshot["mode"], "all-refs")
        self.assertEqual(snapshot["headSha"], detached)
        self.assertEqual(list(snapshot["refs"]), sorted(snapshot["refs"]))
        self.assertEqual(snapshot["refs"], {
            "refs/heads/main": self.head,
            "refs/heads/side": self.side,
            "refs/remotes/origin/side": self.side,
            "refs/tags/side-tag": self.side,
        })
        self.assertIn("detached only", self.build())

    def test_ref_change_during_render_rejects_snapshot(self):
        """Reject a stale ref scope rather than recording it. Returns: None."""
        original_render = history.render
        def move_ref(*args, **kwargs):
            """Render args and kwargs then move one fixture ref. Returns: Artifact paths."""
            result = original_render(*args, **kwargs)
            self.git("update-ref", "refs/heads/side", self.first)
            return result
        with patch.object(history, "render", side_effect=move_ref):
            with self.assertRaisesRegex(ValueError, r"(?i)(ref|git).*(thay đổi|changed)"):
                self.build()
        self.assertFalse((self.root / "build/reports/template0/source-snapshot.json").exists())

    def test_explicit_range_options_override_configured_all_refs(self):
        """Preserve explicit range semantics despite all-refs config. Returns: None."""
        content = self.build(start=self.first, end=self.head)
        self.assertIn("# Pumo — Git commit history", content)
        self.assertIn("main tip", content)
        self.assertNotIn("side only", content)
        self.assertNotIn("shared root", content)
        self.assertNotIn("Bảng đánh giá thành viên", content)

    def test_scope_range_and_legacy_template_preserve_required_range_validation(self):
        """Require configured or explicit bounds for range mode. Returns: None."""
        with self.assertRaises(ValueError):
            self.build(scope="range")
        with self.assertRaises(ValueError):
            self.build(key="template1")

    def test_pdf_without_engine_records_html_before_checking_export_tools(self):
        """Route PDF through recorded HTML and validate export prerequisites. Returns: None."""
        with self.assertRaisesRegex(ValueError, "Thiếu nguồn xuất PDF"):
            self.build(format_name="pdf")
        output = self.root / "build/reports/template0"
        self.assertTrue((output / "commit-history.html").is_file())
        entry = json.loads((output / "source-snapshot.json").read_text())["commit-history"]
        self.assertIn("build/reports/template0/commit-history.html", entry["artifacts"])
        self.assertIn("scripts/docs/templates/template0.css", entry["sources"])


if __name__ == "__main__":
    unittest.main()
