/** Purpose: Enable pointer-event vertical list reordering when dragging a row past the midpoint of an adjacent row. */
import { useCallback, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';

export interface ReorderHandleProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** Provide pointer drag handlers that reorder rows tagged with data-reorder-id when dragged past a neighbor's midpoint.
 * @param listRef Container element holding [data-reorder-id] child rows.
 * @param onMove Callback invoked with the dragged item ID and direction (-1 up, 1 down).
 * @returns Active draggingId and handle prop builder.
 */
export function useReorderDrag(
  listRef: RefObject<HTMLElement | null>,
  onMove: (id: string, delta: -1 | 1) => void,
): {
  draggingId: string | null;
  getHandleProps: (id: string) => ReorderHandleProps;
} {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const activePointerRef = useRef<{ id: string; pointerId: number } | null>(
    null,
  );

  const getHandleProps = useCallback(
    /** Build pointer event handlers for one draggable row handle. @param id Row item identifier. @returns Pointer handlers. */ (
      id: string,
    ): ReorderHandleProps => ({
      onPointerDown:
        /** Start capturing pointer movement for this row. @param event Pointer down event. @returns Nothing. */ (
          event,
        ) => {
          if (event.button !== 0 && event.pointerType === 'mouse') return;
          event.preventDefault();
          activePointerRef.current = { id, pointerId: event.pointerId };
          setDraggingId(id);
          if (typeof event.currentTarget.setPointerCapture === 'function') {
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // Ignore synthetic events without active pointer capture support.
            }
          }
        },
      onPointerMove:
        /** Shift row up or down whenever pointer crosses an adjacent row's vertical midpoint. @param event Pointer move event. @returns Nothing. */ (
          event,
        ) => {
          const active = activePointerRef.current;
          if (
            !active ||
            active.id !== id ||
            active.pointerId !== event.pointerId
          ) {
            return;
          }
          const container = listRef.current;
          if (!container) return;
          const rows = Array.from(
            container.querySelectorAll<HTMLElement>('[data-reorder-id]'),
          );
          const idx = rows.findIndex(
            /** Match dragged row element. @param row Row DOM node. @returns Match flag. */ (
              row,
            ) => row.dataset.reorderId === id,
          );
          if (idx === -1) return;

          if (idx > 0) {
            const prevRect = rows[idx - 1]!.getBoundingClientRect();
            if (event.clientY < prevRect.top + prevRect.height / 2) {
              onMove(id, -1);
              return;
            }
          }
          if (idx < rows.length - 1) {
            const nextRect = rows[idx + 1]!.getBoundingClientRect();
            if (event.clientY > nextRect.top + nextRect.height / 2) {
              onMove(id, 1);
            }
          }
        },
      onPointerUp:
        /** Complete pointer reorder session. @param event Pointer up event. @returns Nothing. */ (
          event,
        ) => {
          if (activePointerRef.current?.pointerId === event.pointerId) {
            activePointerRef.current = null;
            setDraggingId(null);
          }
        },
      onPointerCancel:
        /** Abort pointer reorder session on cancel. @param event Pointer cancel event. @returns Nothing. */ (
          event,
        ) => {
          if (activePointerRef.current?.pointerId === event.pointerId) {
            activePointerRef.current = null;
            setDraggingId(null);
          }
        },
    }),
    [listRef, onMove],
  );

  return { draggingId, getHandleProps };
}
