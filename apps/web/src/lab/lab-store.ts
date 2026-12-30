/** Purpose: Store up to 50 in-memory Pumo Lab trace events for reactive inspector rendering. */
import { useSyncExternalStore } from 'react';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { LabBlueprint } from './lab-contracts';

export interface LabObservation {
  timestamp: string;
  operationId?: string;
  deduplicated: boolean;
  revisionBefore: number | null;
  revisionAfter: number | null;
  assetsBefore: number | null;
  assetsAfter: number | null;
  unallocatedBefore: number | null;
  unallocatedAfter: number | null;
  deltaSummary: string;
  replayableCommand?: FinanceCommand;
}

export interface LabTraceEvent {
  id: string;
  observation: LabObservation;
  blueprint: LabBlueprint;
}

const MAX_EVENTS = 50;
let events: LabTraceEvent[] = [];
const listeners = new Set<() => void>();

/** Notify every subscribed inspector view of trace store updates.
 * @returns Nothing.
 */
function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Prepend a new trace event while keeping the bounded memory ring.
 * @param entry Observed event and static backend blueprint.
 * @returns Nothing.
 */
export function recordLabEvent(entry: Omit<LabTraceEvent, 'id'>): void {
  const next: LabTraceEvent = {
    id: crypto.randomUUID(),
    observation: entry.observation,
    blueprint: entry.blueprint,
  };
  events = [next, ...events].slice(0, MAX_EVENTS);
  emit();
}

/** Clear all recorded in-memory trace events.
 * @returns Nothing.
 */
export function clearLabEvents(): void {
  if (events.length === 0) return;
  events = [];
  emit();
}

/** Subscribe to store updates for useSyncExternalStore.
 * @param listener Store subscriber callback.
 * @returns Unsubscribe function.
 */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return /** Remove subscriber callback. @returns Nothing. */ () => {
    listeners.delete(listener);
  };
}

/** Return the current immutable trace event array.
 * @returns Latest trace events (newest first).
 */
function getSnapshot(): LabTraceEvent[] {
  return events;
}

/** Return the most recently recorded trace event, or null when empty.
 * @returns Latest trace event or null.
 */
export function getLatestLabEvent(): LabTraceEvent | null {
  return events[0] ?? null;
}

/** React hook returning live Pumo Lab trace events.
 * @returns Current ordered array of LabTraceEvent items.
 */
export function useLabEvents(): LabTraceEvent[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
