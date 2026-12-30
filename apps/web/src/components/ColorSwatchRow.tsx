/** Purpose: Render the 6-slot accessible data palette swatch picker alongside a free color input. */
import type { JSX } from 'react';
import { DATA_PALETTE, displayColor } from '../app/domain/palette';
import { useActiveTheme } from '../hooks/useActiveTheme';

interface ColorSwatchRowProps {
  value: string;
  id: string;
  onSelect: (hex: string) => void;
}

/** Render six quick-pick swatch buttons from DATA_PALETTE with aria-pressed state.
 * @param props Current hex color value and selection handler.
 * @returns Row of six swatch buttons.
 */
export function ColorSwatchRow({
  value,
  id,
  onSelect,
}: ColorSwatchRowProps): JSX.Element {
  const theme = useActiveTheme();
  const normalized = value.trim().toLowerCase();

  const custom = !DATA_PALETTE.some(
    /** Compare with the canonical stored color. @param slot Palette entry. @returns Match flag. */ (
      slot,
    ) => slot.light.toLowerCase() === normalized,
  );
  const names = ['Hồng', 'Cam', 'Xanh dương', 'Vàng', 'Tím', 'Xanh lá'];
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
              aria-label={names[index]}
              aria-pressed={pressed}

              onClick={
                /** Select this canonical light palette hex. @returns Nothing. */ () =>
                  onSelect(slot.light)
              }
            >
              <span
                aria-hidden="true"
                style={{ background: displayColor(slot.light, theme) }}
              >
                {pressed ? '✓' : ''}
              </span>
            </button>
          );
        },
      )}
      <span className="custom-swatch" title="Chọn màu tùy chỉnh">
        <span
          aria-hidden="true"
          style={
            custom ? { background: displayColor(value, theme) } : undefined
          }
        >
          {custom ? '✓' : '+'}
        </span>
        <input
          id={id}
          type="color"
          name="color"
          value={value}
          onChange={
            /** Apply the custom color selected in the native picker. @param event Color change. @returns Nothing. */ (
              event,
            ) => onSelect(event.target.value)
          }
        />
      </span>
    </div>
  );
}
