/** Purpose: Verify immediate Sandbox session invalidation after a change in another tab.
 * @vitest-environment happy-dom
 */
import { afterEach, expect, it, vi } from 'vitest';
import { createPhase2Fixture } from '../../data/phase2-fixture';
import {
  PHASE2_SESSION_KEY,
  PHASE2_STATE_KEY,
} from '../../data/phase2-repository';
import { createLocalSandboxGateway } from './local-sandbox-gateway';

afterEach(
  /** Clears fixture storage. @returns No value. */ () => {
    localStorage.clear();
    sessionStorage.clear();
  },
);

it.each(['revoked', 'password changed', 'locked'] as const)(
  'R2-WEB-05 signs out when the current session is %s',
  /** Checks cross-tab invalidation and local credentials. @param cause Session invalidation reason. @returns Promise settling after assertions. */ async (
    cause,
  ) => {
    const state = await createPhase2Fixture(new Date().toISOString());
    const account = state.identities.accounts.find(
      /** Selects the fixture ledger owner. @param item Fixture account. @returns Match flag. */
      (item) => item.id === 'demo-kim-huu',
    )!;
    const token = 'session-of-this-tab';
    state.identities.sessions.push({
      id: 'sandbox-session',
      token,
      accountId: account.id,
      generation: account.sessionGeneration,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    localStorage.setItem(PHASE2_STATE_KEY, JSON.stringify(state));
    sessionStorage.setItem(PHASE2_SESSION_KEY, token);
    const gateway = createLocalSandboxGateway();
    expect((await gateway.load()).account?.id).toBe(account.id);
    const onChange = vi.fn();
    const unsubscribe = gateway.subscribeExternalChanges!(onChange, vi.fn());

    try {
      if (cause === 'revoked') state.identities.sessions = [];
      if (cause === 'password changed') account.sessionGeneration += 1;
      if (cause === 'locked') account.status = 'locked';
      localStorage.setItem(PHASE2_STATE_KEY, JSON.stringify(state));
      window.dispatchEvent(
        new StorageEvent('storage', { key: PHASE2_STATE_KEY }),
      );

      await vi.waitFor(
        /** Waits for the new signed-out snapshot. @returns Assertion result. */ () =>
          expect(onChange.mock.lastCall?.[1]).toMatchObject({
            account: null,
            ledger: null,
            token: '',
          }),
      );
      expect(sessionStorage.getItem(PHASE2_SESSION_KEY)).toBeNull();
    } finally {
      unsubscribe();
    }
  },
);
