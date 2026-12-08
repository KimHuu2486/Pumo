/** Purpose: Render the 6-slot accessible data palette swatch picker alongside a free color input. */
import type { JSX } from 'react';
import { DATA_PALETTE, displayColor } from '../app/domain/palette';
import { useActiveTheme } from '../hooks/useActiveTheme';

interface ColorSwatchRowProps {
  value: string;
  onSelect: (hex: string) => void;
}

/** Render six 28px quick-pick swatch buttons from DATA_PALETTE with aria-pressed state.
 * @param props Current hex color value and selection handler.
 * @returns Row of six swatch buttons.
 */
export function ColorSwatchRow({
  value,
  onSelect,
}: ColorSwatchRowProps): JSX.Element {
  const theme = useActiveTheme();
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
