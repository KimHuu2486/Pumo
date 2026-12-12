/** Purpose: Measure allocation segments and labels and keep each label's flowed position in sync while segments resize. */
import { useLayoutEffect, useState, type RefObject } from 'react';
import { placeStripLabels } from './strip-labels';

const LABEL_GAP = 20;

/** Track where every strip label goes, re-measuring whenever the strip, a segment or a label changes size.
 * @param stripRef Segment bar whose children are the segments.
 * @param rowRef Label row whose children are the labels in the same order.
 * @param key Changes when the set of segments changes, so observers are rebuilt.
 * @returns Left position per label, or null for labels that do not fit.
 */
export function useStripLabelPositions(
  stripRef: RefObject<HTMLElement | null>,
  rowRef: RefObject<HTMLElement | null>,
  key: string,
): (number | null)[] {
  const [positions, setPositions] = useState<(number | null)[]>([]);

  useLayoutEffect(
    /** Observe sizes and recompute positions. @returns Observer cleanup. */ () => {
      const strip = stripRef.current;
      const row = rowRef.current;
      if (!strip || !row) return;
      const segments = [...strip.children] as HTMLElement[];
      const labels = [...row.children] as HTMLElement[];

      /** Measure the current layout and store changed positions. @returns Nothing. */
      function update(): void {
        const next = placeStripLabels(
          segments.map(
            /** Read one segment span relative to the strip. @param node Segment. @returns Span. */ (
              node,
            ) => ({
              left: node.offsetLeft - segments[0]!.offsetLeft,
              right:
                node.offsetLeft - segments[0]!.offsetLeft + node.offsetWidth,
            }),
          ),
          labels.map(
            /** Read one label's natural width. @param node Label. @returns Width. */ (
              node,
            ) => node.offsetWidth,
          ),
          row!.clientWidth,
          LABEL_GAP,
        );
        setPositions(
          /** Keep the previous array when nothing moved. @param previous Stored positions. @returns Positions. */ (
            previous,
          ) => (previous.join() === next.join() ? previous : next),
        );
      }

      update();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(update);
      for (const node of [strip, row, ...segments, ...labels]) {
        observer.observe(node);
      }
      return /** Stop observing. @returns Nothing. */ () =>
        observer.disconnect();
    },
    [stripRef, rowRef, key],
  );

  return positions;
}
