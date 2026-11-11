/** Purpose: Render expense and allocation drafts with live derived previews. Input: current snapshot and confirmed save callbacks. Output: validated commands and accessible dialogs. */
import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import type { PrototypeState } from '@pumo/shared';
import { errorMessage } from '../../app/prototype-context';
import { usePrototype } from '../../app/use-prototype';
import { formatMoney, parseMoney } from '../../app/domain/money';
import { getBudget, getSummary } from '../../app/domain/prototype-selectors';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';

interface FormProps {
  state: PrototypeState;
  onClose: () => void;
  onSuccess: (message: string) => void;
}
/** Read a money draft without changing it. @param value Entered money. @returns Parsed positive amount or zero for preview. */
function previewAmount(value: string): number {
  try {
    return parseMoney(value);
  } catch {
    return 0;
  }
}
/** Render an additive food allocation and before/after preview. @param props Current snapshot and dialog callbacks. @returns Allocation dialog. */
export function AllocationDialog({
  state,
  onClose,
  onSuccess,
}: FormProps): JSX.Element {
  const { allocate } = usePrototype();
  const [amountText, setAmountText] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const [operationId] = useState(
    /** Assign the draft operation ID. @returns Unique identifier. */ () =>
      crypto.randomUUID(),
  );
  const [revision] = useState(state.revision);
  const pendingRef = useRef(false);
  const budget = getBudget(state, 'purpose-food');
  const summary = getSummary(state);
  const amount = previewAmount(amountText);
  /** Validate additive amount against unallocated funds. @returns Field error or empty string. */
  function validate(): string {
    try {
      const value = parseMoney(amountText);
      if (summary.shortfall > 0)
        return `Đang thiếu ${formatMoney(summary.shortfall)}, chưa thể phân bổ thêm`;
      return value > summary.unallocated
        ? `Chỉ còn ${formatMoney(summary.unallocated)} chưa phân bổ`
        : '';
    } catch (caught) {
      return errorMessage(caught);
    }
  }
  /** Update the allocation draft. @param event Native amount input. @returns No value. */
  function change(event: ChangeEvent<HTMLInputElement>): void {
    setAmountText(event.target.value);
    setError('');
    setFailure('');
  }
  /** Validate entered amount after leaving the field. @returns No value. */
  function blur(): void {
    if (!amountText && !error) return;
    const next = validate();
    setError(next);
    if (!next)
      setAmountText(
        new Intl.NumberFormat('vi-VN').format(parseMoney(amountText)),
      );
  }
  /** Save the additive allocation. @param event Form submit. @returns Completion after persistence. */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pendingRef.current) return;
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
        purposeId: 'purpose-food',
        amount: parseMoney(amountText),
      });
      onSuccess('Đã phân bổ thêm ngân sách cho Ăn uống');
    } catch (caught) {
      setFailure(errorMessage(caught));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }
  /** Prevent dismissing a pending save. @returns No value. */
  function cancel(): void {
    if (!pendingRef.current) onClose();
  }
  return (
    <Modal title="Phân bổ ngân sách" onClose={cancel} wide>
      <form noValidate onSubmit={submit}>
        <p className="muted">Bổ sung từ tiền chưa phân bổ · Kỳ 01–30/11/2026</p>
        <div className="form-grid">
          <Field label="Ví mục đích" id="allocation-purpose">
            <input id="allocation-purpose" value="Ăn uống" readOnly />
          </Field>
          <Field label="Số tiền bổ sung" id="allocation-amount" error={error}>
            <div className="money-input">
              <input
                id="allocation-amount"
                name="amount"
                value={amountText}
                onChange={change}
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
                <th>Khoản mục</th>
                <th>Trước</th>
                <th>Sau</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Hạn mức Ăn uống</td>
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
                <td>
                  {formatMoney(
                    Math.max(budget.limit + amount - budget.spent, 0),
                  )}
                </td>
              </tr>
              <tr>
                <td>Chưa phân bổ</td>
                <td>{formatMoney(summary.unallocated)}</td>
                <td>{formatMoney(summary.unallocated - amount)}</td>
              </tr>
            </tbody>
          </table>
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
