/** Purpose: Print selected local report HTML files as offline A4 PDFs. Input: managed source/output directories. Output: PDFs staged for Python to validate and publish. */
import fs from 'node:fs';
import path from 'node:path';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Resolve an existing workspace path without accepting symlinks. @param root Real workspace root. @param value Existing path to check. @returns Checked absolute path. */
function checkedPath(root, value) {
  const candidate = path.resolve(value);
  const relative = path.relative(root, candidate);
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error('Đường dẫn PDF nằm ngoài workspace');
  }
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink())
      throw new Error('Không chấp nhận symlink khi xuất PDF');
  }
  return candidate;
}

/** Wait for local font selection to finish. @returns Promise resolving when fonts are ready. */
async function readyFonts() {
  await globalThis.document.fonts.ready;
}

/** Append trusted local print CSS without waiting for a page-script load callback. @param css Stylesheet text. @returns Nothing. */
function applyPrintStyle(css) {
  const document = globalThis.document;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
}

/** Replace machine-specific attachment annotations with a portable printed file list. @returns Nothing; in-document TOC and external web links stay intact. */
function portableAttachments() {
  const document = globalThis.document;
  const files = new Set();
  for (const anchor of document.querySelectorAll('a[href]')) {
    const target = anchor.getAttribute('href');
    if (!target || target.startsWith('#')) continue;
    const url = new globalThis.URL(target, globalThis.location.href);
    if (url.protocol !== 'file:') continue;
    anchor.removeAttribute('href');
    if (target.startsWith('assets/'))
      files.add(decodeURIComponent(target.split('#')[0]));
  }
  if (!files.size) return;
  const section = document.createElement('section');
  section.style.fontSize = '8pt';
  section.style.marginTop = '8mm';
  const label = document.createElement('p');
  label.textContent = 'Tài liệu đính kèm (đường dẫn tương đối):';
  section.append(label);
  const list = document.createElement('ul');
  for (const file of files) {
    const item = document.createElement('li');
    item.textContent = file;
    list.append(item);
  }
  section.append(list);
  document.body.append(section);
}

/** Check loaded images and horizontal overflow in the printed document. @returns Whether the printable content fits and all images loaded. */
function validLayout() {
  const document = globalThis.document;
  for (const image of document.images) {
    if (!image.complete || !image.naturalWidth) return false;
  }
  return document.documentElement.scrollWidth <= globalThis.innerWidth + 1;
}

/** Render local report HTML with installed Playwright/Chromium, never installing tools. @returns Promise resolving after selected PDFs are staged. */
async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      input: { type: 'string' },
      output: { type: 'string' },
      stem: { type: 'string', multiple: true },
    },
  });
  if (!values.root || !values.input || !values.output)
    throw new Error('Cần --root, --input và --output cho PDF');
  const root = fs.realpathSync(values.root);
  const input = checkedPath(root, values.input);
  const output = checkedPath(root, values.output);
  for (const directory of [input, output]) {
    if (
      !path
        .relative(root, directory)
        .startsWith(`build${path.sep}reports${path.sep}`)
    ) {
      throw new Error('PDF chỉ được đọc/ghi trong build/reports');
    }
    if (!fs.statSync(directory).isDirectory())
      throw new Error('Đường dẫn PDF phải là thư mục');
  }
  const supported = ['report', 'ai-usage', 'commit-history'];
  const stems = values.stem ?? supported;
  const selected = new Set();
  for (const stem of stems) {
    if (!supported.includes(stem) || selected.has(stem))
      throw new Error(
        'Chỉ xuất PDF cho report, ai-usage hoặc commit-history, không lặp tên',
      );
    selected.add(stem);
  }
  const allowed = new Set();
  for (const stem of stems)
    allowed.add(checkedPath(root, path.join(input, `${stem}.html`)));
  const css = fs.readFileSync(
    checkedPath(root, path.join(root, 'scripts/docs/templates/report.css')),
    'utf8',
  );
  const portable = path.join(root, '.tools/ms-playwright');
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(portable))
    process.env.PLAYWRIGHT_BROWSERS_PATH = portable;
  const { chromium } = await import('@playwright/test');
  if (!fs.existsSync(chromium.executablePath()))
    throw new Error('Thiếu Chromium đã cài; không tự tải browser');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 1000 },
    });
    let blocked = false;
    /** Allow only selected local HTML documents; embedded assets need no network. @param route Intercepted browser request. @returns Promise resolving when the request is allowed or aborted. */
    async function localOnly(route) {
      const url = new URL(route.request().url());
      if (url.protocol === 'file:' && allowed.has(fileURLToPath(url)))
        return route.continue();
      blocked = true;
      return route.abort();
    }
    await context.route('**/*', localOnly);
    for (const stem of stems) {
      const page = await context.newPage();
      await page.goto(pathToFileURL(path.join(input, `${stem}.html`)).href, {
        waitUntil: 'load',
        timeout: 30000,
      });
      await page.emulateMedia({ media: 'print' });
      await page.evaluate(
        applyPrintStyle,
        `${css}\ntable { display: table; table-layout: fixed; overflow: visible; } th, td { overflow-wrap: anywhere; }\n${stem === 'report' ? '' : 'h1 { break-before: auto; margin-top: 1.2em; } #title-block-header { display: none; }'}`,
      );
      await page.evaluate(readyFonts);
      await page.evaluate(portableAttachments);
      if (blocked || !(await page.evaluate(validLayout)))
        throw new Error(
          `${stem}.html có tài nguyên ngoài, ảnh lỗi hoặc tràn ngang`,
        );
      await page.pdf({
        path: path.join(output, `${stem}.pdf`),
        format: 'A4',
        preferCSSPageSize: true,
        printBackground: true,
        displayHeaderFooter: false,
        tagged: true,
        outline: true,
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`Đã in ${stems.length} PDF A4 bằng Chromium local.`);
}

try {
  await main();
} catch (error) {
  console.error(`PDF Chromium: ${error.message}`);
  process.exitCode = 1;
}
