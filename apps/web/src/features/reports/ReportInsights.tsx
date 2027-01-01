/** Purpose: Show spending patterns over the inclusive report range. */
import { Icon } from '../../components/Button';
import type { JSX } from 'react';
import type { getReport } from '../../app/domain/prototype-selectors';
import { formatMoney } from '../../app/domain/money';
import { formatDate } from '../../app/domain/dates';
/** Calculate insights without presenting partial history as complete. @param props Totals and local coverage. @returns Summary metrics. */
export function ReportInsights({
  report,
  partial,
}: {
  report: ReturnType<typeof getReport>;
  partial: boolean;
}): JSX.Element {
  let highest = 0,
    free = 0,
    top = '',
    max = 0;
  let incomeDay = report.intervals[0],
    expenseDay = incomeDay;
  for (const day of report.intervals) {
    if (!day.expense) free++;
    if (day.income > (incomeDay?.income ?? 0)) incomeDay = day;
    if (day.expense > (expenseDay?.expense ?? 0)) expenseDay = day;
  }
  for (const tx of report.transactions)
    if (tx.type === 'expense') highest = Math.max(highest, tx.amount);
  for (const part of report.breakdown)
    if (part.amount > max) {
      max = part.amount;
      top = part.name;
    }
  const days = report.intervals.length;
  return (
    <details className="report-insights card phase2-card">
      <summary>
        <Icon name="bars" />
        Phân tích chi tiêu
        <Icon name="down" />
      </summary>
      <dl>
        <div>
          <dt>Chi trung bình/ngày</dt>
          <dd>{formatMoney(Math.round(report.expense / days))}</dd>
        </div>
        {!partial && (
          <div>
            <dt>Khoản chi lớn nhất</dt>
            <dd>{highest ? formatMoney(highest) : '—'}</dd>
          </div>
        )}
        <div>
          <dt>Nhóm chi lớn nhất</dt>
          <dd>{top || '—'}</dd>
        </div>
        {!partial && (
          <div>
            <dt>Ngày không chi</dt>
            <dd>
              {free} / {days} ngày
            </dd>
          </div>
        )}
        <div>
          <dt>Tỷ lệ tiết kiệm</dt>
          <dd>
            {report.income
              ? new Intl.NumberFormat('vi-VN', {
                  style: 'percent',
                  maximumFractionDigits: 1,
                }).format(report.net / report.income)
              : '—'}
          </dd>
        </div>
      </dl>
      {!partial && (
        <div className="report-peaks">
          {incomeDay && incomeDay.income > 0 && (
            <a
              href={
                '#/wallets/transactions?from=' +
                incomeDay.from +
                '&to=' +
                incomeDay.from +
                '&type=income'
              }
            >
              Thu nhiều nhất · {formatDate(incomeDay.from)}{' '}
              <b>{formatMoney(incomeDay.income)} →</b>
            </a>
          )}
          {expenseDay && expenseDay.expense > 0 && (
            <a
              href={
                '#/wallets/transactions?from=' +
                expenseDay.from +
                '&to=' +
                expenseDay.from +
                '&type=expense'
              }
            >
              Chi nhiều nhất · {formatDate(expenseDay.from)}{' '}
              <b>{formatMoney(expenseDay.expense)} →</b>
            </a>
          )}
        </div>
      )}
    </details>
  );
}
