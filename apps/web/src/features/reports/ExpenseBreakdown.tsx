/** Purpose: Render proportional expense segments and drill-down links. Input: live report. Output: accessible composition chart. */
import type { JSX, MouseEvent } from 'react';
import { formatMoney } from '../../app/domain/money';
import { getReport } from '../../app/domain/prototype-selectors';
type Report = ReturnType<typeof getReport>;
interface CompositionProps {
  report: Report;
  onPurpose: (purposeId: string) => void;
}
/** Draw an expense ring with interactive purpose legend. @param props Report and drill-down callback. @returns Composition chart. */
export function ExpenseBreakdown({
  report,
  onPurpose,
}: CompositionProps): JSX.Element {
  const circumference = 2 * Math.PI * 82;
  /** Open transactions for the selected purpose. @param event Legend button event. @returns No value. */
  function drill(event: MouseEvent<HTMLButtonElement>): void {
    const purpose = event.currentTarget.dataset.purpose;
    if (purpose) onPurpose(purpose);
  }
  return (
    <section className="card composition-card">
      <h2>Cơ cấu chi</h2>
      <p className="caption">Theo mục đích</p>
      {report.expense === 0 ? (
        <div className="empty-state">
          Chưa có khoản chi trong khoảng ngày này
        </div>
      ) : (
        <>
          <svg
            viewBox="0 0 240 220"
            className="donut-svg"
            role="img"
            aria-label={`Cơ cấu tổng chi ${formatMoney(report.expense)}`}
          >
            {report.breakdown.map(
              /** Draw one proportional expense arc. @param part Purpose total. @param index Segment position. @returns Ring segment. */ (
                part,
                index,
              ) => {
                const share = part.amount / report.expense;
                const start = report.breakdown
                  .slice(0, index)
                  .reduce(
                    /** Sum preceding arc proportions. @param sum Current proportion. @param item Preceding purpose. @returns Combined proportion. */ (
                      sum,
                      item,
                    ) => sum + item.amount / report.expense,
                    0,
                  );
                return (
                  <circle
                    key={part.purposeId}
                    cx="120"
                    cy="110"
                    r="82"
                    fill="none"
                    stroke={part.color}
                    strokeWidth="34"
                    strokeDasharray={`${share * circumference} ${circumference}`}
                    strokeDashoffset={-start * circumference}
                    transform="rotate(-90 120 110)"
                  />
                );
              },
            )}
          </svg>
          <div className="composition-legend">
            {report.breakdown.map(
              /** Render keyboard-accessible purpose drill-down. @param part Purpose total. @param index Legend position. @returns Legend button. */ (
                part,
                index,
              ) => (
                <button
                  key={part.purposeId}
                  data-purpose={part.purposeId}
                  onClick={drill}
                >
                  <span
                    className="legend-number"
                    style={{ background: part.color }}
                  >
                    {index + 1}
                  </span>
                  <span>
                    {part.name}
                    <small>
                      {new Intl.NumberFormat('vi-VN', {
                        maximumFractionDigits: 2,
                      }).format((part.amount / report.expense) * 100)}
                      %
                    </small>
                  </span>
                  <strong>{formatMoney(part.amount)}</strong>
                </button>
              ),
            )}
          </div>
        </>
      )}
    </section>
  );
}
