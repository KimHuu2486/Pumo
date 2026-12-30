/** Purpose: Verify SePay balance confirmation selects live sync, disconnected correction and sandbox behavior. */
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyLedger } from '../../app/models/index';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { sendLedgerCommand } from '../../app/adapters/http/ledger-api';
import { reconcileSePayBalance } from './sepay-reconciliation';

afterEach(
  /** Restores network mocks after each scenario. @returns No value. */ () => {
    vi.unstubAllGlobals();
  },
);

it.each([true, false])(
  'confirms API balance with connected=%s',
  /** Exercises the command through the real HTTP adapter and verifies its notice.
   * @param connected Whether SePay OAuth is still connected.
   * @returns Promise settling after all HTTP and notice assertions.
   */ async (connected) => {
    const state = createEmptyLedger({
      id: 'owner',
      name: 'Chủ ví',
      email: 'owner@example.com',
    });
    const source = {
      id: 'sepay-wallet',
      name: 'SePay',
      openingBalance: 0,
      active: true,
      kind: 'manual' as const,
      mode: 'linked' as const,
      status: 'active' as const,
      sourceType: 'bank' as const,
      color: '#00583B',
      icon: 'bank',
      provider: 'sepay',
      syncBatchIds: [],
      awaitingReconciliation: true,
    };
    state.sources.push(source);
    const fetch = vi.fn(
      /** Returns current OAuth status or a successful write result.
       * @param _input HTTP request URL.
       * @param init Request options.
       * @returns Response matching the requested operation.
       */ async (_input: RequestInfo | URL, init?: RequestInit) =>
        new Response(
          JSON.stringify(
            init?.method === 'POST' || init?.method === 'PUT'
              ? {}
              : { connected },
          ),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetch);
    const dispatch = vi.fn(
      /** Dispatches reconciliation using the production command adapter.
       * @param command Workspace finance command.
       * @returns Promise settling after the HTTP write.
       */ async (command: FinanceCommand) => {
        await sendLedgerCommand('token', state, command);
      },
    );
    const notice = await reconcileSePayBalance(
      source,
      1_500_000,
      true,
      'token',
      dispatch,
    );
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('/api/v1/sepay/status'),
      expect.anything(),
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(
        connected
          ? '/api/v1/sepay/links/sepay-wallet/sync?confirmedBalanceVnd=1500000'
          : '/api/v1/ledger/source-wallets/sepay-wallet',
      ),
      expect.objectContaining({ method: connected ? 'POST' : 'PUT' }),
    );
    if (connected) {
      expect(notice).toContain('Ví SePay tiếp tục tự cập nhật.');
    } else {
      expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string)).toMatchObject(
        { confirmedBalanceVnd: 1_500_000 },
      );
      expect(notice).toContain('Vui lòng kết nối lại SePay');
    }
  },
);

it(
  'keeps sandbox confirmation local',
  /** Verifies sandbox balance correction without any network access. @returns Promise settling after assertions. */ async () => {
    const source = {
      id: 'sandbox-sepay',
      name: 'SePay',
      openingBalance: 0,
      active: true,
      kind: 'manual' as const,
      mode: 'linked' as const,
      status: 'active' as const,
      sourceType: 'bank' as const,
      color: '#00583B',
      icon: 'bank',
      provider: 'sepay',
      syncBatchIds: [],
    };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const dispatch = vi.fn();
    expect(
      await reconcileSePayBalance(source, 500_000, false, '', dispatch),
    ).toContain('Ví SePay tiếp tục tự cập nhật.');
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: 'updateSource',
      sourceId: source.id,
      confirmedBalanceVnd: 500_000,
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it(
  'propagates a failed sync without reporting success',
  /** Verifies the UI can display the failed operation. @returns Promise settling after assertions. */ async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({ connected: true }))),
    );
    const source = {
      id: 'sepay',
      name: 'SePay',
      openingBalance: 0,
      active: true,
      kind: 'manual' as const,
      mode: 'linked' as const,
      status: 'active' as const,
      sourceType: 'bank' as const,
      color: '#00583B',
      icon: 'bank',
      provider: 'sepay',
      syncBatchIds: [],
    };
    const dispatch = vi.fn().mockRejectedValue(new Error('Đồng bộ thất bại'));
    await expect(
      reconcileSePayBalance(source, 100, true, 'token', dispatch),
    ).rejects.toThrow('Đồng bộ thất bại');
    expect(dispatch).toHaveBeenCalledTimes(1);
  },
);
