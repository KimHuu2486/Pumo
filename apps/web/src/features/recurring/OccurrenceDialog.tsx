/** Purpose: Confirm an occurrence from actual transactions or atomically record a new manual payment. */
import { useState, type JSX } from 'react';
import type { LedgerState, Occurrence } from '../../app/models/index';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import { Modal } from '../../components/Modal';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import {
  TransactionEditor,
  type TransactionDraft,
} from '../wallets/TransactionEditor';
interface Props {
  ledger: LedgerState;
  occurrence: Occurrence;
  dispatch: (command: RecurringCommand) => Promise<void>;
  onClose: () => void;
}
/** Render actual-versus-expected occurrence actions. @param props Occurrence and atomic command boundary. @returns Dialog. */
export function OccurrenceDialog({
  ledger,
  occurrence,
  dispatch,
  onClose,
}: Props): JSX.Element {
  const [mode, setMode] = useState<'select' | 'new'>('select');
  const [transactionId, setTransactionId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<'skip' | 'unlink' | null>(
    null,
  );
  /** Execute an occurrence action without clearing a failed draft. @param command Planning command. @returns Completion. */
  async function run(command: RecurringCommand): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await dispatch(command);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Chưa lưu được kỳ');
    } finally {
      setBusy(false);
    }
  }
  const linked = ledger.transactions.find(
    /** Read actual linked payment. @param item Transaction. @returns Match flag. */ (
      item,
    ) => item.id === occurrence.transactionId,
  );
  const candidates = ledger.transactions.filter(
    /** List compatible or pending actual rows; amount/date/source may differ. @param tx Transaction. @returns Eligible flag. */ (
      tx,
    ) =>
      !tx.internal &&
      tx.type === occurrence.kind &&
      !ledger.occurrences.some(
        /** Exclude already-linked transactions. @param item Occurrence. @returns Linked flag. */ (
          item,
        ) => item.transactionId === tx.id && item.id !== occurrence.id,
      ) &&
      (apiMode
        ? occurrence.targetType !== 'goal' ||
          tx.goalId === occurrence.targetId ||
          (tx.origin === 'sync' &&
            tx.classification === 'pending' &&
            ledger.goals.some(
              /** Checks whether this entry meets the condition.
               * @param goal Savings goal.
               * @returns Whether the entry matches.
               */
              (goal) =>
                goal.id === occurrence.targetId && goal.status === 'active',
            ))
        : tx.classification === 'pending' ||
          (occurrence.targetType === 'goal'
            ? tx.goalId === occurrence.targetId
            : occurrence.targetType === 'purpose'
              ? tx.purposeId === occurrence.targetId
              : !tx.purposeId && !tx.goalId)),
  );
  const selected = candidates.find(
    /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
      item,
    ) => item.id === transactionId,
  );
  const assignGoalId =
    apiMode &&
    selected?.classification === 'pending' &&
    occurrence.targetType === 'goal'
      ? occurrence.targetId
      : undefined;
  return (
    <Modal title={occurrence.name} onClose={onClose} wide>
      <p>
        Dự kiến {occurrence.amount.toLocaleString('vi-VN')} ₫ · Đến hạn{' '}
        {occurrence.dueDate.split('-').reverse().join('/')}
      </p>
      {linked && (
        <div className="phase2-card">
          <h3>Giao dịch thực tế</h3>
          <p>
            {linked.amount.toLocaleString('vi-VN')} ₫ ·{' '}
            {linked.occurredAt.slice(0, 10).split('-').reverse().join('/')} ·{' '}
            {
              ledger.sources.find(
                /** Resolve actual source. @param item Source. @returns Match flag. */ (
                  item,
                ) => item.id === linked.sourceId,
              )?.name
            }
          </p>
          <p>{linked.note}</p>
        </div>
      )}
      {occurrence.status === 'confirmed' && (
        <>
          <p>Hủy xác nhận chỉ gỡ liên kết; giao dịch và số tiền được giữ.</p>
          <button
            disabled={busy}
            className="button-secondary"
            onClick={
              /** Remove link only. @returns No value. */ () => {
                setConfirmation('unlink');
              }
            }
          >
            Hủy xác nhận
          </button>
        </>
      )}
      {occurrence.status === 'skipped' && (
        <p>Kỳ đã bỏ qua. Các kỳ tiếp theo vẫn theo lịch.</p>
      )}
      {occurrence.status === 'pending' && (
        <>
          <div className="phase2-tabs">
            <button
              className={mode === 'select' ? 'active' : ''}
              onClick={
                /** Select existing mode. @returns No value. */ () =>
                  setMode('select')
              }
            >
              Chọn giao dịch có sẵn
            </button>
            <button
              className={mode === 'new' ? 'active' : ''}
              onClick={
                /** Open new transaction editor. @returns No value. */ () =>
                  setMode('new')
              }
            >
              Ghi giao dịch mới
            </button>
          </div>
          {mode === 'new' ? (
            <TransactionEditor
              ledger={ledger}
              initial={{
                type:
                  occurrence.kind === 'expense'
                    ? 'recordExpense'
                    : 'recordIncome',
                amount: occurrence.amount,
                sourceId: ledger.sources.some(
                  /** Checks whether this entry meets the condition.
                   * @param source Source wallet.
                   * @returns Whether the entry matches.
                   */
                  (source) =>
                    source.id === occurrence.sourceId &&
                    source.active &&
                    source.mode === 'manual',
                )
                  ? occurrence.sourceId
                  : undefined,
                purposeId:
                  occurrence.targetType === 'purpose'
                    ? occurrence.targetId
                    : undefined,
                goalId:
                  occurrence.targetType === 'goal'
                    ? occurrence.targetId
                    : undefined,
                date: getScenarioDate(),
                note: occurrence.name,
              }}
              onClose={onClose}
              onSave={
                /** Record actual row and link in one mutation. @param transaction Shared finance command. @returns Completion. */ async (
                  transaction,
                ) => {
                  if (
                    transaction.type !== 'recordExpense' &&
                    transaction.type !== 'recordIncome'
                  )
                    throw new Error('Chọn giao dịch thu hoặc chi');
                  await dispatch({
                    type: 'recordOccurrence',
                    occurrenceId: occurrence.id,
                    transaction: transaction as TransactionDraft,
                  });
                  onClose();
                }
              }
            />
          ) : (
            <>
              <label htmlFor="occurrence-transaction">Giao dịch thực tế</label>
              <select
                id="occurrence-transaction"
                value={transactionId}
                onChange={
                  /** Choose actual payment. @param event Input event. @returns No value. */ (
                    event,
                  ) => setTransactionId(event.target.value)
                }
              >
                <option value="">Chọn giao dịch</option>
                {candidates.map(
                  /** Render actual transaction option. @param item Transaction. @returns Option. */ (
                    item,
                  ) => (
                    <option key={item.id} value={item.id}>
                      {item.occurredAt.slice(0, 10)} ·{' '}
                      {item.amount.toLocaleString('vi-VN')} ₫ ·{' '}
                      {item.note || 'Không có ghi chú'}
                      {item.classification === 'pending'
                        ? ' · Chưa phân loại'
                        : ''}
                    </option>
                  ),
                )}
              </select>
              <p>
                {apiMode
                  ? assignGoalId
                    ? 'Khi xác nhận, khoản chi này sẽ được phân loại vào mục tiêu của kỳ.'
                    : 'Chọn giao dịch cùng loại. Giao dịch chưa phân loại có thể để phân loại sau nếu kỳ không yêu cầu mục tiêu.'
                  : 'Giao dịch cần cùng loại và mục đích hoặc mục tiêu. Số tiền, ngày và nguồn thực tế được giữ nguyên.'}
              </p>
              <div className="dialog-actions">
                <button
                  className="button-secondary"
                  disabled={busy}
                  onClick={
                    /** Skip without changing money. @returns No value. */ () => {
                      setConfirmation('skip');
                    }
                  }
                >
                  Bỏ qua kỳ này
                </button>
                <button
                  className="button-primary"
                  disabled={busy || !transactionId}
                  onClick={
                    /** Classify pending linked row and confirm atomically. @returns No value. */ () => {
                      void run({
                        type: 'reconcileOccurrence',
                        occurrenceId: occurrence.id,
                        transactionId,
                        assignGoalId,
                      });
                    }
                  }
                >
                  Xác nhận giao dịch
                </button>
              </div>
            </>
          )}
        </>
      )}
      {confirmation && (
        <div className="phase2-summary">
          <p>
            {confirmation === 'skip'
              ? 'Bỏ qua riêng kỳ này, không tạo giao dịch và không dừng các kỳ sau?'
              : 'Gỡ liên kết kỳ này? Giao dịch và số tiền được giữ nguyên.'}
          </p>
          <div className="dialog-actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={
                /** Cancel this confirmation without changing any record. @returns Nothing. */ () =>
                  setConfirmation(null)
              }
            >
              Hủy thao tác
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={
                /** Confirm only the selected occurrence state change. @returns Nothing. */ () => {
                  void run({
                    type:
                      confirmation === 'skip'
                        ? 'skipOccurrence'
                        : 'unconfirmOccurrence',
                    occurrenceId: occurrence.id,
                  });
                }
              }
            >
              {confirmation === 'skip'
                ? 'Xác nhận bỏ qua'
                : 'Xác nhận gỡ liên kết'}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </Modal>
  );
}
