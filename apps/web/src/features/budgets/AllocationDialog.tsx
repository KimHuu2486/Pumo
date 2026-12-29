/** Purpose: Render additive budget allocation for any active expense purpose with live before/after preview. */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatDate } from '../../app/domain/dates';
import { displayColor } from '../../app/domain/palette';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { Icon } from '../../components/Button';
import { formatMoney, parseMoney } from '../../app/domain/money';
import { getBudget, getSummary } from '../../app/domain/prototype-selectors';
import type { FinancialSnapshot as PrototypeState } from '../../app/models/index';
import { useWorkspace } from '../../app/use-workspace';
import { errorMessage } from '../../app/workspace-context';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';

interface FormProps {
  state: PrototypeState;
  purposeId?: string;
  fixedTarget?: boolean;
  initialAmount?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

/** Handles preview amount for the current view.
 * @param value Value supplied by the caller.
 * @returns Computed numeric value.
 */
function previewAmount(value: string): number {
  try {
    return parseMoney(value);
  } catch {
    return 0;
  }
}

/** Render an additive budget allocation dialog with selectable purpose wallet and live balances.
 * @returns Rendered interface.
 */
export function AllocationDialog({
  state,
  purposeId,
  fixedTarget = false,
  initialAmount = '',
  onClose,
  onSuccess,
}: FormProps): JSX.Element {
  const { recordQuickAllocation: allocate } = useWorkspace();
  const theme = useActiveTheme();
  const expensePurposes = state.purposes.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.kind === 'expense' && item.active,
  );
  const [selectedPurposeId, setSelectedPurposeId] = useState(
    purposeId &&
      expensePurposes.some(
        /** Checks whether this entry meets the condition. @param item Current item in the collection. @returns Whether the entry matches. */ (
          item,
        ) => item.id === purposeId,
      )
      ? purposeId
      : fixedTarget
        ? ''
        : (expensePurposes[0]?.id ?? ''),
  );
  const [amountText, setAmountText] = useState(initialAmount);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const [operationId, setOperationId] = useState(
    /** Runs the callback for the current operation. @returns Result of the operation. */ () =>
      crypto.randomUUID(),
  );
  const [revision] = useState(state.revision);
  const pendingRef = useRef(false);
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(
    /** Focus the amount after the native dialog has entered the top layer. @returns Nothing. */
    () => {
      if (fixedTarget) amountRef.current?.focus({ preventScroll: true });
    },
    [fixedTarget],
  );

  const budget = getBudget(state, selectedPurposeId);
  const purpose = state.purposes.find(
    /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
      item,
    ) => item.id === selectedPurposeId,
  );
  const summary = getSummary(state);
  const amount = previewAmount(amountText);
  const afterRemaining = Math.max(budget.limit + amount - budget.spent, 0);
  const unallocatedDelta = afterRemaining - budget.remaining;

  /** Handles validate for the current view.
   * @returns Computed text.
   */
  function validate(): string {
    if (!selectedPurposeId || !purpose?.active || purpose.kind !== 'expense') {
      return 'Vui lòng chọn ví mục đích';
    }
    try {
      const value = parseMoney(amountText);
      if (!apiMode) {
        if (summary.shortfall > 0) {
          return `Đang thiếu ${formatMoney(summary.shortfall)}, chưa thể phân bổ thêm`;
        }
        return value > summary.unallocated
          ? `Chỉ còn ${formatMoney(summary.unallocated)} chưa phân bổ`
          : '';
      }
      return '';
    } catch (caught) {
      return errorMessage(caught);
    }
  }

  /** Handles change amount for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function changeAmount(event: ChangeEvent<HTMLInputElement>): void {
    setAmountText(event.target.value);
    setError('');
    setFailure('');
    setOperationId(crypto.randomUUID());
  }

  /** Handles change purpose for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function changePurpose(event: ChangeEvent<HTMLInputElement>): void {
    setSelectedPurposeId(event.target.value);
    setError('');
    setFailure('');
    setOperationId(crypto.randomUUID());
  }

  /** Handles blur for the current view.
   * @returns No value.
   */
  function blur(): void {
    if (!amountText && !error) {
      return;
    }
    const next = validate();
    setError(next);
    if (!next) {
      setAmountText(
        new Intl.NumberFormat('vi-VN').format(parseMoney(amountText)),
      );
    }
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pendingRef.current) {
      return;
    }
    const next = validate();
    setError(next);
    if (next) {
      event.currentTarget
        .querySelector<HTMLInputElement>('#allocation-amount')
        ?.focus();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFailure('');
    try {
      await allocate({
        operationId,
        expectedRevision: revision,
        purposeId: selectedPurposeId,
        amount: parseMoney(amountText),
      });
      onSuccess(
        `Đã phân bổ thêm ngân sách cho ${purpose?.name ?? 'mục đích đã chọn'}`,
      );
    } catch (caught) {
      setFailure(errorMessage(caught));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  /** Handles cancel for the current view.
   * @returns No value.
   */
  function cancel(): void {
    if (!pendingRef.current) {
      onClose();
    }
  }

  return (
    <Modal title="Phân bổ ngân sách" onClose={cancel} wide={!fixedTarget}>
      <form className="allocation-form" noValidate onSubmit={submit}>
        {fixedTarget && purpose && (
          <div className="allocation-recipient">
            <span
              className="wallet-icon-pill"
              style={{ color: displayColor(purpose.color, theme) }}
            >
              <Icon name={getWalletIconName(purpose)} />
            </span>
            <strong>{purpose.name}</strong>
          </div>
        )}
        <div className="allocation-available">
          <div>
            Chưa phân bổ<strong>{formatMoney(summary.unallocated)}</strong>
          </div>
          <span>
            Kỳ {formatDate(state.period.start)} – {formatDate(state.period.end)}
          </span>
        </div>
        {!fixedTarget && (
          <fieldset className="allocation-wallets" id="allocation-purpose">
            <legend>Ví mục đích nhận</legend>
            <div>
              {expensePurposes.map(
                /** Show a selectable wallet with its current balance. @param item Expense wallet. @returns Radio tile. */ (
                  item,
                ) => (
                  <label key={item.id}>
                    <input
                      type="radio"
                      name="purpose"
                      className="sr-only"
                      value={item.id}
                      checked={selectedPurposeId === item.id}
                      onChange={changePurpose}
                    />
                    <span style={{ color: displayColor(item.color, theme) }}>
                      <Icon name={getWalletIconName(item)} />
                    </span>
                    <strong>{item.name}</strong>
                    <small>
                      Còn {formatMoney(getBudget(state, item.id).remaining)}
                    </small>
                    {selectedPurposeId === item.id && <Icon name="check" />}
                  </label>
                ),
              )}
            </div>
          </fieldset>
        )}
        <Field label="Số tiền bổ sung" id="allocation-amount" error={error}>
          <div className="money-input--hero">
            <input
              id="allocation-amount"
              ref={amountRef}
              name="amount"
              autoFocus
              value={amountText}
              onChange={changeAmount}
              onBlur={blur}
              inputMode="numeric"
              placeholder="0"
              aria-invalid={!!error}
              aria-describedby={error ? 'allocation-amount-error' : undefined}
            />
            <span>₫</span>
          </div>
        </Field>
        <div className="allocation-impact" aria-live="polite">
          <p>
            Đã chi {formatMoney(budget.spent)} trên hạn mức{' '}
            {formatMoney(budget.limit)}
          </p>
          <dl>
            <div>
              <dt>{amount ? 'Hạn mức mới' : 'Hạn mức'}</dt>
              <dd>{formatMoney(budget.limit + amount)}</dd>
            </div>
            <div>
              <dt>Còn lại</dt>
              <dd>
                {unallocatedDelta !== 0 && (
                  <>
                    {formatMoney(budget.remaining)} <Icon name="arrow" />
                  </>
                )}{' '}
                <strong>{formatMoney(afterRemaining)}</strong>
              </dd>
            </div>
            <div>
              <dt>Chưa phân bổ</dt>
              <dd>
                {unallocatedDelta !== 0 && (
                  <>
                    {formatMoney(summary.unallocated)} <Icon name="arrow" />
                  </>
                )}{' '}
                <strong
                  className={
                    summary.unallocated < unallocatedDelta
                      ? 'is-negative'
                      : undefined
                  }
                >
                  {formatMoney(summary.unallocated - unallocatedDelta)}
                </strong>
              </dd>
            </div>
          </dl>
          {apiMode &&
            (summary.shortfall > 0 || amount > summary.unallocated) && (
              <p className="warning">
                Số liệu hiển thị cho thấy phần chưa phân bổ hiện không đủ. Máy
                chủ sẽ kiểm tra số dư thực tế khi xác nhận.
              </p>
            )}
        </div>

        {failure && (
          <p role="alert" className="error-banner">
            {failure}
          </p>
        )}

        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            onClick={cancel}
            disabled={pending}
          >
            Hủy
          </button>
          <button type="submit" className="primary" disabled={pending}>
            {pending ? 'Đang lưu…' : 'Xác nhận phân bổ'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
