/** Purpose: Verify data visualization palette slot assignment and light/dark display color mapping. */
import { describe, expect, test } from 'vitest';
import { DATA_PALETTE, displayColor, nextPaletteColor } from './palette';

describe('palette', /** Groups data palette selection and dark-mode adaptation tests. @returns Nothing. */ () => {
  test('next colour skips used slots and wraps', /** Verifies nextPaletteColor picks the first unused slot case-insensitively and wraps around. @returns Nothing. */ () => {
    expect(nextPaletteColor([])).toBe('#c2467f');
    expect(nextPaletteColor(['#C2467F', '#d9691f'])).toBe('#2f7fd8');
    expect(
      nextPaletteColor(
        DATA_PALETTE.map(
          /** Extracts light hex value from a palette slot. @param c Palette slot. @returns Hex color. */ (
            c,
          ) => c.light,
        ),
      ),
    ).toBe('#c2467f');
  });

  test('dark variants only for palette colours', /** Verifies dark theme remaps known palette and special colors while preserving custom user colors. @returns Nothing. */ () => {
    expect(displayColor('#2F7FD8', 'dark')).toBe('#3d8fe6');
    expect(displayColor('#00583B', 'dark')).toBe('#1faa62');
    expect(displayColor('#123456', 'dark')).toBe('#123456');
    expect(displayColor('#2f7fd8', 'light')).toBe('#2f7fd8');
  });
});
