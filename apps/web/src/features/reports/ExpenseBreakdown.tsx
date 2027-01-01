/** Purpose: Render proportional expense segments and drill-down links. Input: live report. Output: accessible composition chart. */
import { useState, type JSX, type MouseEvent } from 'react';
import { formatMoney } from '../../app/domain/money';
import { needsTexture, textureFlags } from '../../app/domain/palette';
import { getReport } from '../../app/domain/prototype-selectors';
type Report = ReturnType<typeof getReport>;
export interface ExpenseBreakdownSlice {
  kind: 'source' | 'purpose' | 'goal' | 'unclassified';
  id?: string;
}
interface CompositionProps {
  report: Report;
  sources?: readonly { id: string; name: string; color?: string }[] | undefined;
  onSelect: (slice: ExpenseBreakdownSlice) => void;
}
/** Maps a breakdown entry to its explicit slice kind and target identifier.
 * @param part Breakdown item from local or server report.
 * @returns Explicit slice descriptor.
 */
function resolveSlice(
  part: Report['breakdown'][number],
): ExpenseBreakdownSlice {
  if ('goalId' in part && part.goalId) {
    return { kind: 'goal', id: part.goalId };
  }
  if (part.purposeId === 'pending') {
    return { kind: 'unclassified' };
  }
  return { kind: 'purpose', id: part.purposeId };
}
/** Draw an expense ring with interactive purpose legend. @param props Report and drill-down callback. @returns Composition chart. */
export function ExpenseBreakdown({
  report,
  onSelect,
  sources,
}: CompositionProps): JSX.Element {
  const [highlight, setHighlight] = useState<number | null>(null);
  const circumference = 2 * Math.PI * 82;

  const [bySource, setBySource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const sourceMode = bySource && !!sources;
  const wallets: Report['breakdown'] = [];
  if (sourceMode) {
    const totals = new Map<string, number>();
    for (const tx of report.transactions)
      if (tx.type === 'expense')
        totals.set(tx.sourceId, (totals.get(tx.sourceId) ?? 0) + tx.amount);
    for (const wallet of sources) {
      const amount = totals.get(wallet.id);
      if (amount)
        wallets.push({
          purposeId: wallet.id,
          name: wallet.name,
          amount,
          color: wallet.color || '#13835d',
        });
    }
  }
  const palette = ['#15875f', '#438de1', '#e08127', '#ad61bc', '#cb496a'];
  const used = new Set<string>();
  for (const wallet of wallets) {
    if (used.has(wallet.color)) {
      for (const color of palette)
        if (!used.has(color)) {
          wallet.color = color;
          break;
        }
    }
    used.add(wallet.color);
  }
  const sorted = [...(sourceMode ? wallets : report.breakdown)].sort(
    /** List the largest expense first. @param a First purpose. @param b Second purpose. @returns Sort order. */ (
      a,
      b,
    ) => b.amount - a.amount,
  );

  const parts = sorted.slice(0, expanded ? sorted.length : 5);
  const folded = parts.length < sorted.length;
  if (folded) {
    let amount = 0;
    for (const item of sorted.slice(5)) amount += item.amount;
    parts.push({
      purposeId: 'other',
      name: 'Khác (' + (sorted.length - 5) + ')',
      amount,
      color: '#86938e',
    });
  }
  const active = parts[highlight ?? 0] ?? parts[0];
  const textured = textureFlags(
    parts.map(
      /** Read one arc color. @param part Purpose total. @returns Color. */ (
        part,
      ) => part.color,
    ),
  );
  // On a ring the last arc also touches the first one.
  const last = parts.length - 1;
  if (
    last > 1 &&
    !textured[0] &&
    !textured[last] &&
    !textured[last - 1] &&
    needsTexture(parts[last]!.color, parts[0]!.color)
  ) {
    textured[last] = true;
  }
  /** Open transactions for the selected slice. @param event Legend button event. @returns No value. */
  function drill(event: MouseEvent<HTMLButtonElement>): void {
    const kind = event.currentTarget.dataset.sliceKind;
    const id = event.currentTarget.dataset.sliceId || undefined;
    if (kind === 'other') {
      setExpanded(true);
      setHighlight(null);
    } else if (kind === 'unclassified') {
      onSelect({ kind });
    } else if (
      (kind === 'source' || kind === 'purpose' || kind === 'goal') &&
      id
    ) {
      onSelect({ kind, id });
    }
  }
  return (
    <section className="card composition-card">
      <h2>Cơ cấu chi</h2>
      {sources && report.expense > 0 && (
        <div
          className="overview-switch report-sources"
          role="group"
          aria-label="Nhóm khoản chi"
        >
          {[false, true].map(
            /** Select a grouping. @param source Whether grouped by source. @returns Group switch. */ (
              source,
            ) => (
              <button
                type="button"
                key={String(source)}
                aria-pressed={sourceMode === source}
                onClick={
                  /** Reset category expansion. @returns Nothing. */ () => {
                    setBySource(source);
                    setExpanded(false);
                    setHighlight(null);
                  }
                }
              >
                {source ? 'Ví nguồn' : 'Mục đích'}
              </button>
            ),
          )}
        </div>
      )}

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
            <defs>
              <pattern
                id="donut-stripes"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect className="donut-stripe" width="4" height="8" />
              </pattern>
            </defs>
            {parts.map(
              /** Draw one proportional expense arc, with stripes when it matches its neighbour. @param part Purpose total. @param index Segment position. @returns Ring segment. */ (
                part,
                index,
              ) => {
                const share = part.amount / report.expense;
                const start = parts
                  .slice(0, index)
                  .reduce(
                    /** Sum preceding arc proportions. @param sum Current proportion. @param item Preceding purpose. @returns Combined proportion. */ (
                      sum,
                      item,
                    ) => sum + item.amount / report.expense,
                    0,
                  );
                const arc = {
                  cx: 120,
                  cy: 110,
                  r: 82,
                  fill: 'none',
                  strokeWidth: 24,
                  strokeDasharray: `${share * circumference} ${circumference}`,
                  strokeDashoffset: -start * circumference,
                  transform: 'rotate(-90 120 110)',
                };
                return (
                  <g
                    key={index + part.purposeId}
                    opacity={
                      highlight === null || highlight === index ? 1 : 0.35
                    }
                  >
                    <circle {...arc} stroke={part.color} />
                    {textured[index] && (
                      <circle
                        {...arc}
                        stroke="url(#donut-stripes)"
                        data-texture="true"
                      />
                    )}
                  </g>
                );
              },
            )}
            {active && (
              <g className="donut-center" textAnchor="middle">
                <text x="120" y="110">
                  {new Intl.NumberFormat('vi-VN', {
                    maximumFractionDigits: 1,
                  }).format((active.amount / report.expense) * 100)}
                  %
                </text>
                <text x="120" y="132">
                  {active.name.length > 16
                    ? active.name.slice(0, 15) + '…'
                    : active.name}
                </text>
              </g>
            )}
          </svg>
          <div className="composition-legend">
            {parts.map(
              /** Render keyboard-accessible slice drill-down. @param part Breakdown item. @param index Legend position. @returns Legend button. */ (
                part,
                index,
              ) => {
                const slice =
                  folded && index === 5
                    ? { kind: 'other', id: 'other' }
                    : sourceMode
                      ? { kind: 'source', id: part.purposeId }
                      : resolveSlice(part);
                const sliceKey =
                  slice.kind === 'unclassified'
                    ? 'unclassified'
                    : `${slice.kind}:${slice.id}`;
                return (
                  <button
                    key={sliceKey}
                    data-slice-kind={slice.kind}
                    data-slice-id={slice.id}
                    onPointerEnter={
                      /** Emphasize the corresponding arc. @returns Nothing. */ () =>
                        setHighlight(index)
                    }
                    onPointerLeave={
                      /** Restore the largest share. @returns Nothing. */ () =>
                        setHighlight(null)
                    }
                    onFocus={
                      /** Preview the focused category. @returns Nothing. */ () =>
                        setHighlight(index)
                    }
                    onBlur={
                      /** Clear the keyboard preview. @returns Nothing. */ () =>
                        setHighlight(null)
                    }
                    onClick={drill}
                  >
                    <span
                      className="legend-dot"
                      data-texture={textured[index] ? 'true' : undefined}
                      style={{ backgroundColor: part.color }}
                      aria-hidden="true"
                    />
                    <span>
                      {part.name}
                      <small>
                        {new Intl.NumberFormat('vi-VN', {
                          maximumFractionDigits: 1,
                        }).format((part.amount / report.expense) * 100)}
                        %
                      </small>
                    </span>
                    <strong>{formatMoney(part.amount)}</strong>
                  </button>
                );
              },
            )}
          </div>
          {expanded && sorted.length > 5 && (
            <button
              type="button"
              className="text-button"
              onClick={
                /** Collapse small categories. @returns Nothing. */ () => {
                  setExpanded(false);
                  setHighlight(null);
                }
              }
            >
              Thu gọn
            </button>
          )}
        </>
      )}
    </section>
  );
}
