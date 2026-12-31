/** Purpose: Verify direct-save vs review routing and confirmation button labels for wallet commands. */
import { describe, expect, it } from 'vitest';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { directSaveNotice, reviewAction } from './wallet-helpers';

describe(
  'directSaveNotice',
  /** Groups direct-save boundary checks. @returns No value. */ () => {
    it(
      'returns a notice for routine manual saves',
      /** Checks routine commands skip the extra preview step. @returns No value. */ () => {
        const routine: FinanceCommand[] = [
          {
            type: 'recordExpense',
            amount: 50_000,
            sourceId: 's1',
            purposeId: 'p1',
            date: '2026-11-11',
            time: '10:00',
            note: 'Cafe',
            operationId: 'op-1',
          },
          {
            type: 'recordIncome',
            amount: 100_000,
            sourceId: 's1',
            purposeId: 'p2',
            date: '2026-11-11',
            time: '11:00',
            note: 'Thu',
            operationId: 'op-2',
          },
          {
            type: 'classifyTransaction',
            transactionId: 'tx-1',
            purposeId: 'p1',
            operationId: 'op-3',
          },
          {
            type: 'updateTransaction',
            transactionId: 'tx-1',
            amount: 60_000,
            date: '2026-11-11',
            time: '10:30',
            note: 'Cafe sua',
            operationId: 'op-4',
          },
        ];
        for (const command of routine) {
          expect(directSaveNotice(command), command.type).toBeTruthy();
        }
      },
    );

    it(
      'keeps review enabled for Pumi drafts, pairing, linking, and destructive commands',
      /** Checks high-risk commands still require explicit confirmation. @returns No value. */ () => {
        const reviewed: FinanceCommand[] = [
          {
            type: 'recordExpense',
            amount: 50_000,
            sourceId: 's1',
            purposeId: 'p1',
            date: '2026-11-11',
            time: '10:00',
            note: 'Pumi',
            origin: 'pumi',
            operationId: 'op-pumi-1',
          },
          {
            type: 'recordIncome',
            amount: 50_000,
            sourceId: 's1',
            purposeId: 'p2',
            date: '2026-11-11',
            time: '10:00',
            note: 'Pumi',
            origin: 'pumi',
            operationId: 'op-pumi-2',
          },
          {
            type: 'deleteTransaction',
            transactionId: 'tx-1',
            operationId: 'op-del',
          },
          { type: 'deleteTransferSources', transferId: 'tr-1' },
          {
            type: 'pairLinkedManual',
            transactionId: 'tx-1',
            manualSourceId: 's1',
            operationId: 'op-pair-1',
          },
          {
            type: 'pairLinkedTransactions',
            transactionId: 'tx-1',
            counterpartId: 'tx-2',
            operationId: 'op-pair-2',
          },
          {
            type: 'linkSource',
            id: 's1',
            linkedAccountId: 'acc-1',
            name: 'Bank',
            balance: 0,
            operationId: 'op-link',
          },
          {
            type: 'unlinkSource',
            walletId: 's1',
            accountId: 'acc-1',
            balance: 0,
          },
          { type: 'archiveWallet', walletId: 's1' },
          {
            type: 'deleteArchivedWallet',
            walletId: 's1',
            operationId: 'op-da',
          },
          {
            type: 'deleteUnusedPurpose',
            purposeId: 'p1',
            operationId: 'op-dp',
          },
        ];
        for (const command of reviewed) {
          expect(directSaveNotice(command), command.type).toBeUndefined();
        }
      },
    );
  },
);

describe(
  'reviewAction',
  /** Groups confirmation button label checks. @returns No value. */ () => {
    it(
      'returns specific action labels for reviewed commands',
      /** Verifies Vietnamese button copy matches each command. @returns No value. */ () => {
        expect(
          reviewAction({
            type: 'pairLinkedTransactions',
            transactionId: 'tx-1',
            counterpartId: 'tx-2',
            operationId: 'op-1',
          }),
        ).toBe('Ghép giao dịch');
        expect(
          reviewAction({
            type: 'linkSource',
            id: 's1',
            linkedAccountId: 'acc-1',
            name: 'Bank',
            balance: 0,
            operationId: 'op-2',
          }),
        ).toBe('Liên kết ví');
        expect(
          reviewAction({
            type: 'deleteTransaction',
            transactionId: 'tx-1',
            operationId: 'op-3',
          }),
        ).toBe('Xóa giao dịch');
        expect(
          reviewAction({
            type: 'updatePurpose',
            purposeId: 'p1',
            active: false,
            operationId: 'op-4',
          }),
        ).toBe('Tạm ngưng');
        expect(
          reviewAction({
            type: 'updatePurpose',
            purposeId: 'p1',
            active: true,
            operationId: 'op-5',
          }),
        ).toBe('Kích hoạt lại');
      },
    );
  },
);
