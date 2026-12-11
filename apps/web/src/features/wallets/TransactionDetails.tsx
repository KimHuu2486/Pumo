/** Purpose: Show a read-only saved transaction without edit/delete actions. Input: persisted transaction and entities. Output: detail dialog. */
import type { JSX } from 'react';
import type { FinancialSnapshot as PrototypeState } from '../../app/models/index';
import { formatMoney } from '../../app/domain/money';
import { isActionablePendingTransaction } from '../../app/domain/phase2-selectors';
import { formatDate } from '../../app/domain/prototype-selectors';
import { Modal } from '../../components/Modal';
interface DetailProps {
  state: PrototypeState;
  transaction: PrototypeState['transactions'][number];
  onClose: () => void;
}
/** Render the exact persisted ledger record. @param props Snapshot, transaction and close callback. @returns Read-only details. */
export function TransactionDetails({
  state,
  transaction,
  onClose,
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
  /** Locate the linked goal without changing its status. @param goal Owner goal. @returns Whether referenced. */
  function matchesGoal(
    goal: import('../../app/models/index').LedgerGoal,
  ): boolean {
    return 'goalId' in transaction && goal.id === transaction.goalId;
  }
  const linkedGoal =
    'goalId' in transaction && transaction.goalId && 'goals' in state
      ? state.goals.find(matchesGoal)
      : undefined;
  const isInternal = 'internal' in transaction && Boolean(transaction.internal);
  const hasClosedGoal = Boolean(
    'goalId' in transaction &&
    transaction.goalId &&
    (!linkedGoal || linkedGoal.status !== 'active'),
  );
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
      <p className="detail-amount">
        {transaction.type === 'income' ? '+' : '−'}
        {formatMoney(transaction.amount)}
      </p>
      <dl className="detail-list">
        <div>
          <dt>Loại giao dịch</dt>
          <dd>{transaction.type === 'income' ? 'Thu' : 'Chi'}</dd>
        </div>
        <div>
          <dt>Ví nguồn</dt>
          <dd>
            {!source || ('status' in source && source.status === 'deleted')
              ? 'Ví đã xóa'
              : source.name}
          </dd>
        </div>
        <div>
          <dt>Mục đích</dt>
          <dd>
            {linkedGoal
              ? linkedGoal.name
              : purpose?.name ||
                ('classification' in transaction &&
                transaction.classification === 'pending'
                  ? 'Chưa phân loại'
                  : isInternal
                    ? 'Giao dịch nội bộ'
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
      </dl>
      {'classification' in transaction && (
        <p>
          Phân loại:{' '}
          {transaction.classification === 'pending'
            ? 'Chờ phân loại/ghép'
            : 'Đã xác nhận'}
        </p>
      )}
      {'occurrenceId' in transaction && transaction.occurrenceId && (
        <p>
          Kỳ định kỳ: <a href="#/recurring/history">Xem kỳ liên quan</a>
        </p>
      )}
      <div className="dialog-actions">
        {mutable && (
          <a
            className="secondary"
            href={`#/wallets/manage?transactionId=${transaction.id}`}
          >
            Sửa hoặc xóa
          </a>
        )}
        {isActionablePendingTransaction(state, transaction) && (
          <a className="secondary" href="#/wallets/pending">
            Phân loại giao dịch
          </a>
        )}
        <button className="primary" onClick={onClose}>
          Đóng
        </button>
      </div>
    </Modal>
  );
}
