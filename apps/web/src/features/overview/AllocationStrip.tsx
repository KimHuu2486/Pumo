/** Purpose: Render the Overview allocation strip with proportional brackets, container-queried labels, hover focus dimming and shortfall messaging. */
import { useState, useSyncExternalStore } from 'react';
import type { CSSProperties, JSX } from 'react';
import { displayColor } from '../../app/domain/palette';
import type {
  AllocationItemId,
  AllocationSegment,
  getAllocationSegments,
} from '../../app/domain/phase2-selectors';
import { Icon } from '../../components/Button';
import { useCountUp } from '../../hooks/useCountUp';

export interface AllocationConfig {
  order: AllocationItemId[];
  hidden: AllocationItemId[];
  groupSmall: boolean;
  thresholdPct: 3 | 5 | 10;
  metric: 'reserved' | 'limit';
}

interface AllocationStripProps {
  data: ReturnType<typeof getAllocationSegments>;
  config?: AllocationConfig;
  onConfigure?: () => void;
  onAllocate?: () => void;
  intro: boolean;
}

const numberFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});

/** Format a whole VND integer with Vietnamese grouping separators and no currency symbol.
 * @param value Whole VND amount.
 * @returns Formatted numeric string.
 */
function formatAmountNumber(value: number): string {
  return numberFormatter.format(Math.round(value));
}

/** Subscribe to document root theme attribute changes for dark-mode palette mapping.
 * @param onChange Store notification callback.
 * @returns Cleanup disconnect function.
 */
function subscribeTheme(onChange: () => void): () => void {
  if (
    typeof document === 'undefined' ||
    typeof MutationObserver === 'undefined'
  )
    return /** No-op cleanup for SSR. @returns Nothing. */ () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return /** Disconnect the theme mutation observer. @returns Nothing. */ () =>
    observer.disconnect();
}

/** Read the currently active theme from the document root.
 * @returns Active theme key.
 */
function readTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Format one animated segment amount label without breaking React hook order.
 * @param props Value, intro flag and optional limit/spent suffix.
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

/** Render the interactive asset allocation strip and summary footer.
 * @param props Segment data, optional configuration, callbacks and intro flag.
 * @returns Rendered allocation strip block.
 */
export function AllocationStrip({
  data,
  config,
  onConfigure,
  onAllocate,
  intro,
}: AllocationStripProps): JSX.Element {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, readTheme);
  const [hotId, setHotId] = useState<string | null>(null);
  const metric = config?.metric ?? 'reserved';

  const visibleSegments: AllocationSegment[] = data.segments.filter(
    /** Keep segments with positive proportional width in the active metric. @param seg Allocation segment. @returns True when rendered on the strip. */ (
      seg,
    ) => {
      if (metric === 'limit' && seg.limit !== undefined) return seg.limit > 0;
      return seg.value > 0;
    },
  );

  const reservedPct = Math.round(data.reservedShare * 100);
  const hasAny = visibleSegments.length > 0;
  const reservedLabel =
    metric === 'limit'
      ? 'Hạn mức và mục tiêu'
      : 'Đang dành cho ngân sách và mục tiêu';

  const hotSegment = visibleSegments.find(
    /** Match the currently hovered or focused segment. @param seg Segment. @returns Match flag. */ (
      seg,
    ) => seg.id === hotId,
  );

  return (
    <div
      className="alloc"
      data-hot={hotId ?? undefined}
      onPointerLeave={
        /** Clear active segment highlight on pointer exit. @returns Nothing. */ () =>
          setHotId(null)
      }
    >
      {hasAny && (
        <div className="alloc-brackets" aria-hidden="true">
          {data.reserved > 0 && (
            <div className="alloc-bracket" style={{ flexGrow: data.reserved }}>
              <span>{reservedLabel}</span>
              <strong>
                <AnimatedMoney value={data.reserved} intro={intro} />
              </strong>
            </div>
          )}
          {data.unallocated > 0 && (
            <div
              className="alloc-bracket"
              style={{ flexGrow: data.unallocated }}
            >
              <span>Chưa phân bổ</span>
              <strong>
                <AnimatedMoney value={data.unallocated} intro={intro} />
              </strong>
            </div>
          )}
        </div>
      )}

      <div
        className={`alloc-strip${intro ? ' is-reveal' : ''}`}
        role="list"
        aria-label="Tổng tài sản chia theo nơi tiền đang được dành"
      >
        {visibleSegments.map(
          /** Render one proportional allocation bar segment. @param seg Segment data. @returns Interactive listitem element. */ (
            seg,
          ) => {
            const weight =
              metric === 'limit' && seg.limit !== undefined
                ? seg.limit
                : seg.value;
            const isFree = seg.id === 'unallocated';
            const isOther = seg.id === 'other-reserved';
            const segColor = seg.color
              ? displayColor(seg.color, theme)
              : 'var(--ink-3)';
            const isHot = hotId === seg.id;
            return (
              <div
                key={seg.id}
                className={`alloc-seg${isFree ? ' alloc-seg--free' : ''}${isOther ? ' alloc-seg--other' : ''}${isHot ? ' is-hot' : ''}`}
                role="listitem"
                tabIndex={0}
                data-seg={seg.id}
                aria-label={`${seg.label}: ${formatAmountNumber(seg.value)} đồng`}
                style={
                  {
                    flexGrow: weight,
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
              />
            );
          },
        )}
      </div>

      {hotSegment?.parts && hotSegment.parts.length > 0 && (
        <div className="alloc-parts-tip" role="status">
          <strong>{hotSegment.label}</strong>
          <ul>
            {hotSegment.parts.map(
              /** Render one inactive reservation component row. @param part Label and VND value. @param idx Row index. @returns Breakdown list item. */ (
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
        <div className="alloc-labels" aria-hidden="true">
          {visibleSegments.map(
            /** Render one proportional desktop label aligned under its segment. @param seg Segment data. @returns Container-queried label cell. */ (
              seg,
            ) => {
              const weight =
                metric === 'limit' && seg.limit !== undefined
                  ? seg.limit
                  : seg.value;
              const isHot = hotId === seg.id;
              return (
                <div
                  key={seg.id}
                  className={`alloc-lab${isHot ? ' is-hot' : ''}`}
                  style={{ flexGrow: weight }}
                >
                  <span>{seg.label}</span>
                  <strong>
                    <AnimatedMoney value={seg.value} intro={intro} />
                  </strong>
                </div>
              );
            },
          )}
        </div>
      )}

      {hasAny && (
        <ul className="alloc-list" aria-hidden="true">
          {visibleSegments.map(
            /** Render one mobile allocation list row with color swatch. @param seg Segment data. @returns Mobile list row. */ (
              seg,
            ) => {
              const isFree = seg.id === 'unallocated';
              const segColor = seg.color
                ? displayColor(seg.color, theme)
                : 'var(--ink-3)';
              return (
                <li
                  key={seg.id}
                  className={isFree ? 'alloc-list-free' : undefined}
                >
                  <i style={{ '--c': segColor } as CSSProperties} />
                  <span>{seg.label}</span>
                  <strong>
                    <AnimatedMoney value={seg.value} intro={intro} />
                  </strong>
                </li>
              );
            },
          )}
        </ul>
      )}

      <div className="alloc-foot">
        {data.shortfall > 0 ? (
          <p className="alloc-foot-shortfall" role="status">
            Thiếu {formatAmountNumber(data.shortfall)} ₫ để bảo đảm phần đang
            dành.
          </p>
        ) : hasAny ? (
          <p>{reservedPct}% số tiền đã có chỗ dành.</p>
        ) : (
          <p>Chưa có số dư trên ví nguồn.</p>
        )}

        <div className="alloc-foot-actions">
          {onConfigure && (
            <button
              type="button"
              className="secondary compact-button"
              onClick={onConfigure}
            >
              <Icon name="sliders" />
              <span>Tùy chỉnh</span>
            </button>
          )}
          {onAllocate && (
            <button
              type="button"
              className="secondary compact-button"
              onClick={onAllocate}
            >
              Phân bổ tiền chưa dùng
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
