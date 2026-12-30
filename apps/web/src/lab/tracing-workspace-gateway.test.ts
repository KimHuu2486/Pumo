/** Purpose: Verify tracing gateway idempotency replay, scenario allowlist and scoped auto-login sandbox behavior. */
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLedgerSummary } from '../app/domain/phase2-selectors';
import { parseLabScenarioParam } from './lab-contracts';
import { clearLabEvents } from './lab-store';
import {
  attachOperationId,
  createTracingSandboxGateway,
} from './tracing-workspace-gateway';

describe(
  'Pumo Lab contracts & tracing gateway',
  /** Register unit tests for Lab contracts and gateway isolation. @returns Nothing. */ () => {
    beforeEach(
      /** Clear scoped storage and trace events before each test. @returns Nothing. */ () => {
        localStorage.clear();
        sessionStorage.clear();
        clearLabEvents();
      },
    );

    it(
      'allowlists only documented scenario query parameters',
      /** Verify scenario query allowlist behavior. @returns Nothing. */ () => {
        expect(parseLabScenarioParam('?scenario=idempotency')).toBe(
          'idempotency',
        );
        expect(parseLabScenarioParam('?scenario=pumi-zero-trust')).toBe(
          'pumi-zero-trust',
        );
        expect(parseLabScenarioParam('?scenario=dual-wallet')).toBe(
          'dual-wallet',
        );
        expect(parseLabScenarioParam('?scenario=locks')).toBe('locks');
        expect(parseLabScenarioParam('?scenario=arbitrary')).toBeNull();
        expect(parseLabScenarioParam('')).toBeNull();
      },
    );

    it(
      'attaches a UUID operationId when supported finance mutations omit one',
      /** Verify UUID attachment on supported finance commands. @returns Nothing. */ () => {
        const cmd = attachOperationId({
          type: 'recordExpense',
          amount: 45_000,
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          date: '2026-11-11',
          note: 'Test',
        });
        expect(cmd.operationId).toMatch(/^[0-9a-f-]{36}$/i);
      },
    );

    it(
      'keeps the Lab period in November even after a real month rollover',
      /** Verify auto-login and financial clock agree. @returns Completion. */ async () => {
        vi.stubEnv('VITE_LAB_MODE', 'true');
        const clock = vi
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse('2026-12-29T08:00:00Z'));
        try {
          const { ledger } =
            await createTracingSandboxGateway('lab-clock:').load();
          expect(ledger?.period.start).toBe('2026-11-01');
          expect(ledger?.period.end).toBe('2026-11-30');
        } finally {
          clock.mockRestore();
          vi.unstubAllEnvs();
        }
      },
    );

    it(
      'replays an identical operationId without changing balance or revision',
      /** Verify real deduplication on identical operationId replay. @returns Promise completing assertions. */ async () => {
        const gateway = createTracingSandboxGateway('lab-test:');
        const initial = await gateway.load();
        expect(initial.ledger).not.toBeNull();

        expect(initial.account?.email).toBe('kimhuu@example.com');
        expect(localStorage.getItem('pumo.prototype.state.v2')).toBeNull();
        expect(
          localStorage.getItem('lab-test:pumo.prototype.state.v2'),
        ).not.toBeNull();
        const initialAssets = getLedgerSummary(initial.ledger!).assets;
        const initialRevision = initial.ledger!.revision;
        const opId = crypto.randomUUID();
        const command = {
          type: 'recordExpense' as const,
          amount: 45_000,
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          date: '2026-11-11',
          note: 'Replay check',
          origin: 'manual' as const,
          operationId: opId,
        };

        const afterFirst = await gateway.dispatchFinance(command, initial);
        const firstAssets = getLedgerSummary(afterFirst.ledger!).assets;
        const firstRevision = afterFirst.ledger!.revision;

        expect(firstAssets).toBe(initialAssets - 45_000);
        expect(firstRevision).toBe(initialRevision + 1);

        const afterReplay = await gateway.dispatchFinance(command, afterFirst);
        expect(getLedgerSummary(afterReplay.ledger!).assets).toBe(firstAssets);
        expect(afterReplay.ledger!.revision).toBe(firstRevision);
      },
    );
  },
);
