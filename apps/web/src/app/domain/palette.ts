/** Purpose: Define the accessible 6-slot data palette, special semantic colors, default slot assignment and dark-theme adaptation. */

export interface PaletteSlot {
  readonly light: string;
  readonly dark: string;
}

export const DATA_PALETTE: readonly PaletteSlot[] = [
  { light: '#c2467f', dark: '#db5c95' },
  { light: '#d9691f', dark: '#e07228' },
  { light: '#2f7fd8', dark: '#3d8fe6' },
  { light: '#b58a00', dark: '#b8900f' },
  { light: '#6a4ce2', dark: '#9887ef' },
  { light: '#12884f', dark: '#1faa62' },
] as const;

export const GOAL_DEFAULT_COLOR = '#00583B';
export const INCOME_PURPOSE_COLOR = '#006b45';

const DARK_VARIANT_BY_LIGHT = new Map<string, string>([
  ...DATA_PALETTE.map(
    /** Maps normalized light hex to its dark variant. @param slot Palette entry. @returns Tuple of lowercase light hex and dark hex. */ (
      slot,
    ): [string, string] => [slot.light.toLowerCase(), slot.dark],
  ),
  [GOAL_DEFAULT_COLOR.toLowerCase(), '#1faa62'],
  [INCOME_PURPOSE_COLOR.toLowerCase(), '#66d9a1'],
  ['#12884f', '#1faa62'],
  ['#3c4a42', '#c4d1c9'],
]);

/** Pick the first unused light-mode color from DATA_PALETTE, wrapping back to slot 1 when all 6 slots are taken.
 * @param usedHexes Hex colors currently assigned to active purpose wallets and goals.
 * @returns Light-mode hex color string from DATA_PALETTE.
 */
export function nextPaletteColor(usedHexes: readonly string[]): string {
  const used = new Set(
    usedHexes.map(
      /** Normalizes hex string for case-insensitive lookup. @param hex Input color hex. @returns Trimmed lowercase hex. */ (
        hex,
      ) => hex.trim().toLowerCase(),
    ),
  );
  for (const slot of DATA_PALETTE) {
    if (!used.has(slot.light.toLowerCase())) {
      return slot.light;
    }
  }
  return DATA_PALETTE[0]!.light;
}

/** Resolve the display hex color for a wallet, goal or chart series under the active theme.
 * @param hex Stored hex color value.
 * @param theme Active resolved color theme ('light' or 'dark').
 * @returns Theme-appropriate hex color (remapped for known palette/special colors in dark mode, unchanged for custom colors).
 */
export function displayColor(hex: string, theme: 'light' | 'dark'): string {
  if (theme !== 'dark') {
    return hex;
  }
  return DARK_VARIANT_BY_LIGHT.get(hex.trim().toLowerCase()) ?? hex;
}
