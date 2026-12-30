/** Purpose: Persist, resolve and synchronize device-local theme and reduced-motion preferences across the web app. */
import { useSyncExternalStore } from 'react';

export type ThemePreference = 'system' | 'light' | 'warm' | 'dark';
export type ResolvedTheme = 'light' | 'warm' | 'dark';
export type UiMode = 'full' | 'minimal';
export type PumiLauncherSide = 'left' | 'right';

export interface PumiLauncherPreference {
  visible: boolean;
  side: PumiLauncherSide;
  y: number;
}

export interface UiPreferences {
  theme: ThemePreference;
  reducedMotion: boolean;
  uiMode: UiMode;
  pumiLauncher: PumiLauncherPreference;
}

export interface UiPreferencesSnapshot extends UiPreferences {
  resolvedTheme: ResolvedTheme;
  systemReducedMotion: boolean;
  effectiveReducedMotion: boolean;
}

export const UI_PREFERENCES_STORAGE_KEY = 'pumo.ui.preferences.v1';
export const LIGHT_THEME_COLOR = '#f5f6f4';
export const WARM_THEME_COLOR = '#f7f4ed';
export const DARK_THEME_COLOR = '#0d1210';

export const DEFAULT_PUMI_LAUNCHER: PumiLauncherPreference = {
  visible: true,
  side: 'right',
  y: 1,
};

const DEFAULT_PREFERENCES: UiPreferences = {
  theme: 'system',
  reducedMotion: false,
  uiMode: 'full',
  pumiLauncher: { ...DEFAULT_PUMI_LAUNCHER },
};

const listeners = new Set<() => void>();
let initialized = false;
let currentPreferences: UiPreferences = DEFAULT_PREFERENCES;
let cachedSnapshot: UiPreferencesSnapshot | null = null;
let colorSchemeQuery: MediaQueryList | null = null;
let reducedMotionQuery: MediaQueryList | null = null;

/** Checks whether a candidate value is a supported theme preference.
 * @param value Candidate value read from storage.
 * @returns Whether the value is a valid theme preference.
 */
function isThemePreference(value: unknown): value is ThemePreference {
  return (
    value === 'system' ||
    value === 'light' ||
    value === 'warm' ||
    value === 'dark'
  );
}

/** Checks whether a candidate value is a supported UI mode.
 * @param value Candidate value read from storage.
 * @returns Whether the value is a valid UI mode.
 */
function isUiMode(value: unknown): value is UiMode {
  return value === 'full' || value === 'minimal';
}

/** Reads whether the operating system currently prefers a dark color scheme.
 * @returns True when the OS prefers dark colors.
 */
export function getSystemPrefersDark(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Reads whether the operating system currently requests reduced motion.
 * @returns True when the OS requests reduced motion.
 */
export function getSystemPrefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Resolves a theme preference against the current system dark-mode flag.
 * @param preference Selected theme preference.
 * @param systemDark Whether the operating system prefers dark colors.
 * @returns Concrete palette.
 */
export function resolveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  if (preference !== 'system') return preference;
  return systemDark ? 'dark' : 'light';
}

/** Normalizes a partial or untrusted launcher preference payload into clamped safe values.
 * @param raw Candidate launcher field from storage or patch.
 * @returns Sanitized PumiLauncherPreference.
 */
function normalizeLauncher(raw: unknown): PumiLauncherPreference {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PUMI_LAUNCHER };
  }
  const obj = raw as Record<string, unknown>;
  const visible = typeof obj.visible === 'boolean' ? obj.visible : true;
  const side: PumiLauncherSide =
    obj.side === 'left' || obj.side === 'right' ? obj.side : 'right';
  const y =
    typeof obj.y === 'number' && Number.isFinite(obj.y)
      ? Math.max(0, Math.min(1, obj.y))
      : 1;
  return { visible, side, y };
}

/** Parses stored UI preferences safely without throwing on malformed payloads.
 * @param raw Serialized localStorage string.
 * @returns Validated UI preferences with safe defaults.
 */
export function parseUiPreferences(raw: string | null): UiPreferences {
  if (!raw) {
    return {
      ...DEFAULT_PREFERENCES,
      pumiLauncher: { ...DEFAULT_PUMI_LAUNCHER },
    };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return {
        ...DEFAULT_PREFERENCES,
        pumiLauncher: { ...DEFAULT_PUMI_LAUNCHER },
      };
    }
    const candidate = parsed as Record<string, unknown>;
    return {
      theme: isThemePreference(candidate.theme) ? candidate.theme : 'system',
      reducedMotion: candidate.reducedMotion === true,
      uiMode: isUiMode(candidate.uiMode) ? candidate.uiMode : 'full',
      pumiLauncher: normalizeLauncher(candidate.pumiLauncher),
    };
  } catch {
    return {
      ...DEFAULT_PREFERENCES,
      pumiLauncher: { ...DEFAULT_PUMI_LAUNCHER },
    };
  }
}

/** Reads UI preferences from device storage.
 * @returns Stored or default UI preferences.
 */
export function readUiPreferences(): UiPreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_PREFERENCES };
  }
  try {
    return parseUiPreferences(
      window.localStorage.getItem(UI_PREFERENCES_STORAGE_KEY),
    );
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/** Writes UI preferences to device storage safely.
 * @param preferences Preferences to persist locally.
 * @returns No value.
 */
function persistUiPreferences(preferences: UiPreferences): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(
      UI_PREFERENCES_STORAGE_KEY,
      JSON.stringify(preferences),
    );
  } catch {
    // Ignore storage quota or private-mode access errors.
  }
}

/** Builds a memoized snapshot for React subscribers when state or media queries change.
 * @returns Current synchronized UI preferences snapshot.
 */
function computeSnapshot(): UiPreferencesSnapshot {
  const resolvedTheme = resolveTheme(
    currentPreferences.theme,
    getSystemPrefersDark(),
  );
  const systemReducedMotion = getSystemPrefersReducedMotion();
  const effectiveReducedMotion =
    currentPreferences.reducedMotion || systemReducedMotion;
  if (
    cachedSnapshot &&
    cachedSnapshot.theme === currentPreferences.theme &&
    cachedSnapshot.reducedMotion === currentPreferences.reducedMotion &&
    cachedSnapshot.uiMode === currentPreferences.uiMode &&
    cachedSnapshot.pumiLauncher.visible ===
      currentPreferences.pumiLauncher.visible &&
    cachedSnapshot.pumiLauncher.side === currentPreferences.pumiLauncher.side &&
    cachedSnapshot.pumiLauncher.y === currentPreferences.pumiLauncher.y &&
    cachedSnapshot.resolvedTheme === resolvedTheme &&
    cachedSnapshot.systemReducedMotion === systemReducedMotion &&
    cachedSnapshot.effectiveReducedMotion === effectiveReducedMotion
  ) {
    return cachedSnapshot;
  }
  cachedSnapshot = {
    theme: currentPreferences.theme,
    reducedMotion: currentPreferences.reducedMotion,
    uiMode: currentPreferences.uiMode,
    pumiLauncher: { ...currentPreferences.pumiLauncher },
    resolvedTheme,
    systemReducedMotion,
    effectiveReducedMotion,
  };
  return cachedSnapshot;
}

/** Applies the resolved theme and motion attributes to the document root and theme-color meta tag.
 * @param preferences Preferences to apply to the document.
 * @returns Applied resolved theme.
 */
export function applyUiPreferences(preferences: UiPreferences): ResolvedTheme {
  const resolvedTheme = resolveTheme(preferences.theme, getSystemPrefersDark());
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.themePreference = preferences.theme;
    root.dataset.reducedMotion = preferences.reducedMotion ? 'true' : 'false';
    root.dataset.uiMode = preferences.uiMode;
    root.style.colorScheme = resolvedTheme === 'dark' ? 'dark' : 'light';

    const themeColorMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (themeColorMeta) {
      themeColorMeta.setAttribute(
        'content',
        resolvedTheme === 'dark'
          ? DARK_THEME_COLOR
          : resolvedTheme === 'warm'
            ? WARM_THEME_COLOR
            : LIGHT_THEME_COLOR,
      );
    }
  }
  return resolvedTheme;
}

/** Broadcasts preference or system-media updates to all subscribed components.
 * @returns No value.
 */
function notifyListeners(): void {
  cachedSnapshot = null;
  for (const listener of listeners) {
    listener();
  }
}

/** Re-applies preferences when operating system color-scheme or reduced-motion media queries change.
 * @returns No value.
 */
function handleMediaChange(): void {
  applyUiPreferences(currentPreferences);
  notifyListeners();
}

/** Re-synchronizes preferences when another browser tab writes to localStorage.
 * @param event Storage mutation event from another tab.
 * @returns No value.
 */
function handleStorageChange(event: StorageEvent): void {
  if (event.key !== null && event.key !== UI_PREFERENCES_STORAGE_KEY) {
    return;
  }
  currentPreferences = readUiPreferences();
  applyUiPreferences(currentPreferences);
  notifyListeners();
}

/** Attaches media query listeners cleanly across modern and legacy MediaQueryList implementations.
 * @param mediaQuery Media query list to observe.
 * @param listener Callback invoked when the media query match changes.
 * @returns No value.
 */
function observeMediaQuery(
  mediaQuery: MediaQueryList,
  listener: () => void,
): void {
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', listener);
  } else if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(listener);
  }
}

/** Detaches media query listeners cleanly during teardown or test resets.
 * @param mediaQuery Media query list to stop observing.
 * @param listener Registered callback to remove.
 * @returns No value.
 */
function unobserveMediaQuery(
  mediaQuery: MediaQueryList,
  listener: () => void,
): void {
  if (typeof mediaQuery.removeEventListener === 'function') {
    mediaQuery.removeEventListener('change', listener);
  } else if (typeof mediaQuery.removeListener === 'function') {
    mediaQuery.removeListener(listener);
  }
}

/** Initializes device UI preferences and attaches live OS media and storage listeners once.
 * @returns Initialized UI preferences snapshot.
 */
export function initializeUiPreferences(): UiPreferencesSnapshot {
  currentPreferences = readUiPreferences();
  applyUiPreferences(currentPreferences);
  if (!initialized && typeof window !== 'undefined') {
    initialized = true;
    if (typeof window.matchMedia === 'function') {
      colorSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
      reducedMotionQuery = window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      );
      observeMediaQuery(colorSchemeQuery, handleMediaChange);
      observeMediaQuery(reducedMotionQuery, handleMediaChange);
    }
    window.addEventListener('storage', handleStorageChange);
  }
  return computeSnapshot();
}

/** Updates the stored theme preference, applies it immediately and notifies subscribers.
 * @param theme Next theme preference.
 * @returns No value.
 */
export function setThemePreference(theme: ThemePreference): void {
  currentPreferences = { ...currentPreferences, theme };
  persistUiPreferences(currentPreferences);
  applyUiPreferences(currentPreferences);
  notifyListeners();
}

/** Updates the stored reduced-motion preference, applies it immediately and notifies subscribers.
 * @param reducedMotion Whether in-app reduced motion should be forced on.
 * @returns No value.
 */
export function setReducedMotionPreference(reducedMotion: boolean): void {
  currentPreferences = { ...currentPreferences, reducedMotion };
  persistUiPreferences(currentPreferences);
  applyUiPreferences(currentPreferences);
  notifyListeners();
}

/** Updates the stored UI mode preference, applies it immediately and notifies subscribers.
 * @param uiMode Next UI mode (`full` or `minimal`).
 * @returns No value.
 */
export function setUiModePreference(uiMode: UiMode): void {
  currentPreferences = { ...currentPreferences, uiMode };
  persistUiPreferences(currentPreferences);
  applyUiPreferences(currentPreferences);
  notifyListeners();
}

/** Updates floating Pumi launcher visibility, edge side or vertical ratio and notifies subscribers.
 * @param patch Partial launcher preference fields to merge.
 * @returns No value.
 */
export function setPumiLauncher(patch: Partial<PumiLauncherPreference>): void {
  const next = normalizeLauncher({
    ...currentPreferences.pumiLauncher,
    ...patch,
  });
  currentPreferences = { ...currentPreferences, pumiLauncher: next };
  persistUiPreferences(currentPreferences);
  notifyListeners();
}

/** Reports whether reduced motion is active via either the app toggle or the OS preference.
 * @returns True when animations and smooth scrolling should be suppressed.
 */
export function isReducedMotionActive(): boolean {
  if (typeof document !== 'undefined') {
    if (document.documentElement.dataset.reducedMotion === 'true') {
      return true;
    }
  }
  return currentPreferences.reducedMotion || getSystemPrefersReducedMotion();
}

/** Returns the appropriate scroll behavior for deep-links and programmatic scrolling.
 * @returns `'auto'` when reduced motion is active, otherwise `'smooth'`.
 */
export function preferredScrollBehavior(): ScrollBehavior {
  return isReducedMotionActive() ? 'auto' : 'smooth';
}

/** Subscribes a listener to preference or OS theme/motion updates.
 * @param listener Callback invoked on change.
 * @returns Cleanup unsubscribe function.
 */
function subscribeUiPreferences(listener: () => void): () => void {
  if (!initialized) {
    initializeUiPreferences();
  }
  listeners.add(listener);
  return /** Removes the listener from active subscribers. @returns No value. */ () => {
    listeners.delete(listener);
  };
}

/** Exposes reactive theme and reduced-motion preferences with setters for UI controls.
 * @returns Current snapshot and preference mutation handlers.
 */
export function useUiPreferences(): UiPreferencesSnapshot & {
  setTheme: (theme: ThemePreference) => void;
  setReducedMotion: (reducedMotion: boolean) => void;
  setUiMode: (uiMode: UiMode) => void;
  setPumiLauncher: (patch: Partial<PumiLauncherPreference>) => void;
} {
  const snapshot = useSyncExternalStore(
    subscribeUiPreferences,
    computeSnapshot,
    computeSnapshot,
  );
  return {
    ...snapshot,
    setTheme: setThemePreference,
    setReducedMotion: setReducedMotionPreference,
    setUiMode: setUiModePreference,
    setPumiLauncher,
  };
}

/** Resets internal preference listeners for isolated unit tests.
 * @returns No value.
 */
export function resetUiPreferencesForTests(): void {
  if (colorSchemeQuery) {
    unobserveMediaQuery(colorSchemeQuery, handleMediaChange);
    colorSchemeQuery = null;
  }
  if (reducedMotionQuery) {
    unobserveMediaQuery(reducedMotionQuery, handleMediaChange);
    reducedMotionQuery = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('storage', handleStorageChange);
  }
  initialized = false;
  currentPreferences = {
    ...DEFAULT_PREFERENCES,
    pumiLauncher: { ...DEFAULT_PUMI_LAUNCHER },
  };
  cachedSnapshot = null;
  listeners.clear();
}
