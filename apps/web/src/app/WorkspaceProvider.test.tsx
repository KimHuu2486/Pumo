/** Purpose: Verify live poll scheduling and protection against stale poll results during writes.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createLocalSandboxGateway } from './adapters/sandbox/local-sandbox-gateway';
import { ApiError } from './data/api-client';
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

/** Mounts a polling workspace with a controlled clock. @returns The probe and gateway mocks. */
async function mountPollingWorkspace() {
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
  const load = vi.fn().mockResolvedValueOnce(loaded);
  const pollLiveLedger = vi.fn().mockResolvedValue(null);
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

  onTestFinished(
    /** Unmounts the workspace and restores the test environment. @returns No value. */ () => {
      act(
        /** Unmounts the test workspace. @returns No value. */ () =>
          root.unmount(),
      );
      vi.useRealTimers();
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
      container.remove();
    },
  );
  await act(
    /** Mounts the workspace and loads its first snapshot. @returns Promise settling after initial load. */ async () => {
      root.render(
        <WorkspaceProvider gateway={gateway}>
          <SnapshotProbe />
        </WorkspaceProvider>,
      );
    },
  );
  return { loaded, container, load, pollLiveLedger };
}

it(
  'coalesces focus and visibility changes and limits forced refreshes to once per minute',
  /** Verifies the cooldown also applies after a transient failure. @returns Promise settling after assertions. */ async () => {
    const { loaded, container, pollLiveLedger } = await mountPollingWorkspace();
    pollLiveLedger.mockRejectedValueOnce(new Error('offline'));
    await act(
      /** Returns to a visible tab. @returns Promise settling after both events. */ async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      },
    );
    expect(pollLiveLedger).toHaveBeenCalledExactlyOnceWith(
      'active',
      loaded,
      true,
    );
    expect(container.textContent).toBe(loaded.ledger.profile.name);

    vi.setSystemTime(Date.now() + 59_999);
    await act(
      /** Refocuses during the cooldown. @returns Promise settling after the light poll. */ async () => {
        window.dispatchEvent(new Event('focus'));
      },
    );
    expect(pollLiveLedger).toHaveBeenLastCalledWith('active', loaded, false);

    vi.setSystemTime(Date.now() + 1);
    pollLiveLedger.mockRejectedValueOnce(new ApiError(401, 'Expired'));
    await act(
      /** Refocuses at the cooldown boundary with an expired session. @returns Promise settling after session cleanup. */ async () => {
        window.dispatchEvent(new Event('focus'));
      },
    );
    expect(pollLiveLedger).toHaveBeenLastCalledWith('active', loaded, true);
    expect(container.textContent).toBe('');
  },
);

it(
  'keeps a focus refresh requested during an interval poll',
  /** Verifies a busy poll cannot swallow a return to the tab. @returns Promise settling after both polls. */ async () => {
    const { loaded, pollLiveLedger } = await mountPollingWorkspace();
    pollLiveLedger.mockImplementationOnce(
      /** Refocuses while the light poll is in flight. @returns Unchanged ledger result. */ async () => {
        window.dispatchEvent(new Event('focus'));
        return null;
      },
    );
    await act(
      /** Starts the interval poll. @returns Promise settling after timer dispatch. */ async () => {
        await vi.advanceTimersByTimeAsync(8_000);
      },
    );
    expect(pollLiveLedger.mock.calls).toEqual([
      ['active', loaded, false],
      ['active', loaded, true],
    ]);
  },
);

it.each(['interval', 'focus'])(
  'ignores a pre-write %s poll result before the post-write reload resolves',
  /** Reproduces an overlapping poll and post-write load. @param trigger Poll trigger. @returns Promise settling after assertions. */ async (
    trigger,
  ) => {
    const { loaded, container, load, pollLiveLedger } =
      await mountPollingWorkspace();
    const { ledger } = loaded;
    let resolveRefresh!: (snapshot: WorkspaceSnapshot) => void;
    let resolvePoll!: (result: LedgerState) => void;
    load.mockReturnValueOnce(
      new Promise<WorkspaceSnapshot>(
        /** Delays the load until the test delivers a snapshot. @param resolve Completes the load. @returns No value. */
        (resolve) => {
          resolveRefresh = resolve;
        },
      ),
    );
    pollLiveLedger.mockReturnValueOnce(
      new Promise<LedgerState>(
        /** Delays the poll until the test delivers a result. @param resolve Completes the poll. @returns No value. */
        (resolve) => {
          resolvePoll = resolve;
        },
      ),
    );
    await act(
      /** Starts the requested poll. @returns Promise settling after dispatch. */ async () => {
        if (trigger === 'focus') window.dispatchEvent(new Event('focus'));
        else await vi.advanceTimersByTimeAsync(8_000);
      },
    );
    expect(pollLiveLedger).toHaveBeenCalledExactlyOnceWith(
      'active',
      loaded,
      trigger === 'focus',
    );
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
  },
);
