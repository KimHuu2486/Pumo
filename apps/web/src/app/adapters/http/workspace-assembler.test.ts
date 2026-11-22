/** Purpose: Verify batch period bundle assembly and zero N+1 HTTP calls in loadAssembledLedger. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalAccount } from '../../models/index';
import { loadAssembledLedger } from './workspace-assembler';

const TEST_ACCOUNT: LocalAccount = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'thuc@example.com',
  name: 'Thức',
  role: 'user',
  status: 'active',
  password: null,
  google: false,
  sessionGeneration: 0,
  currency: 'VND',
  locale: 'vi',
};

describe('loadAssembledLedger', /** Groups tests for loadAssembledLedger. @returns No value. */ () => {
  afterEach(
    /** Runs the callback for the current operation. @returns No value. */ () => {
      vi.restoreAllMocks();
    },
  );

  it('assembles multi-period allocations in one flat batch without per-period N+1 requests', /** Verifies that the app assembles multi-period allocations in one flat batch without per-period N+1 requests. @returns No value. */ async () => {
    const requestedPaths: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        /** Runs the callback for the current operation. @param input Input to validate or process. @returns Result of type `Promise<Response>`. */ async (
          input: RequestInfo | URL,
        ) => {
          const url = String(input);
          requestedPaths.push(url);

          const payloads: Record<string, unknown> = {
            '/api/v1/ledger/source-wallets': [
              {
                id: 'src-cash',
                name: 'Tiền mặt',
                balanceVnd: 1_500_000,
                awaitingReconciliation: false,
                balanceConfirmedAt: null,
                provider: null,
                providerAccountId: null,
                sourceType: 'cash',
                color: '#00583B',
                icon: 'cash',
              },
            ],
            '/api/v1/ledger/purpose-wallets': [
              {
                id: 'pur-food',
                name: 'Ăn uống',
                isActive: true,
                color: '#00583B',
                icon: 'food',
              },
            ],
            '/api/v1/ledger/transactions?limit=200&offset=0': [
              {
                id: 'tx-1',
                sourceWalletId: 'src-cash',
                purposeWalletId: 'pur-food',
                amountVnd: 50_000,
                isExpense: true,
                occurredAt: '2026-11-10T05:00:00Z',
                note: 'Cơm trưa',
                providerEventId: null,
                isClassified: true,
                transferId: null,
                goalId: null,
              },
            ],
            '/api/v1/planning/goals': [],
            '/api/v1/planning/periods': [
              {
                id: 'p-1',
                startOn: '2026-10-01',
                endOnExclusive: '2026-11-01',
              },
              {
                id: 'p-2',
                startOn: '2026-11-01',
                endOnExclusive: '2026-12-01',
              },
              {
                id: 'p-3',
                startOn: '2026-12-01',
                endOnExclusive: '2027-01-01',
              },
            ],
            '/api/v1/planning/period-bundles': [
              {
                periodId: 'p-1',
                allocations: [
                  {
                    requestId: 'req-auto-1',
                    purposeId: 'pur-food',
                    amountVnd: 2_000_000,
                    createdAt: '2026-10-01T00:00:00Z',
                  },
                ],
                automaticGrants: [
                  {
                    id: 'req-auto-1',
                    targetId: 'pur-food',
                    targetType: 'purpose',
                    plannedVnd: 2_000_000,
                    grantedVnd: 2_000_000,
                    createdAt: '2026-10-01T00:00:00Z',
                  },
                ],
              },
              {
                periodId: 'p-2',
                allocations: [
                  {
                    requestId: 'req-manual-2',
                    purposeId: 'pur-food',
                    amountVnd: 500_000,
                    createdAt: '2026-11-05T00:00:00Z',
                  },
                  {
                    requestId: 'req-reclaim-3',
                    purposeId: 'pur-food',
                    amountVnd: -100_000,
                    createdAt: '2026-11-06T00:00:00Z',
                  },
                  {
                    requestId: 'req-transfer-4',
                    purposeId: 'pur-food',
                    amountVnd: -200_000,
                    createdAt: '2026-11-07T00:00:00Z',
                  },
                  {
                    requestId: 'req-transfer-4',
                    purposeId: 'pur-travel',
                    amountVnd: 200_000,
                    createdAt: '2026-11-07T00:00:00Z',
                  },
                ],
                automaticGrants: [],
              },
            ],
            '/api/v1/planning/plan': { plan: null },
            '/api/v1/recurring/schedules': [],
            '/api/v1/recurring/occurrences': [],
            '/api/v1/notifications?limit=200': [],
          };

          const body = payloads[url];
          if (body === undefined) {
            throw new Error(`Unexpected endpoint call: ${url}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      ),
    );

    const ledger = await loadAssembledLedger('jwt-token', TEST_ACCOUNT);

    expect(requestedPaths).toHaveLength(10);
    expect(
      requestedPaths.some(
        /** Checks whether this entry meets the condition. @param path Route or API path. @returns Whether the entry matches. */ (
          path,
        ) => path.includes('/periods/p-'),
      ),
    ).toBe(false);
    expect(ledger.sources[0]?.openingBalance).toBe(1_550_000);
    expect(ledger.allocations).toHaveLength(5);
    expect(
      ledger.allocations.map(
        /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
          item,
        ) => item.kind,
      ),
    ).toEqual(['auto', 'supplement', 'reclaim', 'transfer', 'transfer']);
  });
});
