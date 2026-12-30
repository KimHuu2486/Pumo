/** Purpose: Connect application commands and Try it to a bounded profile history. */
import {
  archive,
  clearArchive,
  hasCredentials,
  retain,
  type Update,
} from './request-archive';
import { useSyncExternalStore } from 'react';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from '../app/ports/workspace-gateway';
import type { Endpoint } from './api-catalog';
import {
  resolveFinanceBlueprint,
  resolveRecurringBlueprint,
  type LabBlueprint,
} from './lab-contracts';
import { ledgerDiff, type Change } from './ledger-diff';
import type { Step, Unit } from './ArchitectureMap';
import { checkpoints } from './sandbox-checkpoints';
import type { SandboxRequest } from './sandbox-api';
import type { RunTrace } from './SandboxMap';

export interface Activity {
  id: string;
  time: string;
  created?: number;
  source: 'Ứng dụng' | 'Try it';
  title: string;
  route: string;
  steps: Step[];
  changes: Change[];
  error?: string;
  status?: number;
  replay?: boolean;
}
const listeners = new Set<() => void>();
interface Capture {
  owner: string;
  request: SandboxRequest;
}
export interface SavedRequest extends Capture {
  created: number;
  pinned: boolean;
  temporary?: boolean;
  endpoint: Endpoint;
  trace: RunTrace & { activity: Activity };
}
let requests: readonly SavedRequest[] = [];
let profile: string | undefined;
let failed = false;
let pending = 0;
let persistQueue: Promise<void> = Promise.resolve();
/** Report the current state of durable writes. @returns Save status. */
function saveState() {
  return failed ? 'failed' : pending ? 'saving' : 'ready';
}
/** Expose archive failures without breaking sandbox calls. @returns Save status. */
export function useArchiveStatus() {
  return useSyncExternalStore(subscribe, saveState, saveState);
}
/** Enqueue one durable IndexedDB operation sequentially to avoid overlapping write races. @param owner Profile id when scoped, or undefined for global clear. @param task IndexedDB mutation to run. @returns Completion. */
function enqueueArchiveWork(
  owner: string | undefined,
  task: () => Promise<unknown>,
): Promise<void> {
  pending++;
  const run = persistQueue.then(
    /** Execute the queued archive task safely. @returns Completion. */ async () => {
      if (owner !== undefined && owner !== profile) return;
      try {
        await task();
        if (owner === undefined || owner === profile) failed = false;
      } catch {
        if (owner === undefined || owner === profile) failed = true;
      }
    },
  );
  persistQueue = run.finally(
    /** Decrement pending count and publish updated status. @returns Nothing. */ () => {
      pending--;
      publish(history);
    },
  );
  return persistQueue;
}
/** Store one change without blocking the sandbox. @param owner Profile id. @param update Archive operation. @returns Completion. */
function persist(owner: string, update: Update): Promise<void> {
  if (owner !== profile) return Promise.resolve();
  return enqueueArchiveWork(
    owner,
    /** Persist the profile mutation. @returns Committed rows. */ () =>
      archive(owner, update),
  );
}
/** Clear every profile bucket from IndexedDB when resetting the entire Lab. @returns Completion. */
function clearAllArchive(): Promise<void> {
  return enqueueArchiveWork(
    undefined,
    /** Wipe the entire Lab history store. @returns Completion. */ () =>
      clearArchive(),
  );
}
/** Bind a new profile before the workspace becomes interactive. @param owner Active identity. @returns Completion. */
async function openProfile(owner?: string) {
  if (profile === owner) return;
  clearActivity();
  profile = owner;
  if (!owner) return;
  try {
    const loaded = await archive(owner);
    if (owner !== profile) return;
    requests = loaded;
    publish(
      loaded
        .map(
          /** Restore chronological summaries. @param entry Request. @returns Summary. */ (
            entry,
          ) => entry.trace.activity,
        )
        .sort(
          /** Restore chronological order by timestamp. @param a First summary. @param b Second summary. @returns Sort order. */ (
            a,
            b,
          ) => (b.created ?? 0) - (a.created ?? 0),
        ),
    );
  } catch {
    if (owner === profile) {
      failed = true;
      publish(history);
    }
  }
}
/** Pin or unpin a saved sandbox call. @param entry Selected call. @returns Nothing. */
export function togglePin(entry: SavedRequest) {
  if (entry.temporary || entry.owner !== profile) return;
  /** Match only the selected call. @param rows Profile history. @returns Updated rows. */
  function update(rows: SavedRequest[]) {
    return rows.map(
      /** Keep the editor snapshot intact and invert its current pin state. @param row Stored entry. @returns Updated entry. */ (
        row,
      ) =>
        row.trace.activity.id === entry.trace.activity.id
          ? { ...row, pinned: !row.pinned }
          : row,
    );
  }
  requests = retain(update([...requests]));
  void persist(entry.owner, update);
  publish(history);
}
/** Remove one or all Try it calls while retaining application events. @param owner Profile id. @param id Optional request key. @returns Nothing. */
export function removeRequests(owner: string, id?: string) {
  if (owner !== profile) return;
  /** Drop selected snapshots. @param rows Profile archive. @returns Remaining records. */
  function update(rows: SavedRequest[]) {
    return rows.filter(
      /** Test removal. @param row Snapshot. @returns Whether to keep. */ (
        row,
      ) => !!id && row.trace.activity.id !== id,
    );
  }
  requests = update([...requests]);
  void persist(owner, update);
  publish(
    history.filter(
      /** Preserve unrelated events. @param row Activity. @returns Whether to keep. */ (
        row,
      ) => row.source !== 'Try it' || (id && row.id !== id),
    ),
  );
}
/** Read profile payloads independently of the activity feed. @returns Pinned, then recent requests. */
export function requestSnapshot() {
  return requests;
}
/** Subscribe to completed sandbox requests. @returns Private session payloads. */
export function useRequestHistory() {
  return useSyncExternalStore(subscribe, requestSnapshot, requestSnapshot);
}
let history: readonly Activity[] = [];
const linked = new WeakMap<object, Change[]>();
/** Mark commands issued by a request so the gateway contributes changes to that request only. @param command Exact command object. @param changes Collector for this request. @returns Nothing. */
export function linkRequest(command: object, changes: Change[]) {
  linked.set(command, changes);
}
/** Notify observers of the bounded collection. @param rows New session records. @returns Nothing. */
function publish(rows: readonly Activity[]) {
  history = rows;
  for (const notify of listeners) notify();
}
/** Forget observations on reset or session changes. @returns Nothing. */
export function clearActivity() {
  requests = [];
  profile = undefined;
  failed = false;
  publish([]);
}
/** Subscribe React inspectors. @param notify Invalidation callback. @returns Cleanup. */
function subscribe(notify: () => void) {
  listeners.add(notify);
  return /** Release the observer. @returns Nothing. */ () => {
    listeners.delete(notify);
  };
}
/** Read the current immutable list. @returns Most recent first. */
export function activitySnapshot() {
  return history;
}
/** Subscribe to the active Lab history. @returns Observations. */
export function useActivity() {
  return useSyncExternalStore(subscribe, activitySnapshot, activitySnapshot);
}
/** Record a single completed operation. @param item Sanitized observation. @param saved Optional editor snapshot. @returns Recorded activity. */
function record(
  item: Omit<Activity, 'id' | 'time'>,
  saved?: Capture & { endpoint: Endpoint; trace: RunTrace },
) {
  const row = {
    ...item,
    id: crypto.randomUUID(),
    created: Date.now(),
    time: new Date().toLocaleTimeString('vi-VN', { hour12: false }),
  };
  if (saved) {
    const { endpoint, owner, request, trace } = saved;
    const entry: SavedRequest = {
      owner,
      endpoint,
      request: { ...request },
      trace: structuredClone({ ...trace, activity: row }),
      created: row.created,
      pinned: false,
    };
    entry.temporary = hasCredentials({
      request: entry.request,
      trace: entry.trace,
    });
    requests = retain([entry, ...requests]);
    if (!entry.temporary)
      void persist(
        owner,
        /** Prepend the new snapshot. @param rows Archive. @returns Updated archive. */ (
          rows,
        ) => [entry, ...rows],
      );
  }
  publish([row, ...history].slice(0, 100));
  return row;
}
/** Record actual reached checkpoints including early failures and reads. @param e Endpoint. @param trace Observed stages. @param changes Collected ledger changes. @param capture Tab-local editor inputs. @returns Exact activity for inline playback. */
export function recordRequest(
  e: Endpoint,
  trace: RunTrace,
  changes: Change[],
  capture?: Capture,
) {
  const { result, stages } = trace;
  if (!result || !stages.length) return;
  const labels = checkpoints(e);
  const body = result.body;
  const error =
    result.status >= 400
      ? body && typeof body === 'object' && 'message' in body
        ? String(body.message)
        : 'Yêu cầu bị từ chối'
      : undefined;
  return record(
    {
      source: 'Try it',
      title: e.title,
      route: e.method + ' ' + e.path,
      changes,
      steps: stages.map(
        /** Resolve checkpoint labels. @param stage Observed stage. @returns Visual step. */ (
          stage,
        ) => labels[stage],
      ),
      status: result.status,
      replay: result.replay,
      error,
    },
    capture && e.sandbox ? { ...capture, endpoint: e, trace } : undefined,
  );
}
const moduleNames: Record<string, Unit> = {
  Ledger: 'ledger',
  Planning: 'planning',
  Recurring: 'recurring',
  Notifications: 'notices',
  Pumi: 'pumi',
  Identity: 'identity',
};
const titles: Record<string, string> = {
  createSource: 'Tạo ví nguồn',
  updateSource: 'Sửa ví nguồn',
  createPurpose: 'Tạo ví mục đích',
  updatePurpose: 'Sửa ví mục đích',
  archiveWallet: 'Lưu trữ ví',
  restoreWallet: 'Khôi phục ví',
  createGoal: 'Tạo mục tiêu',
  fundGoal: 'Nạp tiền vào mục tiêu',
  withdrawGoal: 'Rút tiền từ mục tiêu',
  saveSchedule: 'Lưu lịch định kỳ',
  saveBudgetPlan: 'Lưu kế hoạch ngân sách',
};
/** Observe local commands without blocking the application for animation. @param command Command identity. @param before Input workspace. @param blueprint Logical owner. @param execute Inner gateway method. @returns Unchanged gateway response. */
async function observe(
  command: { type: string },
  before: WorkspaceSnapshot,
  blueprint: LabBlueprint,
  execute: () => Promise<WorkspaceSnapshot>,
) {
  const collector = linked.get(command);
  linked.delete(command);
  const title = titles[command.type] ?? blueprint.actionLabel;
  const module =
    command.type === 'saveBudgetPlan' || command.type === 'processDuePeriods'
      ? 'planning'
      : (moduleNames[blueprint.context] ?? 'ledger');
  const steps: Step[] = [
    ['web', title],
    ['identity', 'Phiên người dùng Lab'],
    [module, command.type],
  ];
  if (module === 'pumi' || command.type === 'recordOccurrence')
    steps.push(['ledger', 'Ghi giao dịch']);
  const base = {
    title,
    steps,
    route: command.type,
    source: 'Ứng dụng' as const,
  };
  let after: WorkspaceSnapshot;
  try {
    after = await execute();
  } catch (failure) {
    if (!collector)
      record({
        ...base,
        changes: [],
        error:
          failure instanceof Error
            ? failure.message
            : 'Không thực hiện được lệnh.',
      });
    throw failure;
  }
  const changes = ledgerDiff(before.ledger, after.ledger);
  if (collector) {
    for (const change of changes) collector.push(change);
  } else {
    const unchanged = before.ledger?.revision === after.ledger?.revision;
    steps.push(['db', unchanged ? 'Sổ Lab giữ nguyên' : 'Cập nhật sổ Lab']);
    record({ ...base, changes });
  }
  return after;
}
/** Preserve the existing tracing gateway and bind the inspector at its command boundary. @param inner Lab gateway. @returns Workspace adapter. */
export function withActivity(inner: IWorkspaceGateway): IWorkspaceGateway {
  return {
    ...inner,
    /** Restore this profile's Lab history. @returns Current workspace. */
    async load() {
      const workspace = await inner.load();
      await openProfile(workspace.ledger?.profile.id);
      return workspace;
    },
    /** Inspect a financial mutation. @param command Requested operation. @param current Before. @returns After. */
    dispatchFinance(command, current) {
      return observe(
        command,
        current,
        resolveFinanceBlueprint(command),
        /** Forward once. @returns Updated workspace. */ () =>
          inner.dispatchFinance(command, current),
      );
    },
    /** Inspect scheduled operations and notifications. @param command Requested operation. @param current Before. @returns After. */
    dispatchRecurring(command, current) {
      return observe(
        command,
        current,
        resolveRecurringBlueprint(command),
        /** Forward once. @returns Updated workspace. */ () =>
          inner.dispatchRecurring(command, current),
      );
    },
    /** Prevent earlier profiles appearing after an account switch. @param command Requested operation. @param current Before. @returns Account result. */
    async dispatchAccount(command, current) {
      const result = await inner.dispatchAccount(command, current);
      if (result.snapshot.account?.id !== current.account?.id)
        await openProfile(result.snapshot.ledger?.profile.id);
      else
        record({
          source: 'Ứng dụng',
          title: 'Tài khoản',
          route: command.type,
          changes: [],
          steps: [
            ['web', 'Thao tác tài khoản'],
            ['identity', command.type],
          ],
        });
      return result;
    },
    /** Clear the inspector with the sandbox. @param scope Reset target. @param token Current session. @param scenario Fixture. @returns Fresh workspace. */
    async resetSandbox(scope, token, scenario) {
      const previousProfile = profile;
      const fresh = await (inner.resetSandbox?.(scope, token, scenario) ??
        inner.load());
      const nextProfile = fresh.ledger?.profile.id;
      if (scope === 'all') {
        await clearAllArchive();
      } else {
        if (previousProfile)
          await persist(
            previousProfile,
            /** Remove archived calls for previous profile. @returns Empty archive. */ () => [],
          );
        if (nextProfile && nextProfile !== previousProfile) {
          profile = nextProfile;
          await persist(
            nextProfile,
            /** Remove archived calls for target profile. @returns Empty archive. */ () => [],
          );
        }
      }
      clearActivity();
      await openProfile(nextProfile);
      return fresh;
    },
  };
}
