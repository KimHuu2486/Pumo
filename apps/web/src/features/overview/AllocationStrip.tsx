/** Purpose: Render the Overview allocation strip with proportional brackets, percentage legend, hover focus dimming, limit mode and per-account configurator. */
import { useCallback, useRef, useState } from 'react';
import type { CSSProperties, JSX } from 'react';
import { formatAmountNumber } from '../../app/domain/money';
import { displayColor, textureFlags } from '../../app/domain/palette';
import type { getAllocationSegments } from '../../app/domain/phase2-selectors';
import {
  applyAllocationConfig,
  readAllocationConfig,
  writeAllocationConfig,
  type AllocationConfig,
  type VisibleAllocationSegment,
} from '../../app/platform/allocation-preferences';
import { Icon } from '../../components/Button';
import { usePageChrome } from '../../components/page-chrome-context';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { AllocationConfigurator } from './AllocationConfigurator';

interface AllocationStripProps {
  accountId: string;
  data: ReturnType<typeof getAllocationSegments>;
  onAllocate?: () => void;
  sources: { id: string; label: string; color: string; value: number }[];
  intro: boolean;
}

type StripSegment = Omit<VisibleAllocationSegment, 'id'> & { id: string };

/** Return browser localStorage safely or null in restricted environments.
 * @returns Storage reference or null.
 */
function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Format amounts without transient balances on view changes. @param props Segment amount. @returns Currency value. */
function SegmentMoney({ value }: { value: number }): JSX.Element {
  return (
    <>
      {formatAmountNumber(value)}
      <span className="cur">₫</span>
    </>
  );
}

/** Compute segment weight used for flex-grow in the selected display metric.
 * @param seg Visible segment.
 * @param metric Active metric mode.
 * @returns Non-negative weight value.
 */
function segmentWeight(
  seg: StripSegment,
  metric: 'remaining' | 'limit',
): number {
  if (metric === 'limit' && seg.limit !== undefined) return seg.limit;
  return seg.value;
}

/** Render the interactive asset allocation strip, configurator trigger and summary footer.
 * @param props Account identifier, segment data, allocation callback and intro flag.
 * @returns Rendered allocation strip block.
 */
export function AllocationStrip({
  accountId,
  data,
  sources,
  onAllocate,
  intro,
}: AllocationStripProps): JSX.Element {
  const [sourceView, setSourceView] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const theme = useActiveTheme();
  const isMobile = usePageChrome()?.isMobile ?? false;
  const [hotId, setHotId] = useState<string | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [storedState, setStoredState] = useState<{
    accountId: string;
    config: AllocationConfig;
  }>(
    /** Load initial allocation config for the active account. @returns Stored account config pair. */ () => ({
      accountId,
      config: readAllocationConfig(accountId, safeLocalStorage()),
    }),
  );

  if (storedState.accountId !== accountId) {
    setStoredState({
      accountId,
      config: readAllocationConfig(accountId, safeLocalStorage()),
    });
  }

  const config = storedState.config;
  const configTriggerRef = useRef<HTMLButtonElement>(null);

  const handleConfigChange = useCallback(
    /** Update in-memory allocation config and persist to per-account storage. @param next Updated configuration. @returns Nothing. */ (
      next: AllocationConfig,
    ) => {
      setStoredState({ accountId, config: next });
      writeAllocationConfig(accountId, next, safeLocalStorage());
    },
    [accountId],
  );

  const closeConfig = useCallback(
    /** Close the allocation configurator popover or bottom sheet. @returns Nothing. */ () =>
      setConfigOpen(false),
    [],
  );

  const metric = sourceView ? 'remaining' : config.metric;
  const applied = applyAllocationConfig(data.segments, {
    ...config,
    groupSmall: config.groupSmall && !expanded && metric !== 'limit',
  });
  let sourceTotal = 0;
  for (const source of sources) sourceTotal += Math.max(0, source.value);
  const smallSources = sources.filter(
    /** Find minor positive balances. @param source Wallet. @returns Whether below five percent. */ (
      source,
    ) => source.value > 0 && source.value < sourceTotal * 0.05,
  );
  let sourceRows: StripSegment[] = sources;
  if (sourceView && !expanded && smallSources.length > 1) {
    let value = 0;
    for (const source of smallSources) value += source.value;
    sourceRows = [
      ...sources.filter(
        /** Keep larger balances. @param source Wallet. @returns Whether separate. */ (
          source,
        ) => !smallSources.includes(source),
      ),
      {
        id: 'other',
        color: null,
        label: 'Khác',
        value,
        parts: smallSources.map(
          /** Map small source wallet to tooltip row. @param source Source wallet. @returns Tooltip label and value. */ (
            source,
          ) => ({ label: source.label, value: source.value }),
        ),
      },
    ];
  }

  const visibleSegments: StripSegment[] = (
    sourceView ? sourceRows : applied.visible
  ).filter(
    /** Keep segments with positive proportional width in the active metric. @param seg Allocation segment. @returns True when rendered on the strip. */ (
      seg,
    ) => segmentWeight(seg, metric) > 0,
  );

  let reservedWeight = 0;
  let unallocatedWeight = 0;
  const tracks: string[] = [];
  for (const seg of visibleSegments) {
    const w = segmentWeight(seg, metric);
    tracks.push(`minmax(6px, ${w}fr)`);
    if (seg.id === 'unallocated') {
      unallocatedWeight += w;
    } else {
      reservedWeight += w;
    }
  }

  /** Resolve the painted color of a segment. @param seg Segment. @returns Displayed hex, or empty for hatched and neutral segments. */
  const paintedColor = (seg: StripSegment): string =>
    seg.id !== 'unallocated' && seg.color ? displayColor(seg.color, theme) : '';
  const textured = textureFlags(visibleSegments.map(paintedColor));
  const reservedPct = Math.round(data.reservedShare * 100);
  const hasAny = visibleSegments.length > 0;
  const totalBracketWeight = reservedWeight + unallocatedWeight;
  const reservedRatio =
    totalBracketWeight > 0 ? reservedWeight / totalBracketWeight : 0;
  const isSkewedBrackets =
    reservedWeight > 0 &&
    unallocatedWeight > 0 &&
    (reservedRatio < 0.28 ||
      reservedRatio > 0.72 ||
      visibleSegments.at(-1)?.id !== 'unallocated');
  const reservedLabel = sourceView
    ? 'Số dư các ví nguồn'
    : !isSkewedBrackets && reservedRatio < 0.38
      ? metric === 'limit'
        ? 'Hạn mức & mục tiêu'
        : 'Đang dành'
      : metric === 'limit'
        ? 'Hạn mức và mục tiêu'
        : 'Đang dành cho ngân sách và mục tiêu';

  const hotSegment = visibleSegments.find(
    /** Match the currently hovered or focused segment. @param seg Segment. @returns Match flag. */ (
      seg,
    ) => seg.id === hotId,
  );
  const tipRows = hotSegment?.merged
    ? hotSegment.merged.map(
        /** Project merged segment into tooltip row. @param item Merged segment. @returns Label/value pair. */ (
          item,
        ) => ({ label: item.label, value: item.value }),
      )
    : (hotSegment?.parts ??
      (hotSegment
        ? [{ label: hotSegment.label, value: hotSegment.value }]
        : undefined));

  const isEmptyLedger =
    !sourceView &&
    data.shortfall === 0 &&
    data.segments.every(
      /** Check that a segment carries no money under the chosen metric. @param seg Segment. @returns True when empty. */ (
        seg,
      ) => segmentWeight(seg, metric) <= 0,
    );

  if (isEmptyLedger) {
    return (
      <div className="alloc alloc-empty">
        <p>Chưa có số dư trên ví nguồn.</p>
        <a className="secondary compact-button" href="#/wallets/sources">
          Mở ví nguồn
        </a>
      </div>
    );
  }

  return (
    <div
      className={`alloc${expanded ? ' expanded' : ''}${sourceView ? ' source-view' : ''}`}
      style={{ '--alloc-tracks': tracks.join(' ') || 'none' } as CSSProperties}
      data-hot={hotId ?? undefined}
      onPointerLeave={
        /** Clear active segment highlight on pointer exit. @returns Nothing. */ () =>
          setHotId(null)
      }
    >
      <div className="alloc-tools">
        <div
          className="overview-switch"
          role="group"
          aria-label="Góc nhìn tài sản"
        >
          <button
            type="button"
            aria-pressed={!sourceView}
            onClick={
              /** Inspect purposes without changing source balances. @returns Nothing. */ () =>
                setSourceView(false)
            }
          >
            <Icon name="target" />
            Ví mục đích
          </button>
          <button
            type="button"
            aria-pressed={sourceView}
            onClick={
              /** Inspect the wallets holding the same assets. @returns Nothing. */ () =>
                setSourceView(true)
            }
          >
            <Icon name="wallet" />
            Ví nguồn
          </button>
        </div>
        {sourceView ? (
          <a className="subtle-link" href="#/wallets/sources">
            Quản lý ví
          </a>
        ) : (
          <button
            ref={configTriggerRef}
            type="button"
            className="alloc-tune"
            aria-expanded={configOpen}
            onClick={
              /** Toggle allocation strip configurator. @returns Nothing. */ () =>
                setConfigOpen(
                  /** Flip open state. @param open Previous flag. @returns Next flag. */ (
                    open,
                  ) => !open,
                )
            }
          >
            <Icon name="sliders" />
            <span>Tùy chỉnh</span>
          </button>
        )}
      </div>
      {hasAny && (
        <div
          className={`alloc-brackets${isSkewedBrackets ? ' alloc-brackets--split' : ''}`}
          aria-hidden="true"
        >
          {reservedWeight > 0 && (
            <div className="alloc-bracket">
              <span className="alloc-wide-label">{reservedLabel}</span>
              <span className="alloc-short-label">
                {sourceView
                  ? 'Số dư ví nguồn'
                  : metric === 'limit'
                    ? 'Hạn mức & mục tiêu'
                    : 'Đang dành'}
              </span>
              <strong>
                <SegmentMoney value={reservedWeight} />
              </strong>
            </div>
          )}
          {unallocatedWeight > 0 && (
            <div className="alloc-bracket">
              <span>Chưa phân bổ</span>
              <strong>
                <SegmentMoney value={unallocatedWeight} />
              </strong>
            </div>
          )}
        </div>
      )}

      <div
        className={`alloc-strip${intro ? ' is-reveal' : ''}`}
        role="list"
        aria-label={
          sourceView
            ? 'Tổng tài sản theo ví nguồn'
            : 'Tổng tài sản chia theo nơi tiền đang được dành'
        }
      >
        {visibleSegments.map(
          /** Render one proportional allocation bar segment. @param seg Segment data. @param position Index in the strip. @returns Interactive listitem element. */ (
            seg,
            position,
          ) => {
            const isFree = seg.id === 'unallocated';
            const isOtherReserved = seg.id === 'other-reserved';
            const isMergedOther = seg.id === 'other';
            const isLimitBudget =
              metric === 'limit' && seg.limit !== undefined && seg.limit > 0;
            const spentPct = isLimitBudget
              ? Math.min(
                  100,
                  Math.max(0, ((seg.spent ?? 0) / seg.limit!) * 100),
                )
              : 0;
            const segColor = seg.color
              ? displayColor(seg.color, theme)
              : 'var(--ink-3)';
            const isHot = hotId === seg.id;
            const ariaLabel = isLimitBudget
              ? `${seg.label}: còn ${formatAmountNumber(seg.value)} / ${formatAmountNumber(seg.limit!)} đồng`
              : `${seg.label}: ${formatAmountNumber(seg.value)} đồng`;

            return (
              <div
                key={seg.id}
                className={`alloc-seg${isFree ? ' alloc-seg--free' : ''}${isOtherReserved ? ' alloc-seg--other' : ''}${isMergedOther ? ' alloc-seg--merged' : ''}${isLimitBudget ? ' alloc-seg--limit' : ''}${isHot ? ' is-hot' : ''}`}
                role="listitem"
                tabIndex={0}
                data-seg={seg.id}
                data-texture={textured[position] ? 'true' : undefined}
                aria-label={ariaLabel}
                style={
                  {
                    '--c': segColor,
                  } as CSSProperties
                }
                onPointerEnter={
                  /** Highlight hovered segment. @returns Nothing. */ () =>
                    setHotId(seg.id)
                }
                onFocus={
                  /** Highlight keyboard-focused segment. @returns Nothing. */ () =>
                    setHotId(seg.id)
                }
                onBlur={
                  /** Clear highlight when keyboard focus leaves. @returns Nothing. */ () =>
                    setHotId(null)
                }
              >
                {isLimitBudget && (
                  <>
                    <span
                      className="alloc-seg-spent"
                      style={{ width: `${spentPct}%` }}
                      aria-hidden="true"
                    />
                    <span className="alloc-seg-rem" aria-hidden="true" />
                  </>
                )}
              </div>
            );
          },
        )}
      </div>

      {hotSegment && tipRows && tipRows.length > 0 && (
        <div className="alloc-parts-tip" role="status">
          <strong>{hotSegment.label}</strong>
          <ul>
            {tipRows.map(
              /** Render one breakdown row inside the segment tooltip. @param part Label and VND value. @param idx Row index. @returns Breakdown list item. */ (
                part,
                idx,
              ) => (
                <li key={`${part.label}-${idx}`}>
                  <span>{part.label}</span>
                  <strong>
                    {formatAmountNumber(part.value)}
                    <span className="cur">₫</span>
                  </strong>
                </li>
              ),
            )}
          </ul>
        </div>
      )}

      {hasAny && (
        <ul className="allocation-key">
          {visibleSegments.map(
            /** Render one mobile allocation list row with color swatch. @param seg Segment data. @param position Index in the strip. @returns Mobile list row. */ (
              seg,
              position,
            ) => {
              const isFree = seg.id === 'unallocated';
              const isMergedOther = seg.id === 'other';
              const isLimitBudget =
                metric === 'limit' && seg.limit !== undefined && seg.limit > 0;
              const segColor = seg.color
                ? displayColor(seg.color, theme)
                : 'var(--ink-3)';
              return (
                <li
                  data-strip-label={seg.id}
                  key={seg.id}
                  className={
                    isFree
                      ? 'alloc-list-free'
                      : isMergedOther
                        ? 'alloc-list-merged'
                        : undefined
                  }
                >
                  <i
                    data-texture={textured[position] ? 'true' : undefined}
                    style={{ '--c': segColor } as CSSProperties}
                  />
                  <span>{seg.label}</span>
                  <small>
                    {segmentWeight(seg, metric) / totalBracketWeight < 0.01
                      ? '<1'
                      : Math.round(
                          (segmentWeight(seg, metric) * 100) /
                            totalBracketWeight,
                        )}
                    %
                  </small>
                  <strong>
                    {isLimitBudget ? (
                      <>
                        còn {formatAmountNumber(seg.value)} /{' '}
                        {formatAmountNumber(seg.limit!)}
                        <span className="cur">₫</span>
                      </>
                    ) : (
                      <SegmentMoney value={seg.value} />
                    )}
                  </strong>
                </li>
              );
            },
          )}
        </ul>
      )}

      {sourceView &&
        sources.some(
          /** Detect nonpositive balances outside the strip. @param source Source wallet. @returns Whether listed separately. */ (
            source,
          ) => source.value < 0,
        ) && (
          <div className="source-zero">
            {sources.map(
              /** Preserve zero or negative amounts without drawing negative widths. @param source Source wallet. @returns Wallet amount if not in the strip. */ (
                source,
              ) =>
                source.value < 0 ? (
                  <span key={source.id}>
                    {source.label} {formatAmountNumber(source.value)} ₫
                  </span>
                ) : null,
            )}
          </div>
        )}
      <div className="alloc-foot">
        {hasAny &&
          (isMobile ||
            expanded ||
            visibleSegments.some(
              /** Check if detail rows are grouped. @param seg Segment. @returns Group flag. */ (
                seg,
              ) => seg.id === 'other',
            )) && (
            <button
              type="button"
              className="alloc-expand subtle-link"
              aria-expanded={expanded}
              onClick={
                /** Toggle full allocation details. @returns Nothing. */ () =>
                  setExpanded(!expanded)
              }
            >
              {expanded ? 'Thu gọn' : 'Xem chi tiết'}
              <Icon name={expanded ? 'up' : 'down'} />
            </button>
          )}
        <div className="alloc-foot-status">
          {data.shortfall > 0 ? (
            <p className="alloc-foot-shortfall" role="status">
              Thiếu {formatAmountNumber(data.shortfall)} ₫ để bảo đảm phần đang
              dành.
            </p>
          ) : sourceView ? (
            <p>{sources.length} ví nguồn được tính vào tổng tài sản.</p>
          ) : hasAny ? (
            <p>Đã phân bổ {reservedPct}%</p>
          ) : (
            <p>Mọi mục đang được ẩn.</p>
          )}
          {!sourceView && applied.hiddenCount > 0 && (
            <button
              type="button"
              className="chip alloc-hidden-chip"
              onClick={
                /** Open configurator to review hidden segments. @returns Nothing. */ () =>
                  setConfigOpen(true)
              }
            >
              Đang ẩn {applied.hiddenCount} mục
            </button>
          )}
        </div>

        <div className="alloc-foot-actions">
          {sourceView ? (
            <a
              className="secondary compact-button"
              href="#/wallets/transactions"
            >
              Lịch sử giao dịch
            </a>
          ) : (
            onAllocate && (
              <button
                type="button"
                className="secondary compact-button"
                onClick={onAllocate}
              >
                <Icon name="swap" />
                Phân bổ tiền chưa dùng
              </button>
            )
          )}
        </div>
      </div>

      <AllocationConfigurator
        open={configOpen}
        onClose={closeConfig}
        anchorRef={configTriggerRef}
        isMobile={isMobile}
        segments={data.segments}
        config={config}
        onChange={handleConfigChange}
        theme={theme}
      />
    </div>
  );
}
