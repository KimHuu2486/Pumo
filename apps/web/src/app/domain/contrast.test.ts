/** Purpose: Verify WCAG text contrast of the core design token pairs in all three themes, reading the values from tokens.css. */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const css = readFileSync(
  new URL('../../styles/tokens.css', import.meta.url),
  'utf8',
);

/** Read the hex custom properties declared in one top-level theme block. @param selector Exact block selector. @returns Map of token name to hex value. */
function readTheme(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `block ${selector}`).toBeGreaterThanOrEqual(0);
  const block = css.slice(start, css.indexOf('\n}', start));
  const tokens = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    tokens.set(match[1]!, match[2]!);
  }
  return tokens;
}

/** Compute WCAG 2.x relative luminance. @param hex Six-digit color. @returns Luminance from 0 to 1. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map(
    /** Linearize one sRGB channel. @param offset Position of the channel in the hex string. @returns Linear channel value. */ (
      offset,
    ) => {
      const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    },
  );
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

/** Compute the WCAG contrast ratio of two colors. @param first Hex color. @param second Hex color. @returns Ratio from 1 to 21. */
function contrast(first: string, second: string): number {
  const [high, low] = [luminance(first), luminance(second)].sort(
    /** Order brightest first. @param a Luminance. @param b Luminance. @returns Sort order. */ (
      a,
      b,
    ) => b - a,
  );
  return (high! + 0.05) / (low! + 0.05);
}

const PAIRS: ReadonlyArray<[string, string]> = [
  ['--ink-3', '--paper'],
  ['--ink-3', '--surface-2'],
  ['--brand-text', '--surface'],
  ['--on-primary', '--brand'],
  ['--on-primary', '--brand-hover'],
  ['--ink-3', '--surface'],
  ['--warn', '--warn-bg'],
  ['--neg', '--danger-bg'],
  ['--pace-warning', '--surface'],
  ['--pos', '--surface'],
  ['--ink-2', '--surface-2'],
];

describe(
  'design token contrast',
  /** Groups WCAG contrast checks per theme. @returns Nothing. */ () => {
    const light = readTheme(':root');
    const warm = new Map([...light, ...readTheme("html[data-theme='warm']")]);
    const dark = new Map([...light, ...readTheme("html[data-theme='dark']")]);

    for (const [theme, tokens] of [
      ['light', light],
      ['warm', warm],
      ['dark', dark],
    ] as const) {
      for (const [color, background] of PAIRS) {
        // Warm Paper reserves ink-3 for surface and uses a darker muted token elsewhere.
        const foreground =
          theme === 'warm' && color === '--ink-3' && background !== '--surface'
            ? '--muted'
            : color;
        test(
          `${theme}: ${foreground} on ${background} reaches 4.5:1`,
          /** Checks one token pair against the AA text threshold. @returns Nothing. */ () => {
            const front = tokens.get(foreground)!;
            expect(
              contrast(front, tokens.get(background)!),
            ).toBeGreaterThanOrEqual(4.5);
          },
        );
      }
    }
  },
);
