/** Purpose: Calculate budget period pace ratio, thousand-rounded expected spend and prioritized budget status chips. */

/** Parse YYYY-MM-DD as UTC midnight milliseconds to avoid local timezone shifts.
 * @param iso Calendar date YYYY-MM-DD.
 * @returns Epoch milliseconds.
 */
function parseCalendarDate(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

/** Compute inclusive elapsed day fraction for today within a budget period, or null if outside.
 * @param period Budget period start and end ISO dates (UTC+7 calendar dates).
 * @param today Active calendar date ISO string.
 * @returns Elapsed fraction in (0, 1], or null when today is before start or after end.
 */
export function getPaceRatio(
  period: { start: string; end: string },
  today: string,
): number | null {
  const startDay = period.start.slice(0, 10);
  const endDay = period.end.slice(0, 10);
  const todayDay = today.slice(0, 10);
  if (todayDay < startDay || todayDay > endDay) return null;
  const startMs = parseCalendarDate(startDay);
  const endMs = parseCalendarDate(endDay);
  const todayMs = parseCalendarDate(todayDay);
  const totalDays = Math.round((endMs - startMs) / 86_400_000) + 1;
  if (totalDays <= 0) return null;
  const elapsedDays = Math.round((todayMs - startMs) / 86_400_000) + 1;
  return Math.max(0, Math.min(1, elapsedDays / totalDays));
}

/** Compute expected spend at the current pace rounded to the nearest 1,000 VND.
 * @param limit Budget limit in VND.
 * @param ratio Elapsed period fraction.
 * @returns Expected spend rounded to thousands.
 */
export function paceAmount(limit: number, ratio: number): number {
  return Math.round((limit * ratio) / 1000) * 1000;
}

/** Pick the highest-priority budget status chip per spec 5.6, or null when within normal range.
 * @param spent Amount spent in the period.
 * @param limit Budget limit in the period.
 * @param ratio Current period pace ratio, or null outside the active period.
 * @returns Status chip tone and label, or null.
 */
export function budgetChip(
  spent: number,
  limit: number,
  ratio: number | null,
): { tone: 'bad' | 'warn'; label: string } | null {
  if (limit <= 0) return null;
  const usedRatio = spent / limit;
  if (usedRatio >= 1) return { tone: 'bad', label: 'Đã dùng hết' };
  if (usedRatio >= 0.8) return { tone: 'warn', label: 'Gần hết' };
  if (ratio !== null && spent > paceAmount(limit, ratio) * 1.2) {
    return { tone: 'warn', label: 'Chi nhanh hơn nhịp' };
  }
  return null;
}
