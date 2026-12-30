/** Purpose: Verify allocation segment decomposition matches getLedgerSummary across normal, inactive-reservation and shortfall ledgers. */
import { describe, expect, test } from 'vitest';
import { createPhase2Ledger } from '../data/phase2-fixture';
import { getAllocationSegments, getLedgerSummary } from './phase2-selectors';

describe(
  'getAllocationSegments',
  /** Groups allocation strip selector invariants. @returns Nothing. */ () => {
    test(
      'sums to reserved plus unallocated',
      /** Verifies the sum of segment values equals reserved + unallocated on the default November demo ledger. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        const summary = getLedgerSummary(state);
        const result = getAllocationSegments(state);
        const total = result.segments.reduce(
          /** Accumulates segment VND values. @param sum Running sum. @param seg Segment. @returns Updated sum. */ (
            sum,
            seg,
          ) => sum + seg.value,
          0,
        );
        expect(total).toBe(summary.reserved + summary.unallocated);
        expect(total).toBe(3_955_000);
      },
    );

    test(
      'matches the November demo',
      /** Verifies exact segment IDs, amounts and reservedShare for the canonical November demo fixture. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        const result = getAllocationSegments(state);
        expect(
          result.segments.map(
            /** Projects segment ID and value for assertion. @param seg Segment. @returns Id and value pair. */ (
              seg,
            ) => [seg.id, seg.value],
          ),
        ).toEqual([
          ['purpose:purpose-food', 440_000],
          ['purpose:purpose-home', 650_000],
          ['purpose:purpose-transport', 465_000],
          ['goal:goal-reserve', 500_000],
          ['unallocated', 1_900_000],
        ]);
        expect(result.reservedShare).toBeCloseTo(2_055_000 / 3_955_000, 4);
      },
    );

    test(
      'folds inactive reservations into other-reserved',
      /** Verifies archived purpose remaining budget and legacyReservedGoalAmount fold into other-reserved with parts breakdown. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        const food = state.purposes.find(
          /** Matches the food purpose. @param p Purpose wallet. @returns Match flag. */ (
            p,
          ) => p.id === 'purpose-food',
        )!;
        food.status = 'archived';
        food.active = false;
        state.legacyReservedGoalAmount = 70_000;

        const summary = getLedgerSummary(state);
        const result = getAllocationSegments(state);
        const other = result.segments.find(
          /** Finds the other-reserved segment. @param s Segment. @returns Match flag. */ (
            s,
          ) => s.id === 'other-reserved',
        );
        expect(other).toBeDefined();
        expect(other!.color).toBeNull();
        expect(other!.value).toBe(510_000);
        expect(other!.parts).toHaveLength(2);
        expect(
          other!.parts?.map(
            /** Extracts part VND value. @param p Reservation part. @returns VND value. */ (
              p,
            ) => p.value,
          ),
        ).toEqual([440_000, 70_000]);

        const total = result.segments.reduce(
          /** Accumulates segment values. @param sum Running total. @param seg Segment. @returns Updated total. */ (
            sum,
            seg,
          ) => sum + seg.value,
          0,
        );
        expect(total).toBe(summary.reserved + summary.unallocated);
      },
    );

    test(
      'shortfall has no unallocated segment',
      /** Verifies assets below reserved produce shortfall > 0, no unallocated segment and all non-negative segment values. @returns Nothing. */ () => {
        const state = createPhase2Ledger();
        for (const source of state.sources) {
          source.openingBalance = 0;
        }
        const result = getAllocationSegments(state);
        expect(result.shortfall).toBeGreaterThan(0);
        expect(result.unallocated).toBe(0);
        expect(
          result.segments.find(
            /** Checks for unallocated segment. @param s Segment. @returns Match flag. */ (
              s,
            ) => s.id === 'unallocated',
          ),
        ).toBeUndefined();
        for (const seg of result.segments) {
          expect(seg.value).toBeGreaterThanOrEqual(0);
        }
      },
    );
  },
);
