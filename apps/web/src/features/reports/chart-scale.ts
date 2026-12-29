/** Purpose: Select cashflow chart display mode and compute round VND Y-axis ticks. */
import { formatAmountNumber } from '../../app/domain/money';

/** Choose between full-period chart (with today and budget limit) and arbitrary date-range mode.
 * @param range Active inclusive report date range.
 * @param period Current budget period bounds.
 * @param today Active business date (YYYY-MM-DD).
 * @returns Period mode when the range stays inside the current period and includes today; otherwise range mode.
 */
export function chartVariantFor(
  range: { from: string; to: string },
  period: { start: string; end: string },
  today: string,
): 'period' | 'range' {
  if (
    period.start <= range.from &&
    range.to <= period.end &&
    range.from <= today &&
    today <= range.to
  ) {
    return 'period';
  }
  return 'range';
}

/** Generate at most six round VND tick marks (1, 2 or 5 times a power of 10) from 0 to >= max.
 * @param max Highest value plotted on the chart.
 * @returns Ascending tick values in VND.
 */
export function niceMoneyTicks(max: number): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 100_000];
  const rawStep = max / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const fraction = rawStep / magnitude;
  const niceFactor =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  const step = niceFactor * magnitude;
  const count = Math.ceil(max / step);
  const ticks: number[] = [];
  for (let i = 0; i <= count; i += 1) {
    ticks.push(Math.round(i * step));
  }
  return ticks;
}

/** Make a short axis label without losing precision in the inspector.
 * @param value VND tick.
 * @returns Compact localized label.
 */
export function tickLabel(value: number): string {
  for (const [scale, suffix] of [
    [1e12, 'N tỷ'],
    [1e9, 'tỷ'],
    [1e6, 'tr'],
    [1e3, 'k'],
  ] as const) {
    if (value >= scale)
      return (value / scale).toLocaleString('vi-VN') + ' ' + suffix;
  }
  return formatAmountNumber(value);
}
