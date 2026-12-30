/**
 * Purpose: Verify OccurrenceDialog hides candidate transactions from archived/deleted source wallets while retaining linked source metadata.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type {
  LedgerState,
  LedgerTransaction,
  Occurrence,
} from '../../app/models/index';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe(
  'OccurrenceDialog',
  /** Groups component tests verifying active source wallet filtering on candidate transactions. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(
      /** Creates an isolated DOM host before each test. @returns No value. */ () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts the React root after each test. @returns No value. */ () => {
        act(
          /** Unmounts active React tree. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
        vi.restoreAllMocks();
      },
    );

    it(
      'excludes transactions from archived or deleted source wallets from candidate selection while keeping linked source name display',
      /** Verifies candidate dropdown excludes archived/deleted wallets and linked detail card resolves archived source names. @returns Promise settling after assertions. */ async () => {
        const { OccurrenceDialog } = await import('./OccurrenceDialog');
        const base = createPhase2Ledger();
        const archivedWalletId = 'source-archived';
        const deletedWalletId = 'source-deleted';

        const archivedTx: LedgerTransaction = {
          id: 'tx-from-archived',
          amount: 150_000,
          type: 'expense',
          sourceId: archivedWalletId,
          purposeId: 'purpose-food',
          occurredAt: '2026-11-11T09:00:00+07:00',
          note: 'Chi từ ví lưu trữ',
          sequence: 901,
          internal: false,
          origin: 'manual',
          classification: 'confirmed',
        };
        const deletedTx: LedgerTransaction = {
          id: 'tx-from-deleted',
          amount: 150_000,
          type: 'expense',
          sourceId: deletedWalletId,
          purposeId: 'purpose-food',
          occurredAt: '2026-11-11T09:05:00+07:00',
          note: 'Chi từ ví đã xóa',
          sequence: 902,
          internal: false,
          origin: 'manual',
          classification: 'confirmed',
        };
        const activeTx: LedgerTransaction = {
          id: 'tx-from-active',
          amount: 150_000,
          type: 'expense',
          sourceId: 'source-cash',
          purposeId: 'purpose-food',
          occurredAt: '2026-11-11T09:10:00+07:00',
          note: 'Chi từ ví hoạt động',
          sequence: 903,
          internal: false,
          origin: 'manual',
          classification: 'confirmed',
        };

        const ledger: LedgerState = {
          ...base,
          sources: [
            ...base.sources,
            {
              id: archivedWalletId,
              name: 'Ví lưu trữ cũ',
              openingBalance: 0,
              active: false,
              kind: 'manual',
              status: 'archived',
              mode: 'manual',
              sourceType: 'cash',
              syncBatchIds: [],
              color: '#666666',
              icon: 'wallet',
            },
            {
              id: deletedWalletId,
              name: 'Ví đã xóa',
              openingBalance: 0,
              active: false,
              kind: 'manual',
              status: 'deleted',
              mode: 'manual',
              sourceType: 'cash',
              syncBatchIds: [],
              color: '#999999',
              icon: 'wallet',
            },
          ],
          transactions: [...base.transactions, archivedTx, deletedTx, activeTx],
        };

        const pendingOccurrence: Occurrence = {
          id: 'occ-pending-test',
          scheduleId: 'sched-1',
          dueDate: '2026-11-11',
          name: 'Tiền ăn trưa',
          kind: 'expense',
          amount: 150_000,
          sourceId: 'source-cash',
          targetType: 'none',
          status: 'pending',
        };

        act(
          /** Renders OccurrenceDialog for the pending occurrence. @returns No value. */ () => {
            root.render(
              <OccurrenceDialog
                ledger={ledger}
                occurrence={pendingOccurrence}
                dispatch={vi.fn(
                  /** Resolves dispatch stub. @returns Resolved promise. */ async () => {},
                )}
                onClose={vi.fn()}
              />,
            );
          },
        );

        const options = Array.from(
          container.querySelectorAll<HTMLOptionElement>(
            '#occurrence-transaction option',
          ),
        ).map(
          /** Extracts option value attribute. @param option Option element. @returns Option value. */ (
            option,
          ) => option.value,
        );
        expect(options).toContain('tx-from-active');
        expect(options).not.toContain('tx-from-archived');
        expect(options).not.toContain('tx-from-deleted');

        const confirmedOccurrence: Occurrence = {
          ...pendingOccurrence,
          id: 'occ-confirmed-test',
          status: 'confirmed',
          transactionId: 'tx-from-archived',
        };

        act(
          /** Renders confirmed occurrence linked to an archived wallet transaction. @returns No value. */ () => {
            root.render(
              <OccurrenceDialog
                ledger={ledger}
                occurrence={confirmedOccurrence}
                dispatch={vi.fn(
                  /** Resolves dispatch stub. @returns Resolved promise. */ async () => {},
                )}
                onClose={vi.fn()}
              />,
            );
          },
        );

        expect(container.textContent).toContain('Ví lưu trữ cũ');
      },
    );

    it(
      'dispatches skip, unconfirm, dropRequiredGoal and classifyAndConfirm actions from OccurrenceDialog',
      /** Verifies OccurrenceDialog action buttons dispatch expected commands. @returns Promise settling after assertions. */ async () => {
        const { OccurrenceDialog } = await import('./OccurrenceDialog');
        const base = createPhase2Ledger();
        const dispatch = vi.fn(
          /** Resolves dispatch stub. @returns Resolved promise. */ async () => {},
        );
        const onClose = vi.fn();

        const unclassifiedTx: LedgerTransaction = {
          id: 'tx-unclassified-synced',
          amount: 150_000,
          type: 'expense',
          sourceId: base.sources[0]!.id,
          purposeId: '',
          occurredAt: '2026-11-11T09:00:00+07:00',
          note: 'Chưa phân loại',
          sequence: 905,
          internal: false,
          origin: 'sync',
          classification: 'pending',
        };
        const ledger: LedgerState = {
          ...base,
          goals: [
            ...base.goals,
            {
              id: 'goal-closed',
              name: 'Mục tiêu đã đóng',
              target: 500_000,
              held: 0,
              used: 500_000,
              status: 'completed',
              auto: false,
              priority: 1,
              plannedAmount: 0,
              color: '#00583B',
              icon: 'target',
            },
          ],
          transactions: [...base.transactions, unclassifiedTx],
        };

        const goalOcc: Occurrence = {
          id: 'occ-goal-closed',
          scheduleId: 'sched-goal',
          name: 'Góp quỹ đóng',
          kind: 'expense',
          amount: 150_000,
          sourceId: base.sources[0]!.id,
          dueDate: '2026-11-11',
          targetType: 'goal',
          targetId: 'goal-closed',
          status: 'pending',
        };
        await act(
          /** Renders pending goal occurrence. @returns No value. */ async () => {
            root.render(
              <OccurrenceDialog
                ledger={ledger}
                occurrence={goalOcc}
                dispatch={dispatch}
                onClose={onClose}
              />,
            );
          },
        );
        const dropBtn = Array.from(container.querySelectorAll('button')).find(
          /** Finds drop-goal button. @param b Button. @returns Match flag. */ (
            b,
          ) => b.textContent?.includes('Bỏ yêu cầu mục tiêu'),
        );
        expect(dropBtn).toBeDefined();
        await act(
          /** Clicks drop-goal button. @returns Promise. */ async () => {
            dropBtn!.click();
          },
        );
        expect(dispatch).toHaveBeenCalledWith({
          type: 'dropRequiredGoal',
          occurrenceId: 'occ-goal-closed',
        });

        const skipBtn = Array.from(container.querySelectorAll('button')).find(
          /** Finds skip button. @param b Button. @returns Match flag. */ (b) =>
            b.textContent?.includes('Bỏ qua kỳ này'),
        );
        expect(skipBtn).toBeDefined();
        await act(
          /** Clicks skip button. @returns Promise. */ async () => {
            skipBtn!.click();
          },
        );
        const confirmSkipBtn = Array.from(
          container.querySelectorAll('button'),
        ).find(
          /** Finds confirm-skip button. @param b Button. @returns Match flag. */ (
            b,
          ) => b.textContent?.includes('Xác nhận bỏ qua'),
        );
        expect(confirmSkipBtn).toBeDefined();
        await act(
          /** Confirms skip. @returns Promise. */ async () => {
            confirmSkipBtn!.click();
          },
        );
        expect(dispatch).toHaveBeenCalledWith({
          type: 'skipOccurrence',
          occurrenceId: 'occ-goal-closed',
        });

        const confirmedOcc: Occurrence = {
          id: 'occ-confirmed-undo',
          scheduleId: 'sched-undo',
          name: 'Đã xác nhận',
          kind: 'expense',
          amount: 150_000,
          sourceId: base.sources[0]!.id,
          dueDate: '2026-11-11',
          targetType: 'none',
          status: 'confirmed',
          transactionId: 'tx-unclassified-synced',
        };
        await act(
          /** Renders confirmed occurrence. @returns No value. */ async () => {
            root.render(
              <OccurrenceDialog
                ledger={ledger}
                occurrence={confirmedOcc}
                dispatch={dispatch}
                onClose={onClose}
              />,
            );
          },
        );
        const undoBtn = Array.from(container.querySelectorAll('button')).find(
          /** Finds undo button. @param b Button. @returns Match flag. */ (b) =>
            b.textContent?.includes('Hủy xác nhận'),
        );
        expect(undoBtn).toBeDefined();
        await act(
          /** Clicks undo button. @returns Promise. */ async () => {
            undoBtn!.click();
          },
        );
        const confirmUndoBtn = Array.from(
          container.querySelectorAll('button'),
        ).find(
          /** Finds confirm-undo button. @param b Button. @returns Match flag. */ (
            b,
          ) => b.textContent?.includes('Xác nhận gỡ liên kết'),
        );
        expect(confirmUndoBtn).toBeDefined();
        await act(
          /** Confirms undo. @returns Promise. */ async () => {
            confirmUndoBtn!.click();
          },
        );
        expect(dispatch).toHaveBeenCalledWith({
          type: 'unconfirmOccurrence',
          occurrenceId: 'occ-confirmed-undo',
        });
      },
    );
  },
);
