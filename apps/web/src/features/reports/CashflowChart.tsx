/** Purpose: Draw daily report series with responsive axes and accessible pointer/keyboard inspection. Input: derived report intervals. Output: SVG chart and exact data table. */
import { useEffect, useId, useRef, useState } from 'react';
import type { JSX, KeyboardEvent, PointerEvent } from 'react';
import { formatMoney } from '../../app/domain/money';
import { getReport } from '../../app/domain/prototype-selectors';
import { createMonotonePath } from './monotone-path';
type Report = ReturnType<typeof getReport>;
interface TrendProps {
  report: Report;
  overview?: boolean;
}
/** Format a ledger date without timezone conversion. @param date ISO date. @param year Whether to include the year. @returns Display date. */
function chartDate(date: string, year = false): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}${year ? `/${date.slice(0, 4)}` : ''}`;
}
/** Describe the actual report period. @param intervals Ordered report intervals. @returns Compact date range or empty text. */
function chartRange(intervals: Report['intervals']): string {
  const first = intervals[0]?.from;
  const last = intervals.at(-1)?.to;
  if (!first || !last) return '';
  if (first === last) return chartDate(first);
  if (first.slice(0, 7) === last.slice(0, 7))
    return `${first.slice(8, 10)}–${chartDate(last)}`;
  const includeYear = first.slice(0, 4) !== last.slice(0, 4);
  return `${chartDate(first, includeYear)}–${chartDate(last, includeYear)}`;
}
/** Choose a readable money-axis step from the actual maximum. @param maximum Largest daily value. @returns Positive step using one, two, or five times a power of ten. */
function chartStep(maximum: number): number {
  const rawStep = (maximum || 1000) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const fraction = rawStep / magnitude;
  return Math.max(
    1,
    (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) *
      magnitude,
  );
}
/** Draw noncumulative daily income/expense series. @param props Derived report and layout. @returns Responsive chart with a single keyboard selection and exact data table. */
export function CashflowChart({
  report,
  overview = false,
}: TrendProps): JSX.Element {
  const id = useId();
  const containerRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [canvasWidth, setCanvasWidth] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  useEffect(
    /** Measure the rendered chart so ticks keep readable spacing. @returns Observer cleanup. */ () => {
      const container = containerRef.current;
      if (!container) return;
      const observer = new ResizeObserver(observeSize);
      /** Read the available chart content width. @param entries Resize measurements. @returns Nothing. */
      function observeSize(entries: ResizeObserverEntry[]): void {
        const entry = entries[0];
        if (entry) setCanvasWidth(entry.contentRect.width);
      }
      observer.observe(container);
      return /** Release the chart observer. @returns Nothing. */ () =>
        observer.disconnect();
    },
    [],
  );
  const width = Math.max(canvasWidth ?? (overview ? 1000 : 740), 180);
  const compact = width < 520;
  const height = compact ? 220 : 240;
  const left = 56;
  const right = width - 14;
  const top = 20;
  const bottom = height - 34;
  const lastIndex = report.intervals.length - 1;
  const activeIndex = Math.max(
    0,
    Math.min(selectedIndex ?? lastIndex, lastIndex),
  );
  const activeInterval = report.intervals[activeIndex];
  const range = chartRange(report.intervals);
  let maximum = 0;
  for (const interval of report.intervals)
    maximum = Math.max(maximum, interval.income, interval.expense);
  const step = chartStep(maximum);
  const tickCount = Math.ceil((maximum || 1000) / step);
  const ceiling = tickCount * step;
  const dateTickCount = Math.min(
    report.intervals.length,
    compact
      ? width < 360
        ? 4
        : 5
      : Math.min(12, Math.floor((right - left) / 62) + 1),
  );
  const selectedDate = activeInterval
    ? activeInterval.from === activeInterval.to
      ? `Ngày ${chartDate(activeInterval.from, true)}`
      : `${chartDate(activeInterval.from, true)} – ${chartDate(activeInterval.to, true)}`
    : '';
  const selectedSummary = activeInterval
    ? `${selectedDate}; Thu ${formatMoney(activeInterval.income)}; Chi ${formatMoney(activeInterval.expense)}`
    : 'Chưa có số liệu';
  const markerIndices =
    selectedIndex !== null && activeIndex !== lastIndex
      ? [lastIndex, activeIndex]
      : [lastIndex];
  /** Convert an interval index to a horizontal coordinate. @param index Interval index. @returns SVG x coordinate. */
  function x(index: number): number {
    return left + (index * (right - left)) / Math.max(lastIndex, 1);
  }
  /** Convert a monetary total to a vertical coordinate. @param value Monetary total. @returns SVG y coordinate. */
  function y(value: number): number {
    return bottom - (value / ceiling) * (bottom - top);
  }
  /** Interpolate every exact daily point without overshoot. @param type Income or expense. @returns Shape-preserving SVG path. */
  function seriesPath(type: 'income' | 'expense'): string {
    return createMonotonePath(
      report.intervals.map(
        /** Map one day to one plotted point. @param interval Daily totals. @param index Day index. @returns Coordinate pair. */ (
          interval,
          index,
        ) => ({ x: x(index), y: y(interval[type]) }),
      ),
    );
  }
  const incomePath = seriesPath('income');
  const expensePath = seriesPath('expense');
  /** Select the date nearest a pointer, preserving vertical touch scrolling. @param event Pointer position in the chart. @returns Nothing. */
  function selectPointer(event: PointerEvent<HTMLDivElement>): void {
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!bounds || !bounds.width || lastIndex < 0) return;
    const position = ((event.clientX - bounds.left) / bounds.width) * width;
    setSelectedIndex(
      Math.max(
        0,
        Math.min(
          lastIndex,
          Math.round(((position - left) / (right - left)) * lastIndex),
        ),
      ),
    );
  }
  /** Focus the shared chart control and inspect a clicked or touched day. @param event Pointer press. @returns Nothing. */
  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    event.currentTarget.focus({ preventScroll: true });
    selectPointer(event);
  }
  /** Reveal the current date when keyboard focus enters the chart. @returns Nothing. */
  function handleFocus(): void {
    if (selectedIndex === null && lastIndex >= 0) setSelectedIndex(lastIndex);
  }
  /** Navigate dates through one tab stop. @param event Arrow, Home, or End keyboard input. @returns Nothing. */
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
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
    if (lastIndex >= 0)
      setSelectedIndex(Math.max(0, Math.min(lastIndex, next)));
  }
  return (
    <section
      ref={containerRef}
      className={`card trend-card ${overview ? 'overview-chart' : ''}`}
    >
      <div className="chart-heading">
        <h2>
          {overview ? 'Biến động thu chi' : 'Biến động thu/chi'}
          {range ? ` · ${range}` : ''}
        </h2>
        {overview && (
          <span className="caption chart-context">Theo ngày · Nghìn ₫</span>
        )}
        <div className="chart-legend">
          <span>
            <i className="income-dot" />
            Thu
          </span>
          <span>
            <i className="expense-dot" />
            Chi
          </span>
        </div>
      </div>
      {!overview && (
        <>
          <p className="caption">Theo từng ngày · Không lũy kế</p>
          <p className="chart-unit caption">Nghìn ₫</p>
        </>
      )}
      <div
        className="chart-interaction"
        tabIndex={lastIndex >= 0 ? 0 : -1}
        role="slider"
        aria-label="Biểu đồ thu chi theo ngày"
        aria-orientation="horizontal"
        aria-valuemin={1}
        aria-valuemax={Math.max(1, report.intervals.length)}
        aria-valuenow={activeIndex + 1}
        aria-valuetext={selectedSummary}
        aria-disabled={lastIndex < 0}
        aria-describedby={`${id}-keyboard-hint`}
        onPointerMove={selectPointer}
        onPointerDown={handlePointerDown}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
      >
        <svg
          ref={svgRef}
          className={`trend-svg ${compact ? 'compact-chart' : ''}`}
          style={{ height }}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`${id}-income`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#39B96B" stopOpacity=".17" />
              <stop offset="100%" stopColor="#D9FAD1" stopOpacity=".08" />
            </linearGradient>
            <linearGradient id={`${id}-expense`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#A4EC54" stopOpacity=".27" />
              <stop offset="100%" stopColor="#DDFBBD" stopOpacity=".15" />
            </linearGradient>
          </defs>
          {Array.from(
            { length: tickCount + 1 },
            /** Draw one actual-scale money tick. @param unused Unused entry. @param index Tick index. @returns Grid and monetary label in thousands. */ (
              unused,
              index,
            ) => (
              <g key={index}>
                <line
                  x1={left}
                  x2={right}
                  y1={y(index * step)}
                  y2={y(index * step)}
                  stroke="#EAEDEA"
                />
                <text x={left - 10} y={y(index * step) + 5} textAnchor="end">
                  {new Intl.NumberFormat('vi-VN', {
                    maximumFractionDigits: 3,
                  }).format((index * step) / 1000)}
                </text>
              </g>
            ),
          )}
          {lastIndex >= 0 && (
            <>
              <path
                data-area="expense"
                d={`${expensePath} L${x(lastIndex)},${bottom} L${left},${bottom} Z`}
                fill={`url(#${id}-expense)`}
              />
              <path
                data-area="income"
                d={`${incomePath} L${x(lastIndex)},${bottom} L${left},${bottom} Z`}
                fill={`url(#${id}-income)`}
              />
              <path
                data-series="income"
                data-points={report.intervals.length}
                d={incomePath}
                fill="none"
                stroke="#005D3F"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <path
                data-series="expense"
                data-points={report.intervals.length}
                d={expensePath}
                fill="none"
                stroke="#67D518"
                strokeWidth="3"
                strokeDasharray="6 4"
                strokeLinejoin="round"
              />
              {selectedIndex !== null && (
                <line
                  x1={x(activeIndex)}
                  x2={x(activeIndex)}
                  y1={top}
                  y2={bottom}
                  stroke="#8FA399"
                  strokeDasharray="3 4"
                />
              )}
              {markerIndices.map(
                /** Mark only the end and inspected day. @param index Daily interval index. @returns Distinct series markers. */ (
                  index,
                ) => (
                  <g key={index} data-chart-point={index + 1}>
                    <circle
                      cx={x(index)}
                      cy={y(report.intervals[index]?.income ?? 0)}
                      r="5"
                      fill="#005D3F"
                      stroke="white"
                      strokeWidth="2"
                    />
                    <rect
                      x={x(index) - 5}
                      y={y(report.intervals[index]?.expense ?? 0) - 5}
                      width="10"
                      height="10"
                      fill="#67D518"
                      stroke="white"
                      strokeWidth="2"
                    />
                  </g>
                ),
              )}
            </>
          )}
          {Array.from(
            { length: dateTickCount },
            /** Space date labels evenly while preserving all plotted days. @param unused Unused entry. @param tick Tick index. @returns Date label. */ (
              unused,
              tick,
            ) => {
              const index = Math.round(
                (tick * lastIndex) / Math.max(dateTickCount - 1, 1),
              );
              const interval = report.intervals[index];
              return interval ? (
                <text
                  key={interval.from}
                  x={x(index)}
                  y={height - 9}
                  textAnchor={tick === dateTickCount - 1 ? 'end' : 'middle'}
                >
                  {chartDate(interval.from)}
                </text>
              ) : null;
            },
          )}
        </svg>
        {selectedIndex !== null && activeInterval && (
          <div
            className="chart-selection"
            style={{
              left: `clamp(100px, ${(x(activeIndex) / width) * 100}%, calc(100% - 100px))`,
            }}
          >
            <strong className="chart-selection-date">{selectedDate}</strong>
            <span className="chart-selection-values">
              <span>Thu: {formatMoney(activeInterval.income)}</span>
              <span>Chi: {formatMoney(activeInterval.expense)}</span>
            </span>
          </div>
        )}
      </div>
      <p id={`${id}-keyboard-hint`} className="chart-keyboard-hint">
        Dùng phím mũi tên để chọn ngày, Home về ngày đầu, End đến ngày cuối. Có
        thể chạm hoặc rê chuột để xem thu chi.
      </p>
      <span
        className="chart-keyboard-hint"
        aria-live="polite"
        aria-atomic="true"
      >
        {selectedIndex !== null ? selectedSummary : ''}
      </span>
      {!overview && <p className="caption chart-axis">Ngày</p>}
      <details className="chart-data">
        <summary>Xem số liệu biểu đồ</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Thu</th>
                <th>Chi</th>
              </tr>
            </thead>
            <tbody>
              {report.intervals.map(
                /** Render the exact daily totals for accessible inspection. @param interval Daily totals. @returns Table row. */ (
                  interval,
                ) => (
                  <tr key={interval.from}>
                    <td>{interval.label}</td>
                    <td>{formatMoney(interval.income)}</td>
                    <td>{formatMoney(interval.expense)}</td>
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
