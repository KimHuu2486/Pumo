/** Purpose: Confirm an occurrence from actual transactions or atomically record a new manual payment. */
import { useRef, useState, type JSX } from 'react';
import type { LedgerState, Occurrence } from '../../app/models/index';
import {
  rankOccurrenceCandidates,
  type RecurringCommand,
} from '../../app/domain/phase2-recurring';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { apiMode } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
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
  const activeExpensePurposes = ledger.purposes.filter(
    /** Selects active expense purpose wallets eligible for immediate classification. @param item Purpose wallet. @returns Active expense flag. */ (
      item,
    ) => item.active && item.kind === 'expense',
  );
  const suggestedPurposeActive =
    occurrence.targetType === 'purpose' &&
    Boolean(occurrence.targetId) &&
    activeExpensePurposes.some(
      /** Checks whether the suggested purpose wallet is currently active. @param item Purpose wallet. @returns Match flag. */ (
        item,
      ) => item.id === occurrence.targetId,
    );
  const [mode, setMode] = useState<'select' | 'new'>('select');
  const [transactionId, setTransactionId] = useState('');
  const [classifyChoice, setClassifyChoice] = useState<'later' | 'now'>(
    !apiMode && suggestedPurposeActive ? 'now' : 'later',
  );
  const [classifyPurposeId, setClassifyPurposeId] = useState(
    suggestedPurposeActive
      ? occurrence.targetId!
      : (activeExpensePurposes[0]?.id ?? ''),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<'skip' | 'unlink' | null>(
    null,
  );
  const segRef = useRef<HTMLDivElement>(null);
  useSlidingIndicator(segRef, '[aria-selected="true"]', mode);
  /** Execute an occurrence action without clearing a failed draft. @param command Planning command. @param closeOnSuccess Whether to close the dialog after dispatch succeeds. @returns Completion. */
  async function run(
    command: RecurringCommand,
    closeOnSuccess = true,
  ): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await dispatch(command);
      if (closeOnSuccess) {
        onClose();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chưa lưu được kỳ');
    } finally {
      setBusy(false);
    }
  }
  const requiredGoal =
    occurrence.targetType === 'goal' && occurrence.targetId
      ? ledger.goals.find(
          /** Finds the required goal referenced by this occurrence. @param goal Savings goal. @returns Match flag. */ (
            goal,
          ) => goal.id === occurrence.targetId,
        )
      : undefined;
  const requiredGoalActive =
    occurrence.targetType === 'goal' && requiredGoal?.status === 'active';
  const requiredGoalClosed =
    occurrence.targetType === 'goal' &&
    Boolean(occurrence.targetId) &&
    !requiredGoalActive;
  const linked = ledger.transactions.find(
    /** Read actual linked payment. @param item Transaction. @returns Match flag. */ (
      item,
    ) => item.id === occurrence.transactionId,
  );
  const activeSourceIds = new Set(
    ledger.sources
      .filter(
        /** Selects active source wallets allowed for occurrence confirmation.
         * @param source Source wallet.
         * @returns Whether the source wallet is active.
         */
        (source) => source.status === 'active',
      )
      .map(
        /** Extracts the active source wallet ID.
         * @param source Active source wallet.
         * @returns Source wallet ID.
         */
        (source) => source.id,
      ),
  );
  const eligibleCandidates = ledger.transactions.filter(
    /** List compatible or pending actual rows; suggested purpose is advisory while required goal is enforced. @param tx Transaction. @returns Eligible flag. */ (
      tx,
    ) =>
      !tx.internal &&
      tx.type === occurrence.kind &&
      activeSourceIds.has(tx.sourceId) &&
      !ledger.occurrences.some(
        /** Exclude already-linked transactions. @param item Occurrence. @returns Linked flag. */ (
          item,
        ) => item.transactionId === tx.id && item.id !== occurrence.id,
      ) &&
      (occurrence.targetType !== 'goal' ||
        tx.goalId === occurrence.targetId ||
        (tx.origin === 'sync' &&
          tx.classification === 'pending' &&
          requiredGoalActive)),
  );
  const candidates = rankOccurrenceCandidates(occurrence, eligibleCandidates);
  const selected = candidates.find(
    /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
      item,
    ) => item.id === transactionId,
  );
  const isPendingSyncNonGoal =
    occurrence.targetType !== 'goal' &&
    selected?.origin === 'sync' &&
    selected.classification === 'pending';
  const assignGoalId =
    selected?.classification === 'pending' &&
    occurrence.targetType === 'goal' &&
    requiredGoalActive
      ? occurrence.targetId
      : undefined;
  const canConfirmSelected =
    Boolean(transactionId) &&
    !(
      isPendingSyncNonGoal &&
      classifyChoice === 'now' &&
      occurrence.kind === 'expense' &&
      !classifyPurposeId
    );
  /** Dispatches the appropriate confirmation command for the selected candidate transaction. @returns No value. */
  function confirmSelected(): void {
    if (!transactionId) return;
    if (isPendingSyncNonGoal) {
      if (classifyChoice === 'now') {
        void run({
          type: 'classifyAndConfirmOccurrence',
          occurrenceId: occurrence.id,
          transactionId,
          purposeWalletId:
            occurrence.kind === 'expense' ? classifyPurposeId : null,
        });
        return;
      }
      void run({
        type: 'confirmOccurrence',
        occurrenceId: occurrence.id,
        transactionId,
      });
      return;
    }
    void run({
      type: 'reconcileOccurrence',
      occurrenceId: occurrence.id,
      transactionId,
      assignGoalId,
    });
  }
  const helperNote = apiMode
    ? assignGoalId
      ? 'Khoản chi này sẽ được phân loại vào mục tiêu của kỳ.'
      : ''
    : 'Số tiền, ngày và nguồn thực tế được giữ nguyên.';

  return (
    <Modal title={occurrence.name} onClose={onClose} wide>
      <div className="phase2-form">
        <p className="dialog-lead">
          Dự kiến <strong>{occurrence.amount.toLocaleString('vi-VN')} ₫</strong>{' '}
          · Đến hạn {occurrence.dueDate.split('-').reverse().join('/')}
        </p>
        {occurrence.status === 'pending' && requiredGoalClosed && (
          <div role="alert" className="warning">
            <p>Mục tiêu của kỳ này đã đóng.</p>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={
                /** Drops closed requiredGoalId on this pending occurrence only. @returns No value. */ () => {
                  void run(
                    { type: 'dropRequiredGoal', occurrenceId: occurrence.id },
                    false,
                  );
                }
              }
            >
              Bỏ yêu cầu mục tiêu
            </button>
          </div>
        )}
        {linked && (
          <div className="phase2-card">
            <h3>Giao dịch thực tế</h3>
            <p>
              {linked.amount.toLocaleString('vi-VN')} ₫,{' '}
              {linked.occurredAt.slice(0, 10).split('-').reverse().join('/')},{' '}
              {
                ledger.sources.find(
                  /** Resolve actual source. @param item Source. @returns Match flag. */ (
                    item,
                  ) => item.id === linked.sourceId,
                )?.name
              }
            </p>
            {linked.note && <p>{linked.note}</p>}
          </div>
        )}
        {occurrence.status === 'confirmed' && (
          <>
            <p className="caption">
              Hủy xác nhận chỉ gỡ liên kết; giao dịch và số tiền được giữ.
            </p>
            <div>
              <button
                type="button"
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
            </div>
          </>
        )}
        {occurrence.status === 'skipped' && (
          <p className="caption">Kỳ đã bỏ qua.</p>
        )}
        {occurrence.status === 'pending' && (
          <>
            <div
              ref={segRef}
              className="dialog-segmented"
              role="tablist"
              aria-label="Cách xử lý kỳ"
            >
              <span
                className="dialog-segmented-thumb"
                data-sliding-indicator=""
                aria-hidden="true"
              />
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'select'}
                className={mode === 'select' ? 'active' : ''}
                onClick={
                  /** Select existing mode. @returns No value. */ () =>
                    setMode('select')
                }
              >
                Chọn giao dịch có sẵn
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'new'}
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
                  purposeId: suggestedPurposeActive
                    ? occurrence.targetId
                    : undefined,
                  goalId: requiredGoalActive ? occurrence.targetId : undefined,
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
                <Field label="Giao dịch thực tế" id="occurrence-transaction">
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
                          {item.occurredAt.slice(0, 10)},{' '}
                          {item.amount.toLocaleString('vi-VN')} ₫,{' '}
                          {item.note || 'Không có ghi chú'}
                          {item.classification === 'pending'
                            ? ' (chưa phân loại)'
                            : ''}
                        </option>
                      ),
                    )}
                  </select>
                </Field>
                {isPendingSyncNonGoal && (
                  <fieldset className="phase2-plan-row">
                    <legend>Phân loại giao dịch đồng bộ</legend>
                    <label className="phase2-checkbox">
                      <input
                        type="radio"
                        name="occurrence-classify-choice"
                        value="later"
                        checked={classifyChoice === 'later'}
                        onChange={
                          /** Defers transaction classification until later. @returns No value. */ () =>
                            setClassifyChoice('later')
                        }
                      />
                      Phân loại sau
                    </label>
                    <label className="phase2-checkbox">
                      <input
                        type="radio"
                        name="occurrence-classify-choice"
                        value="now"
                        checked={classifyChoice === 'now'}
                        onChange={
                          /** Enables immediate atomic classification with confirmation. @returns No value. */ () =>
                            setClassifyChoice('now')
                        }
                      />
                      Phân loại ngay
                    </label>
                    {classifyChoice === 'now' &&
                      (occurrence.kind === 'expense' ? (
                        <Field
                          label="Ví mục đích phân loại"
                          id="occurrence-classify-purpose"
                        >
                          <select
                            id="occurrence-classify-purpose"
                            value={classifyPurposeId}
                            onChange={
                              /** Updates selected expense purpose wallet for immediate classification. @param event Select change event. @returns No value. */ (
                                event,
                              ) => setClassifyPurposeId(event.target.value)
                            }
                          >
                            <option value="">Chọn ví mục đích</option>
                            {activeExpensePurposes.map(
                              /** Renders an active expense purpose option. @param purpose Purpose wallet. @returns Option element. */ (
                                purpose,
                              ) => (
                                <option key={purpose.id} value={purpose.id}>
                                  {purpose.name}
                                </option>
                              ),
                            )}
                          </select>
                        </Field>
                      ) : (
                        <p className="muted">
                          Giao dịch sẽ được xác nhận là khoản thu.
                        </p>
                      ))}
                  </fieldset>
                )}
                {helperNote && <p className="caption">{helperNote}</p>}
                <div className="dialog-actions">
                  <button
                    type="button"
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
                    type="button"
                    className="button-primary"
                    disabled={busy || !canConfirmSelected}
                    onClick={confirmSelected}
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
                type="button"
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
                type="button"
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
      </div>
    </Modal>
  );
}
