/** Purpose: Render the pending synced transaction classification and transfer-pairing form. */
import { MetaDivider } from '../../components/MetaDivider';
import { TargetOptions } from '../../components/TargetOptions';
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import {
  suggestRulePattern,
  validateRulePattern,
} from '../../app/domain/classification-rules';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import type { LedgerTransaction } from '../../app/models/index';
import { formatDate } from '../../app/domain/dates';
import { Field } from '../../components/FormField';
import { EMPTY_SOURCE_LABEL, failureMessage } from './wallet-helpers';
import type { WorkflowProps } from './wallet-types';

/** Renders the classification form component.
 * @returns Rendered interface.
 */
export function ClassificationForm({
  ledger,
  transaction,
  initialMode,
  inline,
  onCreateManualSource,
  pending = false,
  onSave,
  onClose,
}: WorkflowProps & {
  transaction: LedgerTransaction;
  initialMode?: string;
  inline?: { purposeId: string; choose: (id: string) => void };
  onCreateManualSource?: () => void;
}): JSX.Element {
  const activePurposes = ledger.purposes.filter(
    /** Filters entries for this view.
     * @param purpose Purpose wallet.
     * @returns Whether to keep the entry.
     */
    (purpose) =>
      purpose.status === 'active' &&
      purpose.active &&
      purpose.kind === transaction.type,
  );
  const activeGoals = ledger.goals.filter(
    /** Filters entries for this view. @param goal Savings goal. @returns Whether to keep the entry. */ (
      goal,
    ) => goal.status === 'active',
  );
  const manualSources = ledger.sources.filter(
    /** Filters entries for this view.
     * @param source Source wallet.
     * @returns Whether to keep the entry.
     */
    (source) => source.status === 'active' && source.mode === 'manual',
  );
  const linkedSources = ledger.sources.filter(
    /** Filters active linked source wallets.
     * @param source Source wallet.
     * @returns Whether the source is an active linked wallet.
     */
    (source) => source.status === 'active' && source.mode === 'linked',
  );
  const currentSource = ledger.sources.find(
    /** Finds the source wallet of the synced transaction.
     * @param source Source wallet.
     * @returns Whether the source owns the transaction.
     */
    (source) => source.id === transaction.sourceId,
  );

  const [mode, setMode] = useState(
    initialMode ??
      (apiMode && transaction.type === 'income' ? 'income' : 'purpose'),
  );
  const [target, setTarget] = useState(
    initialMode === 'manual' && manualSources.length === 1
      ? (manualSources[0]?.id ?? '')
      : (inline?.purposeId ?? ''),
  );
  const [trackedTxId, setTrackedTxId] = useState(transaction.id);
  const [rememberRule, setRememberRule] = useState(false);
  const [rulePattern, setRulePattern] = useState(
    /** Seeds an editable keyword suggestion from the transaction note. @returns Suggested pattern. */ () =>
      suggestRulePattern(transaction.note),
  );
  if (trackedTxId !== transaction.id) {
    setTrackedTxId(transaction.id);
    setRememberRule(false);
    setRulePattern(suggestRulePattern(transaction.note));
  }
  const [error, setError] = useState('');

  /** Handles eligible linked for the current view.
   * @param row Current record in the list.
   * @returns Whether the condition holds.
   */
  function eligibleLinked(row: LedgerTransaction): boolean {
    const active = ledger.sources.some(
      /** Checks whether this entry meets the condition.
       * @param source Source wallet.
       * @returns Whether the entry matches.
       */
      (source) =>
        source.id === row.sourceId &&
        source.mode === 'linked' &&
        source.status === 'active',
    );
    return (
      active &&
      row.id !== transaction.id &&
      row.sourceId !== transaction.sourceId &&
      row.classification === 'pending' &&
      row.type !== transaction.type &&
      row.amount === transaction.amount &&
      !row.internal
    );
  }

  /** Handles eligible manual for the current view.
   * @param row Current record in the list.
   * @returns Whether the condition holds.
   */
  function eligibleManual(row: LedgerTransaction): boolean {
    return (
      row.origin !== 'sync' &&
      !row.internal &&
      !row.goalId &&
      !row.occurrenceId &&
      row.type !== transaction.type &&
      row.amount === transaction.amount &&
      ledger.sources.some(
        /** Checks whether this entry meets the condition.
         * @param source Source wallet.
         * @returns Whether the entry matches.
         */
        (source) =>
          source.id === row.sourceId &&
          source.mode === 'manual' &&
          source.active,
      )
    );
  }

  const eligibleLinkedRows = ledger.transactions.filter(eligibleLinked);
  const eligibleManualRows = ledger.transactions.filter(eligibleManual);

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(event: ChangeEvent<HTMLSelectElement>): void {
    if (event.target.name === 'mode') {
      const nextMode = event.target.value;
      setMode(nextMode);
      inline?.choose('');

      setTarget(
        nextMode === 'manual' && manualSources.length === 1
          ? (manualSources[0]?.id ?? '')
          : '',
      );
    } else {
      const value = event.target.value;
      if (mode === 'purpose' || mode === 'goal') {
        const goal = value.startsWith('goal:');
        const id = value.slice(value.indexOf(':') + 1);
        setMode(goal ? 'goal' : 'purpose');
        setTarget(id);
        inline?.choose(goal ? '' : id);
        if (goal) setRememberRule(false);
      } else setTarget(value);
    }
    setError('');
  }

  /** Resolves a mode-specific validation message when no target is selected.
   * @returns Localized error message matching the current classification mode.
   */
  function missingTargetMessage(): string {
    if (mode === 'manual') {
      return manualSources.length === 0
        ? 'Bạn chưa có ví nguồn thủ công nào (như Tiền mặt, MoMo tự ghi) để tạo giao dịch nội bộ đối ứng.'
        : 'Vui lòng chọn ví nguồn thủ công đối ứng trước khi xác nhận.';
    }
    if (mode === 'linked') {
      return eligibleLinkedRows.length === 0
        ? 'Không có biến động ngân hàng liên kết ngược chiều cùng số tiền để ghép cặp.'
        : 'Vui lòng chọn biến động ngân hàng đối ứng trước khi xác nhận.';
    }
    if (mode === 'existing-manual') {
      return eligibleManualRows.length === 0
        ? 'Không có giao dịch ví nguồn thủ công ngược chiều cùng số tiền để ghép cặp.'
        : 'Vui lòng chọn giao dịch thủ công đối ứng trước khi xác nhận.';
    }
    if (hasGoals) {
      return 'Chọn mục đích chi hoặc quỹ mục tiêu.';
    }
    return 'Vui lòng chọn ví mục đích cho giao dịch này trước khi xác nhận.';
  }

  /** Confirm without assigning a purpose or spending from a goal. @returns Save completion. */
  async function skip(): Promise<void> {
    if (pending) return;
    try {
      await onSave({
        type: 'classifyTransaction',
        transactionId: transaction.id,
        operationId: crypto.randomUUID(),
        skip: true,
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      if (!target && mode !== 'income') {
        throw new Error(missingTargetMessage());
      }
      let command: FinanceCommand;
      const operationId = crypto.randomUUID();
      if (mode === 'manual') {
        command = {
          type: 'pairLinkedManual',
          transactionId: transaction.id,
          manualSourceId: target,
          operationId,
        };
      } else if (mode === 'linked' || mode === 'existing-manual') {
        command = {
          type: 'pairLinkedTransactions',
          transactionId: transaction.id,
          counterpartId: target,
          operationId,
        };
      } else {
        const trimmedPattern =
          mode === 'purpose' && transaction.type === 'expense' && rememberRule
            ? validateRulePattern(rulePattern).clean
            : undefined;
        command = {
          type: 'classifyTransaction',
          transactionId: transaction.id,
          ...(mode === 'goal'
            ? { goalId: target }
            : mode === 'purpose'
              ? { purposeId: target }
              : {}),

          ...(trimmedPattern ? { rememberPattern: trimmedPattern } : {}),
          operationId,
        };
      }
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Handles linked option for the current view.
   * @param row Current record in the list.
   * @returns Rendered interface.
   */
  function linkedOption(row: LedgerTransaction): JSX.Element {
    const source = ledger.sources.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === row.sourceId,
    );
    return (
      <option key={row.id} value={row.id}>
        {source?.name ?? ''}, {row.type === 'income' ? 'Thu' : 'Chi'}{' '}
        {formatMoney(row.amount)}, {formatDate(row.occurredAt.slice(0, 10))}
      </option>
    );
  }

  const hasGoals = transaction.type === 'expense' && activeGoals.length > 0;
  const choosingTarget = mode === 'purpose' || mode === 'goal';
  const hasTargetOptions = choosingTarget
    ? activePurposes.length > 0 || hasGoals
    : mode === 'manual'
      ? manualSources.length > 0
      : mode === 'linked'
        ? eligibleLinkedRows.length > 0
        : mode === 'existing-manual'
          ? eligibleManualRows.length > 0
          : true;

  const targetPlaceholder = choosingTarget
    ? hasGoals
      ? 'Chọn mục đích hoặc mục tiêu…'
      : activePurposes.length
        ? 'Chọn ví mục đích…'
        : 'Chưa có ví mục đích đang hoạt động'
    : mode === 'manual'
      ? manualSources.length > 0
        ? 'Chọn ví nguồn thủ công (Tiền mặt, MoMo…)…'
        : EMPTY_SOURCE_LABEL
      : mode === 'existing-manual'
        ? eligibleManualRows.length > 0
          ? 'Chọn giao dịch thủ công đối ứng…'
          : 'Không có giao dịch thủ công ngược chiều cùng số tiền'
        : eligibleLinkedRows.length > 0
          ? 'Chọn biến động ngân hàng đối ứng…'
          : 'Không có biến động ngân hàng ngược chiều cùng số tiền';

  const pairing =
    mode === 'manual' || mode === 'existing-manual' || mode === 'linked';
  const counterpart = (
    mode === 'linked'
      ? eligibleLinkedRows
      : mode === 'existing-manual'
        ? eligibleManualRows
        : []
  ).find(
    /** Find selected transfer leg. @param row Candidate. @returns Match. */ (
      row,
    ) => row.id === target,
  );
  const modeHelperText = pairing ? 'Chuyển nội bộ không tính vào thu chi.' : '';

  const otherLinkedNames = linkedSources
    .filter(
      /** Excludes the current transaction's source wallet.
       * @param source Linked source wallet.
       * @returns Whether it is a different linked wallet.
       */
      (source) => source.id !== transaction.sourceId,
    )
    .map(
      /** Extracts the wallet display name.
       * @param source Linked source wallet.
       * @returns Wallet name.
       */
      (source) => source.name,
    )
    .join(', ');

  const showExistingManualOption =
    apiMode && (eligibleManualRows.length > 0 || mode === 'existing-manual');
  const showLinkedOption = eligibleLinkedRows.length > 0 || mode === 'linked';
  const occurredDateLabel = transaction.occurredAt
    .slice(0, 10)
    .split('-')
    .reverse()
    .join('/');

  return (
    <form
      inert={pending}
      className="phase2-form classification-form"
      onSubmit={submit}
    >
      {!inline && (
        <div className="classify-tx-card">
          <div className="classify-tx-top">
            <div className="classify-tx-meta">
              <span
                className={`phase2-badge ${transaction.type === 'income' ? 'phase2-badge--ok' : ''}`}
              >
                {transaction.type === 'income' ? 'Khoản thu' : 'Khoản chi'}
              </span>
              <span>
                {currentSource?.name}
                {currentSource?.name && occurredDateLabel && <MetaDivider />}
                {occurredDateLabel}
              </span>
            </div>
            <strong
              className={`classify-tx-amount${transaction.type === 'income' ? ' is-income' : ''}`}
            >
              {transaction.type === 'income' ? '+' : '−'}
              {formatMoney(transaction.amount)}
            </strong>
          </div>
          {transaction.note && (
            <p className="classify-tx-note" title={transaction.note}>
              {transaction.note}
            </p>
          )}
        </div>
      )}
      <Field label="Phân loại là" id="classify-mode">
        <select
          id="classify-mode"
          name="mode"
          value={choosingTarget ? 'purpose' : mode}
          onChange={change}
        >
          {apiMode && transaction.type === 'income' ? (
            <option value="income">Khoản thu thực tế</option>
          ) : (
            <option value="purpose">
              {transaction.type === 'income'
                ? 'Khoản thu theo mục đích'
                : 'Khoản chi'}
            </option>
          )}

          <option value="manual">
            {transaction.type === 'income'
              ? 'Chuyển tiền từ ví khác'
              : 'Chuyển tiền sang ví khác'}
          </option>
          {showExistingManualOption && (
            <option value="existing-manual">
              Ghép giao dịch đã ghi tay ({eligibleManualRows.length})
            </option>
          )}
          {showLinkedOption && (
            <option value="linked">
              Ghép ví ngân hàng liên kết khác ({eligibleLinkedRows.length})
            </option>
          )}
        </select>
        {modeHelperText && <p className="caption">{modeHelperText}</p>}
      </Field>
      {mode !== 'income' && (
        <Field
          label={
            mode === 'manual'
              ? 'Ví thủ công đối ứng'
              : mode === 'linked' || mode === 'existing-manual'
                ? 'Biến động đối ứng'
                : hasGoals
                  ? 'Mục đích / Mục tiêu'
                  : 'Ví mục đích'
          }
          id="classify-target"
          className="classification-target"
        >
          {inline && choosingTarget && (
            <button
              type="button"
              className="text-link classification-skip"
              title="Xác nhận giao dịch không gắn mục đích"
              disabled={pending}
              onClick={skip}
            >
              Bỏ qua
            </button>
          )}
          <select
            id="classify-target"
            className={
              mode === 'goal' || mode === 'purpose'
                ? 'transaction-target'
                : undefined
            }
            name="target"
            value={choosingTarget && target ? mode + ':' + target : target}
            onChange={change}
            disabled={!hasTargetOptions}
          >
            <option
              value=""
              disabled={mode === 'manual' && manualSources.length === 0}
            >
              {targetPlaceholder}
            </option>
            {choosingTarget && (
              <TargetOptions
                purposes={activePurposes}
                goals={hasGoals ? activeGoals : []}
              />
            )}
            {mode === 'manual' &&
              manualSources.map(
                /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
                  source,
                ) => (
                  <option key={source.id} value={source.id}>
                    {source.name},{' '}
                    {formatMoney(getLedgerSourceBalance(ledger, source.id))}
                  </option>
                ),
              )}
            {mode === 'linked' && eligibleLinkedRows.map(linkedOption)}
            {mode === 'existing-manual' && eligibleManualRows.map(linkedOption)}
          </select>
          {counterpart && (
            <p className="caption pending-note">
              {counterpart.note || 'Không có ghi chú'}
            </p>
          )}
        </Field>
      )}
      {mode === 'purpose' && transaction.type === 'expense' && (
        <div className="pending-remember">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={rememberRule}
              onChange={
                /** Toggles saving a suggest-only keyword rule. @param event Checkbox change event. @returns No value. */ (
                  event,
                ) => {
                  setRememberRule(event.target.checked);
                  setError('');
                }
              }
            />
            <span>Gợi ý theo từ khóa lần sau</span>
          </label>
          {rememberRule && (
            <Field label="Từ khóa nhận diện" id="classify-rule-pattern">
              <input
                id="classify-rule-pattern"
                type="text"
                maxLength={100}
                placeholder="Ví dụ: GRABFOOD, HIGHLANDS"
                value={rulePattern}
                aria-invalid={Boolean(error && rememberRule)}
                onChange={
                  /** Updates the editable rule pattern text. @param event Input change event. @returns No value. */ (
                    event,
                  ) => {
                    setRulePattern(event.target.value);
                    setError('');
                  }
                }
              />
            </Field>
          )}
        </div>
      )}
      {mode === 'manual' && manualSources.length === 0 && (
        <div className="phase2-plan-row">
          <p className="caption">
            Hiện bạn chưa có <strong>Ví nguồn thủ công</strong> nào (như Tiền
            mặt, MoMo tự ghi). Các ví ngân hàng đã liên kết
            {otherLinkedNames ? ` (${otherLinkedNames})` : ''} không xuất hiện ở
            đây — nếu chuyển giữa 2 ngân hàng liên kết, hãy chọn{' '}
            <strong>Ghép biến động ngân hàng liên kết</strong>.
          </p>
          <p className="caption">
            Nếu muốn theo dõi cả ví bên kia trên Pumo, hãy tạo ví nguồn thủ công
            bên dưới; còn nếu không quản lý ví đó trên Pumo, hãy chọn{' '}
            <strong>
              {apiMode && transaction.type === 'income'
                ? 'Xác nhận khoản thu'
                : `Mục đích ${transaction.type === 'income' ? 'thu' : 'chi'}`}
            </strong>
            .
          </p>
          {onCreateManualSource && (
            <div>
              <button
                type="button"
                className="secondary compact-button"
                onClick={onCreateManualSource}
              >
                + Tạo ví nguồn thủ công
              </button>
            </div>
          )}
        </div>
      )}
      {mode === 'linked' && eligibleLinkedRows.length === 0 && (
        <p className="caption">
          Chưa thấy biến động chờ phân loại ngược chiều (
          {transaction.type === 'income' ? 'Chi' : 'Thu'}{' '}
          {formatMoney(transaction.amount)}) trên ví ngân hàng liên kết khác
          {otherLinkedNames ? ` (${otherLinkedNames})` : ''}. Hãy kiểm tra xem
          ngân hàng kia đã đồng bộ biến động này chưa.
        </p>
      )}
      {mode === 'existing-manual' && eligibleManualRows.length === 0 && (
        <p className="caption">
          Chưa có giao dịch ghi tay ngược chiều (
          {transaction.type === 'income' ? 'Chi' : 'Thu'}{' '}
          {formatMoney(transaction.amount)}) trên ví nguồn thủ công. Nếu bạn
          chưa ghi tay ở ví kia, hãy đổi sang{' '}
          <strong>Tạo đối ứng ở ví nguồn thủ công</strong>.
        </p>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Để sau
        </button>
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Đang lưu…' : pairing ? 'Tiếp tục' : 'Lưu phân loại'}
        </button>
      </div>
    </form>
  );
}
