/** Purpose: Interpolate exact daily SVG coordinates without overshoot. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** Create a shape-preserving cubic SVG path. @param points Ordered finite coordinates. @returns SVG move and cubic commands, or empty text for no points. @throws RangeError for invalid coordinates or nonincreasing x. */
export function createMonotonePath(points: readonly Point[]): string {
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      (index > 0 && point.x <= points[index - 1]!.x)
    )
      throw new RangeError('Points must be finite with strictly increasing x.');
  }
  const first = points[0];
  if (!first) return '';
  let path = `M${first.x},${first.y}`;
  if (points.length === 1) return path;

  const secants: number[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    secants.push((current.y - previous.y) / (current.x - previous.x));
  }
  const slopes = [secants[0]!];
  for (let index = 1; index < points.length - 1; index += 1) {
    const before = secants[index - 1]!;
    const after = secants[index]!;
    // The smaller adjacent slope keeps both controls ordered inside each segment.
    slopes.push(
      Math.sign(before) === Math.sign(after)
        ? Math.sign(before) * Math.min(Math.abs(before), Math.abs(after))
        : 0,
    );
  }
  slopes.push(secants.at(-1)!);

  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]!;
    const end = points[index]!;
    const third = (end.x - start.x) / 3;
    // Shared knot slopes give C1 continuity; no rounding changes daily endpoints.
    path += ` C${start.x + third},${start.y + slopes[index - 1]! * third} ${end.x - third},${end.y - slopes[index]! * third} ${end.x},${end.y}`;
  }
  return path;
}
