/** Purpose: Render an accessible budget progress bar with scaleX fill animation and optional period pace marker. */
import type { CSSProperties, JSX } from 'react';

interface BudgetBarProps {
  label: string;
  spent: number;
  limit: number;
  color: string;
  pace: number | null;
  intro?: boolean;
  delayMs?: number;
}

/** Render a budget progressbar using GPU scaleX fill and an optional vertical pace tick.
 * @param props Accessible label, spent/limit values, fill color, pace ratio and optional intro stagger.
 * @returns Accessible progressbar element.
 */
export function BudgetBar({
  label,
  spent,
  limit,
  color,
  pace,
  intro = false,
  delayMs = 0,
}: BudgetBarProps): JSX.Element {
  const ratio = limit > 0 ? Math.max(0, Math.min(1, spent / limit)) : 0;
  const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;

  return (
    <div
      className={`budget-bar${intro ? ' is-intro' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, pct)}
    >
      <i
        style={
          {
            '--c': color,
            '--r': ratio,
            '--d': intro ? `${delayMs}ms` : '0ms',
          } as CSSProperties
        }
      />
      {limit > 0 && pace !== null && (
        <span
          className="budget-bar-pace"
          aria-hidden="true"
          title={`Nhịp thời gian trong kỳ (${Math.round(Math.max(0, Math.min(100, pace * 100)))}%)`}
          style={
            {
              '--p': `${Math.max(0, Math.min(100, pace * 100))}%`,
            } as CSSProperties
          }
        />
      )}
    </div>
  );
}
