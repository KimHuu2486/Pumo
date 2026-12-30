/** Purpose: Verify device-local theme resolution, persistence, OS media sync and reduced-motion scroll behavior. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DARK_THEME_COLOR,
  WARM_THEME_COLOR,
  initializeUiPreferences,
  isReducedMotionActive,
  LIGHT_THEME_COLOR,
  parseUiPreferences,
  preferredScrollBehavior,
  resetUiPreferencesForTests,
  setReducedMotionPreference,
  setThemePreference,
  setUiModePreference,
  UI_PREFERENCES_STORAGE_KEY,
} from './ui-preferences';

interface MockEnvironment {
  dataset: Record<string, string>;
  style: { colorScheme: string };
  storage: Map<string, string>;
  getThemeColor: () => string | null;
  setMatches: (query: string, matches: boolean) => void;
}

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

/** Installs lightweight Node-compatible window and document stubs for UI preference tests.
 * @param initial Initial OS media query match flags.
 * @returns Inspection handles and media-query trigger helper.
 */
function installMockEnvironment(initial: {
  dark?: boolean;
  reducedMotion?: boolean;
}): MockEnvironment {
  const storage = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const style = { colorScheme: '' };
  let themeColor: string | null = LIGHT_THEME_COLOR;
  const mediaState = new Map<string, boolean>([
    ['(prefers-color-scheme: dark)', initial.dark ?? false],
    ['(prefers-reduced-motion: reduce)', initial.reducedMotion ?? false],
  ]);
  const queryListeners = new Map<string, Set<() => void>>();

  const mockWindow = {
    localStorage: {
      getItem:
        /** Reads one storage entry. @param key Storage key. @returns Stored value or null. */ (
          key: string,
        ) => storage.get(key) ?? null,
      setItem:
        /** Persists one storage entry. @param key Storage key. @param value Serialized payload. @returns No value. */ (
          key: string,
          value: string,
        ) => {
          storage.set(key, value);
        },
      removeItem:
        /** Deletes one storage entry. @param key Storage key. @returns No value. */ (
          key: string,
        ) => {
          storage.delete(key);
        },
      clear: /** Clears all storage entries. @returns No value. */ () => {
        storage.clear();
      },
    },
    matchMedia:
      /** Creates a controllable MediaQueryList for the requested query. @param query Media query expression. @returns Mock MediaQueryList. */ (
        query: string,
      ) => {
        if (!queryListeners.has(query)) {
          queryListeners.set(query, new Set());
        }
        return {
          media: query,
          get matches(): boolean {
            return mediaState.get(query) ?? false;
          },
          addEventListener:
            /** Registers a media query change callback. @param type Event name. @param listener Callback function. @returns No value. */ (
              type: string,
              listener: () => void,
            ) => {
              if (type === 'change') {
                queryListeners.get(query)?.add(listener);
              }
            },
          removeEventListener:
            /** Removes a media query change callback. @param type Event name. @param listener Callback function. @returns No value. */ (
              type: string,
              listener: () => void,
            ) => {
              if (type === 'change') {
                queryListeners.get(query)?.delete(listener);
              }
            },
        };
      },
    addEventListener:
      /** Ignores storage listener registration in unit tests. @returns No value. */ () =>
        undefined,
    removeEventListener:
      /** Ignores storage listener cleanup in unit tests. @returns No value. */ () =>
        undefined,
  };

  const mockDocument = {
    documentElement: {
      dataset,
      style,
    },
    querySelector:
      /** Returns the mock theme-color meta tag when queried. @param selector CSS selector. @returns Mock meta element or null. */ (
        selector: string,
      ) =>
        selector === 'meta[name="theme-color"]'
          ? {
              setAttribute:
                /** Updates the mock meta attribute value. @param name Attribute name. @param value Next attribute value. @returns No value. */ (
                  name: string,
                  value: string,
                ) => {
                  if (name === 'content') {
                    themeColor = value;
                  }
                },
            }
          : null,
  };

  Object.defineProperty(globalThis, 'window', {
    writable: true,
    configurable: true,
    value: mockWindow,
  });
  Object.defineProperty(globalThis, 'document', {
    writable: true,
    configurable: true,
    value: mockDocument,
  });

  return {
    dataset,
    style,
    storage,
    getThemeColor:
      /** Returns the latest applied theme-color value. @returns Applied theme color. */ () =>
        themeColor,
    setMatches:
      /** Updates a mock media query state and triggers registered listeners. @param query Media query string. @param matches Next match state. @returns No value. */ (
        query: string,
        matches: boolean,
      ) => {
        mediaState.set(query, matches);
        for (const listener of queryListeners.get(query) ?? []) {
          listener();
        }
      },
  };
}

describe(
  'ui-preferences',
  /** Verifies theme and reduced-motion behavior. @returns No value. */ () => {
    beforeEach(
      /** Clears module listeners before each test. @returns No value. */ () => {
        resetUiPreferencesForTests();
      },
    );

    afterEach(
      /** Restores global runtime objects after each test. @returns No value. */ () => {
        resetUiPreferencesForTests();
        Object.defineProperty(globalThis, 'window', {
          writable: true,
          configurable: true,
          value: originalWindow,
        });
        Object.defineProperty(globalThis, 'document', {
          writable: true,
          configurable: true,
          value: originalDocument,
        });
      },
    );

    it(
      'defaults to system theme and follows live OS color-scheme changes',
      /** Confirms system mode tracks OS changes. @returns No value. */ () => {
        const env = installMockEnvironment({
          dark: false,
          reducedMotion: false,
        });
        const snapshot = initializeUiPreferences();

        expect(snapshot.theme).toBe('system');
        expect(snapshot.resolvedTheme).toBe('light');
        expect(env.dataset.theme).toBe('light');
        expect(env.getThemeColor()).toBe(LIGHT_THEME_COLOR);

        env.setMatches('(prefers-color-scheme: dark)', true);
        expect(env.dataset.theme).toBe('dark');
        expect(env.style.colorScheme).toBe('dark');
        expect(env.getThemeColor()).toBe(DARK_THEME_COLOR);
        expect(DARK_THEME_COLOR).toBe('#0d1210');

        env.setMatches('(prefers-color-scheme: dark)', false);
        expect(env.dataset.theme).toBe('light');
        expect(env.getThemeColor()).toBe(LIGHT_THEME_COLOR);
      },
    );

    it(
      'persists explicit light or dark selection across reload and ignores OS changes',
      /** Confirms persisted override stays fixed. @returns No value. */ () => {
        const env = installMockEnvironment({
          dark: false,
          reducedMotion: false,
        });
        initializeUiPreferences();

        setThemePreference('dark');
        expect(env.dataset.theme).toBe('dark');
        expect(env.storage.get(UI_PREFERENCES_STORAGE_KEY)).toContain(
          '"theme":"dark"',
        );

        env.setMatches('(prefers-color-scheme: dark)', false);
        expect(env.dataset.theme).toBe('dark');

        resetUiPreferencesForTests();
        const restored = initializeUiPreferences();
        expect(restored.theme).toBe('dark');
        expect(restored.resolvedTheme).toBe('dark');
        expect(env.dataset.theme).toBe('dark');
      },
    );

    it(
      'restores Warm Paper and keeps native controls light',
      /** Check explicit warm preference across OS changes. @returns Nothing. */ () => {
        const env = installMockEnvironment({ dark: true });
        initializeUiPreferences();
        setThemePreference('warm');
        resetUiPreferencesForTests();
        expect(initializeUiPreferences().resolvedTheme).toBe('warm');
        env.setMatches('(prefers-color-scheme: dark)', false);
        expect(env.dataset.theme).toBe('warm');
        expect(env.style.colorScheme).toBe('light');
        expect(env.getThemeColor()).toBe(WARM_THEME_COLOR);
        expect(WARM_THEME_COLOR).toBe('#f7f4ed');
      },
    );

    it(
      'applies reduced motion from either the in-app toggle or OS preference to smooth scroll behavior',
      /** Verifies reduced-motion scroll gating. @returns No value. */ () => {
        const env = installMockEnvironment({
          dark: false,
          reducedMotion: false,
        });
        initializeUiPreferences();

        expect(isReducedMotionActive()).toBe(false);
        expect(preferredScrollBehavior()).toBe('smooth');

        setReducedMotionPreference(true);
        expect(env.dataset.reducedMotion).toBe('true');
        expect(isReducedMotionActive()).toBe(true);
        expect(preferredScrollBehavior()).toBe('auto');

        setReducedMotionPreference(false);
        expect(env.dataset.reducedMotion).toBe('false');
        expect(preferredScrollBehavior()).toBe('smooth');

        env.setMatches('(prefers-reduced-motion: reduce)', true);
        expect(isReducedMotionActive()).toBe(true);
        expect(preferredScrollBehavior()).toBe('auto');
      },
    );

    it(
      'persists uiMode across reload and falls back to full for invalid values',
      /** Confirms uiMode persistence and safe parsing. @returns No value. */ () => {
        const env = installMockEnvironment({
          dark: false,
          reducedMotion: false,
        });
        const initial = initializeUiPreferences();
        expect(initial.uiMode).toBe('full');
        expect(env.dataset.uiMode).toBe('full');

        setUiModePreference('minimal');
        expect(env.dataset.uiMode).toBe('minimal');
        expect(env.storage.get(UI_PREFERENCES_STORAGE_KEY)).toContain(
          '"uiMode":"minimal"',
        );

        resetUiPreferencesForTests();
        const restored = initializeUiPreferences();
        expect(restored.uiMode).toBe('minimal');
        expect(env.dataset.uiMode).toBe('minimal');

        expect(
          parseUiPreferences(JSON.stringify({ uiMode: 'compact' })).uiMode,
        ).toBe('full');
      },
    );

    it(
      'falls back to safe defaults on corrupted localStorage values',
      /** Verifies parser resilience. @returns No value. */ () => {
        expect(parseUiPreferences('{not-json')).toEqual({
          theme: 'system',
          reducedMotion: false,
          uiMode: 'full',
          pumiLauncher: { visible: true, side: 'right', y: 1 },
        });
        expect(
          parseUiPreferences(
            JSON.stringify({ theme: 'neon', reducedMotion: 1 }),
          ),
        ).toEqual({
          theme: 'system',
          reducedMotion: false,
          uiMode: 'full',
          pumiLauncher: { visible: true, side: 'right', y: 1 },
        });
      },
    );

    it(
      'migrates legacy preferences and clamps invalid pumiLauncher coordinates',
      /** Verifies default launcher values on legacy payloads and clamping of out-of-range fields. @returns No value. */ () => {
        expect(
          parseUiPreferences('{"theme":"dark","reducedMotion":false}'),
        ).toEqual({
          theme: 'dark',
          reducedMotion: false,
          uiMode: 'full',
          pumiLauncher: { visible: true, side: 'right', y: 1 },
        });
        expect(
          parseUiPreferences(
            JSON.stringify({
              theme: 'light',
              reducedMotion: false,
              pumiLauncher: { visible: true, side: 'top', y: 5 },
            }),
          ),
        ).toEqual({
          theme: 'light',
          reducedMotion: false,
          uiMode: 'full',
          pumiLauncher: { visible: true, side: 'right', y: 1 },
        });
      },
    );
  },
);
