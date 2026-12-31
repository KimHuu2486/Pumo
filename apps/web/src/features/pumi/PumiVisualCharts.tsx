/** Purpose: Draw the SVG visuals of Pumi answers: calendar columns, spending projection and money flow. */
import { useState, type JSX, type PointerEvent } from 'react';
import type { ApiPumiVisualDto } from '../../app/adapters/http/pumi-api';
import { niceMoneyTicks } from '../reports/chart-scale';
import {
  axisLabel,
  compactFigure,
  daysApart,
  fullFigure,
  layoutFlow,
} from './pumi-visual-scale';

const WIDTH = 340;
const LEFT = 38;
const RIGHT = 332;
const TOP = 18;
const BOTTOM = 140;

export interface PumiChartProps {
  visual: ApiPumiVisualDto;
  colorOf: (walletId?: string | null) => string | undefined;
}

/** Draws horizontal grid lines with short figures.
 * @param props Tick values and the vertical scale.
 * @returns Grid group.
 */
function Grid({
  ticks,
  y,
}: {
  ticks: number[];
  y: (value: number) => number;
}): JSX.Element {
  return (
    <g aria-hidden="true">
      {ticks.map(
        /** Draws one tick. @param tick Axis value. @returns Line and label. */ (
          tick,
        ) => (
          <g key={tick}>
            <line
              className="pumi-visual-grid"
              x1={LEFT}
              x2={RIGHT}
              y1={y(tick)}
              y2={y(tick)}
            />
            <text
              className="pumi-visual-axis"
              x={LEFT - 5}
              y={y(tick) + 4}
              textAnchor="end"
            >
              {compactFigure(tick)}
            </text>
          </g>
        ),
      )}
    </g>
  );
}

/** Picks at most four round ticks up to the highest value.
 * @param max Highest plotted value.
 * @param unit Unit code of the visual.
 * @returns Ascending axis values.
 */
function ticksFor(max: number, unit: string): number[] {
  const ticks = niceMoneyTicks(max).filter(
    /** Counts need whole ticks. @param tick Axis value. @param index Position. @param all Every tick. @returns Whether to keep it. */ (
      tick,
      index,
      all,
    ) => unit !== 'count' || all.indexOf(tick) === index,
  );
  return ticks.length <= 4
    ? ticks
    : ticks.filter(
        /** Keeps every second tick and the last one. @param _ Axis value. @param index Position. @returns Whether to keep it. */ (
          _,
          index,
        ) => (ticks.length - 1 - index) % 2 === 0,
      );
}

/** Finds the mark below the pointer.
 * @param event Pointer event of the chart.
 * @param count Number of equal slots.
 * @param right Right edge of the last slot.
 * @returns Slot position.
 */
function slotAt(
  event: PointerEvent<SVGSVGElement>,
  count: number,
  right = RIGHT,
): number {
  const box = event.currentTarget.getBoundingClientRect();
  if (count <= 1 || box.width <= 0 || right <= LEFT) {
    return 0;
  }
  const x = ((event.clientX - box.left) / box.width) * WIDTH;
  const raw = Math.floor(((x - LEFT) / (right - LEFT)) * count);
  if (!Number.isFinite(raw)) {
    return 0;
  }
  return Math.min(count - 1, Math.max(0, raw));
}

/** Draws totals in calendar order with the highest one emphasised.
 * @param props Visual of kind columns.
 * @returns Column chart with a readout of the pointed column.
 */
export function PumiColumns({ visual }: PumiChartProps): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const { items, unit, total } = visual;
  const values = items.map(
    /** Reads one height. @param item Column. @returns Value. */ (item) =>
      item.value,
  );
  const highest = values.indexOf(Math.max(...values));
  const ticks = ticksFor(values[highest]!, unit);
  const top = Math.max(ticks.at(-1)!, 1);
  /** Converts a value to a vertical position. @param value Plotted value. @returns Y coordinate. */
  const y = (value: number): number => BOTTOM - (value / top) * (BOTTOM - TOP);
  const slot = (RIGHT - LEFT) / items.length;
  const bar = Math.min(24, Math.max(2, slot - 2));
  const every = items.length <= 8 ? 1 : Math.ceil(items.length / 6);
  const peaks = items
    .filter(
      /** Keeps every column as high as the highest. @param item Column. @returns Tie flag. */ (
        item,
      ) => item.value === values[highest],
    )
    .map(
      /** Names a column. @param item Column. @returns Label. */ (item) =>
        item.label,
    );
  const peakText =
    peaks.length <= 3
      ? peaks.join(' và ')
      : `${peaks[0]} và ${peaks.length - 1} lần khác`;
  return (
    <>
      <svg
        viewBox={`0 0 ${WIDTH} 160`}
        className="pumi-visual-svg"
        role="img"
        aria-label={`${visual.title}. Cao nhất: ${peakText}, ${fullFigure(values[highest]!, unit)}.`}
        onPointerMove={
          /** Points at a column. @param event Pointer event. @returns Nothing. */ (
            event,
          ) => setActive(slotAt(event, items.length))
        }
        onPointerDown={
          /** Selects a column by touch. @param event Pointer event. @returns Nothing. */ (
            event,
          ) => setActive(slotAt(event, items.length))
        }
        onPointerLeave={
          /** Returns to the highest column. @returns Nothing. */ () =>
            setActive(null)
        }
      >
        <Grid ticks={ticks} y={y} />
        {items.map(
          /** Draws one column. @param item Column. @param index Position. @returns Column and optional axis label. */ (
            item,
            index,
          ) => {
            const x = LEFT + slot * index + (slot - bar) / 2;
            const height = BOTTOM - y(item.value);
            const radius = Math.min(4, bar / 2, height);
            return (
              <g key={item.label}>
                {item.value > 0 && (
                  <path
                    className="pumi-visual-column"
                    data-strong={
                      (active === null
                        ? item.value === values[highest]
                        : index === active) || undefined
                    }
                    d={`M${x} ${BOTTOM}v${-(height - radius)}q0 ${-radius} ${radius} ${-radius}h${bar - 2 * radius}q${radius} 0 ${radius} ${radius}v${height - radius}z`}
                  />
                )}
                {index % every === 0 && (
                  <text
                    className="pumi-visual-axis"
                    x={LEFT + slot * (index + 0.5)}
                    y={BOTTOM + 15}
                    textAnchor="middle"
                  >
                    {axisLabel(item.label)}
                  </text>
                )}
              </g>
            );
          },
        )}
        {typeof total === 'number' && (
          <g aria-hidden="true">
            <line
              className="pumi-visual-limit"
              x1={LEFT}
              x2={RIGHT}
              y1={y(total)}
              y2={y(total)}
            />
            <text
              className="pumi-visual-note"
              x={RIGHT}
              y={y(total) - 5}
              textAnchor="end"
            >
              {visual.referenceLabel} {compactFigure(total)}
            </text>
          </g>
        )}
      </svg>
      <p className="pumi-visual-readout">
        {active === null ? `Cao nhất, ${peakText}` : items[active]!.label}:{' '}
        <strong>{fullFigure(values[active ?? highest]!, unit)}</strong>
      </p>
    </>
  );
}

/** Draws spending so far, its straight projection and the budget line.
 * @param props Visual of kind projection.
 * @returns Projection chart, or nothing without projection data.
 */
export function PumiProjection({ visual }: PumiChartProps): JSX.Element | null {
  const [active, setActive] = useState<number | null>(null);
  const { items, projection, total: budget } = visual;
  if (!projection || typeof budget !== 'number') return null;
  const days = Math.max(1, daysApart(projection.from, projection.until));
  const ticks = ticksFor(Math.max(budget, projection.value), visual.unit);
  const top = Math.max(ticks.at(-1)!, 1);
  /** Converts a value to a vertical position. @param value Plotted value. @returns Y coordinate. */
  const y = (value: number): number => BOTTOM - (value / top) * (BOTTOM - TOP);
  /** Converts a day offset to a horizontal position. @param day Days after the start. @returns X coordinate. */
  const x = (day: number): number => LEFT + (day / days) * (RIGHT - LEFT);
  const last = items.length - 1;
  const line = items
    .map(
      /** Adds one point. @param item Day total. @param index Day offset. @returns Path command. */ (
        item,
        index,
      ) => `${index ? 'L' : 'M'}${x(index)} ${y(item.value)}`,
    )
    .join('');
  const exceed = projection.exceedOn
    ? daysApart(projection.from, projection.exceedOn)
    : null;
  const shown = items[active ?? last]!;
  const todayX = Math.min(x(last), RIGHT - 60);
  return (
    <>
      <svg
        viewBox={`0 0 ${WIDTH} 160`}
        className="pumi-visual-svg"
        role="img"
        aria-label={`${visual.title}. Đến hôm nay đã chi ${fullFigure(items[last]!.value, visual.unit)} trên ngân sách ${fullFigure(budget, visual.unit)}, dự kiến cuối kỳ ${fullFigure(projection.value, visual.unit)}.`}
        onPointerMove={
          /** Points at a day. @param event Pointer event. @returns Nothing. */ (
            event,
          ) => setActive(slotAt(event, items.length, x(last)))
        }
        onPointerDown={
          /** Selects a day by touch. @param event Pointer event. @returns Nothing. */ (
            event,
          ) => setActive(slotAt(event, items.length, x(last)))
        }
        onPointerLeave={
          /** Returns to today. @returns Nothing. */ () => setActive(null)
        }
      >
        <Grid ticks={ticks} y={y} />
        <line
          className="pumi-visual-limit"
          x1={LEFT}
          x2={RIGHT}
          y1={y(budget)}
          y2={y(budget)}
        />
        <text className="pumi-visual-note" x={LEFT + 4} y={y(budget) - 5}>
          Ngân sách {compactFigure(budget)}
        </text>
        <path
          className="pumi-visual-area"
          d={`${line}L${x(last)} ${BOTTOM}L${LEFT} ${BOTTOM}Z`}
        />
        <path className="pumi-visual-line" d={line} />
        <line
          className="pumi-visual-forecast"
          x1={x(last)}
          y1={y(items[last]!.value)}
          x2={RIGHT}
          y2={y(projection.value)}
        />
        <circle
          className="pumi-visual-dot"
          cx={x(active ?? last)}
          cy={y(shown.value)}
          r={5}
        />
        <text className="pumi-visual-axis" x={LEFT} y={BOTTOM + 15}>
          {axisLabel(items[0]!.label)}
        </text>
        {todayX > LEFT + 60 && (
          <text
            className="pumi-visual-axis"
            x={todayX}
            y={BOTTOM + 15}
            textAnchor="middle"
          >
            Hôm nay
          </text>
        )}
        <text
          className="pumi-visual-axis"
          x={RIGHT}
          y={BOTTOM + 15}
          textAnchor="end"
        >
          {`${projection.until.slice(8, 10)}/${projection.until.slice(5, 7)}`}
        </text>
      </svg>
      <ul className="pumi-visual-legend">
        <li>
          <i data-mark="line" aria-hidden="true" />
          Đã chi
        </li>
        <li>
          <i data-mark="forecast" aria-hidden="true" />
          Dự kiến cuối kỳ {compactFigure(projection.value)}
        </li>
      </ul>
      <p className="pumi-visual-readout">
        {active === null
          ? exceed === null
            ? 'Đến hôm nay đã chi '
            : `Có thể vượt từ ${projection.exceedOn!.slice(8, 10)}/${projection.exceedOn!.slice(5, 7)}. Đến hôm nay đã chi `
          : `Đến ${shown.label} đã chi `}
        <strong>{fullFigure(shown.value, visual.unit)}</strong>
      </p>
    </>
  );
}

const NODE_HEIGHT = 130;
const FLOW_LEFT = 10;
const FLOW_RIGHT = 140;

/** Draws how income splits into spending and the part that is left.
 * @param props Visual of kind flow and wallet colours.
 * @returns Flow diagram, or nothing without income.
 */
export function PumiFlow({
  visual,
  colorOf,
}: PumiChartProps): JSX.Element | null {
  if (!visual.total) return null;
  const { bands, bottom } = layoutFlow(
    visual.items,
    visual.total,
    NODE_HEIGHT,
    38,
  );
  const height = Math.max(NODE_HEIGHT, bottom) + 4;
  const middle = (FLOW_LEFT + FLOW_RIGHT) / 2;
  return (
    <>
      <p className="pumi-visual-readout">
        Tổng thu <strong>{fullFigure(visual.total, visual.unit)}</strong>
      </p>
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="pumi-visual-svg"
        role="img"
        aria-label={`Tổng thu ${fullFigure(visual.total, visual.unit)} chia thành: ${bands
          .map(
            /** Names one part. @param band Placed part. @returns Label and value. */ (
              band,
            ) =>
              `${band.item.label} ${fullFigure(band.item.value, visual.unit)}`,
          )
          .join(', ')}.`}
      >
        <rect
          className="pumi-visual-income"
          width={FLOW_LEFT}
          height={NODE_HEIGHT}
          rx={2}
        />
        {bands.map(
          /** Draws one band with its label. @param band Placed part. @returns Band, end node and label. */ (
            band,
          ) => {
            const { item, leftTop, rightTop, thickness } = band;
            const color =
              item.status === 'left'
                ? 'var(--line-strong)'
                : (colorOf(item.walletId) ?? 'var(--ink-3)');
            const name =
              item.label.length > 24
                ? `${item.label.slice(0, 23)}…`
                : item.label;
            const textTop = rightTop + Math.max(12, thickness / 2 - 2);
            return (
              <g key={item.label}>
                <path
                  className="pumi-visual-band"
                  fill={color}
                  d={`M${FLOW_LEFT} ${leftTop}C${middle} ${leftTop} ${middle} ${rightTop} ${FLOW_RIGHT} ${rightTop}v${thickness}C${middle} ${rightTop + thickness} ${middle} ${leftTop + thickness} ${FLOW_LEFT} ${leftTop + thickness}Z`}
                />
                <rect
                  x={FLOW_RIGHT}
                  y={rightTop}
                  width={8}
                  height={thickness}
                  rx={2}
                  fill={color}
                />
                <text
                  className="pumi-visual-name"
                  x={FLOW_RIGHT + 18}
                  y={textTop}
                >
                  {name}
                </text>
                <text
                  className="pumi-visual-value"
                  x={FLOW_RIGHT + 18}
                  y={textTop + 16}
                >
                  {fullFigure(item.value, visual.unit)}
                  <tspan className="pumi-visual-share">
                    {`  ${Math.round((item.value / visual.total!) * 100)}%`}
                  </tspan>
                </text>
              </g>
            );
          },
        )}
      </svg>
    </>
  );
}
