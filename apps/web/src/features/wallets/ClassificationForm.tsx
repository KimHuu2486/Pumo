/** Purpose: Classify pending synced bank transactions into purposes, goals or internal transfer counterparts. */
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { getLedgerSourceBalance } from '../../app/domain/phase2-selectors';
import type { LedgerTransaction } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { failureMessage, type WorkflowProps } from './wallet-helpers';

interface ClassificationFormProps extends WorkflowProps {
  transaction: LedgerTransaction;
  initialMode?: string;
  onCreateManualSource?: () => void;
}

/** Renders classification mode choices and counterpart selectors for a pending synced movement.
 * @param props Ledger snapshot, pending transaction and workflow handlers.
 * @returns Classification form JSX element.
 */
export function ClassificationForm({
  ledger,
  transaction,
  initialMode,
  onCreateManualSource,
  onSave,
  onClose,
}: ClassificationFormProps): JSX.Element {
  const activePurposes = ledger.purposes.filter(
    /** Keeps active purpose wallets matching transaction direction. @param purpose Purpose wallet. @returns Keep flag. */ (
      purpose,
    ) =>
      purpose.status === 'active' &&
      purpose.active &&
      purpose.kind === transaction.type,
  );
  const activeGoals = ledger.goals.filter(
    /** Keeps active savings goals. @param goal Savings goal. @returns Keep flag. */ (
      goal,
    ) => goal.status === 'active',
  );
  const manualSources = ledger.sources.filter(
    /** Keeps active manual source wallets. @param source Source wallet. @returns Keep flag. */ (
      source,
    ) => source.status === 'active' && source.mode === 'manual',
  );
  const linkedSources = ledger.sources.filter(
    /** Keeps active linked source wallets. @param source Source wallet. @returns Keep flag. */ (
      source,
    ) => source.status === 'active' && source.mode === 'linked',
  );
  const currentSource = ledger.sources.find(
    /** Matches the source wallet owning this transaction. @param source Source wallet. @returns Match flag. */ (
      source,
    ) => source.id === transaction.sourceId,
  );

  const [mode, setMode] = useState(
    initialMode ??
      (apiMode && transaction.type === 'income' ? 'income' : 'purpose'),
  );
  const [target, setTarget] = useState(
    initialMode === 'manual' && manualSources.length === 1
      ? (manualSources[0]?.id ?? '')
      : '',
  );
  const [error, setError] = useState('');

  /** Checks whether a synced transaction is an eligible opposite-side linked transfer counterpart.
   * @param row Candidate transaction row.
   * @returns True when eligible for linked pairing.
   */
  function eligibleLinked(row: LedgerTransaction): boolean {
    const active = ledger.sources.some(
      /** Checks whether row belongs to an active linked source. @param source Source wallet. @returns Match flag. */ (
        source,
      ) =>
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

  /** Checks whether an existing manual transaction is an eligible counterpart for pairing.
   * @param row Candidate transaction row.
   * @returns True when eligible for existing-manual pairing.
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
        /** Checks whether row belongs to an active manual source. @param source Source wallet. @returns Match flag. */ (
          source,
        ) =>
          source.id === row.sourceId &&
          source.mode === 'manual' &&
          source.active,
      )
    );
  }

  const eligibleLinkedRows = ledger.transactions.filter(eligibleLinked);
  const eligibleManualRows = ledger.transactions.filter(eligibleManual);

  /** Updates classification mode or selected target.
   * @param event Select change event.
   * @returns No value.
   */
  function change(event: ChangeEvent<HTMLSelectElement>): void {
    if (event.target.name === 'mode') {
      setMode(event.target.value);
      setTarget('');
    } else {
      setTarget(event.target.value);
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
    if (mode === 'goal') {
      return 'Vui lòng chọn mục tiêu tiết kiệm cho khoản chi này trước khi xác nhận.';
    }
    return 'Vui lòng chọn ví mục đích cho giao dịch này trước khi xác nhận.';
  }

  /** Validates and forwards the selected classification or pairing command for preview.
   * @param event Form submission event.
   * @returns Promise settling after preview finishes.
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
        command = {
          type: 'classifyTransaction',
          transactionId: transaction.id,
          ...(mode === 'goal'
            ? { goalId: target }
            : mode === 'purpose'
              ? { purposeId: target }
              : {}),
          operationId,
        };
      }
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Renders one option for a candidate counterpart transaction.
   * @param row Candidate transaction row.
   * @returns Option element.
   */
  function linkedOption(row: LedgerTransaction): JSX.Element {
    const source = ledger.sources.find(
      /** Matches the source wallet of the counterpart row. @param item Source wallet. @returns Match flag. */ (
        item,
      ) => item.id === row.sourceId,
    );
    return (
      <option key={row.id} value={row.id}>
        {source?.name ?? ''} · {row.type === 'income' ? 'Thu' : 'Chi'}{' '}
        {formatMoney(row.amount)} · {row.occurredAt.slice(0, 10)} · {row.note}
      </option>
    );
  }

  const hasTargetOptions =
    mode === 'purpose'
      ? activePurposes.length > 0
      : mode === 'goal'
        ? activeGoals.length > 0
        : mode === 'manual'
          ? manualSources.length > 0
          : mode === 'linked'
            ? eligibleLinkedRows.length > 0
            : mode === 'existing-manual'
              ? eligibleManualRows.length > 0
              : true;

  const targetPlaceholder =
    mode === 'purpose'
      ? activePurposes.length > 0
        ? 'Chọn ví mục đích…'
        : 'Chưa có ví mục đích đang hoạt động'
      : mode === 'goal'
        ? activeGoals.length > 0
          ? 'Chọn mục tiêu tiết kiệm…'
          : 'Chưa có mục tiêu tiết kiệm đang hoạt động'
        : mode === 'manual'
          ? manualSources.length > 0
            ? 'Chọn ví nguồn thủ công (Tiền mặt, MoMo…)…'
            : 'Chưa có ví nguồn thủ công nào (như Tiền mặt, MoMo…)'
          : mode === 'existing-manual'
            ? eligibleManualRows.length > 0
              ? 'Chọn giao dịch thủ công đối ứng…'
              : 'Không có giao dịch thủ công ngược chiều cùng số tiền'
            : eligibleLinkedRows.length > 0
              ? 'Chọn biến động ngân hàng đối ứng…'
              : 'Không có biến động ngân hàng ngược chiều cùng số tiền';

  const modeHelperText =
    mode === 'income'
      ? 'Ghi nhận đây là khoản thu thực tế vào tổng tài sản trên Pumo (không gắn ví mục đích hay mục tiêu).'
      : mode === 'purpose'
        ? transaction.type === 'income'
          ? 'Ghi nhận khoản thu thực tế vào ví mục đích thu tương ứng.'
          : 'Tính khoản chi thực tế này vào ngân sách của một Ví mục đích trong kỳ.'
        : mode === 'goal'
          ? 'Tính khoản chi này vào phần giải ngân của một Mục tiêu tiết kiệm.'
          : mode === 'manual'
            ? 'Chuyển tiền nội bộ giữa ví ngân hàng này và một Ví nguồn thủ công (như Tiền mặt, MoMo tự ghi). Không gắn với Ví mục đích hay Mục tiêu, và không tính vào báo cáo thu/chi.'
            : mode === 'existing-manual'
              ? 'Ghép với giao dịch ngược chiều cùng số tiền bạn đã ghi tay trước đó trên Ví nguồn thủ công. Không gắn với Ví mục đích hay Mục tiêu.'
              : 'Ghép với biến động ngược chiều cùng số tiền trên một Ví ngân hàng liên kết khác (ví dụ chuyển giữa MBBank và OCB). Không gắn với Ví mục đích hay Mục tiêu.';

  const otherLinkedNames = linkedSources
    .filter(
      /** Excludes the current transaction's source wallet. @param source Linked source wallet. @returns Keep flag. */ (
        source,
      ) => source.id !== transaction.sourceId,
    )
    .map(
      /** Extracts the wallet display name. @param source Linked source wallet. @returns Wallet name. */ (
        source,
      ) => source.name,
    )
    .join(', ');

  return (
    <form className="phase2-form" onSubmit={submit}>
      <p>
        <strong>{transaction.note || 'Biến động đồng bộ'}</strong> ·{' '}
        {currentSource ? `${currentSource.name} · ` : ''}
        {transaction.type === 'income' ? 'Thu' : 'Chi'}{' '}
        <strong>{formatMoney(transaction.amount)}</strong>
      </p>
      <Field label="Phân loại là" id="classify-mode">
        <select id="classify-mode" name="mode" value={mode} onChange={change}>
          <optgroup label="Thu / Chi thực tế (tính vào ngân sách & tài sản)">
            {apiMode && transaction.type === 'income' ? (
              <option value="income">Xác nhận khoản thu</option>
            ) : (
              <option value="purpose">
                Mục đích {transaction.type === 'income' ? 'thu' : 'chi'}
              </option>
            )}
            {transaction.type === 'expense' && (
              <option value="goal">Chi từ mục tiêu</option>
            )}
          </optgroup>
          <optgroup label="Chuyển tiền nội bộ giữa các ví nguồn (không gắn mục đích/mục tiêu)">
            <option value="manual">
              Giao dịch nội bộ · Tạo đối ứng ở ví nguồn thủ công
              {manualSources.length === 0
                ? ' (chưa có ví thủ công)'
                : ` (${manualSources.length} ví)`}
            </option>
            {apiMode && (
              <option value="existing-manual">
                Giao dịch nội bộ · Ghép giao dịch thủ công có sẵn (
                {eligibleManualRows.length} khớp)
              </option>
            )}
            <option value="linked">
              Giao dịch nội bộ · Ghép biến động ngân hàng liên kết (
              {eligibleLinkedRows.length} khớp)
            </option>
          </optgroup>
        </select>
        <p className="caption">{modeHelperText}</p>
      </Field>
      {mode !== 'income' && (
        <Field
          label={
            mode === 'manual'
              ? 'Ví thủ công đối ứng'
              : mode === 'linked' || mode === 'existing-manual'
                ? 'Biến động đối ứng'
                : mode === 'goal'
                  ? 'Mục tiêu'
                  : 'Ví mục đích'
          }
          id="classify-target"
        >
          <select
            id="classify-target"
            name="target"
            value={target}
            onChange={change}
            disabled={!hasTargetOptions}
          >
            <option value="">{targetPlaceholder}</option>
            {mode === 'purpose' &&
              activePurposes.map(
                /** Renders one purpose target option. @param purpose Purpose wallet. @returns Option element. */ (
                  purpose,
                ) => (
                  <option key={purpose.id} value={purpose.id}>
                    {purpose.name}
                  </option>
                ),
              )}
            {mode === 'goal' &&
              activeGoals.map(
                /** Renders one goal target option. @param goal Savings goal. @returns Option element. */ (
                  goal,
                ) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.name} · Đang dành {formatMoney(goal.held)}
                  </option>
                ),
              )}
            {mode === 'manual' &&
              manualSources.map(
                /** Renders one manual source target option. @param source Source wallet. @returns Option element. */ (
                  source,
                ) => (
                  <option key={source.id} value={source.id}>
                    {source.name} ·{' '}
                    {formatMoney(getLedgerSourceBalance(ledger, source.id))}
                  </option>
                ),
              )}
            {mode === 'linked' && eligibleLinkedRows.map(linkedOption)}
            {mode === 'existing-manual' && eligibleManualRows.map(linkedOption)}
          </select>
        </Field>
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
                + Tạo ví nguồn thủ công (MoMo, Tiền mặt…)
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
        <button type="submit" className="primary">
          Xem trước phân loại
        </button>
      </div>
    </form>
  );
}
