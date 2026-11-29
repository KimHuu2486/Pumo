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

/** Colors closer than this OKLab distance (×100) read as the same color. */
const TEXTURE_DISTANCE = 8;

/** Convert a six-digit hex color to OKLab coordinates.
 * @param hex Color such as `#00583b`.
 * @returns Lightness, green-red and blue-yellow values, or null when the value is not a hex color.
 */
function toOklab(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const [red, green, blue] = [0, 2, 4].map(
    /** Linearize one sRGB channel. @param offset Channel offset. @returns Linear value. */ (
      offset,
    ) => {
      const channel = parseInt(match[1]!.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    },
  ) as [number, number, number];
  const long = Math.cbrt(
    0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue,
  );
  const medium = Math.cbrt(
    0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue,
  );
  const short = Math.cbrt(
    0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue,
  );
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

/** Decide whether two neighbouring data colors are too alike to tell apart.
 * @param a First hex color.
 * @param b Second hex color.
 * @returns True when their OKLab distance ×100 is below 8; false for non-hex values.
 */
export function needsTexture(a: string, b: string): boolean {
  const first = toOklab(a);
  const second = toOklab(b);
  if (!first || !second) return false;
  return (
    100 *
      Math.hypot(
        first[0] - second[0],
        first[1] - second[1],
        first[2] - second[2],
      ) <
    TEXTURE_DISTANCE
  );
}

/** Mark which segments need stripes so that equal neighbours stay distinct, alternating along a run.
 * @param colors Displayed colors in order.
 * @returns One flag per color; the first is never textured.
 */
export function textureFlags(colors: readonly string[]): boolean[] {
  const flags: boolean[] = [];
  colors.forEach(
    /** Texture a color that matches an untextured predecessor. @param color Current color. @param index Position. @returns Nothing. */ (
      color,
      index,
    ) => {
      flags.push(
        index > 0 &&
          !flags[index - 1] &&
          needsTexture(colors[index - 1]!, color),
      );
    },
  );
  return flags;
}
