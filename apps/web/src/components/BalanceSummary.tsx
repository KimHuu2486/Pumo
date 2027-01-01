/** Purpose: Present one main amount and two related figures on wallet and budget pages. */
import type { JSX, ReactNode } from 'react';
import { formatMoney } from '../app/domain/money';
import { MoneyHero } from './MoneyHero';

interface BalanceSummaryProps {
  label: string;
  amount: number;
  note?: ReactNode;
  first: [string, number, string?, string?];
  second: [string, number, string?, string?];
  children?: ReactNode;
}

/** Render a decorative contour pattern inspired by the lines on a banknote.
 * @returns Background artwork with no financial meaning.
 */
function Contours(): JSX.Element {
  return (
    <svg
      className="balance-contours"
      viewBox="0 0 600 180"
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {Array.from(
        { length: 29 },
        /** Offset each curve so the spacing opens up toward the peak. @param _ Unused value. @param i Curve index. @returns Decorative curve. */
        (_, i) => (
          <path
            key={i}
            d={`M0 ${110 + i * 5} C125 ${40 + i * 10} 205 ${260 - i * 3} 330 ${124 - i * 4} S490 ${-68 + i * 7} 620 ${45 + i * 4}`}
          />
        ),
      )}
    </svg>
  );
}

/** Present the selected balance with its supporting figures and contextual actions.
 * @param props Summary amounts, supporting text and optional actions.
 * @returns Responsive balance panel.
 */
export function BalanceSummary({
  label,
  amount,
  note,
  first,
  second,
  children,
}: BalanceSummaryProps): JSX.Element {
  return (
    <div className="balance-summary">
      <Contours />
      <div className="balance-main">
        <MoneyHero label={label} amount={amount} />
        {note && <p className="balance-note">{note}</p>}
      </div>
      <dl className="balance-details">
        <div>
          <dt>{first[0]}</dt>
          <dd>
            {first[2] ? (
              <a href={first[2]} aria-label={first[3]}>
                {formatMoney(first[1])} ↗
              </a>
            ) : (
              formatMoney(first[1])
            )}
          </dd>
        </div>
        <div>
          <dt>{second[0]}</dt>
          <dd>
            {second[2] ? (
              <a href={second[2]} aria-label={second[3]}>
                {formatMoney(second[1])} ↗
              </a>
            ) : (
              formatMoney(second[1])
            )}
          </dd>
        </div>
      </dl>
      {children}
    </div>
  );
}
