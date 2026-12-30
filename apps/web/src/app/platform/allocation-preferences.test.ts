/** Purpose: Verify allocation strip preference parsing, safe storage access, segment ordering, hiding, small-item grouping and item reordering. */
import { describe, expect, test } from 'vitest';
import { createPhase2Ledger } from '../data/phase2-fixture';
import {
  getAllocationSegments,
  type AllocationSegment,
} from '../domain/phase2-selectors';
import {
  allocationStorageKey,
  applyAllocationConfig,
  DEFAULT_ALLOCATION_CONFIG,
  moveItem,
  parseAllocationConfig,
  readAllocationConfig,
  writeAllocationConfig,
  type AllocationConfig,
} from './allocation-preferences';

describe(
  'allocation-preferences',
  /** Groups allocation strip preference unit tests. @returns Nothing. */ () => {
    test(
      'allocationStorageKey scopes by accountId',
      /** Verifies per-account storage key naming convention. @returns Nothing. */ () => {
        expect(allocationStorageKey('acc-42')).toBe(
          'pumo.overview.allocation.v1:acc-42',
        );
      },
    );

    test(
      'parseAllocationConfig falls back to defaults on invalid inputs and preserves valid config',
      /** Verifies malformed JSON and invalid threshold values revert to DEFAULT_ALLOCATION_CONFIG while valid configs round-trip. @returns Nothing. */ () => {
        expect(parseAllocationConfig(null)).toEqual(DEFAULT_ALLOCATION_CONFIG);
        expect(parseAllocationConfig('{bad')).toEqual(
          DEFAULT_ALLOCATION_CONFIG,
        );
        expect(parseAllocationConfig('{"threshold":7}')).toEqual(
          DEFAULT_ALLOCATION_CONFIG,
        );

        const valid: AllocationConfig = {
          order: ['unallocated', 'purpose:purpose-food'],
          hidden: ['goal:goal-reserve'],
          groupSmall: true,
          threshold: 10,
          metric: 'limit',
        };
        expect(parseAllocationConfig(JSON.stringify(valid))).toEqual(valid);
      },
    );

    test(
      'readAllocationConfig and writeAllocationConfig tolerate throwing storage',
      /** Verifies storage SecurityError or QuotaExceededError safely returns defaults and never throws. @returns Nothing. */ () => {
        const throwingStorage = {
          length: 0,
          clear: /** Throws on clear. @returns Never. */ () => {
            throw new Error('blocked');
          },
          key: /** Throws on key. @returns Never. */ () => {
            throw new Error('blocked');
          },
          removeItem: /** Throws on removeItem. @returns Never. */ () => {
            throw new Error('blocked');
          },
          getItem: /** Throws on getItem. @returns Never. */ () => {
            throw new Error('blocked');
          },
          setItem: /** Throws on setItem. @returns Never. */ () => {
            throw new Error('blocked');
          },
        } as Storage;

        expect(readAllocationConfig('acc-1', throwingStorage)).toEqual(
          DEFAULT_ALLOCATION_CONFIG,
        );
        expect(
          /** Invoke write against throwing storage. @returns Nothing. */ () =>
            writeAllocationConfig(
              'acc-1',
              DEFAULT_ALLOCATION_CONFIG,
              throwingStorage,
            ),
        ).not.toThrow();
      },
    );

    test(
      'applyAllocationConfig hides items, reorders with unknown IDs ignored, and groups small segments',
      /** Verifies hiding, custom ordering, unknown ID tolerance and threshold-based small-item grouping. @returns Nothing. */ () => {
        const { segments } = getAllocationSegments(createPhase2Ledger());

        const hiddenResult = applyAllocationConfig(segments, {
          ...DEFAULT_ALLOCATION_CONFIG,
          hidden: ['goal:goal-reserve'],
        });
        expect(hiddenResult.visible).toHaveLength(4);
        expect(hiddenResult.hiddenCount).toBe(1);
        expect(
          hiddenResult.visible.some(
            /** Checks for hidden goal segment. @param seg Segment. @returns Match flag. */ (
              seg,
            ) => seg.id === 'goal:goal-reserve',
          ),
        ).toBe(false);

        const orderedResult = applyAllocationConfig(segments, {
          ...DEFAULT_ALLOCATION_CONFIG,
          order: [
            'unallocated',
            'purpose:purpose-unknown',
            'purpose:purpose-home',
          ],
        });
        expect(
          orderedResult.visible.map(
            /** Projects segment id. @param seg Segment. @returns Segment id. */ (
              seg,
            ) => seg.id,
          ),
        ).toEqual([
          'unallocated',
          'purpose:purpose-home',
          'purpose:purpose-food',
          'purpose:purpose-transport',
          'goal:goal-reserve',
        ]);

        const synthetic: AllocationSegment[] = [
          { id: 'purpose:a', label: 'A', color: '#1b6d4a', value: 500_000 },
          { id: 'purpose:b', label: 'B', color: '#0d7c99', value: 60_000 },
          { id: 'goal:c', label: 'C', color: '#6b47b8', value: 70_000 },
          {
            id: 'other-reserved',
            label: 'Khoản giữ khác',
            color: null,
            value: 40_000,
          },
          {
            id: 'unallocated',
            label: 'Chưa phân bổ',
            color: null,
            value: 330_000,
          },
        ];

        const grouped10 = applyAllocationConfig(synthetic, {
          ...DEFAULT_ALLOCATION_CONFIG,
          groupSmall: true,
          threshold: 10,
        });
        const otherSeg = grouped10.visible.find(
          /** Matches merged other segment. @param seg Segment. @returns Match flag. */ (
            seg,
          ) => seg.id === 'other',
        );
        expect(otherSeg).toBeDefined();
        expect(otherSeg?.label).toBe('Khác');
        expect(otherSeg?.value).toBe(130_000);
        expect(
          otherSeg?.merged?.map(
            /** Projects merged item id. @param item Segment. @returns Item id. */ (
              item,
            ) => item.id,
          ),
        ).toEqual(['purpose:b', 'goal:c']);
        // Placed right before unallocated, and other-reserved is never merged into Khác
        expect(
          grouped10.visible.map(
            /** Projects visible segment id. @param seg Segment. @returns Id. */ (
              seg,
            ) => seg.id,
          ),
        ).toEqual(['purpose:a', 'other-reserved', 'other', 'unallocated']);

        const grouped3 = applyAllocationConfig(synthetic, {
          ...DEFAULT_ALLOCATION_CONFIG,
          groupSmall: true,
          threshold: 3,
        });
        expect(
          grouped3.visible.find(
            /** Matches merged other segment. @param seg Segment. @returns Match flag. */ (
              seg,
            ) => seg.id === 'other',
          ),
        ).toBeUndefined();
      },
    );

    test(
      'moveItem clamps at list boundaries and shifts interior items',
      /** Verifies boundary clamping and single-step reordering. @returns Nothing. */ () => {
        const ids = ['purpose:a', 'purpose:b', 'unallocated'] as const;
        expect(moveItem([...ids], 'purpose:a', -1)).toEqual([...ids]);
        expect(moveItem([...ids], 'unallocated', 1)).toEqual([...ids]);
        expect(moveItem([...ids], 'purpose:b', -1)).toEqual([
          'purpose:b',
          'purpose:a',
          'unallocated',
        ]);
        expect(moveItem([...ids], 'purpose:b', 1)).toEqual([
          'purpose:a',
          'unallocated',
          'purpose:b',
        ]);
      },
    );
  },
);
