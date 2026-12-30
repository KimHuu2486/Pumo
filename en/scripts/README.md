[Tiếng Việt](../../scripts/README.md) · **English**

# Project tools

Run from project root with Python 3.12 or higher. Python uses a standard library; Pandoc was found inside `.tools/pandoc/bin/` and then to PATH. HTML is default. PDF stream from Markdown needs a selected engine; PDF printing from HTML using Node, Playwright and Chromium installed. The commands do not install the tool automatically.

- `docs/report.py`: check it out section/link, issue reports and synthesize AI Log.
- `contributions/history.py`: read the real Git history according to the author and the verified scope.
- `submission/package.py`: check ready to submit, replace the directory `1/` and create `1.zip` of each episode; `zip --pdf` print all three PDFs before packing: Template 0 Letter by WeasyPrint 70.0, Template 1–3 A4 with Chromium.
- `pdf_export.py`, `docs/print-pdf.mjs`: check the HTML snapshot, print the PDF with Chromium local not running JavaScript page/no external resources, then record the PDF in the snapshot.
- `check-documentation.mjs`, `check-documentation.py`: check the documentation on the source self-written.
- `tests/`: special fixture for the tool; not a record or proof of the group.

See the operation at [instructions for submission](../docs/guides/submission-guide.md). `--help` description of the parameters of each CLI. Exit code `0` it's a successful operation, `1` is invalid data/tools, `2` it's the wrong CLI. The error-free capacity warning.

`--format md` just get out of Markdown. Markdown uses a separate heading ID to link correctly when multiple sections have the same title. Raw HTML is kept as code, the photo must be local; it doesn't self-load the network resources.

`index.md` identify the order of the entire source file, including the sub-files in the marginal numbering list. Your file is in the same folder as the main section and right after that section; do not scan or include underground. The test still requires the official self-section name/password, blocking duplicate files, symlinks and paths outside the template. Build the main report check the level of heading to avoid losing the heading father or the figure figure figure figure `3.0.1`.

`docs/templates/template0.html` and `template0.css` use it alone when Template 0 is available `presentation: "teacher"`; the other shots hold `report.html` and `report.css`. PDF Template 0 using the environment `.tools/reporting-venv/`, the version locked in `docs/requirements.lock`, font Times New Roman/Arial real and helper `docs/print-weasy.py`. The cover metadata is in the top YAML `report.md`, so, what's the name of the project. Pandoc generates TOC and section numbers from heading, not using CSS counter to number items. HTML embeds CSS and offline reading. Template 0 uses common covers, TOC and numbering for all three sets; AI Usage compiles six column tables of each member, Git History uses a graph on the Letter page. The other waves hold the current AI/Git no numbering.

`source-snapshot.json` binding the artifact to the source, the assets, template/CSS of the main HTML and the commit scope. Not editing the edition itself; after you have repaired the source or mark submitted, rebuild the report before the test is ready. Template 0 is used `historyScope: "all-refs"`, the whole snapshot refs/HEAD and count the commits once; no tools fetch/pull. The mode `range` keep it `startRef` excluded, `endRef` include or `fromRoot: true` for the first time.

`pnpm submission:zip` I've enabled the PDF. After you build enough HTML, add `--draft` to try the missing file. Each time you pack a folder and ZIP in the temporary area, you change the output groupID; there's a rollback if you publish an error. If the rollback is also wrong, keep the backup and the path alert, do not delete the old one. ZIP contains the direct content of the GroupID folder, without adding a folder layer.

Check the link skip the output folders below `submissions/templateN/`, but the README test is maintained in `submissions/`. Run real PDF testing when there's local Node and Chromium in it `.tools/ms-playwright/`; browser-free environment that ignores this integrated test, does not load the browser itself.
