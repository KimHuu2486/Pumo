/** Purpose: Place allocation strip labels as a left-to-right text flow aligned to their segments (spec 13.4 point 1). */

export interface SegmentSpan {
  left: number;
  right: number;
}

/** Flow each label from its segment's left edge, pushing it right past the previous label when needed.
 * @param segments Left and right edge of every segment, left to right.
 * @param widths Natural width of every label in the same order.
 * @param rowWidth Width of the label row.
 * @param gap Minimum space between two labels.
 * @returns Left position per label, or null when the label would start outside its own segment or leave the row.
 */
export function placeStripLabels(
  segments: readonly SegmentSpan[],
  widths: readonly number[],
  rowWidth: number,
  gap: number,
): (number | null)[] {
  let nextFree = 0;
  return segments.map(
    /** Place one label after the previously shown ones. @param segment Segment span. @param index Label index. @returns Position or null. */ (
      segment,
      index,
    ) => {
      const width = widths[index] ?? 0;
      const left = Math.max(segment.left, nextFree);
      if (left >= segment.right || left + width > rowWidth + 0.5) return null;
      nextFree = left + width + gap;
      return left;
    },
  );
}
