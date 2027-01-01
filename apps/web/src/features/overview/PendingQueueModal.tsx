/** Purpose: List pending or unclassified transactions in place over Overview so users can classify without leaving the dashboard. */
import { MetaDivider } from '../../components/MetaDivider';
import type { JSX } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { LedgerTransaction } from '../../app/models/index';
import { Modal } from '../../components/Modal';

export interface PendingQueueModalProps {
  title: string;
  subtitle: string;
  transactions: LedgerTransaction[];
  sourceNames: Map<string, string>;
  onSelectTransaction: (transactionId: string) => void;
  onClose: () => void;
}

/** Display a focused list of transactions awaiting classification with one-click in-place editing.
 * @param props Modal heading, filtered transaction list, source lookup and handlers.
 * @returns Modal element.
 */
export function PendingQueueModal({
  title,
  subtitle,
  transactions,
  sourceNames,
  onSelectTransaction,
  onClose,
}: PendingQueueModalProps): JSX.Element {
  return (
    <Modal title={title} onClose={onClose} wide>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        {subtitle}
      </p>
      {transactions.length === 0 ? (
        <p className="muted">Không còn giao dịch nào cần xử lý.</p>
      ) : (
        <ul className="pending-queue-list">
          {transactions.map(
            /** Render one selectable transaction row. @param tx Transaction record. @returns List item element. */ (
              tx,
            ) => {
              const sourceLabel = sourceNames.get(tx.sourceId) ?? 'Ví nguồn';
              return (
                <li key={tx.id}>
                  <button
                    type="button"
                    className="pending-queue-row"
                    onClick={
                      /** Open TransactionQuickModal in place for this row. @returns Nothing. */ () =>
                        onSelectTransaction(tx.id)
                    }
                  >
                    <div className="pending-queue-meta">
                      <strong>{tx.note || 'Giao dịch chưa có ghi chú'}</strong>
                      <small>
                        {formatDate(tx.occurredAt)}
                        <MetaDivider />
                        {sourceLabel}
                      </small>
                    </div>
                    <strong
                      className={`pending-queue-amount${tx.type === 'income' ? ' is-income' : ''}`}
                    >
                      {tx.type === 'income' ? '+' : '−'}
                      {formatMoney(tx.amount)}
                    </strong>
                    <span className="pending-queue-cta">Phân loại →</span>
                  </button>
                </li>
              );
            },
          )}
        </ul>
      )}
    </Modal>
  );
}
