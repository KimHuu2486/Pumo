/** Purpose: Render an accessible compact SVG balance sparkline with an end-point indicator dot. */
import type { JSX } from 'react';

interface SparklineProps {
  values: number[];
  color: string;
  label: string;
}

/** Render a compact inline SVG sparkline with an end marker dot.
 * @param props Daily numeric series, stroke color and accessible label.
 * @returns Accessible SVG image element.
 */
export function Sparkline({
  values,
  color,
  label,
}: SparklineProps): JSX.Element {
  const width = 240;
  const height = 44;
  const padY = 5;
  const points = values.length > 0 ? values : [0];
  let min = points[0]!;
  let max = points[0]!;
  for (const v of points) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  const coords = points.map(
    /** Map series item to SVG x/y point. @param v Balance value. @param i Index. @returns SVG coordinate pair. */ (
      v,
      i,
    ) => {
      const x =
        points.length === 1 ? width : (i / (points.length - 1)) * (width - 6);
      const y =
        span === 0
          ? height / 2
          : height - padY - ((v - min) / span) * (height - padY * 2);
      return [x, y] as const;
    },
  );
  const path = coords
    .map(
      /** Serialize one coordinate pair into an SVG path command. @param pt Coordinate pair. @param i Point index. @returns Path segment. */ (
        pt,
        i,
      ) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`,
    )
    .join(' ');
  const end = coords[coords.length - 1] ?? [width - 6, height / 2];

  return (
    <svg
      className="wallet-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={end[0]} cy={end[1]} r={3.5} fill={color} />
    </svg>
  );
}
