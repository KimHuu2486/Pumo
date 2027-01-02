/** Purpose: Format the share of income retained in a report. */
/** Compute the share of recorded income retained. @param income Receipts. @param expense Spending. @returns Localized rate or dash if undefined. */
export function retained(income: number, expense: number) {
  return income
    ? new Intl.NumberFormat('vi-VN', {
        style: 'percent',
        maximumFractionDigits: 1,
      }).format((income - expense) / income)
    : '—';
}
