/** Purpose: Render the Overview allocation strip configurator as a desktop popover or mobile bottom sheet with visibility, drag/keyboard reorder, grouping and metric controls. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, JSX, RefObject } from 'react';
import { displayColor } from '../../app/domain/palette';
import type {
  AllocationItemId,
  AllocationSegment,
} from '../../app/domain/phase2-selectors';
import {
  DEFAULT_ALLOCATION_CONFIG,
  moveItem,
  type AllocationConfig,
} from '../../app/platform/allocation-preferences';
import { Icon } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { useReorderDrag } from '../../hooks/useReorderDrag';

export interface AllocationConfiguratorProps {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLButtonElement | null>;
  isMobile: boolean;
  segments: AllocationSegment[];
  config: AllocationConfig;
  onChange: (next: AllocationConfig) => void;
  theme: 'light' | 'dark';
}

const THRESHOLDS: readonly (3 | 5 | 10)[] = [3, 5, 10];

/** Build the complete ordered segment list combining config.order with any newly added segments.
 * @param segments Canonical segments from getAllocationSegments.
 * @param order Stored custom item ID order.
 * @returns Ordered segment list covering every current segment once.
 */
function resolveOrderedSegments(
  segments: AllocationSegment[],
  order: AllocationItemId[],
): AllocationSegment[] {
  const byId = new Map<AllocationItemId, AllocationSegment>();
  for (const seg of segments) byId.set(seg.id, seg);

  const result: AllocationSegment[] = [];
  const seen = new Set<AllocationItemId>();
  for (const id of order) {
    const seg = byId.get(id);
    if (seg && !seen.has(id)) {
      result.push(seg);
      seen.add(id);
    }
  }
  for (const seg of segments) {
    if (!seen.has(seg.id)) {
      result.push(seg);
      seen.add(seg.id);
    }
  }
  return result;
}

/** Render the allocation strip customization UI in a desktop popover or mobile bottom sheet.
 * @param props Open state, anchor button ref, responsive flag, segment list, config state and update callback.
 * @returns Popover/modal element or null when closed.
 */
export function AllocationConfigurator({
  open,
  onClose,
  anchorRef,
  isMobile,
  segments,
  config,
  onChange,
  theme,
}: AllocationConfiguratorProps): JSX.Element | null {
  const listRef = useRef<HTMLUListElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );

  const orderedSegments = useMemo(
    /** Derive full item list in active user order. @returns Ordered segments. */ () =>
      resolveOrderedSegments(segments, config.order),
    [segments, config.order],
  );

  const handleMove = useCallback(
    /** Shift one segment ID up or down and persist full canonical order. @param id Segment identifier. @param delta Movement delta (-1 or 1). @returns Nothing. */ (
      id: string,
      delta: -1 | 1,
    ) => {
      const currentOrder = orderedSegments.map(
        /** Extract segment ID. @param seg Segment. @returns Item ID. */ (
          seg,
        ) => seg.id,
      );
      const nextOrder = moveItem(currentOrder, id as AllocationItemId, delta);
      onChange({ ...config, order: nextOrder });
    },
    [config, onChange, orderedSegments],
  );

  const { draggingId, getHandleProps } = useReorderDrag(listRef, handleMove);

  useEffect(
    /** Position desktop popover relative to anchor button and dismiss on Escape or outside pointerdown. @returns Event listener cleanup. */ () => {
      if (!open || isMobile) return;

      /** Compute viewport-clamped popover coordinates near anchor button. @returns Nothing. */
      function positionPopover(): void {
        const anchor = anchorRef.current;
        const panel = popoverRef.current;
        if (!anchor || !panel) return;
        const aRect = anchor.getBoundingClientRect();
        const pRect = panel.getBoundingClientRect();
        const width = pRect.width || 340;
        const height = pRect.height || 420;
        const gap = 8;
        let top = aRect.bottom + gap;
        if (
          top + height > window.innerHeight - 16 &&
          aRect.top - gap - height >= 16
        ) {
          top = aRect.top - gap - height;
        } else {
          top = Math.max(16, Math.min(top, window.innerHeight - height - 16));
        }
        const left = Math.max(
          16,
          Math.min(aRect.right - width, window.innerWidth - width - 16),
        );
        setCoords({ top, left });
      }

      const frame = requestAnimationFrame(positionPopover);

      /** Dismiss popover on Escape. @param event Keyboard event. @returns Nothing. */
      function onKeyDown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          anchorRef.current?.focus();
        }
      }

      /** Dismiss popover when clicking outside both popover and trigger button. @param event Pointer down event. @returns Nothing. */
      function onPointerDown(event: PointerEvent): void {
        const target = event.target as Node | null;
        if (
          !target ||
          popoverRef.current?.contains(target) ||
          anchorRef.current?.contains(target)
        ) {
          return;
        }
        onClose();
      }

      window.addEventListener('resize', positionPopover);
      window.addEventListener('keydown', onKeyDown);
      document.addEventListener('pointerdown', onPointerDown);
      return /** Remove desktop popover listeners. @returns Nothing. */ () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('resize', positionPopover);
        window.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('pointerdown', onPointerDown);
      };
    },
    [open, isMobile, anchorRef, onClose],
  );

  if (!open) return null;

  const hiddenSet = new Set(config.hidden);

  /** Toggle visibility of one segment ID.
   * @param id Segment identifier.
   * @param checked Whether the segment should be visible.
   * @returns Nothing.
   */
  function toggleVisible(id: AllocationItemId, checked: boolean): void {
    const nextHidden = checked
      ? config.hidden.filter(
          /** Remove ID from hidden list. @param item Stored hidden ID. @returns True to keep hidden. */ (
            item,
          ) => item !== id,
        )
      : [...config.hidden, id];
    onChange({ ...config, hidden: nextHidden });
  }

  /** Restore default allocation configuration.
   * @returns Nothing.
   */
  function handleReset(): void {
    onChange({ ...DEFAULT_ALLOCATION_CONFIG, order: [], hidden: [] });
  }

  const content = (
    <div className="alloc-config-body">
      <section className="alloc-config-section" aria-label="Thứ tự và hiển thị">
        <ul ref={listRef} className="alloc-config-list">
          {orderedSegments.map(
            /** Render one reorderable visibility row. @param seg Segment. @param index Row position. @returns List item element. */ (
              seg,
              index,
            ) => {
              const visible = !hiddenSet.has(seg.id);
              const isFree = seg.id === 'unallocated';
              const swatchColor = seg.color
                ? displayColor(seg.color, theme)
                : 'var(--ink-3)';
              return (
                <li
                  key={seg.id}
                  data-reorder-id={seg.id}
                  className={`alloc-config-row${draggingId === seg.id ? ' is-dragging' : ''}`}
                >
                  <button
                    type="button"
                    className="alloc-drag-handle"
                    aria-hidden="true"
                    tabIndex={-1}
                    {...getHandleProps(seg.id)}
                  >
                    <Icon name="drag" />
                  </button>
                  <label className="alloc-config-check">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={
                        /** Toggle visibility for this segment. @param event Checkbox change event. @returns Nothing. */ (
                          event,
                        ) => toggleVisible(seg.id, event.target.checked)
                      }
                    />
                    <span
                      className={`alloc-config-swatch${isFree ? ' is-free' : ''}`}
                      style={{ '--c': swatchColor } as CSSProperties}
                      aria-hidden="true"
                    />
                    <span className="alloc-config-label">{seg.label}</span>
                  </label>
                  <div className="alloc-config-move">
                    <button
                      type="button"
                      className="icon-button alloc-move-btn"
                      aria-label={`Đưa ${seg.label} lên`}
                      disabled={index === 0}
                      onClick={
                        /** Move segment up one slot. @returns Nothing. */ () =>
                          handleMove(seg.id, -1)
                      }
                    >
                      <Icon name="up" />
                    </button>
                    <button
                      type="button"
                      className="icon-button alloc-move-btn"
                      aria-label={`Đưa ${seg.label} xuống`}
                      disabled={index === orderedSegments.length - 1}
                      onClick={
                        /** Move segment down one slot. @returns Nothing. */ () =>
                          handleMove(seg.id, 1)
                      }
                    >
                      <Icon name="down" />
                    </button>
                  </div>
                </li>
              );
            },
          )}
        </ul>
      </section>

      <section className="alloc-config-section alloc-config-group">
        <div className="alloc-config-switch-row">
          <span id="alloc-group-small-label">Gom mục nhỏ vào Khác</span>
          <button
            type="button"
            role="switch"
            aria-labelledby="alloc-group-small-label"
            aria-checked={config.groupSmall}
            className={`settings-switch${config.groupSmall ? ' is-on' : ''}`}
            onClick={
              /** Toggle small-item grouping. @returns Nothing. */ () =>
                onChange({ ...config, groupSmall: !config.groupSmall })
            }
          >
            <span className="settings-switch-thumb" aria-hidden="true" />
          </button>
        </div>
        <div
          className="alloc-threshold-row"
          role="group"
          aria-label="Ngưỡng gom mục nhỏ"
        >
          {THRESHOLDS.map(
            /** Render one percentage threshold option button. @param pct Percentage threshold. @returns Button element. */ (
              pct,
            ) => (
              <button
                key={pct}
                type="button"
                className={`alloc-threshold-btn${config.threshold === pct ? ' is-active' : ''}`}
                aria-pressed={config.threshold === pct}
                disabled={!config.groupSmall}
                onClick={
                  /** Select grouping threshold percentage. @returns Nothing. */ () =>
                    onChange({ ...config, threshold: pct })
                }
              >
                {pct}%
              </button>
            ),
          )}
        </div>
      </section>

      <fieldset className="alloc-config-section alloc-metric-fieldset">
        <legend>Chỉ số hiển thị</legend>
        <label className="alloc-metric-option">
          <input
            type="radio"
            name="alloc-metric"
            value="remaining"
            checked={config.metric === 'remaining'}
            onChange={
              /** Switch strip metric to remaining reserved amount. @returns Nothing. */ () =>
                onChange({ ...config, metric: 'remaining' })
            }
          />
          <span>Số tiền đang dành</span>
        </label>
        <label className="alloc-metric-option">
          <input
            type="radio"
            name="alloc-metric"
            value="limit"
            checked={config.metric === 'limit'}
            onChange={
              /** Switch strip metric to period budget limit. @returns Nothing. */ () =>
                onChange({ ...config, metric: 'limit' })
            }
          />
          <span>Hạn mức trong kỳ</span>
        </label>
      </fieldset>

      <div className="alloc-config-footer">
        <button
          type="button"
          className="secondary compact-button"
          onClick={handleReset}
        >
          Khôi phục mặc định
        </button>
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <Modal title="Tùy chỉnh dải phân bổ" onClose={onClose}>
        {content}
      </Modal>
    );
  }

  return (
    <div
      ref={popoverRef}
      className="alloc-config-popover"
      role="dialog"
      aria-modal="false"
      aria-label="Tùy chỉnh dải phân bổ"
      style={
        coords
          ? { top: `${coords.top}px`, left: `${coords.left}px` }
          : { visibility: 'hidden' }
      }
    >
      <div className="alloc-config-head">
        <strong>Tùy chỉnh dải phân bổ</strong>
        <button
          type="button"
          className="icon-button"
          aria-label="Đóng"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      {content}
    </div>
  );
}
