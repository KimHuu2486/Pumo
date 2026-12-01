/** Purpose: Validate, persist and apply per-account configuration for the Overview allocation strip. */
import { z } from 'zod';
import type {
  AllocationItemId,
  AllocationSegment,
} from '../domain/phase2-selectors';

export interface AllocationConfig {
  order: AllocationItemId[];
  hidden: AllocationItemId[];
  groupSmall: boolean;
  threshold: 3 | 5 | 10;
  metric: 'remaining' | 'limit';
}

export type VisibleAllocationSegment = Omit<AllocationSegment, 'id'> & {
  id: AllocationItemId | 'other';
  merged?: AllocationSegment[];
};

export const DEFAULT_ALLOCATION_CONFIG: AllocationConfig = {
  order: [],
  hidden: [],
  groupSmall: false,
  threshold: 5,
  metric: 'remaining',
};

const allocationItemIdSchema = z
  .string()
  .refine(
    /** Verify string matches a valid allocation item identifier. @param value Raw string value. @returns True when valid. */ (
      value,
    ): value is AllocationItemId =>
      value === 'unallocated' ||
      value === 'other-reserved' ||
      value.startsWith('purpose:') ||
      value.startsWith('goal:'),
  );

const allocationConfigSchema = z.object({
  order: z.array(allocationItemIdSchema),
  hidden: z.array(allocationItemIdSchema),
  groupSmall: z.boolean(),
  threshold: z.union([z.literal(3), z.literal(5), z.literal(10)]),
  metric: z.union([z.literal('remaining'), z.literal('limit')]),
});

/** Build the per-account localStorage key for allocation strip settings.
 * @param accountId Active account identifier.
 * @returns Namespaced localStorage key.
 */
export function allocationStorageKey(accountId: string): string {
  return `pumo.overview.allocation.v1:${accountId}`;
}

/** Parse and validate raw JSON storage text into an AllocationConfig, falling back to defaults.
 * @param raw Raw JSON string or null.
 * @returns Validated AllocationConfig.
 */
export function parseAllocationConfig(raw: string | null): AllocationConfig {
  if (!raw) return { ...DEFAULT_ALLOCATION_CONFIG, order: [], hidden: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = allocationConfigSchema.safeParse(parsed);
    if (!result.success) {
      return { ...DEFAULT_ALLOCATION_CONFIG, order: [], hidden: [] };
    }
    return result.data;
  } catch {
    return { ...DEFAULT_ALLOCATION_CONFIG, order: [], hidden: [] };
  }
}

/** Read an account's allocation config from storage without throwing on restricted storage environments.
 * @param accountId Active account identifier.
 * @param storage Storage implementation or null.
 * @returns Validated AllocationConfig.
 */
export function readAllocationConfig(
  accountId: string,
  storage: Storage | null,
): AllocationConfig {
  if (!storage) return { ...DEFAULT_ALLOCATION_CONFIG, order: [], hidden: [] };
  try {
    return parseAllocationConfig(
      storage.getItem(allocationStorageKey(accountId)),
    );
  } catch {
    return { ...DEFAULT_ALLOCATION_CONFIG, order: [], hidden: [] };
  }
}

/** Persist an account's allocation config to storage, swallowing quota or privacy errors.
 * @param accountId Active account identifier.
 * @param config Configuration object to save.
 * @param storage Storage implementation or null.
 * @returns Nothing.
 */
export function writeAllocationConfig(
  accountId: string,
  config: AllocationConfig,
  storage: Storage | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(allocationStorageKey(accountId), JSON.stringify(config));
  } catch {
    // Ignore restricted storage or quota errors so UI remains usable.
  }
}

/** Order, filter and optionally group small allocation segments according to user configuration.
 * @param segments Base allocation segments from getAllocationSegments.
 * @param config User allocation configuration.
 * @returns Visible segment array and count of currently hidden existing segments.
 */
export function applyAllocationConfig(
  segments: AllocationSegment[],
  config: AllocationConfig,
): {
  visible: VisibleAllocationSegment[];
  hiddenCount: number;
} {
  const byId = new Map<AllocationItemId, AllocationSegment>();
  for (const seg of segments) {
    byId.set(seg.id, seg);
  }

  const ordered: AllocationSegment[] = [];
  const placed = new Set<AllocationItemId>();

  for (const id of config.order) {
    const match = byId.get(id);
    if (match && !placed.has(id)) {
      ordered.push(match);
      placed.add(id);
    }
  }
  for (const seg of segments) {
    if (!placed.has(seg.id)) {
      ordered.push(seg);
      placed.add(seg.id);
    }
  }

  const hiddenSet = new Set(config.hidden);
  let hiddenCount = 0;
  const remaining: AllocationSegment[] = [];
  for (const seg of ordered) {
    if (hiddenSet.has(seg.id)) {
      hiddenCount += 1;
    } else {
      remaining.push(seg);
    }
  }

  if (!config.groupSmall) {
    return { visible: remaining, hiddenCount };
  }

  let total = 0;
  for (const seg of remaining) total += seg.value;
  if (total <= 0) {
    return { visible: remaining, hiddenCount };
  }

  const thresholdRatio = config.threshold / 100;
  const small: AllocationSegment[] = [];
  for (const seg of remaining) {
    if (
      seg.id !== 'unallocated' &&
      seg.id !== 'other-reserved' &&
      seg.value / total < thresholdRatio
    ) {
      small.push(seg);
    }
  }

  if (small.length < 2) {
    return { visible: remaining, hiddenCount };
  }

  const smallIds = new Set(
    small.map(
      /** Extract small item id. @param seg Segment. @returns Item id. */ (
        seg,
      ) => seg.id,
    ),
  );
  let mergedValue = 0;
  for (const seg of small) mergedValue += seg.value;

  const otherSegment: VisibleAllocationSegment = {
    id: 'other',
    label: 'Khác',
    color: null,
    value: mergedValue,
    merged: small,
  };

  const kept: VisibleAllocationSegment[] = remaining.filter(
    /** Exclude merged small items. @param seg Segment. @returns True when kept. */ (
      seg,
    ) => !smallIds.has(seg.id),
  );
  const unallocIndex = kept.findIndex(
    /** Locate the unallocated segment so Khác sits right before it. @param seg Segment. @returns True when unallocated. */ (
      seg,
    ) => seg.id === 'unallocated',
  );
  if (unallocIndex >= 0) {
    kept.splice(unallocIndex, 0, otherSegment);
  } else {
    kept.push(otherSegment);
  }

  return { visible: kept, hiddenCount };
}

/** Shift an item ID one slot up or down within an order list, clamping at boundaries.
 * @param order Current ordered list of item IDs.
 * @param id Item identifier to shift.
 * @param delta Direction (-1 up, 1 down).
 * @returns New ordered list.
 */
export function moveItem(
  order: AllocationItemId[],
  id: AllocationItemId,
  delta: -1 | 1,
): AllocationItemId[] {
  const index = order.indexOf(id);
  if (index === -1) return [...order];
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= order.length) return [...order];
  const next = [...order];
  const [moved] = next.splice(index, 1);
  if (moved !== undefined) {
    next.splice(nextIndex, 0, moved);
  }
  return next;
}
