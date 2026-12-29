/** Purpose: Plot real spending and distinguish a remaining-budget forecast from posted transactions. */
import {
  useId,
  useState,
  type JSX,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { addCalendarDays, formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { createMonotonePath } from '../reports/monotone-path';
import { niceMoneyTicks, tickLabel } from '../reports/chart-scale';
import { projectBalance, type Pace } from './spending-pace';

interface PlotProps {
  days: readonly { from: string; cumulativeExpense: number }[];
  pace: Pace | null;
  remaining: boolean;
  rate: number;
  today: string;
  simulated: boolean;
}

/** Format one calendar label.
 * @param date Local day.
 * @returns Day and month.
 */
function shortDate(date: string): string {
  return formatDate(date).slice(0, 5);
}

/** Render a scalable chart with HTML labels, touch inspection and keyboard access.
 * @param props Daily report, active budget and view options.
 * @returns Interactive plot.
 */
export function PacePlot({
  days,
  pace,
  remaining,
  rate,
  today,
  simulated,
}: PlotProps): JSX.Element {
  const id = useId();
  const [picked, setPicked] = useState<number | null>(null);
  const forecast = remaining && pace ? projectBalance(pace, today, rate) : null;
  const last = days.length - 1;
  const maxIndex = remaining && pace ? pace.days - 1 : last;
  const active = Math.min(picked ?? last, maxIndex);
  const limit = pace?.limit ?? 0;
  const ticks = niceMoneyTicks(
    Math.max(days[last]?.cumulativeExpense ?? 0, pace?.target ?? 0),
  );
  const ceiling = ticks.at(-1) || 1;
  /** Place a day along the time axis. @param i Zero-based date index. @returns Horizontal percentage. */
  function x(i: number): number {
    return remaining && pace
      ? ((i + 1) * 100) / pace.days
      : last === 0
        ? 50
        : (100 * i) / last;
  }
  /** Convert a posted total or remaining amount to the chart scale. @param value VND amount. @returns Vertical percentage. */
  function y(value: number): number {
    return remaining
      ? 100 - (87 * value) / limit
      : 100 - (100 * value) / ceiling;
  }
  /** Describe the point for a given day without projecting any income.
   * @param i Day index.
   * @returns Visible monetary value.
   */
  function amount(i: number): number {
    const day = days[i];
    if (!remaining) return day?.cumulativeExpense ?? 0;
    return day
      ? Math.max(0, limit - day.cumulativeExpense)
      : Math.max(0, Math.round((pace?.remaining ?? 0) - (i - last) * rate));
  }
  const points = remaining ? [{ x: 0, y: 13 }] : [];
  const stride = Math.max(1, Math.ceil(days.length / 650));
  for (let i = 0; i < last; i += stride)
    points.push({ x: x(i), y: y(amount(i)) });
  points.push({ x: x(last), y: y(amount(last)) });
  const line = createMonotonePath(points);
  const currentX = x(last),
    currentY = y(amount(last));
  const endX = forecast ? x(forecast.day - 1) : 0;
  const endY = forecast ? y(forecast.endBalance) : 0;
  const future = forecast && pace?.future && pace.remaining > 0;
  const date = days[active]?.from ?? addCalendarDays(today, active - last);
  const label = active > last ? 'Dự kiến' : remaining ? 'Còn lại' : 'Đã chi';
  const planned = pace ? Math.round((limit * (active + 1)) / pace.days) : null;
  const text =
    label +
    ' ' +
    shortDate(date) +
    ', ' +
    formatMoney(amount(active)) +
    (planned !== null && !remaining
      ? ', kế hoạch ' + formatMoney(planned)
      : '');
  /** Select the nearest day under the pointer. @param event Active mouse or touch position. @returns Nothing. */
  function inspect(event: PointerEvent<HTMLDivElement>): void {
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left) / bounds.width;
    const index = Math.round(
      remaining ? fraction * (maxIndex + 1) - 1 : fraction * last,
    );
    setPicked(Math.max(0, Math.min(index, maxIndex)));
  }
  /** Inspect the series from the keyboard. @param event Navigation key. @returns Nothing. */
  function move(event: KeyboardEvent<HTMLDivElement>): void {
    const indices: Record<string, number> = {
      ArrowLeft: active - 1,
      ArrowDown: active - 1,
      ArrowRight: active + 1,
      ArrowUp: active + 1,
      Home: 0,
      End: maxIndex,
    };
    if (event.key === 'Escape') {
      setPicked(null);
      return;
    }
    const index = indices[event.key];
    if (index === undefined) return;
    event.preventDefault();
    setPicked(Math.max(0, Math.min(maxIndex, index)));
  }
  /** Dismiss the inspector. @returns Nothing. */
  function clear(): void {
    setPicked(null);
  }
  const labels: JSX.Element[] = [];
  if (remaining && pace && forecast) {
    labels.push(
      <span key="first" className="pace-date start">
        {shortDate(days[0]!.from)}
      </span>,
    );
    if (currentX > 15 && currentX < 84)
      labels.push(
        <span
          key="now"
          className="pace-date current"
          style={{ left: currentX + '%' }}
        >
          Hôm nay
        </span>,
      );
    if (forecast.early && endX - currentX > 17 && endX < 83)
      labels.push(
        <span
          key="end"
          className="pace-date expiry"
          style={{ left: endX + '%' }}
        >
          {shortDate(forecast.date)}
        </span>,
      );
    if (pace.days > 1)
      labels.push(
        <span key="last" className="pace-date finish">
          {pace.future
            ? shortDate(addCalendarDays(today, pace.future))
            : 'Hôm nay'}
        </span>,
      );
  } else {
    const count = Math.min(6, days.length);
    for (let i = 0; i < count; i++) {
      const index = count === 1 ? 0 : Math.round((i * last) / (count - 1));
      const day = days[index]!.from;
      const cls =
        count === 1
          ? ''
          : i === 0
            ? 'start'
            : i === count - 1
              ? 'finish'
              : i === 1 || i === count - 2
                ? 'minor'
                : '';
      labels.push(
        <span
          key={day}
          className={'pace-date ' + cls}
          style={{ left: x(index) + '%' }}
        >
          {day === today
            ? 'Hôm nay'
            : days.length > 366
              ? day.slice(0, 7)
              : shortDate(day)}
        </span>,
      );
    }
  }
  return (
    <div
      className={
        'pace-plot ' +
        (remaining ? 'pace-run' : 'pace-spent') +
        (forecast?.early ? ' is-early' : '')
      }
      role="slider"
      aria-label={
        remaining ? 'Ngân sách còn lại theo ngày' : 'Chi tiêu theo ngày'
      }
      tabIndex={0}
      aria-valuemin={1}
      aria-valuemax={maxIndex + 1}
      aria-valuenow={active + 1}
      aria-valuetext={text}
      onPointerMove={inspect}
      onPointerDown={inspect}
      onPointerLeave={clear}
      onBlur={clear}
      onKeyDown={move}
    >
      {remaining ? (
        <>
          <span className="pace-initial">{formatMoney(limit)}</span>
          <div className="pace-ref">
            <span>Kế hoạch</span>
            {Boolean(future) && (
              <span>{simulated ? 'Mô phỏng' : 'Dự phóng'}</span>
            )}
          </div>
        </>
      ) : (
        ticks.map(
          /** Show the right axis. @param tick Tick amount. @returns Grid row and amount. */
          (tick) => (
            <div
              className="pace-rule"
              key={tick}
              style={{ top: y(tick) + '%' }}
            >
              <span>{tickLabel(tick)}</span>
            </div>
          ),
        )
      )}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {remaining && (
          <>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="var(--pace-line)" stopOpacity=".32" />
                <stop
                  offset="1"
                  stopColor="var(--pace-line)"
                  stopOpacity=".02"
                />
              </linearGradient>
            </defs>
            <path d={line + ' V100 H0 Z'} fill={'url(#' + id + ')'} />
            <path
              stroke="var(--pace-guide)"
              strokeWidth="1.8"
              strokeDasharray="1 5"
              d="M0,13 L100,100"
            />
            {Boolean(future) && (
              <>
                <path
                  fill="var(--projection)"
                  fillOpacity=".09"
                  d={`M${currentX},${currentY} L${endX},${endY} V100 H${currentX} Z`}
                />
                <path
                  stroke="var(--projection)"
                  strokeWidth="2.5"
                  strokeDasharray="6 6"
                  d={`M${currentX},${currentY} L${endX},${endY}`}
                />
                <path
                  stroke="var(--pace-guide)"
                  strokeDasharray="2 3"
                  d={`M${currentX},${currentY} V100`}
                />
              </>
            )}
          </>
        )}
        {!remaining && pace && (
          <path
            stroke="var(--pace-guide)"
            strokeWidth="2.2"
            d={`M${x(0)},${y(limit / pace.days)} L${currentX},${y(pace.target)}`}
          />
        )}
        <path fill="none" d={line} stroke="var(--pace-line)" strokeWidth="3" />
      </svg>
      {labels}
      {Boolean(future) && (
        <i
          className="pace-dot projected"
          style={{ left: endX + '%', top: endY + '%' }}
        />
      )}
      {!remaining && planned !== null && (
        <i
          className="pace-dot planned"
          style={{ left: x(active) + '%', top: y(planned) + '%' }}
        />
      )}
      <i
        className="pace-dot"
        style={{ left: x(active) + '%', top: y(amount(active)) + '%' }}
      />
      {picked !== null && (
        <>
          <i className="pace-hair" style={{ left: x(active) + '%' }} />
          <div
            className="pace-tip"
            style={{
              left: `clamp(80px, ${x(active)}%, 100% - 80px)`,
              top: y(amount(active)) < 45 ? '52%' : '0',
            }}
          >
            <span>
              {label} {shortDate(date)}
            </span>
            <strong>{formatMoney(amount(active))}</strong>
            {!remaining && planned !== null && (
              <span>Kế hoạch {formatMoney(planned)}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
