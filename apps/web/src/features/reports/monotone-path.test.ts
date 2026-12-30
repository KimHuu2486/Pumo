/** Purpose: Verify exact daily interpolation, continuous slopes, and bounded SVG curves without invented peaks or negative values. */
import { expect, it } from 'vitest';
import { createMonotonePath } from './monotone-path';

interface Point {
  x: number;
  y: number;
}
interface Segment {
  start: Point;
  first: Point;
  second: Point;
  end: Point;
}

/** Read SVG cubic geometry independently of the interpolator. @param path Move followed by cubic commands. @returns Parsed cubic segments. */
function readSegments(path: string): Segment[] {
  const commands = path.split(' C');
  const initial = coordinates(commands[0] ?? '');
  let start = { x: initial[0]!, y: initial[1]! };
  const segments: Segment[] = [];
  for (const command of commands.slice(1)) {
    const values = coordinates(command);
    expect(values).toHaveLength(6);
    const end = { x: values[4]!, y: values[5]! };
    segments.push({
      start,
      first: { x: values[0]!, y: values[1]! },
      second: { x: values[2]!, y: values[3]! },
      end,
    });
    start = end;
  }
  return segments;
}

/** Extract numeric SVG coordinates including exponent notation. @param command SVG command text. @returns Ordered coordinate values. */
function coordinates(command: string): number[] {
  return (command.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(
    Number,
  );
}

/** Evaluate one cubic coordinate using its Bernstein basis. @param start Start coordinate. @param first First control coordinate. @param second Second control coordinate. @param end End coordinate. @param t Position in the segment. @returns Interpolated coordinate. */
function cubic(
  start: number,
  first: number,
  second: number,
  end: number,
  t: number,
): number {
  return (
    (1 - t) ** 3 * start +
    3 * (1 - t) ** 2 * t * first +
    3 * (1 - t) * t ** 2 * second +
    t ** 3 * end
  );
}

/** Verify interpolation and that every segment stays within its actual daily endpoints. @param points Exact input coordinates, including inverted SVG y values. @returns Parsed segments for further assertions. */
function expectBoundedCurve(points: readonly Point[]): Segment[] {
  const path = createMonotonePath(points);
  expect(path.startsWith(`M${points[0]!.x},${points[0]!.y}`)).toBe(true);
  const segments = readSegments(path);
  expect(segments).toHaveLength(points.length - 1);
  for (const [index, segment] of segments.entries()) {
    expect(segment.start).toEqual(points[index]);
    expect(segment.end).toEqual(points[index + 1]);
    expect(segment.first.x).toBeGreaterThan(segment.start.x);
    expect(segment.second.x).toBeGreaterThan(segment.first.x);
    expect(segment.end.x).toBeGreaterThan(segment.second.x);
    const minimum = Math.min(segment.start.y, segment.end.y);
    const maximum = Math.max(segment.start.y, segment.end.y);
    const direction = Math.sign(segment.end.y - segment.start.y);
    let previous = segment.start.y;
    for (let sample = 0; sample <= 100; sample += 1) {
      const value = cubic(
        segment.start.y,
        segment.first.y,
        segment.second.y,
        segment.end.y,
        sample / 100,
      );
      expect(value).toBeGreaterThanOrEqual(minimum - 1e-9);
      expect(value).toBeLessThanOrEqual(maximum + 1e-9);
      expect((value - previous) * direction).toBeGreaterThanOrEqual(-1e-9);
      previous = value;
    }
  }
  return segments;
}

/** Compare incoming and outgoing derivatives in x units, including uneven daily spacing. @param segments Parsed cubic geometry. @returns Nothing. */
function expectContinuousSlopes(segments: readonly Segment[]): void {
  for (let index = 1; index < segments.length; index += 1) {
    const previous = segments[index - 1]!;
    const next = segments[index]!;
    const incoming =
      (previous.end.y - previous.second.y) /
      (previous.end.x - previous.second.x);
    const outgoing =
      (next.first.y - next.start.y) / (next.first.x - next.start.x);
    expect(incoming).toBeCloseTo(outgoing, 8);
  }
}

it(
  'returns no geometry for an empty series',
  /** Verify empty report geometry. @returns Nothing. */ () => {
    expect(createMonotonePath([])).toBe('');
  },
);

it(
  'preserves a single point without rounding coordinates',
  /** Verify a singleton and subpixel precision. @returns Nothing. */ () => {
    expect(
      createMonotonePath([{ x: 56.1234567890123, y: 186.9876543210987 }]),
    ).toBe('M56.1234567890123,186.9876543210987');
  },
);

it(
  'joins two daily values with a collinear cubic',
  /** Verify the two-point boundary behaves as a straight segment. @returns Nothing. */ () => {
    const [segment] = expectBoundedCurve([
      { x: 2, y: 9 },
      { x: 8, y: 3 },
    ]);
    expect(segment!.first).toEqual({ x: 4, y: 7 });
    expect(segment!.second).toEqual({ x: 6, y: 5 });
  },
);

it(
  'passes through every peak and trough without overshooting daily values',
  /** Catch smoothing that invents extrema, negatives, or skips a daily total. @returns Nothing. */ () => {
    const segments = expectBoundedCurve([
      { x: 0, y: 0 },
      { x: 1, y: 5 },
      { x: 2, y: 0 },
      { x: 3, y: 8 },
      { x: 4, y: 2 },
    ]);
    expectContinuousSlopes(segments);
    expect(segments[0]!.second.y).toBe(5);
    expect(segments[1]!.first.y).toBe(5);
    expect(segments[1]!.second.y).toBe(0);
    expect(segments[2]!.first.y).toBe(0);
  },
);

it(
  'keeps repeated zero days perfectly flat beside positive values',
  /** Catch cubic dips or humps over a genuine zero plateau. @returns Nothing. */ () => {
    const segments = expectBoundedCurve([
      { x: 0, y: 12 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 9 },
    ]);
    for (const segment of segments.slice(1, 3)) {
      expect(segment.start.y).toBe(0);
      expect(segment.first.y).toBe(0);
      expect(segment.second.y).toBe(0);
      expect(segment.end.y).toBe(0);
    }
    expectContinuousSlopes(segments);
  },
);

it(
  'keeps all-zero income flat on an inverted SVG baseline',
  /** Verify an empty monetary series remains exactly on its rendered baseline. @returns Nothing. */ () => {
    const segments = expectBoundedCurve([
      { x: 56, y: 186 },
      { x: 117, y: 186 },
      { x: 178, y: 186 },
    ]);
    for (const segment of segments) {
      expect(segment.first.y).toBe(186);
      expect(segment.second.y).toBe(186);
    }
  },
);

it(
  'preserves SVG peaks, troughs, and a baseline plateau with uneven x spacing',
  /** Catch assumptions that y increases upward or that x spacing is uniform. @returns Nothing. */ () => {
    const segments = expectBoundedCurve([
      { x: 56, y: 200 },
      { x: 56.4, y: 5 },
      { x: 80, y: 200 },
      { x: 150, y: 200 },
      { x: 150.2, y: 30 },
      { x: 1000, y: 180 },
    ]);
    expect(segments[2]!.first.y).toBe(200);
    expect(segments[2]!.second.y).toBe(200);
    expectContinuousSlopes(segments);
  },
);

it(
  'shares nonzero derivatives between monotone segments with uneven x spacing',
  /** Catch independent per-segment easing or slopes that ignore x distance. @returns Nothing. */ () => {
    const segments = expectBoundedCurve([
      { x: 0, y: 0 },
      { x: 2, y: 10 },
      { x: 3, y: 11 },
      { x: 10, y: 50 },
    ]);
    expectContinuousSlopes(segments);
    expect(segments[1]!.first.y).toBeGreaterThan(10);
    expect(segments[1]!.second.y).toBeLessThan(11);
  },
);

it(
  'rejects nonfinite coordinates and unordered or duplicate x positions',
  /** Catch invalid paths before they reach the SVG renderer. @returns Nothing. */ () => {
    for (const points of [
      [{ x: NaN, y: 0 }],
      [{ x: 0, y: Infinity }],
      [{ x: -Infinity, y: 0 }],
      [{ x: 0, y: NaN }],
      [
        { x: 1, y: 0 },
        { x: 1, y: 2 },
      ],
      [
        { x: 2, y: 0 },
        { x: 1, y: 2 },
      ],
    ]) {
      expect(rejectInvalidPoints).toThrow(RangeError);
      /** Attempt geometry for the current invalid series. @returns Path if validation is broken. */
      function rejectInvalidPoints(): string {
        return createMonotonePath(points);
      }
    }
  },
);
