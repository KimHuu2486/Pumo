/** Purpose: Render the Overview allocation strip with proportional brackets, flowed labels, hover focus dimming, limit mode and per-account configurator. */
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
import { useCountUp } from '../../hooks/useCountUp';
import { AllocationConfigurator } from './AllocationConfigurator';
import { useStripLabelPositions } from './useStripLabelPositions';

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

/** Format one animated segment amount label without breaking React hook order.
 * @param props Value and intro animation flag.
 * @returns Animated formatted amount markup.
 */
function AnimatedMoney({
  value,
  intro,
}: {
  value: number;
  intro: boolean;
}): JSX.Element {
  const shown = useCountUp(value, { from: intro ? 0 : undefined });
  return (
    <>
      <span>{formatAmountNumber(shown)}</span>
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
  const applied = applyAllocationConfig(data.segments, config);

  const visibleSegments: StripSegment[] = (
    sourceView ? sources : applied.visible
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

  const stripRef = useRef<HTMLDivElement>(null);
  const labelRowRef = useRef<HTMLDivElement>(null);
  const labelPositions = useStripLabelPositions(
    stripRef,
    labelRowRef,
    visibleSegments
      .map(
        /** Identify one segment. @param seg Segment. @returns Id. */ (seg) =>
          seg.id,
      )
      .join('|'),
  );
  /** Resolve the painted color of a segment. @param seg Segment. @returns Displayed hex, or empty for hatched and neutral segments. */
  const paintedColor = (seg: StripSegment): string =>
    seg.id !== 'unallocated' && seg.color ? displayColor(seg.color, theme) : '';
  const textured = textureFlags(visibleSegments.map(paintedColor));
  const hiddenLabels = visibleSegments.filter(
    /** Keep segments whose label did not fit. @param _seg Segment. @param index Position. @returns Whether hidden. */ (
      _seg,
      index,
    ) => labelPositions[index] === null,
  );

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
      (hotSegment && hiddenLabels.includes(hotSegment)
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
                <AnimatedMoney value={reservedWeight} intro={intro} />
              </strong>
            </div>
          )}
          {unallocatedWeight > 0 && (
            <div className="alloc-bracket">
              <span>Chưa phân bổ</span>
              <strong>
                <AnimatedMoney value={unallocatedWeight} intro={intro} />
              </strong>
            </div>
          )}
        </div>
      )}

      <div
        ref={stripRef}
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
        <div className="alloc-labels" ref={labelRowRef} aria-hidden="true">
          {visibleSegments.map(
            /** Render one desktop label flowing under its segment. @param seg Segment data. @param position Index in the strip. @returns Label block. */ (
              seg,
              position,
            ) => {
              const isHot = hotId === seg.id;
              const isLimitBudget =
                metric === 'limit' && seg.limit !== undefined && seg.limit > 0;
              const left = labelPositions[position];
              return (
                <div
                  key={seg.id}
                  className={`alloc-lab${isHot ? ' is-hot' : ''}`}
                  data-strip-label={seg.id}
                  style={
                    left === null || left === undefined
                      ? { left: 0, visibility: 'hidden' }
                      : { left }
                  }
                >
                  <span>{seg.label}</span>
                  <strong>
                    {isLimitBudget ? (
                      <>
                        còn {formatAmountNumber(seg.value)} /{' '}
                        {formatAmountNumber(seg.limit!)}
                        <span className="cur">₫</span>
                      </>
                    ) : (
                      <AnimatedMoney value={seg.value} intro={intro} />
                    )}
                  </strong>
                </div>
              );
            },
          )}
        </div>
      )}

      {hiddenLabels.length > 0 && (
        <ul className="alloc-overflow-list" aria-hidden="true">
          {hiddenLabels.map(
            /** List a segment whose label did not fit under the strip. @param seg Segment data. @returns Legend row. */ (
              seg,
            ) => (
              <li key={seg.id}>
                <i
                  className={seg.id === 'unallocated' ? 'is-free' : undefined}
                  data-texture={
                    textured[visibleSegments.indexOf(seg)] ? 'true' : undefined
                  }
                  style={
                    {
                      '--c': paintedColor(seg) || 'var(--ink-3)',
                    } as CSSProperties
                  }
                />
                <span>{seg.label}</span>
                <strong>
                  {formatAmountNumber(seg.value)}
                  <span className="cur">₫</span>
                </strong>
              </li>
            ),
          )}
        </ul>
      )}

      {hasAny && (
        <ul className="alloc-list" aria-hidden="true">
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
                  <strong>
                    {isLimitBudget ? (
                      <>
                        còn {formatAmountNumber(seg.value)} /{' '}
                        {formatAmountNumber(seg.limit!)}
                        <span className="cur">₫</span>
                      </>
                    ) : (
                      <AnimatedMoney value={seg.value} intro={intro} />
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
          ) => source.value <= 0,
        ) && (
          <div className="source-zero">
            {sources.map(
              /** Preserve zero or negative amounts without drawing negative widths. @param source Source wallet. @returns Wallet amount if not in the strip. */ (
                source,
              ) =>
                source.value <= 0 ? (
                  <span key={source.id}>
                    {source.label} {formatAmountNumber(source.value)} ₫
                  </span>
                ) : null,
            )}
          </div>
        )}
      <div className="alloc-foot">
        {hasAny && (
          <button
            type="button"
            className="alloc-expand subtle-link"
            aria-expanded={expanded}
            onClick={
              /** Toggle the compact phone legend. @returns Nothing. */ () =>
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
            <p>{reservedPct}% số tiền đã có chỗ dành.</p>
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
