/** Purpose: Show saved transaction details and expose deletion for an eligible manual transfer pair. */
import type { JSX } from 'react';
import type {
  LedgerTransaction,
  FinancialSnapshot as PrototypeState,
} from '../../app/models/index';
import { formatMoney } from '../../app/domain/money';
import {
  DELETED_GOAL_LABEL,
  getVisibleGoal,
  isActivePendingTransaction,
} from '../../app/domain/phase2-selectors';
import { Icon } from '../../components/Button';
import { formatDate } from '../../app/domain/prototype-selectors';
import {
  getTransferDirections,
  transferLegLabel,
} from '../../app/domain/transfer-display';
import { Modal } from '../../components/Modal';
import { getDeletableTransferId } from './wallet-helpers';

interface DetailProps {
  state: PrototypeState;
  transaction: PrototypeState['transactions'][number];
  onClose: () => void;
  onDeleteTransfer?: ((transferId: string) => void) | undefined;
  onDelete?: (() => void) | undefined;
  onEdit?: ((transaction: LedgerTransaction) => void) | undefined;
  onClassify?: ((transaction: LedgerTransaction) => void) | undefined;
}
/** Render the saved record and applicable actions. @param props Snapshot, transaction and action callbacks. @returns Transaction details dialog. */
export function TransactionDetails({
  state,
  transaction,
  onClose,
  onDeleteTransfer,
  onDelete,
  onEdit,
  onClassify,
}: DetailProps): JSX.Element {
  const source = state.sources.find(
    /** Match source identity. @param item Source. @returns Whether matched. */ (
      item,
    ) => item.id === transaction.sourceId,
  );
  const purpose = state.purposes.find(
    /** Match purpose identity. @param item Purpose. @returns Whether matched. */ (
      item,
    ) => item.id === transaction.purposeId,
  );
  const goalId = 'goalId' in transaction ? transaction.goalId : undefined;
  const linkedGoal =
    goalId && 'goals' in state
      ? getVisibleGoal(state.goals, goalId)
      : undefined;
  const isInternal = 'internal' in transaction && Boolean(transaction.internal);
  const hasClosedGoal = Boolean(goalId && linkedGoal?.status !== 'active');
  const deletableTransferId = getDeletableTransferId(state, transaction);

  /** Opens the pair deletion preview. @returns Nothing. */
  function previewTransferDeletion(): void {
    if (deletableTransferId) onDeleteTransfer?.(deletableTransferId);
  }

  const transferDirection =
    isInternal && 'transferId' in transaction && transaction.transferId
      ? getTransferDirections(state).get(transaction.transferId)
      : undefined;
  const sourceLabel =
    !source || ('status' in source && source.status === 'deleted')
      ? 'Ví đã xóa'
      : source.name;
  const mutable =
    'goals' in state &&
    source &&
    'mode' in source &&
    source.mode === 'manual' &&
    source.active &&
    'origin' in transaction &&
    transaction.origin !== 'sync' &&
    !isInternal &&
    !hasClosedGoal;
  return (
    <Modal title="Chi tiết giao dịch" onClose={onClose}>
      <p
        className="detail-amount"
        data-kind={isInternal ? 'transfer' : transaction.type}
      >
        {transaction.type === 'income' ? '+' : '−'}
        {formatMoney(transaction.amount)}
      </p>
      <dl className="detail-list">
        <div>
          <dt>Loại giao dịch</dt>
          <dd>
            {isInternal
              ? transferLegLabel(transaction.type)
              : transaction.type === 'income'
                ? 'Thu'
                : 'Chi'}
          </dd>
        </div>
        <div>
          <dt>Ví nguồn</dt>
          <dd>{transferDirection ?? sourceLabel}</dd>
        </div>
        <div>
          <dt>Mục đích</dt>
          <dd>
            {goalId
              ? (linkedGoal?.name ?? DELETED_GOAL_LABEL)
              : purpose?.name ||
                (isInternal
                  ? 'Giao dịch nội bộ'
                  : transaction.type === 'expense' ||
                      ('classification' in transaction &&
                        transaction.classification === 'pending')
                    ? 'Chưa phân loại'
                    : 'Không áp dụng')}
          </dd>
        </div>
        <div>
          <dt>Thời điểm</dt>
          <dd>
            {formatDate(transaction.occurredAt)},{' '}
            {transaction.occurredAt.slice(11, 16)}
          </dd>
        </div>
        <div>
          <dt>Nguồn gốc</dt>
          <dd>
            {'origin' in transaction && transaction.origin === 'sync'
              ? 'Đồng bộ'
              : 'origin' in transaction && transaction.origin === 'pumi'
                ? 'Pumi'
                : 'Ghi tay'}
          </dd>
        </div>
        <div>
          <dt>Ghi chú</dt>
          <dd>{transaction.note || 'Không có ghi chú'}</dd>
        </div>
        {'classification' in transaction && (
          <div>
            <dt>Phân loại</dt>
            <dd>
              {transaction.classification === 'pending'
                ? 'Chờ phân loại/ghép'
                : 'Đã xác nhận'}
            </dd>
          </div>
        )}
        {'occurrenceId' in transaction && transaction.occurrenceId && (
          <div>
            <dt>Kỳ định kỳ</dt>
            <dd>
              <a href="#/recurring/history">Xem kỳ liên quan</a>
            </dd>
          </div>
        )}
      </dl>
      {isInternal && !deletableTransferId && (
        <p className="caption">
          Giao dịch chuyển nội bộ này chỉ được phép xem. Để điều chỉnh, ghi nhận
          khoản chuyển ngược chiều.
        </p>
      )}
      <div className="dialog-actions">
        {mutable && onDelete && (
          <button
            type="button"
            aria-label="Xóa giao dịch"
            title="Xóa giao dịch"
            onClick={onDelete}
            className="secondary danger-outline history-delete"
          >
            <Icon name="trash" />
          </button>
        )}
        {mutable &&
          (onEdit ? (
            <button
              type="button"
              className="primary"
              onClick={
                /** Open transaction editor in place without switching routes. @returns No value. */ () =>
                  onEdit(transaction as LedgerTransaction)
              }
            >
              Chỉnh sửa
            </button>
          ) : (
            <a
              className="secondary"
              href={`#/wallets/manage?transactionId=${transaction.id}`}
            >
              Chỉnh sửa
            </a>
          ))}
        {isActivePendingTransaction(state, transaction) &&
          (onClassify ? (
            <button
              type="button"
              className="secondary"
              onClick={
                /** Open classification dialog in place without switching routes. @returns No value. */ () =>
                  onClassify(transaction as LedgerTransaction)
              }
            >
              Phân loại giao dịch
            </button>
          ) : (
            <a className="secondary" href="#/wallets/pending">
              Phân loại giao dịch
            </a>
          ))}
        {deletableTransferId && onDeleteTransfer && (
          <button
            type="button"
            className="secondary danger-outline"
            onClick={previewTransferDeletion}
          >
            Xóa khoản chuyển
          </button>
        )}
        {!(mutable && onDelete) && (
          <button className="primary" onClick={onClose}>
            Đóng
          </button>
        )}
      </div>
    </Modal>
  );
}
