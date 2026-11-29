/** Purpose: Render an accessible circular SVG progress ring with percentage label for goal summaries. */
import type { CSSProperties, JSX } from 'react';

interface ProgressRingProps {
  value: number;
  max: number;
  color: string;
  label: string;
}

/** Render a circular progressbar ring showing rounded completion percentage.
 * @param props Current value, target maximum, stroke color and accessible label.
 * @returns Accessible SVG progress ring.
 */
export function ProgressRing({
  value,
  max,
  color,
  label,
}: ProgressRingProps): JSX.Element {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  const clampedPct = Math.min(100, Math.max(0, pct));

  return (
    <svg
      className="progress-ring"
      viewBox="0 0 100 100"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clampedPct}
    >
      <circle className="progress-ring-bg" cx={50} cy={50} r={40} />
      <circle
        className="progress-ring-fg"
        cx={50}
        cy={50}
        r={40}
        pathLength={1}
        style={
          {
            '--ring-color': color,
            '--ring-offset': 1 - ratio,
          } as CSSProperties
        }
      />
      <text x={50} y={50}>
        {clampedPct}%
      </text>
    </svg>
  );
}
