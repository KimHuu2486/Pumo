/** Purpose: Render an in-place modal to view, edit, delete, or classify a transaction without switching routes. */
import { useState, type JSX } from 'react';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  DELETED_GOAL_LABEL,
  getVisibleGoal,
  isActionablePendingTransaction,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { Modal } from '../../components/Modal';
import { ClassificationForm } from './ClassificationForm';
import { EditTransactionForm } from './EditTransactionForm';
import { ImpactPreview } from './ImpactPreview';
import { TransactionDetails } from './TransactionDetails';
import { failureMessage } from './wallet-helpers';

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
  const pendingClassify = isActionablePendingTransaction(ledger, transaction);
  const mutable = Boolean(
    source &&
    source.mode === 'manual' &&
    source.active &&
    transaction.origin !== 'sync' &&
    !transaction.internal &&
    !closedGoal,
  );

  /** Stages a finance command for impact preview before saving.
   * @param command Validated finance command.
   * @returns Completion promise.
   */
  async function preview(command: FinanceCommand): Promise<void> {
    setError('');
    setReview(command);
  }

  /** Stages deletion of the selected manual transaction for preview.
   * @returns No value.
   */
  function previewDelete(): void {
    void preview({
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
    void preview({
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
            : review.type === 'updateTransaction'
              ? 'Đã cập nhật giao dịch.'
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
        title={
          review.type === 'deleteTransferSources'
            ? 'Xác nhận xóa khoản chuyển'
            : 'Xem trước thay đổi'
        }
        onClose={close}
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
            {pending ? 'Đang lưu…' : 'Xác nhận'}
          </button>
        </div>
      </Modal>
    );
  }

  if (pendingClassify) {
    return (
      <Modal title="Phân loại / ghép giao dịch" onClose={close}>
        <ClassificationForm
          ledger={ledger}
          transaction={transaction}
          onSave={preview}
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
      <Modal title="Chi tiết & chỉnh sửa giao dịch" onClose={close}>
        <EditTransactionForm
          ledger={ledger}
          transaction={transaction}
          onSave={preview}
          onClose={close}
        />
        <div className="dialog-danger-zone">
          <button
            type="button"
            className="secondary danger-outline"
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
