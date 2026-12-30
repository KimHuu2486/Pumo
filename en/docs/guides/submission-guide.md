[Tiếng Việt](../../../docs/guides/submission-guide.md) · **English**

# Put the cards away

The original report at `docs/`; output is in `build/reports/templateN/`; the submission department is `submissions/templateN/1/` and `submissions/templateN/1.zip`. GroupID is from `project.config.json`.

## Get the tools ready

Template 0–2 commonly uses offline HTML and WeasyPrint **70.0** to print out PDFs **Letter**, by [the presentation template (archives/course-references branch)](https://github.com/KimHuu2486/Pumo/blob/archive/course-references/references/9-Template0.pdf). The machine needs Pandoc, Fontconfig, Times New Roman and real Arial (Regular, Bold, Italic, Bold Italic)). Font is installed for user account; don't put the font files in the repository. The source font is [Microsoft Core Fonts](https://corefonts.sourceforge.net/), it comes with it [EULA](https://corefonts.sourceforge.net/eula.htm).

The PDF environment is private below `.tools/`, it doesn't install itself when it builds. If necessary, reset after installation permission:

```sh
uv venv --python python3 .tools/reporting-venv
uv pip install --python .tools/reporting-venv/bin/python -r scripts/docs/requirements.lock
```

WeasyPrint needs the system libraries Pango/Fontconfig; see [official instructions](https://doc.courtbouillon.org/weasyprint/v70.0/first_steps.html). No auto-install or upgrade system library. Check the existing font:

```sh
fc-match 'Times New Roman'
fc-match Arial
```

Template 3 publishes A4 PDFs using Node, Playwright and Chromium. `PLAYWRIGHT_BROWSERS_PATH` you can point to the local browser and default to the receiver `.tools/ms-playwright/`.

## Preparing content and Git

Complete the required sections for each submission using the DOCX instructions and keep the source in Markdown. Contributors verify their contribution shares, signatures, author mappings and AI logs. For Templates 0–2, use the [six-column table](../ai-logs/templates/AIlog-template0.template.md) and specify the submission round.

When a setup `historyScope: "all-refs"`, the Exit reads the whole refs and HEAD **it's in the machine**, including local commits not pushed. Trong `project.config.json` currently, the submissions are used `historyScope: "range"` (`template0` turn it on `fromRoot: true` commit to the key; the next steps of computation `startRef` to `endRef`). Each commit is counted once. The author is not in yet `gitAuthors` it's clearly written, not self-assessed MSSV. Commits are not a substitute for quality assessment of contributions. Template 1 and Template 2 use the same member tables and graph formats. The count and graph of each set taken from the commit interval is configured.

Fetch new commits from GitHub before finalizing the report. Fetch updates remote-tracking references and local history while preserving your working branch. Pull or merge only if you want to integrate changes. The exporter never fetches, pulls, commits, pushes or creates branches.

The use cases `historyScope: "range"` still needs it `startRef` excluding and `endRef` include, or `fromRoot: true` for the first time. CLI `--from`, `--to`, `--from-root` select the range mode again; the reporting file does not match if the other mode of export is configured.

## Compile three reports

Running from project root (instead of `template0` using `template1`, `template2` or `template3` in the corresponding submission):

```sh
python3 scripts/docs/report.py check --links
python3 scripts/docs/report.py build --template template0 --format html
python3 scripts/docs/report.py ai --template template0 --format html
python3 scripts/contributions/history.py --template template0 --format html
```

Three sets are named `report`, `ai-usage`, `commit-history`, each set has a Markdown and HTML. Git history displays graphs and statistics of the word file `git log --graph --all --stat`; additional format options only set the output, not filter commit.

The HTML of the template 0–2 use the cover, header/footer, the table and the typeface are the same as the teacher. Index to level 4, unify the anchor number with Markdown. PDF adds lead dots and actual page numbers; no cover or cover header/footer, content beginning page 1. The Git graph uses a horizontal letter. You can open HTML offline; the source attachment is in `assets/`, we need to keep the same folder. HTML viewers need the fonts listed above; PDF embeds the font and is suitable for matching the print.

You can print a PDF without having to build the other two:

```sh
python3 scripts/docs/report.py build --template template0 --format pdf
python3 scripts/docs/report.py ai --template template0 --format pdf
python3 scripts/contributions/history.py --template template0 --format pdf
```

`--format pdf` by default, we rebuilt Markdown and the HTML before we were able to publish PDFs. `--format md` just create a Markdown. Markdown was born with the Pandoc hyphen with the heading ID; the order depends on the viewer. `--pdf-engine ENGINE` keep Pandoc's own option for the engine that was approved, not guaranteed to be the same HTML/WeasyPrint.

## Check and close the ZIP

Read three reports from the draft, check the spreadsheet through the pages, images, directories and group information before official packaging. No need to turn it on `reviewConfirmed`; this configuration field is kept to match the old metadata, not the condition of the `check` or `zip`. Changing the configuration, the content, template/CSS or refs/HEAD we need to re-create the relevant publication; snapshot records the source, asset and refs/SHA to avoid packing the old one.

```sh
python3 scripts/submission/package.py check --template template0
python3 scripts/submission/package.py zip --template template0 --pdf
```

When the content is missing, create **ZIP draft** let's see:

```sh
python3 scripts/submission/package.py zip --template template0 --pdf --draft
```

Or use it `pnpm submission:zip --draft` if pnpm has been; this package script is turned on `--pdf`. ZIP contains three sets directly Markdown/HTML/PDF and asset. No directory `1/` added cages in the ZIP. Let it go `--pdf` if you want to just pack existing formats.

The tool set up the new temporary area and replaced the correct folder `1/` and the ZIP; keep the folders next to it, restore the old file when it's broken. HTML/outdated source or refs/HEAD other snapshots will be rejected when you publish PDFs, including draft. Not directly repaired the innate `submissions/`.

PDF keeps the directory link. The attachments are listed with a relative path to search in the ZIP, avoiding reporting machine dependent paths. HTML still has an open-asset link.

TODO, AI Logs are empty, author not mapped or snapshot invalid makes the file unreadable. `--draft` please note the missing conditions in the `DRAFT.txt`; the team checks the content and the publication itself before submitting.

ZIP on 20,000,000 bytes is only alerted, not self-split or uploaded. Self-managing team limit 20 MB/file, up to 20 files and recovery checks when ZIP is required. No link to the drive; the application calendar and the GVTH confirmation from the academic source.
