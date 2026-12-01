/** Purpose: Render the single main money figure of a summary page and its secondary figures with one shared type scale (spec 13.3). */
import { useRef } from 'react';
import type { CSSProperties, JSX, ReactNode } from 'react';
import { useKpiColumnsFit } from './useKpiColumnsFit';

const NUMBER_FORMAT = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});
/** Approximate advance widths in em at weight 700 with -0.03em tracking, rounded up so figures never overflow. */
const DIGIT_EM = 0.64;
const SEPARATOR_EM = 0.28;
const SIGN_EM = 0.68;
const CURRENCY_EM = 0.4;

/** Estimate how many ems a hero figure needs, used to shrink long amounts to their container.
 * @param text Formatted digits including an optional sign.
 * @returns Width of the digits and currency mark in multiples of the font size.
 */
function figureEms(text: string): number {
  let ems = CURRENCY_EM;
  for (const character of text) {
    ems +=
      character >= '0' && character <= '9'
        ? DIGIT_EM
        : character === '.' || character === ','
          ? SEPARATOR_EM
          : SIGN_EM;
  }
  return Math.round(ems * 100) / 100;
}

interface MoneyHeroProps {
  label: string;
  amount: number;
  /** `auto` prefixes + or − by the amount; `none` shows only a minus for negative amounts. */
  sign?: 'auto' | 'none';
}

/** Render the page's main figure in ink, sized by layout tier and shrunk only when the amount cannot fit.
 * @param props Label, amount in VND and sign style.
 * @returns Labelled hero figure.
 */
export function MoneyHero({
  label,
  amount,
  sign = 'none',
}: MoneyHeroProps): JSX.Element {
  const prefix = amount < 0 ? '−' : sign === 'auto' && amount > 0 ? '+' : '';
  const digits = `${prefix}${NUMBER_FORMAT.format(Math.abs(amount))}`;
  return (
    <div className="money-hero" data-money-hero="">
      <p className="money-hero-label">{label}</p>
      <p
        className="money-hero-value"
        style={{ '--hero-ems': figureEms(digits) } as CSSProperties}
      >
        <span className="money-hero-digits">{digits}</span>
        <span className="cur">₫</span>
      </p>
    </div>
  );
}

interface KpiFigureProps {
  label: string;
  amount: number;
  /** Colors only the leading sign; the digits always stay ink. */
  tone?: 'pos' | 'neg' | 'ink';
  href?: string;
  /** Visible text of the link rendered when `href` is set. */
  linkLabel?: string;
}

/** Render one secondary figure with an optional tinted sign and drill-down link.
 * @param props Label, amount, sign tone and optional link.
 * @returns Secondary figure block.
 */
export function KpiFigure({
  label,
  amount,
  tone = 'ink',
  href,
  linkLabel,
}: KpiFigureProps): JSX.Element {
  const sign =
    tone === 'pos' && amount !== 0
      ? '+'
      : tone === 'neg' && amount !== 0
        ? '−'
        : amount < 0
          ? '−'
          : '';
  return (
    <div className="kpi-figure" data-kpi="">
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">
        {sign && <span className={`kpi-sign kpi-sign--${tone}`}>{sign}</span>}
        <span className="kpi-digits">
          {NUMBER_FORMAT.format(Math.abs(amount))}
        </span>
        <span className="cur">₫</span>
      </strong>
      {href && (
        <a className="kpi-link" href={href}>
          {linkLabel ?? label}
        </a>
      )}
    </div>
  );
}

/** Lay out the hero on the left and the secondary figures in a row on the right, stacked on phones.
 * @param props Hero element, secondary figures, optional note under the hero and extra class hooks.
 * @returns Figure row.
 */
export function FigureRow({
  hero,
  children,
  note,
  className = '',
}: {
  hero: ReactNode;
  children: ReactNode;
  note?: ReactNode;
  className?: string;
}): JSX.Element {
  const kpisRef = useRef<HTMLDivElement>(null);
  useKpiColumnsFit(kpisRef);
  return (
    <div className={`figure-row ${className}`.trim()}>
      <div className="figure-row-main">
        {hero}
        {note}
      </div>
      <div className="figure-row-kpis" ref={kpisRef}>
        {children}
      </div>
    </div>
  );
}
