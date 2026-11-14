"""Protect shared teacher presentation and the Template 1 Git range."""

import json
import re
import shutil
import subprocess
import unittest

import test_reports
from reporting import ast_nodes, markdown_ast
from teacher_layout import decorate_document, decorate_requirements_table


class Template1PresentationTests(unittest.TestCase):
    """Exercise actual report CLIs in an isolated workspace."""

    def setUp(self):
        """Create teacher-layout inputs and two real fixture commits.

        Returns:
            None; registers fixture cleanup and writes isolated test inputs.
        """
        self.fixture = test_reports.ReportToolsTest()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.root = self.fixture.root
        first, last = self.fixture.seed_repository()
        self.first, self.last = first, last
        self.fixture.config['templates']['template1'].update(
            presentation='teacher', pdfRenderer='weasyprint',
            startRef=first, endRef=last,
        )
        self.fixture.config['members'][0]['gitAuthors'] = ['fixture@example.invalid']
        self.fixture.save_config()
        for member in self.fixture.config['members']:
            log = self.root / f"docs/ai-logs/template1/{member['studentId']}/AIlog.md"
            log.parent.mkdir(parents=True)
            log.write_text(
                '# AI Usage Log\n\n'
                '| Công cụ, phiên bản, nền tảng | Thời gian truy cập | Prompt | Mục đích sử dụng | Nội dung AI tạo | Phần sinh viên tự thực hiện, chỉnh sửa và kiểm chứng |\n'
                '| --- | --- | --- | --- | --- | --- |\n'
                '| TODO: chưa khai báo | TODO | TODO | TODO | TODO | TODO |\n'
            )

    def build(self, script, *args):
        """Run a Template 1 CLI and require successful completion.

        Args:
            script: Repository-relative path to the CLI script.
            args: Additional command arguments before template selection.
        Returns:
            Path to the fixture's generated Template 1 report directory.
        """
        result = self.fixture.run_cli(script, *args, '--template', 'template1')
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.root / 'build/reports/template1'

    def test_report_uses_shared_cover_and_template1_title(self):
        """Catch legacy rendering or a cover incorrectly labelled Project Proposal.

        Returns:
            None; asserts the shared presentation, title and source snapshot.
        """
        output = self.build('scripts/docs/report.py', 'build')
        content = (output / 'report.html').read_text()
        self.assertIn('class="cover-banner"', content)
        self.assertIn('Requirements Analysis', content)
        self.assertIn('<div class="cover-banner-text">Requirements Analysis</div>', content)
        self.assertIn('size: Letter', content)
        state = json.loads((output / 'source-snapshot.json').read_text())
        self.assertIn('scripts/docs/templates/template0.css', state['report']['sources'])

    def test_function_table_merges_groups_and_renders_real_bullets_with_widths(self):
        """Prevent inline dash text, equal-width columns and duplicated group cells.

        Returns:
            None; asserts generated table structure and retained inline content.
        """
        source = self.root / 'docs/template1-analysis/03-requirements-overview.md'
        source.write_text(
            '# Tổng quan yêu cầu\n\n## Đặc tả yêu cầu chức năng\n\n'
            '| Nhóm chức năng | Chức năng | Chi tiết |\n'
            '| --- | --- | --- |\n'
            '| Nhóm A | FR-1-01 — Đăng ký | - Chấp nhận **email**. - Dùng OAuth 2.0. |\n'
            '| Nhóm A | FR-1-02 — Đăng nhập | - Giữ nguyên mã A-1. |\n'
            '| Nhóm B | FR-2-01 — Ví | - Số dư không âm. |\n\n'
            '## Đặc tả yêu cầu phi chức năng\n\n'
            '- **NFR-01 — Bảo mật**\n'
            '  - Không lưu mật khẩu dạng văn bản thường.\n'
        )
        output = self.build('scripts/docs/report.py', 'build')
        html = (output / 'report.html').read_text()
        match = re.search(r'<table[^>]*class="[^"]*table-requirements[^>]*>(.*?)</table>', html, re.S)
        self.assertIsNotNone(match, 'Expected one requirements table with scoped formatting')
        table = match.group(1)
        self.assertEqual(' '.join(table.split()).count('Nhóm A'), 1)
        self.assertIn('rowspan="2"', table)
        for width in (18, 24, 58):
            self.assertRegex(table, rf'<col style="width: {width}%"\s*/>')
        self.assertEqual(table.count('<li>'), 4)
        self.assertIn('<li>Chấp nhận <strong>email</strong>.</li>', table)
        self.assertIn('OAuth 2.0.', table)
        self.assertIn('Giữ nguyên mã A-1.', table)
        self.assertIn('class="requirements-nfr"', html)
        markdown = (output / 'report.md').read_text()
        self.assertIn('OAuth 2.0.', markdown)
        self.assertIn('Giữ nguyên mã A-1.', markdown)

    def test_function_table_breaks_between_items_render_clean_bullets(self):
        """Render explicit break separators without empty lines inside list items.

        Returns:
            None; checks two BulletList items and their rendered HTML.
        """
        source = self.root / 'docs/template1-analysis/03-requirements-overview.md'
        markdown = (
            '# Tổng quan yêu cầu\n\n## Đặc tả yêu cầu chức năng\n\n'
            '| Nhóm chức năng | Chức năng | Chi tiết |\n'
            '| --- | --- | --- |\n'
            '| Nhóm A | FR-1-01 | - A. <br> - B. |\n'
        )
        source.write_text(markdown)
        document = markdown_ast(test_reports.ROOT, markdown)
        decorate_document(document, 'report')
        lists = [node for node in ast_nodes(document) if node['t'] == 'BulletList']
        self.assertEqual(len(lists), 1)
        self.assertEqual(lists[0]['c'], [
            [{'t': 'Plain', 'c': [{'t': 'Str', 'c': 'A.'}]}],
            [{'t': 'Plain', 'c': [{'t': 'Str', 'c': 'B.'}]}],
        ])
        output = self.build('scripts/docs/report.py', 'build')
        html = (output / 'report.html').read_text()
        match = re.search(r'<table[^>]*class="[^"]*table-requirements[^>]*>(.*?)</table>', html, re.S)
        self.assertIsNotNone(match, 'Expected a functional requirements table')
        self.assertEqual(re.findall(r'<li>(.*?)</li>', match.group(1), re.S), ['A.', 'B.'])

    def test_function_table_trims_all_item_boundary_breaks(self):
        """Trim repeated spacing and break nodes at both ends of every item.

        Returns:
            None; checks all break spellings, leading nodes and the final item.
        """
        markdown = (
            '| Nhóm chức năng | Chức năng | Chi tiết |\n'
            '| --- | --- | --- |\n'
            '| Nhóm A | FR-1-01 | - A. - B. |\n'
        )
        for marker in ('<br>', '<br/>', '<br />'):
            with self.subTest(marker=marker):
                document = markdown_ast(test_reports.ROOT, markdown)
                table = next(node['c'] for node in ast_nodes(document) if node['t'] == 'Table')
                detail = table[4][0][3][0][1][2][-1]
                boundary = [
                    {'t': 'Space'}, {'t': 'SoftBreak'}, {'t': 'LineBreak'},
                    {'t': 'Code', 'c': [['', [], []], marker]}, {'t': 'Space'},
                ]
                detail[0]['c'] = [
                    {'t': 'Str', 'c': '-'}, *boundary,
                    {'t': 'Str', 'c': 'A.'}, *boundary,
                    {'t': 'Str', 'c': '-'}, *boundary,
                    {'t': 'Str', 'c': 'B.'}, *boundary,
                ]
                decorate_requirements_table(table)
                self.assertEqual(detail, [{'t': 'BulletList', 'c': [
                    [{'t': 'Plain', 'c': [{'t': 'Str', 'c': 'A.'}]}],
                    [{'t': 'Plain', 'c': [{'t': 'Str', 'c': 'B.'}]}],
                ]}])

    def test_ai_and_range_history_use_teacher_layout_without_widening_git_scope(self):
        """Keep draft AI logs renderable and exclude the baseline commit from graph/counts.

        Returns:
            None; checks shared layouts and the exclusive-start history range.
        """
        output = self.build('scripts/docs/report.py', 'ai')
        self.build('scripts/contributions/history.py')
        for stem in ('ai-usage', 'commit-history'):
            content = (output / f'{stem}.html').read_text()
            self.assertIn('class="cover-banner"', content)
            self.assertIn('Times New Roman', content)
        ai = (output / 'ai-usage.html').read_text()
        self.assertIn('table-ai-log', ai)
        self.assertIn('chưa khai báo', ai)
        history = (output / 'commit-history.html').read_text()
        self.assertIn('Phạm vi: kể từ commit cuối cùng được khai báo trong Template 0 đến commit mới nhất.', ' '.join(history.split()))
        self.assertRegex(history, r'<pre[^>]*>\s*<code>git log --graph ')
        self.assertIn('git-full-log', history)
        self.assertIn('test: fixture second', history)
        self.assertNotIn('test: fixture first', history)
        state = json.loads((output / 'source-snapshot.json').read_text())
        self.assertEqual(state['commit-history']['details']['scope'], {
            'startSha': self.first, 'endSha': self.last,
        })

    @unittest.skipUnless(shutil.which('pdfinfo') and (test_reports.ROOT / '.tools/reporting-venv/bin/python').is_file(), 'requires installed PDF tools')
    def test_draft_zip_prints_all_three_documents_with_weasyprint_letter(self):
        """Catch a fallback to Chromium/A4 when packaging Template 1.

        Returns:
            None; checks three real Letter PDFs and their renderer provenance.
        """
        (self.root / 'docs/template1-analysis/03-requirements-overview.md').write_text(
            '# Tổng quan yêu cầu\n\n## Đặc tả yêu cầu chức năng\n\n'
            '| Nhóm chức năng | Chức năng | Chi tiết |\n'
            '| --- | --- | --- |\n'
            '| Tài khoản | Đăng ký | - Kiểm tra email. - Kiểm tra mật khẩu. |\n\n'
            '## Đặc tả yêu cầu phi chức năng\n\n'
            '- **NFR-01 — Bảo mật**\n'
            '  - Không lưu mật khẩu dạng văn bản thường.\n'
        )
        self.build('scripts/docs/report.py', 'build')
        self.build('scripts/docs/report.py', 'ai')
        self.build('scripts/contributions/history.py')
        self.build('scripts/submission/package.py', 'zip', '--pdf', '--draft')
        output = self.root / 'submissions/template1' / self.fixture.config['groupId']
        for stem in ('report', 'ai-usage', 'commit-history'):
            info = subprocess.run(['pdfinfo', str(output / f'{stem}.pdf')], capture_output=True, text=True, check=True).stdout
            self.assertIn('612 x 792 pts (letter)', info)
        state = json.loads((self.root / 'build/reports/template1/source-snapshot.json').read_text())
        self.assertTrue(all(item['details']['pdfRenderer'].startswith('WeasyPrint') for item in state.values()))


    def test_stakeholder_columns_reserve_space_for_descriptions_without_changing_user_stories(self):
        """Catch stakeholder misclassification as a User Story table.

        Returns:
            None; verifies exported widths, STT alignment and User Story isolation.
        """
        (self.root / 'docs/template1-analysis/03-requirements-overview.md').write_text(
            '# Tổng quan yêu cầu\n\n## Danh sách các stakeholder\n\n'
            '| STT | Stakeholder | Mô tả |\n| :-: | --- | --- |\n'
            '| 1 | Người dùng (User) | Người dùng ghi chép thu chi và quản lý ngân sách. |\n\n'
            '## User Stories\n\n'
            '| STT | Nhu cầu (User Story) | Yêu cầu |\n| :-: | --- | --- |\n'
            '| 1 | Là người dùng, tôi muốn ghi khoản chi. | Thêm giao dịch. |\n'
        )
        output = self.build('scripts/docs/report.py', 'build')
        tables = re.findall(r'<table\b[^>]*>[\s\S]*?</table>', (output / 'report.html').read_text())
        stakeholders = next(table for table in tables if '>Stakeholder<' in table)
        self.assertIn('class="table-stakeholders"', stakeholders)
        for width in (7, 28, 65):
            self.assertRegex(stakeholders, rf'<col style="width: {width}%"\s*/>')
        self.assertIn('<td style="text-align: center;">1</td>', stakeholders)
        stories = next(table for table in tables if 'User Story' in table)
        self.assertIn('class="table-functions"', stories)
        for width in (7, 62, 31):
            self.assertRegex(stories, rf'<col style="width: {width}%"\s*/>')

    def test_design_constraints_reserve_space_for_technology_without_changing_user_stories(self):
        """Catch design constraints misclassified as a User Story table.

        Returns:
            None; verifies exported column widths, alignment and table isolation.
        """
        (self.root / 'docs/template1-analysis/02-problem-description.md').write_text(
            '# Mô tả bài toán\n\n## Ràng buộc thiết kế và triển khai\n\n'
            '| STT | Thành phần | Công nghệ và ràng buộc |\n| :-: | --- | --- |\n'
            '| 1 | Frontend | React, TypeScript, Vite và Tailwind CSS. |\n'
            '| 2 | Cơ sở dữ liệu | PostgreSQL, truy cập qua Entity Framework Core. |\n\n'
            '## User Stories\n\n'
            '| STT | Nhu cầu (User Story) | Yêu cầu |\n| :-: | --- | --- |\n'
            '| 1 | Là người dùng, tôi muốn ghi khoản chi. | Thêm giao dịch. |\n'
        )
        output = self.build('scripts/docs/report.py', 'build')
        tables = re.findall(r'<table\b[^>]*>[\s\S]*?</table>', (output / 'report.html').read_text())
        constraints = next(table for table in tables if '>Thành phần<' in table)
        self.assertIn('class="table-design-constraints"', constraints)
        for width in (7, 25, 68):
            self.assertRegex(constraints, rf'<col style="width: {width}%"\s*/>')
        self.assertIn('<td style="text-align: center;">1</td>', constraints)
        self.assertIn('<td style="text-align: left;">Frontend</td>', constraints)
        stories = next(table for table in tables if 'User Story' in table)
        self.assertIn('class="table-functions"', stories)
        for width in (7, 62, 31):
            self.assertRegex(stories, rf'<col style="width: {width}%"\s*/>')

    def test_use_case_columns_are_30_70_without_changing_other_tables(self):
        """Reserve content space only for use-case specification tables.

        Returns:
            None; checks real HTML column widths and generic-table isolation.
        """
        (self.root / 'docs/template1-analysis/04-requirements-specification.md').write_text(
            '# Phân tích yêu cầu\n\n## Đặc tả Use Case\n\n'
            '### Phân tích biến động chi tiêu cùng Pumi\n\n'
            '| Thuộc tính | Nội dung |\n| --- | --- |\n'
            '| Use case ID | U504 |\n'
            '| Tên Use Case | Phân tích biến động chi tiêu cùng Pumi |\n'
            '| Ràng buộc phi chức năng | TODO |\n\n'
            '### Bảng thuộc tính khác\n\n'
            '| Thuộc tính | Nội dung |\n| --- | --- |\n'
            '| Mô tả | Bảng dữ liệu chung |\n\n'
            '### Bảng hai cột khác\n\n'
            '| Mã | Tên |\n| --- | --- |\n| A | B |\n'
        )
        output = self.build('scripts/docs/report.py', 'build')
        content = (output / 'report.html').read_text()
        tables = re.findall(r'<table\b[^>]*>[\s\S]*?</table>', content)
        use_case = next(table for table in tables if 'U504' in table)
        self.assertIn('class="table-use-case"', use_case)
        for width in (30, 70):
            self.assertRegex(use_case, rf'<col style="width: {width}%"\s*/>')
        self.assertEqual(content.count('class="table-use-case"'), 1)
        for table in tables:
            if 'U504' not in table:
                self.assertIn('class="table-data"', table)
                self.assertNotIn('<colgroup>', table)


if __name__ == '__main__':
    unittest.main()
