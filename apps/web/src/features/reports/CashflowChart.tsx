/** Purpose: Draw two-mode (period and date-range) cumulative cashflow charts with direct labels, interactive crosshair and accessible data table. */
import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, JSX, KeyboardEvent, PointerEvent } from 'react';
import { formatMoney } from '../../app/domain/money';
import { getReport } from '../../app/domain/prototype-selectors';
import { niceMoneyTicks } from './chart-scale';
import { createMonotonePath } from './monotone-path';

type Report = ReturnType<typeof getReport>;

export interface CashflowPeriodContext {
  start: string;
  end: string;
  today: string;
  limitTotal: number;
}

export interface TrendProps {
  report: Report;
  variant?: 'period' | 'range';
  period?: CashflowPeriodContext;
  intro?: boolean;
}

const millionFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

const numberFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});

/** Format a YYYY-MM-DD date as DD/MM or DD/MM/YYYY without timezone drift.
 * @param date ISO date string.
 * @param year Whether to append the four-digit year.
 * @returns Compact Vietnamese date label.
 */
function chartDate(date: string, year = false): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}${year ? `/${date.slice(0, 4)}` : ''}`;
}

/** Format a VND amount in millions for compact Y-axis ticks and direct endpoint labels.
 * @param value Whole VND amount.
 * @returns Localized million string (e.g. "2,45" or "0").
 */
function formatMillions(value: number): string {
  if (value === 0) return '0';
  return millionFormatter.format(value / 1_000_000);
}

/** Compute whole UTC calendar days between two YYYY-MM-DD dates.
 * @param start Start ISO date.
 * @param end End ISO date.
 * @returns Day difference (end - start).
 */
function diffDays(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
}

/** Add whole calendar days to a YYYY-MM-DD date string.
 * @param iso Base ISO date.
 * @param days Days to add.
 * @returns Resulting YYYY-MM-DD date string.
 */
function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** Render cumulative income and expense series in period or custom date-range mode.
 * @param props Derived report, chart variant, optional period metadata and intro animation flag.
 * @returns Accessible SVG chart, floating tooltip and collapsible data table.
 */
export function CashflowChart({
  report,
  variant = 'range',
  period,
  intro = false,
}: TrendProps): JSX.Element {
  const id = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [stageWidth, setStageWidth] = useState<number>(640);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(
    /** Observe stage width so ticks and tooltip positioning stay responsive. @returns ResizeObserver cleanup. */ () => {
      const node = stageRef.current;
      if (!node || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(
        /** Capture latest container width. @param entries Resize measurements. @returns Nothing. */ (
          entries,
        ) => {
          const width = entries[0]?.contentRect.width;
          if (width && width > 0) setStageWidth(width);
        },
      );
      observer.observe(node);
      return /** Disconnect chart resize observer. @returns Nothing. */ () =>
        observer.disconnect();
    },
    [],
  );

  const isPeriod = variant === 'period' && Boolean(period);
  const plotted =
    isPeriod && period
      ? report.intervals.filter(
          /** Keep intervals up through today in period mode. @param item Daily report interval. @returns True when on or before today. */ (
            item,
          ) => item.from <= period.today,
        )
      : report.intervals;
  const intervals = plotted.length > 0 ? plotted : report.intervals;
  const lastIndex = intervals.length - 1;
  const activeIndex = Math.max(
    0,
    Math.min(selectedIndex ?? lastIndex, Math.max(0, lastIndex)),
  );
  const activeInterval = intervals[activeIndex];
  const isInspecting =
    selectedIndex !== null &&
    (isHovered || isFocused) &&
    Boolean(activeInterval);

  const width = Math.max(Math.round(stageWidth), 280);
  const compact = width < 460;
  const height = compact ? 236 : 254;
  const marginLeft = 36;
  const marginRight = compact ? 68 : 88;
  const marginTop = 16;
  const marginBottom = 26;
  const innerWidth = Math.max(120, width - marginLeft - marginRight);
  const innerHeight = height - marginTop - marginBottom;

  let peakValue = 0;
  for (const item of intervals) {
    peakValue = Math.max(
      peakValue,
      item.cumulativeIncome,
      item.cumulativeExpense,
    );
  }
  if (isPeriod && period && period.limitTotal > 0) {
    peakValue = Math.max(peakValue, period.limitTotal);
  }
  const yTicks = niceMoneyTicks(peakValue);
  const yMax = yTicks[yTicks.length - 1] ?? 100_000;

  const periodTotalDays =
    isPeriod && period ? Math.max(1, diffDays(period.start, period.end)) : 1;

  /** Map a plotted interval index to its SVG x coordinate.
   * @param index Index inside intervals.
   * @returns Horizontal SVG coordinate.
   */
  function xAt(index: number): number {
    if (isPeriod && period) {
      const day = intervals[index]?.from ?? period.start;
      const offset = Math.max(
        0,
        Math.min(periodTotalDays, diffDays(period.start, day)),
      );
      return marginLeft + (offset / periodTotalDays) * innerWidth;
    }
    return marginLeft + (index / Math.max(1, lastIndex)) * innerWidth;
  }

  /** Map a calendar date string inside the current period to its SVG x coordinate.
   * @param iso Date string YYYY-MM-DD.
   * @returns Horizontal SVG coordinate.
   */
  function xForPeriodDate(iso: string): number {
    if (!period) return marginLeft;
    const offset = Math.max(
      0,
      Math.min(periodTotalDays, diffDays(period.start, iso)),
    );
    return marginLeft + (offset / periodTotalDays) * innerWidth;
  }

  /** Map a VND value to its SVG y coordinate.
   * @param value Amount in VND.
   * @returns Vertical SVG coordinate.
   */
  function yAt(value: number): number {
    return marginTop + innerHeight - (value / yMax) * innerHeight;
  }

  const incomePoints = intervals.map(
    /** Convert daily cumulative income to SVG point. @param item Interval. @param idx Index. @returns SVG coordinate. */ (
      item,
      idx,
    ) => ({ x: xAt(idx), y: yAt(item.cumulativeIncome) }),
  );
  const expensePoints = intervals.map(
    /** Convert daily cumulative expense to SVG point. @param item Interval. @param idx Index. @returns SVG coordinate. */ (
      item,
      idx,
    ) => ({ x: xAt(idx), y: yAt(item.cumulativeExpense) }),
  );

  const incomePath = createMonotonePath(incomePoints);
  const expensePath = createMonotonePath(expensePoints);
  const firstX = incomePoints[0]?.x ?? marginLeft;
  const lastX = incomePoints[incomePoints.length - 1]?.x ?? marginLeft;
  const baselineY = yAt(0);
  const incomeAreaPath =
    incomePath && incomePoints.length > 0
      ? `${incomePath} L${lastX},${baselineY} L${firstX},${baselineY} Z`
      : '';

  const lastInterval = intervals[lastIndex];
  let yIncomeEnd = lastInterval
    ? yAt(lastInterval.cumulativeIncome)
    : baselineY;
  let yExpenseEnd = lastInterval
    ? yAt(lastInterval.cumulativeExpense)
    : baselineY;
  if (Math.abs(yIncomeEnd - yExpenseEnd) < 24) {
    const mid = (yIncomeEnd + yExpenseEnd) / 2;
    if (yIncomeEnd <= yExpenseEnd) {
      yIncomeEnd = Math.max(marginTop + 10, mid - 12);
      yExpenseEnd = Math.min(marginTop + innerHeight - 4, mid + 12);
    } else {
      yExpenseEnd = Math.max(marginTop + 10, mid - 12);
      yIncomeEnd = Math.min(marginTop + innerHeight - 4, mid + 12);
    }
  }

  const xTickCount = compact ? 4 : 5;
  const xTicks: { key: string; x: number; label: string }[] = [];
  if (isPeriod && period) {
    for (let t = 0; t < xTickCount; t += 1) {
      const dayOffset = Math.round((t / (xTickCount - 1)) * periodTotalDays);
      const iso = addDays(period.start, dayOffset);
      xTicks.push({
        key: iso,
        x: xForPeriodDate(iso),
        label: chartDate(iso),
      });
    }
  } else if (intervals.length > 0) {
    const count = Math.min(intervals.length, xTickCount);
    for (let t = 0; t < count; t += 1) {
      const idx =
        count === 1
          ? 0
          : Math.round((t / (count - 1)) * Math.max(0, lastIndex));
      const item = intervals[idx];
      if (item) {
        xTicks.push({
          key: `${item.from}-${idx}`,
          x: xAt(idx),
          label: chartDate(item.from),
        });
      }
    }
  }

  const todayX = isPeriod && period ? xForPeriodDate(period.today) : null;
  const futureWidth =
    todayX !== null ? Math.max(0, marginLeft + innerWidth - todayX) : 0;
  const showLimit = isPeriod && period && period.limitTotal > 0;
  const limitY = showLimit && period ? yAt(period.limitTotal) : null;

  const selectedDate = activeInterval
    ? `Ngày ${chartDate(activeInterval.from, true)}`
    : '';
  const selectedSummary = activeInterval
    ? `${selectedDate}; Thu ngày ${formatMoney(activeInterval.income)}; Chi ngày ${formatMoney(activeInterval.expense)}; Cộng dồn Thu ${formatMoney(activeInterval.cumulativeIncome)}; Chi ${formatMoney(activeInterval.cumulativeExpense)}`
    : 'Chưa có số liệu';

  /** Select the nearest plotted interval to the pointer horizontal position.
   * @param event Pointer move or pointer down event.
   * @returns Nothing.
   */
  function selectPointer(event: PointerEvent<HTMLDivElement>): void {
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || lastIndex < 0) return;
    const vx = ((event.clientX - bounds.left) / bounds.width) * width;
    let bestIndex = 0;
    let bestDist = Infinity;
    for (let i = 0; i <= lastIndex; i += 1) {
      const dist = Math.abs(xAt(i) - vx);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    }
    setIsHovered(true);
    setSelectedIndex(bestIndex);
  }

  /** Focus the chart region and inspect the tapped day.
   * @param event Pointer down event.
   * @returns Nothing.
   */
  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    event.currentTarget.focus({ preventScroll: true });
    selectPointer(event);
  }

  /** Enable keyboard inspection starting from the latest day.
   * @returns Nothing.
   */
  function handleFocus(): void {
    setIsFocused(true);
    if (selectedIndex === null && lastIndex >= 0) setSelectedIndex(lastIndex);
  }

  /** Clear keyboard inspection when focus leaves.
   * @returns Nothing.
   */
  function handleBlur(): void {
    setIsFocused(false);
  }

  /** Clear pointer hover tooltip when pointer exits.
   * @returns Nothing.
   */
  function handlePointerLeave(): void {
    setIsHovered(false);
  }

  /** Move selected date using arrow, Home, End or Escape keys.
   * @param event Keyboard event.
   * @returns Nothing.
   */
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      setIsHovered(false);
      setIsFocused(false);
      setSelectedIndex(null);
      return;
    }
    let next = activeIndex;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        next -= 1;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        next += 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = lastIndex;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (lastIndex >= 0) {
      setIsFocused(true);
      setSelectedIndex(Math.max(0, Math.min(lastIndex, next)));
    }
  }

  const activeX = activeInterval ? xAt(activeIndex) : marginLeft;
  const tipLeft =
    activeX + 216 <= width ? activeX + 14 : Math.max(4, activeX - 210);
  const tipTop = activeInterval
    ? Math.max(
        4,
        Math.min(
          height - 110,
          Math.min(
            yAt(activeInterval.cumulativeIncome),
            yAt(activeInterval.cumulativeExpense),
          ) - 24,
        ),
      )
    : 8;

  const heading = isPeriod
    ? 'Thu và chi cộng dồn trong kỳ'
    : 'Thu và chi cộng dồn';

  return (
    <section className="cashflow-panel" aria-labelledby={`${id}-heading`}>
      <div className="cashflow-head">
        <div>
          <h2 id={`${id}-heading`}>{heading}</h2>
          <p className="cashflow-unit">Đơn vị: triệu đồng</p>
        </div>
        <div className="cashflow-legend" aria-hidden="true">
          <span>
            <i
              className="cashflow-sw"
              style={{ '--c': 'var(--chart-series-income)' } as CSSProperties}
            />
            Thu
          </span>
          <span>
            <i
              className="cashflow-sw"
              style={{ '--c': 'var(--chart-series-expense)' } as CSSProperties}
            />
            Chi
          </span>
          {showLimit && (
            <span>
              <i className="cashflow-sw-dash" />
              Tổng hạn mức
            </span>
          )}
        </div>
      </div>

      <div
        ref={stageRef}
        className="cashflow-stage"
        tabIndex={lastIndex >= 0 ? 0 : -1}
        role="slider"
        aria-label="Biểu đồ thu và chi cộng dồn. Dùng phím mũi tên để xem từng ngày."
        aria-orientation="horizontal"
        aria-valuemin={1}
        aria-valuemax={Math.max(1, intervals.length)}
        aria-valuenow={activeIndex + 1}
        aria-valuetext={selectedSummary}
        aria-disabled={lastIndex < 0}
        onPointerMove={selectPointer}
        onPointerDown={handlePointerDown}
        onPointerLeave={handlePointerLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      >
        <svg
          ref={svgRef}
          className="cashflow-svg"
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
        >
          {isPeriod && todayX !== null && futureWidth > 0 && (
            <rect
              className="cashflow-future"
              x={todayX}
              y={marginTop}
              width={futureWidth}
              height={innerHeight}
            />
          )}

          {yTicks.map(
            /** Render one horizontal gridline and million-VND Y tick label. @param tick Tick value in VND. @returns SVG gridline group. */ (
              tick,
            ) => (
              <g key={tick}>
                <line
                  className="cashflow-grid-line"
                  x1={marginLeft}
                  x2={marginLeft + innerWidth}
                  y1={yAt(tick)}
                  y2={yAt(tick)}
                />
                <text
                  className="cashflow-axis-t"
                  x={marginLeft - 8}
                  y={yAt(tick) + 4}
                  textAnchor="end"
                >
                  {formatMillions(tick)}
                </text>
              </g>
            ),
          )}

          {xTicks.map(
            /** Render one X-axis calendar date tick label. @param tick Tick coordinate and label. @returns SVG text element. */ (
              tick,
            ) => (
              <text
                key={tick.key}
                className="cashflow-axis-t"
                x={tick.x}
                y={height - 6}
                textAnchor="middle"
              >
                {tick.label}
              </text>
            ),
          )}

          {showLimit && limitY !== null && period && (
            <>
              <line
                className="cashflow-limit"
                x1={marginLeft}
                x2={marginLeft + innerWidth}
                y1={limitY}
                y2={limitY}
              />
              <text
                className="cashflow-end-s"
                x={marginLeft + innerWidth + 8}
                y={limitY + 4}
              >
                Hạn mức {formatMillions(period.limitTotal)}
              </text>
            </>
          )}

          {isPeriod && todayX !== null && (
            <>
              <line
                className="cashflow-today-line"
                x1={todayX}
                x2={todayX}
                y1={marginTop}
                y2={marginTop + innerHeight}
              />
              <text
                className="cashflow-axis-t"
                x={
                  todayX + 54 <= marginLeft + innerWidth
                    ? todayX + 6
                    : todayX - 6
                }
                y={marginTop + 12}
                textAnchor={
                  todayX + 54 <= marginLeft + innerWidth ? 'start' : 'end'
                }
              >
                Hôm nay
              </text>
            </>
          )}

          {incomeAreaPath && (
            <path
              className={`cashflow-area${intro ? ' is-draw' : ''}`}
              d={incomeAreaPath}
              fill="var(--chart-series-income)"
            />
          )}

          {incomePath && (
            <path
              className={`cashflow-ln${intro ? ' is-draw' : ''}`}
              pathLength={intro ? 1 : undefined}
              d={incomePath}
              stroke="var(--chart-series-income)"
            />
          )}

          {expensePath && (
            <path
              className={`cashflow-ln${intro ? ' is-draw' : ''}`}
              pathLength={intro ? 1 : undefined}
              d={expensePath}
              stroke="var(--chart-series-expense)"
            />
          )}

          {lastInterval && (
            <>
              <circle
                className="cashflow-mk"
                cx={lastX}
                cy={yAt(lastInterval.cumulativeIncome)}
                r={4.5}
                fill="var(--chart-series-income)"
              />
              <circle
                className="cashflow-mk"
                cx={lastX}
                cy={yAt(lastInterval.cumulativeExpense)}
                r={4.5}
                fill="var(--chart-series-expense)"
              />
              <text className="cashflow-end-t" x={lastX + 8} y={yIncomeEnd + 4}>
                Thu {formatMillions(lastInterval.cumulativeIncome)}
              </text>
              <text
                className="cashflow-end-t"
                x={lastX + 8}
                y={yExpenseEnd + 4}
              >
                Chi {formatMillions(lastInterval.cumulativeExpense)}
              </text>
            </>
          )}

          {isInspecting && activeInterval && (
            <g>
              <line
                className="cashflow-xh"
                x1={activeX}
                x2={activeX}
                y1={marginTop}
                y2={marginTop + innerHeight}
              />
              <circle
                className="cashflow-mk"
                cx={activeX}
                cy={yAt(activeInterval.cumulativeIncome)}
                r={5}
                fill="var(--chart-series-income)"
              />
              <circle
                className="cashflow-mk"
                cx={activeX}
                cy={yAt(activeInterval.cumulativeExpense)}
                r={5}
                fill="var(--chart-series-expense)"
              />
            </g>
          )}
        </svg>

        {isInspecting && activeInterval && (
          <div
            className="cashflow-tip"
            role="presentation"
            style={{ left: tipLeft, top: tipTop }}
          >
            <strong>{selectedDate}</strong>
            <div className="cashflow-tip-row">
              <span>
                <i
                  className="cashflow-tip-dot"
                  style={
                    { '--c': 'var(--chart-series-income)' } as CSSProperties
                  }
                />
                Thu ngày
              </span>
              <span>{numberFormatter.format(activeInterval.income)}</span>
            </div>
            <div className="cashflow-tip-row">
              <span>
                <i
                  className="cashflow-tip-dot"
                  style={
                    { '--c': 'var(--chart-series-expense)' } as CSSProperties
                  }
                />
                Chi ngày
              </span>
              <span>{numberFormatter.format(activeInterval.expense)}</span>
            </div>
            <div className="cashflow-tip-row cashflow-tip-row--cum">
              <span>Cộng dồn</span>
              <span>
                {numberFormatter.format(activeInterval.cumulativeIncome)} /{' '}
                {numberFormatter.format(activeInterval.cumulativeExpense)}
              </span>
            </div>
          </div>
        )}
      </div>

      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {isInspecting ? selectedSummary : ''}
      </span>

      <details className="cashflow-data">
        <summary>Xem bảng số liệu</summary>
        <div className="cashflow-table-scroll">
          <table>
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Thu trong ngày</th>
                <th>Chi trong ngày</th>
                <th>Thu cộng dồn</th>
                <th>Chi cộng dồn</th>
              </tr>
            </thead>
            <tbody>
              {intervals.map(
                /** Render exact daily and cumulative figures for accessible inspection. @param interval Daily totals. @returns Table row. */ (
                  interval,
                ) => (
                  <tr key={interval.from}>
                    <td>{interval.label}</td>
                    <td>{formatMoney(interval.income)}</td>
                    <td>{formatMoney(interval.expense)}</td>
                    <td>{formatMoney(interval.cumulativeIncome)}</td>
                    <td>{formatMoney(interval.cumulativeExpense)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
