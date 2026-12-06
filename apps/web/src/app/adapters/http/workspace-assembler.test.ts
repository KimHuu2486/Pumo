/** Purpose: Verify batch period bundle assembly and zero N+1 HTTP calls in loadAssembledLedger. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalAccount } from '../../models/index';
import { loadAssembledLedger } from './workspace-assembler';
import type { ApiLedgerEntryDto } from './ledger-api';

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
  it('keeps the entire pending queue beyond 5000 recent entries and deduplicates overlapping pages', /** Verifies R2-WEB-02 (#136) paginates pending entries independently of the recent history cap. @returns Promise settling after assertions. */ async () => {
    /** Builds an API transaction fixture. @param index Stable entry index. @param isClassified Classification flag. @returns Ledger entry DTO. */
    function entry(index: number, isClassified: boolean): ApiLedgerEntryDto {
      return {
        id: `tx-${index}`,
        sourceWalletId: 'src-cash',
        purposeWalletId: null,
        amountVnd: 1,
        isExpense: false,
        occurredAt: '2026-11-10T05:00:00Z',
        note: '',
        providerEventId: `event-${index}`,
        isClassified,
        transferId: null,
        goalId: null,
      };
    }
    const recent = Array.from(
      { length: 5000 },
      /** Builds one recent entry. @param _unused Unused array value. @param index Entry index. @returns Ledger entry. */ (
        _unused,
        index,
      ) => entry(index, index !== 0),
    );
    const pending = [
      recent[0]!,
      ...Array.from(
        { length: 201 },
        /** Builds older pending entries. @param _unused Unused array value. @param index Entry index. @returns Ledger entry. */ (
          _unused,
          index,
        ) => entry(5000 + index, false),
      ),
    ];
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        /** Serves independent recent and pending pages. @param input Requested API URL. @returns JSON response. */ async (
          input: RequestInfo | URL,
        ) => {
          const path = String(input);
          requests.push(path);
          const url = new URL(path, 'http://localhost');
          let body: unknown = [];
          if (url.pathname.endsWith('/transactions')) {
            const offset = Number(url.searchParams.get('offset'));
            const rows =
              url.searchParams.get('isClassified') === 'false'
                ? pending
                : recent;
            body = rows.slice(offset, offset + 200);
          } else if (url.pathname.endsWith('/plan')) body = { plan: null };
          return new Response(JSON.stringify(body), { status: 200 });
        },
      ),
    );
    const ledger = await loadAssembledLedger('jwt-token', TEST_ACCOUNT);
    expect(ledger.transactions).toHaveLength(5201);
    expect(
      ledger.transactions.filter(
        /** Selects pending entries. @param tx Transaction. @returns Whether pending. */ (
          tx,
        ) => tx.classification === 'pending',
      ),
    ).toHaveLength(202);
    expect(
      new Set(
        ledger.transactions.map(
          /** Reads transaction ID. @param tx Transaction. @returns Stable ID. */ (
            tx,
          ) => tx.id,
        ),
      ).size,
    ).toBe(5201);
    expect(requests).toContain(
      '/api/v1/ledger/transactions?limit=200&offset=200&isClassified=false',
    );
    expect(requests).toContain(
      '/api/v1/ledger/transactions?limit=200&offset=4800',
    );
    expect(requests).not.toContain(
      '/api/v1/ledger/transactions?limit=200&offset=5000',
    );
  });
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
            '/api/v1/ledger/transactions?limit=200&offset=0&isClassified=false':
              [],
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

    expect(requestedPaths).toHaveLength(11);
    // R2-WEB-09 (#136): manual allocations are not evidence of automatic processing.
    expect(ledger.periods[0]?.processed).toBe(true);
    expect(ledger.periods[1]?.processed).toBe(false);
    expect(ledger.periods[1]?.persisted).toBe(true);
    expect(ledger.periods[2]?.processed).toBe(false);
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

  it.each([
    ['month', '2026-11-23', '2026-11-23', '2026-12-22'],
    ['month', '2026-10-25', '2026-10-25', '2026-11-24'],
    ['month', '2026-08-31', '2026-10-31', '2026-11-29'],
    ['week', '2026-11-12', '2026-11-19', '2026-11-25'],
  ] as const)(
    'anchors fallback period to effective budget plan (%s from %s -> %s..%s)',
    /** Verifies R2-WEB-03b (#136) fallbackPeriod uses the effective plan anchor matching BudgetPlanProcessor.
     * @param cadence Plan cadence.
     * @param effectiveFrom Plan effective date.
     * @param expectedStart Expected inclusive period start.
     * @param expectedEnd Expected inclusive period end.
     * @returns Promise settling after assertions.
     */ async (cadence, effectiveFrom, expectedStart, expectedEnd) => {
      vi.spyOn(Date, 'now').mockReturnValue(
        Date.parse('2026-11-23T10:00:00+07:00'),
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(
          /** Returns empty persisted collections with an effective budget plan. @param input Requested URL. @returns JSON response. */ async (
            input: RequestInfo | URL,
          ) => {
            const path = String(input);
            const body = path.endsWith('/plan')
              ? {
                  plan: {
                    effectiveFrom,
                    cadence,
                    items: [],
                  },
                }
              : [];
            return new Response(JSON.stringify(body), { status: 200 });
          },
        ),
      );

      const ledger = await loadAssembledLedger('jwt-token', TEST_ACCOUNT);
      expect(ledger.period.start).toBe(expectedStart);
      expect(ledger.period.end).toBe(expectedEnd);
      expect(ledger.period.persisted).toBeUndefined();
    },
  );
});
