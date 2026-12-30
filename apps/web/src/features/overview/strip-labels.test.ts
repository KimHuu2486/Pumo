/** Purpose: Verify how allocation strip labels flow under their segments without covering each other. */
import { describe, expect, test } from 'vitest';
import { placeStripLabels } from './strip-labels';

/** Build segment spans from left and right edges. @param edges Pairs of left and right positions. @returns Segment spans. */
function spans(...edges: [number, number][]) {
  return edges.map(
    /** Name one pair. @param edge Left and right. @returns Span. */ ([
      left,
      right,
    ]) => ({ left, right }),
  );
}

describe(
  'strip labels',
  /** Groups label placement tests. @returns Nothing. */ () => {
    test(
      'lets a label spill right and pushes the next one along',
      /** Verifies the next label moves right while it still starts under its own segment. @returns Nothing. */ () => {
        expect(
          placeStripLabels(
            spans([0, 20], [23, 200], [203, 400]),
            [60, 90, 80],
            400,
            8,
          ),
        ).toEqual([0, 68, 203]);
      },
    );

    test(
      'hides a label pushed past its own segment and reuses its room',
      /** Verifies a label that would start under another segment is hidden and does not push its successors. @returns Nothing. */ () => {
        expect(
          placeStripLabels(
            spans([0, 20], [23, 50], [53, 400]),
            [90, 40, 60],
            400,
            8,
          ),
        ).toEqual([0, null, 98]);
      },
    );

    test(
      'hides a label that would leave the row on the right',
      /** Verifies no label overflows the strip. @returns Nothing. */ () => {
        expect(
          placeStripLabels(spans([0, 380], [383, 400]), [60, 70], 400, 8),
        ).toEqual([0, null]);
        expect(placeStripLabels(spans([0, 10]), [500], 400, 8)).toEqual([null]);
      },
    );
  },
);
