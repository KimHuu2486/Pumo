/** Purpose: Provide pure geometry and number formatting for the charts next to Pumi answers. */
import type { ApiPumiVisualItemDto } from '../../app/adapters/http/pumi-api';

const compactNumber = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 1,
});

/** Shortens an axis figure.
 * @param value Whole amount or count.
 * @returns Text such as "300k", "1,5tr" or "2 tỷ".
 */
export function compactFigure(value: number): string {
  if (Math.abs(value) >= 1e9) return `${compactNumber.format(value / 1e9)} tỷ`;
  if (Math.abs(value) >= 1e6) return `${compactNumber.format(value / 1e6)}tr`;
  if (Math.abs(value) >= 1e3) return `${compactNumber.format(value / 1e3)}k`;
  return compactNumber.format(value);
}

/** Writes a figure in full.
 * @param value Whole amount or count.
 * @param unit Unit code of the visual.
 * @returns Vietnamese text with its unit.
 */
export function fullFigure(value: number, unit: string): string {
  return unit === 'count'
    ? `${value.toLocaleString('vi-VN')} lần`
    : `${value.toLocaleString('vi-VN')} ₫`;
}

/** Shortens a date label for an axis.
 * @param label Date, week range, month or weekday.
 * @returns First day without the year, a month such as "T1/26", or the label itself.
 */
export function axisLabel(label: string): string {
  return /^\d{2}\/\d{2}\/\d{4}/.test(label)
    ? label.slice(0, 5)
    : label
        .replace(/^0?(\d{1,2})\/\d{2}(\d{2})$/, 'T$1/$2')
        .replace('Thứ ', 'T. ')
        .replace('Chủ nhật', 'CN');
}

export interface BarState {
  tone: 'ok' | 'warn' | 'over';
  icon: string;
  text: string;
}

export interface FlowBand {
  item: ApiPumiVisualItemDto;
  leftTop: number;
  rightTop: number;
  thickness: number;
}

/** Places the bands of a money flow so that every label keeps its own row.
 * @param items Parts that add up to the income.
 * @param total Income.
 * @param height Height of the income node.
 * @param rowHeight Smallest distance between two labels.
 * @returns Bands and the height needed by the parts.
 */
export function layoutFlow(
  items: readonly ApiPumiVisualItemDto[],
  total: number,
  height: number,
  rowHeight: number,
): { bands: FlowBand[]; bottom: number } {
  let leftTop = 0;
  let rightTop = 0;
  const bands = items.map(
    /** Stacks one part below the previous one. @param item Flow part. @returns Placed band. */ (
      item,
    ) => {
      const share = (item.value / total) * height;
      const band = { item, leftTop, rightTop, thickness: Math.max(share, 2) };
      leftTop += share;
      rightTop += Math.max(band.thickness + 6, rowHeight);
      return band;
    },
  );
  return { bands, bottom: rightTop };
}

/** Counts calendar days between two ISO dates.
 * @param from Earlier date.
 * @param to Later date.
 * @returns Whole days.
 */
export function daysApart(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** Describes how far a goal is.
 * @param item Goal with its progress and target.
 * @returns Tone, icon and sentence.
 */
export function goalState(item: ApiPumiVisualItemDto): BarState {
  const missing = (item.reference ?? 0) - item.value;
  if (item.status === 'completed')
    return { tone: 'ok', icon: '', text: 'Đã hoàn thành' };
  return {
    tone: 'ok',
    icon: '',
    text:
      missing > 0 ? `Còn thiếu ${fullFigure(missing, 'vnd')}` : 'Đã đủ tiền',
  };
}

/** Describes how a purpose stands against its budget.
 * @param item Purpose with spending and budget.
 * @returns Tone, icon and sentence.
 */
export function budgetState(item: ApiPumiVisualItemDto): BarState {
  const left = (item.reference ?? 0) - item.value;
  if (left < 0)
    return {
      tone: 'over',
      icon: 'info',
      text: `Đã vượt ${fullFigure(-left, 'vnd')}`,
    };
  if (left === 0) return { tone: 'over', icon: 'info', text: 'Đã dùng hết' };
  const rest = `Còn ${fullFigure(left, 'vnd')}`;
  if (item.status === 'overspend')
    return { tone: 'warn', icon: 'info', text: `${rest}, dễ vượt ngân sách` };
  if (item.status === 'runway-low')
    return { tone: 'warn', icon: 'info', text: `${rest}, dễ hết sớm` };
  return { tone: 'ok', icon: '', text: rest };
}
