/** Purpose: Verify that a poll started before a direct write cannot replace the workspace during its refresh.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createLocalSandboxGateway } from './adapters/sandbox/local-sandbox-gateway';
import { createPhase2Fixture } from './data/phase2-fixture';
import type { LedgerState } from './models/index';
import type { WorkspaceSnapshot } from './ports/workspace-gateway';
import { useWorkspace } from './use-workspace';
import { WorkspaceProvider } from './WorkspaceProvider';

/** Displays the active ledger snapshot and exposes the direct-write refresh action. @returns Test control. */
function SnapshotProbe() {
  const { ledger, refreshAfterWrite } = useWorkspace();
  return (
    <button
      type="button"
      onClick={
        /** Starts the direct-write refresh. @returns No value. */
        () => void refreshAfterWrite()
      }
    >
      {ledger?.profile.name}
    </button>
  );
}

it('ignores a pre-write poll result before the post-write reload resolves', /** Reproduces the overlapping 8-second poll and post-write load. @returns Promise settling after assertions. */ async () => {
  const state = await createPhase2Fixture(new Date().toISOString());
  const account = state.identities.accounts[0]!;
  const ledger = state.ledgers[account.id]!;
  const loaded = {
    state,
    account,
    ledger,
    token: 'active',
    migrationRaw: null,
  };
  let resolveRefresh!: (snapshot: WorkspaceSnapshot) => void;
  let resolvePoll!: (result: LedgerState) => void;
  const refresh = new Promise<WorkspaceSnapshot>(
    /** Delays the load until the test delivers a snapshot. @param resolve Completes the load. @returns No value. */
    (resolve) => {
      resolveRefresh = resolve;
    },
  );
  const poll = new Promise<LedgerState>(
    /** Delays the poll until the test delivers a result. @param resolve Completes the poll. @returns No value. */
    (resolve) => {
      resolvePoll = resolve;
    },
  );
  const load = vi
    .fn()
    .mockResolvedValueOnce(loaded)
    .mockReturnValueOnce(refresh);
  const pollLiveLedger = vi.fn().mockReturnValue(poll);
  const gateway = {
    ...createLocalSandboxGateway(),
    supportsNotificationsPolling: true,
    load,
    pollLiveLedger,
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const reactGlobal = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  const previousActEnvironment = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
  reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();

  try {
    await act(
      /** Mounts the workspace and loads its first snapshot. @returns Promise settling after initial load. */ async () => {
        root.render(
          <WorkspaceProvider gateway={gateway}>
            <SnapshotProbe />
          </WorkspaceProvider>,
        );
      },
    );
    await act(
      /** Starts the scheduled background poll. @returns Promise settling after timer dispatch. */ async () => {
        await vi.advanceTimersByTimeAsync(8_000);
      },
    );
    expect(pollLiveLedger).toHaveBeenCalledOnce();
    act(
      /** Starts a write-triggered reload while the poll is still in progress. @returns No value. */ () => {
        container.querySelector('button')!.click();
      },
    );
    expect(load).toHaveBeenCalledTimes(2);
    await act(
      /** Returns an old ledger while the reload is still pending. @returns Promise settling after poll delivery. */ async () => {
        resolvePoll({
          ...ledger,
          profile: { ...ledger.profile, name: 'Stale poll' },
        });
      },
    );
    expect(container.textContent).toBe(ledger.profile.name);
    await act(
      /** Applies the post-write reload result. @returns Promise settling after delivery. */ async () => {
        resolveRefresh({
          ...loaded,
          ledger: {
            ...ledger,
            profile: { ...ledger.profile, name: 'Fresh snapshot' },
          },
        });
      },
    );
    expect(container.textContent).toBe('Fresh snapshot');
  } finally {
    act(
      /** Unmounts the test workspace. @returns No value. */ () =>
        root.unmount(),
    );
    vi.useRealTimers();
    reactGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    container.remove();
  }
});
