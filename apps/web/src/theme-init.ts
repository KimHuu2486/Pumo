/** Purpose: Apply stored theme and reduced-motion preferences early in document head to avoid flash of unstyled content under strict CSP. */

/** Reads UI preferences from localStorage and updates root theme attributes before application mount.
 * @returns No value.
 */
function applyInitialTheme(): void {
  const key = 'pumo.ui.preferences.v1';
  let theme: 'light' | 'warm' | 'dark' | 'system' = 'system';
  let reducedMotion = false;
  let uiMode: 'full' | 'minimal' = 'full';
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        theme?: unknown;
        reducedMotion?: unknown;
        uiMode?: unknown;
      } | null;
      if (
        parsed &&
        (parsed.theme === 'light' ||
          parsed.theme === 'warm' ||
          parsed.theme === 'dark' ||
          parsed.theme === 'system')
      ) {
        theme = parsed.theme;
      }
      reducedMotion = Boolean(parsed && parsed.reducedMotion === true);
      if (parsed && parsed.uiMode === 'minimal') {
        uiMode = 'minimal';
      }
    }
  } catch {
    // Ignore storage access errors in restricted browsing modes.
  }

  const systemDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = theme;
  root.dataset.reducedMotion = reducedMotion ? 'true' : 'false';
  root.dataset.uiMode = uiMode;
  root.style.colorScheme = resolved === 'dark' ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute(
      'content',
      resolved === 'dark'
        ? '#0d1210'
        : resolved === 'warm'
          ? '#f7f4ed'
          : '#f5f6f4',
    );
  }
}

applyInitialTheme();
