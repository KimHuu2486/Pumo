/** Purpose: Compare budget remaining and spending so far with a local, non-persistent simulation. */
import { useState, type JSX } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatAmountNumber, formatMoney } from '../../app/domain/money';
import type { getReport } from '../../app/domain/prototype-selectors';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/Button';
import { PacePlot } from './PacePlot';
import { spendingPace, projectBalance } from './spending-pace';

interface Props {
  report: ReturnType<typeof getReport>;
  budgetedDays?: Props['report']['intervals'];
  period: { start: string; end: string };
  today: string;
  limit: number;
  shortfall: number;
  incomplete: boolean;
  expense: number;
  loading: boolean;
  pendingTotal?: number;
  pendingCount?: number;
  unclassifiedTotal?: number;
  unclassifiedCount?: number;
  onOpenPending?: () => void;
  onOpenUnclassified?: () => void;
}

/** Display whole VND with a smaller currency glyph. @param props Amount. @returns Localized figure. */
function Vnd({ value }: { value: number }): JSX.Element {
  return (
    <span className="pace-money">
      {formatAmountNumber(value)}
      <span className="cur">₫</span>
    </span>
  );
}

/** Provide the existing accessible report table on demand, including daily income.
 * @param props Report intervals.
 * @returns Table disclosure.
 */
function DataTable({
  days,
  allDays,
}: {
  days: Props['report']['intervals'];
  allDays: Props['report']['intervals'];
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const budgetOnly = days !== allDays && !all;
  return (
    <>
      <button
        type="button"
        className="pace-open-table subtle-link"
        aria-haspopup="dialog"
        onClick={
          /** Open the chart's current scope. @returns Nothing. */ () => {
            setAll(false);
            setOpen(true);
          }
        }
      >
        Xem bảng số liệu <Icon name="arrow" />
      </button>
      {open && (
        <Modal
          wide
          title="Dòng tiền theo ngày"
          onClose={
            /** Close the current table. @returns Nothing. */ () =>
              setOpen(false)
          }
        >
          {days !== allDays && (
            <div
              className="overview-switch"
              role="group"
              aria-label="Phạm vi bảng"
            >
              <button
                type="button"
                aria-pressed={!all}
                onClick={
                  /** Match chart scope. @returns Nothing. */ () =>
                    setAll(false)
                }
              >
                Chi trong ngân sách
              </button>
              <button
                type="button"
                aria-pressed={all}
                onClick={
                  /** Show all transactions. @returns Nothing. */ () =>
                    setAll(true)
                }
              >
                Tất cả thu chi
              </button>
            </div>
          )}
          <div
            className="pace-ledger pace-data"
            tabIndex={0}
            role="region"
            aria-label="Số liệu theo ngày"
          >
            <table
              aria-label={budgetOnly ? 'Chi trong ngân sách' : 'Tất cả thu chi'}
            >
              <thead>
                <tr>
                  <th>Ngày</th>
                  {!budgetOnly && <th>Thu trong ngày</th>}
                  <th>Chi trong ngày</th>
                  {!budgetOnly && <th>Thu cộng dồn</th>}
                  <th>Chi cộng dồn</th>
                </tr>
              </thead>
              <tbody>
                {(budgetOnly ? days : allDays).map(
                  /** Render a report interval. @param day Daily record. @returns Row. */ (
                    day,
                  ) => (
                    <tr key={day.from}>
                      <td>{day.label}</td>
                      {!budgetOnly && <td>{formatMoney(day.income)}</td>}
                      <td>{formatMoney(day.expense)}</td>
                      {!budgetOnly && (
                        <td>{formatMoney(day.cumulativeIncome)}</td>
                      )}
                      <td>{formatMoney(day.cumulativeExpense)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Render the range-aware spending card without applying current limits to unrelated dates.
 * @param props Report, authoritative total, budget and completeness context.
 * @returns Spending overview panel.
 */
export function SpendingPace({
  report,
  budgetedDays,
  period,
  today,
  limit,
  shortfall,
  incomplete,
  expense,
  loading,
  pendingTotal = 0,
  pendingCount = 0,
  unclassifiedTotal = 0,
  unclassifiedCount = 0,
  onOpenPending,
  onOpenUnclassified,
}: Props): JSX.Element {
  const [showSpent, setShowSpent] = useState(false);
  const [simulation, setSimulation] = useState<number | null>(null);
  const days = report.intervals;
  const current = days[0]?.from === period.start && days.at(-1)?.to === today;
  const pace = current ? spendingPace(period, today, limit, expense) : null;
  const plotDays = pace && budgetedDays?.length ? budgetedDays : days;
  const remaining = !!pace && !showSpent;
  const rate = simulation ?? pace?.average ?? 0;
  const forecast = pace ? projectBalance(pace, today, rate) : null;
  const canTry =
    pace && pace.future > 0 && pace.remaining > 0 && shortfall === 0;
  const simulating = remaining && canTry && simulation !== null;
  const unreviewedTotal = pendingTotal + unclassifiedTotal;
  const openQueue = pendingTotal > 0 ? onOpenPending : onOpenUnclassified;
  const queueLabel =
    pendingTotal > 0
      ? pendingCount + ' giao dịch chờ phân loại'
      : unclassifiedCount + ' giao dịch chưa gắn mục đích';
  const end = formatDate(period.end).slice(0, 5);
  const delta = expense - (pace?.target ?? 0);
  const comparison = delta > 0 ? 'Cao hơn' : delta < 0 ? 'Thấp hơn' : 'Đúng';
  let insight: JSX.Element | null = null;
  if (pace && forecast) {
    if (!remaining)
      insight = (
        <>
          {comparison} kế hoạch{' '}
          {delta !== 0 && (
            <strong className={delta > 0 ? 'is-fast' : ''}>
              {formatMoney(Math.abs(delta))}
            </strong>
          )}{' '}
          tính đến hôm nay
        </>
      );
    else if (shortfall > 0)
      insight = (
        <>
          Thiếu <strong className="is-fast">{formatMoney(shortfall)}</strong> để
          bảo đảm phần đang dành.
        </>
      );
    else if (expense > limit)
      insight = (
        <>
          Đã vượt hạn mức{' '}
          <strong className="is-fast">{formatMoney(expense - limit)}</strong>.
        </>
      );
    else if (!pace.remaining) insight = <>Đã dùng hết ngân sách trong kỳ.</>;
    else if (!pace.future) insight = <>Hôm nay là ngày cuối kỳ.</>;
    else if (forecast.early)
      insight = (
        <>
          {simulating ? 'Với mức chi này' : 'Giữ nhịp này'}, ngân sách có thể
          hết{' '}
          <strong className="is-fast">
            ngày {formatDate(forecast.date).slice(0, 5)}
          </strong>
          .
        </>
      );
    else if (forecast.endBalance < pace.future)
      insight = (
        <>
          Ngân sách vừa đủ đến <strong>{end}</strong> nếu giữ mức chi này.
        </>
      );
    else
      insight = (
        <>
          Dự kiến còn <strong>{formatMoney(forecast.endBalance)}</strong> vào
          ngày {end}.
        </>
      );
  }
  if (incomplete || !days.length)
    return (
      <section className="overview-panel pace">
        <h2>Chi tiêu trong khoảng đã chọn</h2>
        {!loading && (
          <div className="pace-value">
            <Vnd value={expense} />
          </div>
        )}
        <p className="muted">
          {loading
            ? 'Đang tổng hợp chi tiêu…'
            : 'Chưa đủ dữ liệu theo ngày để hiển thị biểu đồ.'}
        </p>
        <a href="#/reports" className="subtle-link">
          Mở báo cáo
        </a>
      </section>
    );
  return (
    <section className="overview-panel pace" aria-label="Nhịp chi tiêu">
      <div className="pace-head">
        {pace ? (
          <div
            className="overview-switch"
            role="group"
            aria-label="Chế độ chi tiêu"
          >
            <button
              type="button"
              aria-pressed={remaining}
              onClick={
                /** Show the balance trajectory. @returns Nothing. */ () =>
                  setShowSpent(false)
              }
            >
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m2 6 7 7 5-5 8 10m-7 0h7v-7" />
              </svg>
              Còn lại
            </button>
            <button
              type="button"
              aria-pressed={!remaining}
              onClick={
                /** Show spending through today. @returns Nothing. */ () =>
                  setShowSpent(true)
              }
            >
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m2 18 7-7 5 5 8-10m-7 0h7v7" />
              </svg>
              Đã chi
            </button>
          </div>
        ) : (
          <h2>Chi tiêu trong khoảng đã chọn</h2>
        )}
        {remaining && pace && canTry && (
          <button
            type="button"
            className="pace-try"
            aria-expanded={!!simulating}
            onClick={
              /** Toggle a private daily scenario. @returns Nothing. */ () =>
                setSimulation(simulating ? null : Math.round(pace.average))
            }
          >
            <Icon name={simulating ? 'x' : 'sliders'} />
            {simulating ? 'Đóng mô phỏng' : 'Thử mức chi'}
          </button>
        )}
        {!remaining && pace && (
          <div className="pace-key">
            <span>Đã chi</span>
            <span>Kế hoạch</span>
          </div>
        )}
      </div>
      <div className="pace-value">
        <Vnd value={remaining && pace ? pace.remaining : expense} />
      </div>
      <p className="pace-insight" aria-live="polite">
        {insight ??
          (current
            ? 'Chưa thiết lập ngân sách cho kỳ này.'
            : formatDate(days[0]!.from) + ' – ' + formatDate(days.at(-1)!.to))}
      </p>
      {pace && unreviewedTotal > 0 && (
        <div className="pace-queue" role="note">
          Chưa tính{' '}
          {openQueue ? (
            <button type="button" onClick={openQueue}>
              {queueLabel}
              <Icon name="down" />
            </button>
          ) : (
            queueLabel
          )}
        </div>
      )}
      <PacePlot
        key={remaining ? 'remaining' : 'spent'}
        days={plotDays}
        pace={pace}
        remaining={remaining}
        rate={rate}
        today={today}
        simulated={!!simulating}
      />
      {pace && simulating && unreviewedTotal > 0 && (
        <p className="pace-reconcile-note">
          Mô phỏng chưa tính {formatMoney(unreviewedTotal)} đang chờ phân loại
          hoặc chưa gắn mục đích.
        </p>
      )}
      {pace && (
        <div className="pace-foot">
          {simulating ? (
            <div className="pace-sim">
              <label>
                <span>Mức chi từ ngày mai</span>
                <strong>{formatMoney(rate)}/ngày</strong>
                <input
                  type="range"
                  aria-label="Mức chi từ ngày mai"
                  aria-valuetext={formatMoney(rate) + ' mỗi ngày'}
                  min={0}
                  max={Math.max(
                    1000,
                    Math.ceil(
                      Math.max(pace.average * 1.6, pace.daily * 2) / 1000,
                    ) * 1000,
                  )}
                  value={rate}
                  onChange={
                    /** Adjust the simulated rate only. @param event Slider input. @returns Nothing. */ (
                      event,
                    ) => setSimulation(event.target.valueAsNumber)
                  }
                />
              </label>
              <div>
                <button
                  type="button"
                  onClick={
                    /** Restore the observed average. @returns Nothing. */ () =>
                      setSimulation(Math.round(pace.average))
                  }
                >
                  Về nhịp hiện tại
                </button>
                <button
                  type="button"
                  onClick={
                    /** Divide the remainder across future days. @returns Nothing. */ () =>
                      setSimulation(pace.daily)
                  }
                >
                  Chia đều {pace.future} ngày
                </button>
              </div>
            </div>
          ) : (
            <>
              <div>
                <small>{remaining ? 'Đã chi' : 'Còn lại trong kỳ'}</small>
                <strong>
                  <Vnd value={remaining ? expense : pace.remaining} />
                </strong>
              </div>
              {remaining && (
                <div>
                  <small>Trung bình / ngày</small>
                  <strong>
                    <Vnd value={pace.average} />
                  </strong>
                </div>
              )}
              {canTry ? (
                <button
                  className="pace-daily"
                  type="button"
                  onClick={
                    /** Preview the even spending rate. @returns Nothing. */ () => {
                      setSimulation(pace.daily);
                      setShowSpent(false);
                    }
                  }
                >
                  <small>
                    Từ mai đến {end} <Icon name="arrow" />
                  </small>
                  <strong>
                    <Vnd value={pace.daily} />
                    /ngày
                  </strong>
                </button>
              ) : (
                <div>
                  <small>Hạn mức</small>
                  <strong>
                    <Vnd value={limit} />
                  </strong>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <DataTable days={plotDays} allDays={days} />
    </section>
  );
}
