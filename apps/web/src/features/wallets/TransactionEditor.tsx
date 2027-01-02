/** Purpose: Share a real editable transaction draft between manual entry, Pumi and recurring confirmation. */
import type { JSX } from 'react';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerState } from '../../app/models/index';
import {
  TransactionFormCore,
  type SubmittedTransactionForm,
} from './TransactionFormCore';

export type TransactionDraft = Extract<
  FinanceCommand,
  { type: 'recordExpense' | 'recordIncome' }
>;

interface EditorProps {
  ledger: LedgerState;
  initial?: Partial<TransactionDraft>;
  recurring?: boolean;
  onSave: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
}

/** Edit one transaction while leaving the ledger untouched until save succeeds. @param props Owner ledger, initial draft and persistence callbacks. @returns Transaction form. */
export function TransactionEditor({
  ledger,
  initial,
  recurring = false,
  onSave,
  onClose,
}: EditorProps): JSX.Element {
  /** Convert validated core form data into a finance command and persist via `onSave`. @param form Validated form values. @returns Promise settling after confirmation. */
  async function submit(form: SubmittedTransactionForm): Promise<void> {
    const command: TransactionDraft = {
      type: form.kind === 'expense' ? 'recordExpense' : 'recordIncome',
      operationId: form.operationId,
      amount: form.amount,
      sourceId: form.sourceId,
      date: form.date,
      time: form.time,
      note: form.note,
      origin: initial?.origin ?? 'manual',
      ...(form.goalId
        ? { goalId: form.goalId }
        : form.purposeId
          ? { purposeId: form.purposeId }
          : {}),
    };
    await onSave(command);
  }

  const initialKind =
    initial?.type === 'recordIncome'
      ? 'income'
      : initial?.type === 'recordExpense'
        ? 'expense'
        : initial?.origin === 'pumi'
          ? ''
          : 'expense';

  return (
    <TransactionFormCore
      state={ledger}
      variant={recurring ? 'recurring' : 'editor'}
      showTime
      initialKind={initialKind}
      initialAmount={initial?.amount ? initial.amount.toString() : ''}
      initialSourceId={initial?.sourceId}
      initialTarget={
        initial?.goalId
          ? `goal:${initial.goalId}`
          : initial?.purposeId
            ? `purpose:${initial.purposeId}`
            : ''
      }
      initialDate={initial?.date}
      initialTime={initial?.time}
      initialNote={initial?.note ?? ''}
      allowEmptyKind={!initial?.type}
      isPumiOrigin={initial?.origin === 'pumi'}
      onSubmit={submit}
      onCancel={onClose}
    />
  );
}
