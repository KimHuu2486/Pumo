/** Purpose: Verify transfer directions and fallback labels in wallet-filtered transaction history.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { LedgerTransaction } from '../../app/models/index';
import { TransactionHistory } from './TransactionHistory';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  { from: '2026-11-04', hitEntryCap: true, visible: true },
  { from: '2026-11-05', hitEntryCap: true, visible: true },
  { from: '2026-11-06', hitEntryCap: true, visible: false },
  { from: '2026-11-04', hitEntryCap: false, visible: false },
  { from: 'invalid', hitEntryCap: true, visible: true },
])(
  'sets the history notice visibility to $visible for from=$from and hitEntryCap=$hitEntryCap',
  /** Check the effective date range even with no matching rows. @param testCase Filter and cap settings. @returns No value. */ (
    testCase,
  ) => {
    const { from, hitEntryCap, visible } = testCase;
    const state = createPhase2Ledger();
    state.hitEntryCap = hitEntryCap;
    state.oldestLoadedDate = '2026-11-05';
    const query = new URLSearchParams({ from, search: 'no-matching-note' });
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      act(
        /** Mount the filtered list. @returns No value. */ () => {
          root.render(<TransactionHistory state={state} query={query} />);
        },
      );
      expect(container.querySelector('.history-empty')?.textContent).toContain(
        'Không có giao dịch phù hợp',
      );
      const notice = container.querySelector('.empty-notice[role="status"]');
      if (visible) {
        expect(notice?.textContent).toBe(
          'Danh sách chỉ gồm 5.000 giao dịch gần nhất và các giao dịch chờ phân loại. Từ ngày 05/11/2026 trở về trước có thể thiếu giao dịch.',
        );
      } else {
        expect(notice).toBeNull();
      }
    } finally {
      act(
        /** Unmount the history list. @returns No value. */ () =>
          root.unmount(),
      );
    }
  },
);

it.each([
  {
    scenario: 'the wallet filter hides the receiving leg',
    deleted: false,
    incomingOnly: false,
    subtitle: 'Chuyển tiền nội bộ (A → B)',
  },
  {
    scenario: 'the receiving wallet has been deleted',
    deleted: true,
    incomingOnly: false,
    subtitle: 'Chuyển tiền nội bộ (A → Ví đã xóa)',
  },
  {
    scenario: 'only the receiving leg is loaded',
    deleted: false,
    incomingOnly: true,
    subtitle: 'Chuyển tiền nội bộ (Nhận chuyển), B',
  },
])(
  'labels the transfer when $scenario',
  /** Verify the subtitle with the available legs and wallets. @param testCase Transfer fixture options and expected subtitle. @returns No value. */ (
    testCase,
  ) => {
    const { deleted, incomingOnly, subtitle } = testCase;
    const state = createPhase2Ledger();
    const from = { ...state.sources[0]!, name: 'A' };
    const to = { ...state.sources[1]!, name: 'B' };
    if (deleted) to.status = 'deleted';
    state.sources = [from, to];
    const outgoing: LedgerTransaction = {
      id: 'outgoing',
      amount: 250_000,
      type: 'expense',
      sourceId: from.id,
      purposeId: '',
      occurredAt: '2026-11-11T10:00:00+07:00',
      note: '',
      sequence: 1,
      internal: true,
      transferId: 'pair',
      origin: 'manual',
      classification: 'confirmed',
    };
    const incoming: LedgerTransaction = {
      ...outgoing,
      id: 'incoming',
      type: 'income',
      sourceId: to.id,
      sequence: 2,
    };
    state.transactions = incomingOnly ? [incoming] : [outgoing, incoming];
    const visibleLeg = incomingOnly ? incoming : outgoing;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(
        /** Mount history filtered to the visible leg's wallet. @returns No value. */ () => {
          root.render(
            <TransactionHistory
              state={state}
              query={new URLSearchParams({ sourceId: visibleLeg.sourceId })}
            />,
          );
        },
      );
      const rows =
        container.querySelectorAll<HTMLButtonElement>('.transaction-row');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.dataset.id).toBe(visibleLeg.id);
      expect(rows[0]?.title).toBe(subtitle);
      expect(rows[0]?.querySelector('.history-clock')?.textContent).toBe(
        '10:00',
      );
    } finally {
      act(
        /** Unmount the history list. @returns No value. */ () =>
          root.unmount(),
      );
      container.remove();
    }
  },
);

it(
  'includes earlier unassigned expenses when filtered by purposeId=unassigned without from',
  /** Verifies unassigned purposeId matches empty-purpose expenses when computing the default earliest date. @returns No value. */ () => {
    const state = createPhase2Ledger();
    state.transactions = [
      {
        id: 'early-unassigned',
        amount: 55_000,
        type: 'expense',
        sourceId: state.sources[0]!.id,
        purposeId: '',
        occurredAt: '2026-10-15T09:00:00+07:00',
        note: 'Chi chua phan loai',
        sequence: 1,
        internal: false,
        origin: 'manual',
        classification: 'confirmed',
      },
    ];
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      act(
        /** Mount history filtered to unassigned expenses. @returns No value. */ () => {
          root.render(
            <TransactionHistory
              state={state}
              query={new URLSearchParams({ purposeId: 'unassigned' })}
            />,
          );
        },
      );
      const row = container.querySelector('.transaction-row');
      expect(row?.getAttribute('data-id')).toBe('early-unassigned');
    } finally {
      act(
        /** Unmount the history list. @returns No value. */ () =>
          root.unmount(),
      );
    }
  },
);

it(
  'preserves a valid URL end date earlier than the first loaded wallet transaction',
  /** Verifies missing from is clamped to requested to instead of triggering an invalid-range reset. @returns No value. */ () => {
    const state = createPhase2Ledger();
    const sourceId = state.sources[0]!.id;
    state.transactions = [
      {
        id: 'late-entry',
        amount: 80_000,
        type: 'expense',
        sourceId,
        purposeId: state.purposes[0]!.id,
        occurredAt: '2026-11-20T10:00:00+07:00',
        note: 'Sau ngay to',
        sequence: 1,
        internal: false,
        origin: 'manual',
        classification: 'confirmed',
      },
    ];
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      act(
        /** Mount history with sourceId and to before the earliest transaction. @returns No value. */ () => {
          root.render(
            <TransactionHistory
              state={state}
              query={new URLSearchParams({ sourceId, to: '2026-11-10' })}
            />,
          );
        },
      );
      expect(container.querySelector('.warning')).toBeNull();
      expect(container.querySelector('.transaction-row')).toBeNull();
    } finally {
      act(
        /** Unmount the history list. @returns No value. */ () =>
          root.unmount(),
      );
    }
  },
);

it(
  'keeps the truncation notice visible when hitEntryCap is true and oldestLoadedDate precedes the earliest loaded row',
  /** Verifies the all-history range uses oldestLoadedDate when history is capped. @returns No value. */ () => {
    const state = createPhase2Ledger();
    const sourceId = state.sources[0]!.id;
    state.hitEntryCap = true;
    state.oldestLoadedDate = '2026-11-05';
    state.transactions = [
      {
        id: 'newer-entry',
        amount: 40_000,
        type: 'expense',
        sourceId,
        purposeId: state.purposes[0]!.id,
        occurredAt: '2026-11-10T10:00:00+07:00',
        note: 'Giao dich gan',
        sequence: 1,
        internal: false,
        origin: 'manual',
        classification: 'confirmed',
      },
    ];
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      act(
        /** Mount history filtered by sourceId under entry cap. @returns No value. */ () => {
          root.render(
            <TransactionHistory
              state={state}
              query={new URLSearchParams({ sourceId })}
            />,
          );
        },
      );
      expect(
        container.querySelector('.empty-notice[role="status"]')?.textContent,
      ).toContain('05/11/2026');
      expect(
        container.querySelector('.history-meta-bar')?.textContent,
      ).toContain('Toàn bộ');
    } finally {
      act(
        /** Unmount the history list. @returns No value. */ () =>
          root.unmount(),
      );
    }
  },
);
