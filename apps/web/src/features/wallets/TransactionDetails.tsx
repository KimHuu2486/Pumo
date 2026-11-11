/** Purpose: Show a read-only saved transaction without edit/delete actions. Input: persisted transaction and entities. Output: detail dialog. */
import type { JSX } from 'react';
import type { PrototypeState } from '@pumo/shared';
import { formatMoney } from '../../app/domain/money';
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
          <dd>{source?.name}</dd>
        </div>
        <div>
          <dt>Mục đích</dt>
          <dd>{purpose?.name}</dd>
        </div>
        <div>
          <dt>Thời điểm</dt>
          <dd>
            {formatDate(transaction.occurredAt)} ·{' '}
            {transaction.occurredAt.slice(11, 16)}
          </dd>
        </div>
        <div>
          <dt>Nguồn gốc</dt>
          <dd>Ghi tay</dd>
        </div>
        <div>
          <dt>Ghi chú</dt>
          <dd>{transaction.note || 'Không có ghi chú'}</dd>
        </div>
      </dl>
      <div className="dialog-actions">
        <button className="primary" onClick={onClose}>
          Đóng
        </button>
      </div>
    </Modal>
  );
}
