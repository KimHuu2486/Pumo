/** Purpose: Render the 6-slot accessible data palette swatch picker alongside a free color input. */
import { useSyncExternalStore } from 'react';
import type { JSX } from 'react';
import { DATA_PALETTE, displayColor } from '../app/domain/palette';

interface ColorSwatchRowProps {
  value: string;
  onSelect: (hex: string) => void;
}

/** Subscribe to document root theme changes so swatches preview dark-mode palette colors.
 * @param onChange Store notification callback.
 * @returns Observer cleanup function.
 */
function subscribeTheme(onChange: () => void): () => void {
  if (
    typeof document === 'undefined' ||
    typeof MutationObserver === 'undefined'
  ) {
    return /** No-op cleanup in SSR. @returns Nothing. */ () => {};
  }
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return /** Disconnect mutation observer. @returns Nothing. */ () =>
    observer.disconnect();
}

/** Read current resolved theme from the document element.
 * @returns Active theme name.
 */
function readTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Render six 28px quick-pick swatch buttons from DATA_PALETTE with aria-pressed state.
 * @param props Current hex color value and selection handler.
 * @returns Row of six swatch buttons.
 */
export function ColorSwatchRow({
  value,
  onSelect,
}: ColorSwatchRowProps): JSX.Element {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, readTheme);
  const normalized = value.trim().toLowerCase();

  return (
    <div className="color-swatch-list" role="group" aria-label="Bảng màu nhanh">
      {DATA_PALETTE.map(
        /** Render one palette swatch button. @param slot Light/dark palette pair. @param index Zero-based slot index. @returns Swatch button. */ (
          slot,
          index,
        ) => {
          const pressed = normalized === slot.light.toLowerCase();
          return (
            <button
              key={slot.light}
              type="button"
              className={`color-swatch-btn${pressed ? ' is-selected' : ''}`}
              aria-label={`Màu ${index + 1}`}
              aria-pressed={pressed}
              style={{ background: displayColor(slot.light, theme) }}
              onClick={
                /** Select this canonical light palette hex. @returns Nothing. */ () =>
                  onSelect(slot.light)
              }
            />
          );
        },
      )}
    </div>
  );
}
