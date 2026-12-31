/** Purpose: Render an in-place modal to view, edit, delete, or classify a transaction without switching routes. */
import { useState, type JSX } from 'react';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  DELETED_GOAL_LABEL,
  getVisibleGoal,
  isActivePendingTransaction,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { Modal } from '../../components/Modal';
import { ClassificationForm } from './ClassificationForm';
import { EditTransactionForm } from './EditTransactionForm';
import { ImpactPreview } from './ImpactPreview';
import { TransactionDetails } from './TransactionDetails';
import {
  failureMessage,
  directSaveNotice,
  reviewAction,
  reviewTitle,
} from './wallet-helpers';

export interface TransactionQuickModalProps {
  ledger: LedgerState;
  transactionId: string;
  dispatch: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

/** Displays the appropriate in-place modal for one ledger transaction (edit, classify, transfer detail, or read-only detail).
 * @param props Current ledger snapshot, target transaction ID, finance dispatcher, and dialog callbacks.
 * @returns Modal element, or null when the transaction is no longer present.
 */
export function TransactionQuickModal({
  ledger,
  transactionId,
  dispatch,
  onClose,
  onSuccess,
}: TransactionQuickModalProps): JSX.Element | null {
  const [review, setReview] = useState<FinanceCommand | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const transaction = ledger.transactions.find(
    /** Locate the requested transaction in the current ledger. @param item Transaction row. @returns Match flag. */ (
      item,
    ) => item.id === transactionId,
  );
  if (!transaction) return null;

  const source = ledger.sources.find(
    /** Locate the owning source wallet. @param item Source wallet. @returns Match flag. */ (
      item,
    ) => item.id === transaction.sourceId,
  );
  const goal = transaction.goalId
    ? getVisibleGoal(ledger.goals, transaction.goalId)
    : undefined;
  const closedGoal = Boolean(transaction.goalId && goal?.status !== 'active');
  const pendingClassify = isActivePendingTransaction(ledger, transaction);
  const mutable = Boolean(
    source &&
    source.mode === 'manual' &&
    source.active &&
    transaction.origin !== 'sync' &&
    !transaction.internal &&
    !closedGoal,
  );

  /** Saves routine submissions and stages operations requiring review.
   * @param command Validated finance command.
   * @returns Completion promise.
   */
  async function submitCommand(command: FinanceCommand): Promise<void> {
    if (pending) return;
    setError('');
    const notice = directSaveNotice(command);
    if (notice) {
      setPending(true);
      try {
        await dispatch(command);
        onSuccess(notice);
      } finally {
        setPending(false);
      }
      return;
    }
    setReview(command);
  }

  /** Stages deletion of the selected manual transaction for preview.
   * @returns No value.
   */
  function previewDelete(): void {
    void submitCommand({
      type: 'deleteTransaction',
      transactionId: transaction!.id,
      operationId: crypto.randomUUID(),
    });
  }

  /** Stages deletion of a manual internal transfer pair for preview.
   * @param transferId Transfer pair identifier.
   * @returns No value.
   */
  function previewTransferDelete(transferId: string): void {
    void submitCommand({
      type: 'deleteTransferSources',
      transferId,
      operationId: crypto.randomUUID(),
    });
  }

  /** Closes the preview step or the entire modal when not saving.
   * @returns No value.
   */
  function close(): void {
    if (pending) return;
    if (review) {
      setReview(null);
      setError('');
      return;
    }
    onClose();
  }

  /** Commits the staged finance command and closes the modal with a status notice.
   * @returns Completion promise.
   */
  async function confirm(): Promise<void> {
    if (!review || pending) return;
    setPending(true);
    setError('');
    try {
      await dispatch(review);
      setReview(null);
      const message =
        review.type === 'deleteTransaction'
          ? 'Đã xóa giao dịch.'
          : review.type === 'deleteTransferSources'
            ? 'Đã xóa khoản chuyển.'
            : 'Đã lưu phân loại giao dịch.';
      onSuccess(message);
    } catch (caught) {
      setError(failureMessage(caught));
    } finally {
      setPending(false);
    }
  }

  let previewError = '';
  let previewNext: LedgerState | null = null;
  if (review) {
    try {
      previewNext = applyFinance(ledger, review);
    } catch (caught) {
      previewError = failureMessage(caught);
    }
  }

  if (review) {
    return (
      <Modal
        title={reviewTitle(review)}
        onClose={close}
        dismissDisabled={pending}
      >
        {previewNext && (
          <ImpactPreview before={ledger} after={previewNext} command={review} />
        )}
        {(error || previewError) && (
          <p role="alert" className="error-banner">
            {error || previewError}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            onClick={close}
            disabled={pending}
          >
            Quay lại
          </button>
          <button
            type="button"
            className="primary"
            onClick={
              /** Confirm staged transaction command. @returns No value. */ () =>
                void confirm()
            }
            disabled={pending || Boolean(previewError)}
          >
            {pending ? 'Đang lưu…' : reviewAction(review)}
          </button>
        </div>
      </Modal>
    );
  }

  if (pendingClassify) {
    return (
      <Modal
        title="Phân loại / ghép giao dịch"
        onClose={close}
        dismissDisabled={pending}
      >
        <ClassificationForm
          pending={pending}
          ledger={ledger}
          transaction={transaction}
          onSave={submitCommand}
          onClose={close}
        />
      </Modal>
    );
  }

  if (transaction.internal) {
    return (
      <TransactionDetails
        state={ledger}
        transaction={transaction}
        onClose={close}
        onDeleteTransfer={previewTransferDelete}
      />
    );
  }

  if (mutable) {
    return (
      <Modal
        title="Chi tiết & chỉnh sửa giao dịch"
        onClose={close}
        dismissDisabled={pending}
      >
        <EditTransactionForm
          pending={pending}
          ledger={ledger}
          transaction={transaction}
          onSave={submitCommand}
          onClose={close}
        />
        <div className="dialog-danger-zone">
          <button
            type="button"
            className="secondary danger-outline"
            disabled={pending}
            onClick={previewDelete}
          >
            Xóa giao dịch
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <>
      {transaction.goalId && !goal && (
        <span className="sr-only">{DELETED_GOAL_LABEL}</span>
      )}
      <TransactionDetails
        state={ledger}
        transaction={transaction}
        onClose={close}
      />
    </>
  );
}
