/** Purpose: Render an accessible compact SVG balance sparkline with an end-point indicator dot. */
import { useId, type JSX } from 'react';
import { createMonotonePath } from '../features/reports/monotone-path';

interface SparklineProps {
  wide?: boolean;
  values: number[];
  color: string;
  label: string;
}

/** Render a compact inline SVG sparkline with an end marker dot.
 * @param props Daily numeric series, stroke color and accessible label.
 * @returns Accessible SVG image element.
 */
export function Sparkline({
  wide = false,
  values,
  color,
  label,
}: SparklineProps): JSX.Element {
  const gradient = useId();
  const width = wide ? 340 : 196,
    height = 68,
    padding = 8;
  const valuesToDraw = values.length ? values : [0];
  const low = Math.min(...valuesToDraw),
    high = Math.max(...valuesToDraw);
  const points = valuesToDraw.map(
    /** Preserve the end-of-day balances at evenly spaced dates. @param value Day-end balance. @param index Day offset. @returns Sparkline point. */ (
      value,
      index,
    ) => ({
      x:
        valuesToDraw.length === 1
          ? width / 2
          : padding +
            (index * (width - 2 * padding)) / (valuesToDraw.length - 1),
      y:
        high === low
          ? height / 2
          : padding +
            ((high - value) / (high - low)) * (height - 2 * padding - 6),
    }),
  );
  const path = createMonotonePath(points);
  const end = points.at(-1)!;
  return (
    <svg
      className="wallet-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      shapeRendering="geometricPrecision"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity="0.2" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d={`${path} L${end.x},${height} L${padding},${height} Z`}
        fill={`url(#${gradient})`}
      />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={2.25}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={end.x} cy={end.y} r="7" fill={color} opacity=".18" />
      <circle
        cx={end.x}
        cy={end.y}
        r="3.8"
        fill={color}
        stroke="var(--surface)"
        strokeWidth="1.4"
      />
    </svg>
  );
}
