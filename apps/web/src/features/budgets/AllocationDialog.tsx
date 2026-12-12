/** Purpose: Render additive budget allocation for any active expense purpose with live before/after preview. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatDate } from '../../app/domain/dates';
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

/** Render an additive budget allocation dialog with selectable purpose wallet and impact table.
 * @param props Snapshot, initial allocation fields and dialog callbacks.
 * @returns Rendered interface.
 */
export function AllocationDialog({
  state,
  purposeId,
  initialAmount = '',
  onClose,
  onSuccess,
}: FormProps): JSX.Element {
  const { recordQuickAllocation: allocate } = useWorkspace();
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
      : (expensePurposes[0]?.id ?? 'purpose-food'),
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

  const budget = getBudget(state, selectedPurposeId);
  const purpose = state.purposes.find(
    /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
      item,
    ) => item.id === selectedPurposeId,
  );
  const summary = getSummary(state);
  const amount = previewAmount(amountText);
  const afterRemaining = Math.max(budget.limit + amount - budget.spent, 0);
  const remainingIncrease = afterRemaining - budget.remaining;

  /** Handles validate for the current view.
   * @returns Computed text.
   */
  function validate(): string {
    if (!selectedPurposeId) {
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
  function changePurpose(event: ChangeEvent<HTMLSelectElement>): void {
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
    <Modal title="Phân bổ ngân sách" onClose={cancel} wide>
      <form noValidate onSubmit={submit}>
        <p className="dialog-lead dialog-facts">
          <span>Chưa phân bổ: {formatMoney(summary.unallocated)}</span>
          <span>
            Kỳ {formatDate(state.period.start)} – {formatDate(state.period.end)}
          </span>
        </p>
        <div className="form-grid">
          <Field label="Ví mục đích nhận" id="allocation-purpose">
            <select
              id="allocation-purpose"
              value={selectedPurposeId}
              onChange={changePurpose}
            >
              {expensePurposes.map(
                /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
                  item,
                ) => (
                  <option key={item.id} value={item.id}>
                    {item.name} (còn{' '}
                    {formatMoney(getBudget(state, item.id).remaining)})
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field label="Số tiền bổ sung" id="allocation-amount" error={error}>
            <div className="money-input">
              <input
                id="allocation-amount"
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
        </div>

        <div className="allocation-preview" aria-live="polite">
          <h3>Ảnh hưởng sau phân bổ</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">Khoản mục</th>
                <th scope="col">Trước</th>
                <th scope="col">Sau</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Hạn mức {purpose?.name}</td>
                <td>{formatMoney(budget.limit)}</td>
                <td>{formatMoney(budget.limit + amount)}</td>
              </tr>
              <tr>
                <td>Đã dùng</td>
                <td>{formatMoney(budget.spent)}</td>
                <td>{formatMoney(budget.spent)}</td>
              </tr>
              <tr>
                <td>Còn lại</td>
                <td>{formatMoney(budget.remaining)}</td>
                <td>{formatMoney(afterRemaining)}</td>
              </tr>
              <tr>
                <td>Tiền chưa phân bổ</td>
                <td>{formatMoney(summary.unallocated)}</td>
                <td>{formatMoney(summary.unallocated - remainingIncrease)}</td>
              </tr>
            </tbody>
          </table>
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
