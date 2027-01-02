/** Purpose: Render unified quick transaction recording (Expense, Income and Internal Transfer) with live balance preview. */
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { formatMoney } from '../../app/domain/money';
import { getSourceBalance } from '../../app/domain/prototype-selectors';
import type { FinancialSnapshot as PrototypeState } from '../../app/models/index';
import { useWorkspace } from '../../app/use-workspace';
import { Modal } from '../../components/Modal';
import {
  TransactionFormCore,
  type SubmittedTransactionForm,
} from './TransactionFormCore';

type EntryKind = 'expense' | 'income' | 'transfer';

interface FormProps {
  state: PrototypeState;
  initialKind?: EntryKind;
  initialGoalId?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

/** Render the fast unified transaction dialog while keeping 4-step default quick expense. @param props Snapshot, initial tab/goal selection and dialog callbacks. @returns Rendered interface. */
export function ExpenseDialog({
  state,
  initialKind = 'expense',
  initialGoalId = '',
  onClose,
  onSuccess,
}: FormProps): JSX.Element {
  const { recordQuickExpense, dispatchFinance } = useWorkspace();
  const isLedger = 'goals' in state;
  const [revision] = useState(state.revision);
  const pendingRef = useRef(false);

  /** Persist a validated quick transaction through the active workspace command. @param form Validated form payload. @returns Promise settling after save succeeds. */
  async function submit(form: SubmittedTransactionForm): Promise<void> {
    pendingRef.current = true;
    try {
      if (!isLedger || (form.kind === 'expense' && !form.goalId)) {
        const next = await recordQuickExpense({
          operationId: form.operationId,
          expectedRevision: revision,
          amount: form.amount,
          sourceId: form.sourceId,
          purposeId: form.purposeId,
          date: form.date,
          note: form.note,
        });
        onSuccess(
          `Đã ghi khoản chi. Số dư mới: ${formatMoney(getSourceBalance(next, form.sourceId))}`,
        );
        return;
      }

      const base = {
        operationId: form.operationId,
        amount: form.amount,
        date: form.date,
        time: form.time,
        note: form.note,
      };
      if (form.kind === 'transfer') {
        await dispatchFinance({
          ...base,
          type: 'transferSources',
          fromSourceId: form.sourceId,
          toSourceId: form.toSourceId,
        });
        onSuccess(`Đã chuyển ${formatMoney(form.amount)} giữa hai ví nguồn`);
      } else if (form.kind === 'income') {
        await dispatchFinance({
          ...base,
          type: 'recordIncome',
          sourceId: form.sourceId,
          purposeId: form.purposeId || undefined,
          origin: 'manual',
        });
        onSuccess(`Đã ghi khoản thu ${formatMoney(form.amount)}`);
      } else {
        await dispatchFinance({
          ...base,
          type: 'recordExpense',
          sourceId: form.sourceId,
          goalId: form.goalId,
          origin: 'manual',
        });
        onSuccess(`Đã ghi khoản chi từ mục tiêu ${formatMoney(form.amount)}`);
      }
    } finally {
      pendingRef.current = false;
    }
  }

  /** Close the modal unless a save request is currently in flight. @returns No value. */
  function cancel(): void {
    if (!pendingRef.current) onClose();
  }

  return (
    <Modal protectDraft title="Ghi giao dịch" onClose={cancel}>
      <TransactionFormCore
        state={state}
        variant="dialog"
        showTime={false}
        initialKind={initialKind}
        initialTarget={
          typeof initialGoalId === 'string' && initialGoalId
            ? `goal:${initialGoalId}`
            : ''
        }
        onSubmit={submit}
        onCancel={cancel}
      />
    </Modal>
  );
}
