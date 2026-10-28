"""Print trusted, self-contained Template 0 HTML as offline Letter PDFs."""

import argparse
import logging
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

from weasyprint import HTML, __version__
from weasyprint.urls import URLFetcher
from weasyprint.text.fonts import FontConfiguration


class RenderErrors(logging.Handler):
    """Collect renderer errors instead of accepting partially loaded reports."""

    def __init__(self):
        """Create an empty error list. Returns: None."""
        super().__init__(logging.ERROR)
        self.errors = []

    def emit(self, record):
        """Collect record from WeasyPrint logging. Returns: None."""
        self.errors.append(record.getMessage())


def portable_html(content: str) -> str:
    """Remove local attachment links from content for portable PDFs. Returns: HTML."""
    from html import escape
    from html.parser import HTMLParser

    class Attachments(HTMLParser):
        """Keep embedded markup while making file annotations portable."""

        def __init__(self):
            """Initialize source collector. Returns: None."""
            super().__init__(convert_charrefs=False)
            self.parts = []
            self.files = []

        def handle_starttag(self, tag, attrs):
            """Copy tag and attrs, stripping local href. Returns: None."""
            cleaned = []
            for name, value in attrs:
                if tag == "a" and name == "href" and value and not value.startswith("#"):
                    parsed = urlsplit(value)
                    if not parsed.scheme or parsed.scheme == "file":
                        if value.startswith("assets/") and value not in self.files:
                            self.files.append(value)
                        continue
                cleaned.append((name, value))
            self.parts.append("<" + tag + "".join(" " + name + (f'="{escape(value, quote=True)}"' if value is not None else "") for name, value in cleaned) + ">")

        def handle_startendtag(self, tag, attrs):
            """Copy self-closing tag with attrs. Returns: None."""
            self.handle_starttag(tag, attrs)

        def handle_endtag(self, tag):
            """Copy closing tag, appending attachment listing. Returns: None."""
            if tag == "main" and self.files:
                self.parts.append('<section class="attachments"><p>Tài liệu đính kèm (đường dẫn tương đối):</p><ul>' +
                                  "".join("<li>" + escape(file) + "</li>" for file in self.files) + "</ul></section>")
            self.parts.append("</" + tag + ">")

        def handle_data(self, data):
            """Copy literal data. Returns: None."""
            self.parts.append(data)

        def handle_entityref(self, name):
            """Copy entity name without decoding. Returns: None."""
            self.parts.append("&" + name + ";")

        def handle_charref(self, name):
            """Copy numeric entity name. Returns: None."""
            self.parts.append("&#" + name + ";")

        def handle_decl(self, decl):
            """Copy document decl. Returns: None."""
            self.parts.append("<!" + decl + ">")

    parser = Attachments()
    parser.feed(content)
    return "".join(parser.parts)


def main() -> None:
    """Validate inputs and print selected self-contained files. Returns: None."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--stem", action="append", required=True)
    args = parser.parse_args()
    if __version__ != "70.0":
        raise ValueError("PDF Template 0 yêu cầu đúng WeasyPrint 70.0")
    root = args.root.resolve()
    for folder in (args.input, args.output):
        if not folder.resolve().is_relative_to(root / "build/reports") or folder.is_symlink():
            raise ValueError("PDF chỉ được đọc/ghi trong build/reports")
    for family in ("Times New Roman", "Arial"):
        for style in ("Regular", "Bold", "Italic", "Bold Italic"):
            match = subprocess.run(["fc-match", "-f", "%{family}", f"{family}:style={style}"], capture_output=True, text=True, check=True)
            if family not in match.stdout.split(","):
                raise ValueError(f"Thiếu font thật: {family} ({style}); không tự cài hoặc thay font")
    for stem in args.stem:
        if stem not in ("report", "ai-usage", "commit-history"):
            raise ValueError("Tên báo cáo PDF không hợp lệ")
        source = args.input / f"{stem}.html"
        if source.is_symlink() or not source.is_file():
            raise ValueError("HTML phải là file local thật")
        errors = RenderErrors()
        logger = logging.getLogger("weasyprint")
        logger.addHandler(errors)
        try:
            document = HTML(string=portable_html(source.read_text(encoding="utf-8")), base_url=source.as_uri(),
                            url_fetcher=URLFetcher(allowed_protocols={"data"}, fail_on_errors=True)).render(font_config=FontConfiguration())
            if errors.errors:
                raise ValueError("HTML có tài nguyên bị chặn/không đọc được: " + "; ".join(errors.errors))
            # Use only the pinned renderer's page geometry to reject clipped text.
            for page in document.pages:
                for box in page._page_box.descendants():
                    if hasattr(box, "text") and (box.position_x < -1 or box.position_x + box.width > page.width + 1):
                        raise ValueError(f"Nội dung {stem} tràn ngang: {box.text[:60]}")
            document.write_pdf(args.output / f"{stem}.pdf")
        finally:
            logger.removeHandler(errors)


if __name__ == "__main__":
    main()
