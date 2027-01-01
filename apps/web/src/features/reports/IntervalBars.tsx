/** Purpose: Compare actual incoming and outgoing cash on one scale and open the selected date range. */
import { useState, type JSX } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { getReport } from '../../app/domain/prototype-selectors';
import { Icon } from '../../components/Button';

type Interval = ReturnType<typeof getReport>['intervals'][number];

/** Render the period's largest spending day by default, keeping every interval actionable.
 * @param props Daily or grouped report intervals.
 * @returns Mirrored cash flows and links to the exact underlying transactions.
 */
export function IntervalBars({
  intervals,
}: {
  intervals: Interval[];
}): JSX.Element {
  const [hovered, setHovered] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  let peakIncome = 0,
    peakExpense = 0,
    peakIndex = 0;
  for (const [index, item] of intervals.entries()) {
    peakIncome = Math.max(peakIncome, item.income);
    if (item.expense > peakExpense) {
      peakExpense = item.expense;
      peakIndex = index;
    }
  }
  const activeIndex = hovered ?? selected ?? peakIndex;
  const active = intervals[activeIndex] ?? intervals[peakIndex];
  if (!active)
    return <div className="phase2-empty">Chưa có dữ liệu trong kỳ.</div>;
  const span = peakIncome + peakExpense;
  const axis = span ? Math.max(0.2, Math.min(0.8, peakExpense / span)) : 0.5;
  const scale = span
    ? Math.min(
        peakIncome ? (1 - axis) / peakIncome : Infinity,
        peakExpense ? axis / peakExpense : Infinity,
      )
    : 0;
  const labels = new Set<number>();
  const tickCount = Math.min(intervals.length, 5);
  for (let tick = 0; tick < tickCount; tick += 1)
    labels.add(
      Math.round((tick * (intervals.length - 1)) / Math.max(1, tickCount - 1)),
    );
  const href = `#/wallets/transactions?from=${active.from}&to=${active.to}`;
  return (
    <div className="interval-bars">
      {intervals.length > 31 && <small>Cuộn ngang để xem thêm →</small>}
      <div className="interval-scroll">
        <div
          className="interval-plot"
          onPointerLeave={
            /** Return to the pinned period on exit. @returns Nothing. */ () =>
              setHovered(null)
          }
          style={{
            minWidth:
              intervals.length <= 31 ? 0 : Math.min(intervals.length, 366) * 16,
          }}
        >
          <span
            className="interval-axis"
            style={{ bottom: `${axis * 100}%` }}
          />
          {intervals.map(
            /** Draw a daily pair of bars sharing the same price scale. @param item Interval. @param index Offset. @returns Keyboard-selectable pair. */ (
              item,
              index,
            ) => {
              const date =
                item.from === item.to
                  ? formatDate(item.from).slice(0, 5)
                  : item.label;
              return (
                <button
                  key={item.from}
                  type="button"
                  aria-pressed={index === activeIndex}
                  aria-label={`${item.label}, thu ${formatMoney(item.income)}, chi ${formatMoney(item.expense)}`}
                  onClick={
                    /** Pin this period for inspection. @returns Nothing. */ () =>
                      setSelected(index)
                  }
                  onFocus={
                    /** Show focused figures. @returns Nothing. */ () =>
                      setSelected(index)
                  }
                  onPointerEnter={
                    /** Show the hovered interval for mouse users. @param event Pointer event. @returns Nothing. */ (
                      event,
                    ) => {
                      if (event.pointerType === 'mouse') setHovered(index);
                    }
                  }
                >
                  {item.income > 0 && (
                    <i
                      className="flow-in"
                      style={{
                        bottom: `${axis * 100}%`,
                        height: `${scale * item.income * 100}%`,
                      }}
                    />
                  )}
                  {item.expense > 0 && (
                    <i
                      className="flow-out"
                      style={{
                        top: `${(1 - axis) * 100}%`,
                        height: `${scale * item.expense * 100}%`,
                      }}
                    />
                  )}
                  {labels.has(index) && <small>{date}</small>}
                </button>
              );
            },
          )}
        </div>
      </div>
      <div className="interval-readout" aria-live="polite">
        <a href={href} aria-label={`Xem giao dịch ${active.label}`}>
          <span>
            {activeIndex === peakIndex && peakExpense
              ? active.from === active.to
                ? 'Ngày chi nhiều nhất'
                : 'Kỳ chi nhiều nhất'
              : 'Xem giao dịch'}
          </span>
          <strong>
            {active.from === active.to
              ? active.label
              : formatDate(active.from).slice(0, 5) +
                ' – ' +
                formatDate(active.to).slice(0, 5)}{' '}
            <Icon name="arrow" />
          </strong>
        </a>
        <div>
          <span>
            <i className="flow-in" />
            Thu
          </span>
          <strong>{formatMoney(active.income)}</strong>
        </div>
        <div>
          <span>
            <i className="flow-out" />
            Chi
          </span>
          <strong>{formatMoney(active.expense)}</strong>
        </div>
      </div>
    </div>
  );
}
