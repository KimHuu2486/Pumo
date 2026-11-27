/** Purpose: Render modal forms and lightweight O(1) impact previews for all budget, goal and period-plan operations. */
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { BudgetPlan, LedgerState } from '../../app/models/index';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import {
  isExpensePurpose,
  MODE_LABELS,
  type LedgerSummary,
  type PeriodRolloverPreview,
  type PlanningDraft,
  type PlanningMode,
} from './planning-preview';

interface PlanningModalFormProps {
  ledger: LedgerState;
  summary: LedgerSummary;
  mode: Exclude<PlanningMode, null>;
  draft: PlanningDraft;
  planItems: BudgetPlan['items'];
  preview: LedgerSummary | null;
  periodPreview: PeriodRolloverPreview | null;
  previewError: string;
  error: string;
  pending: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void;
  onEditPlan: (event: ChangeEvent<HTMLInputElement>) => void;
  onMovePlan: (index: number, step: number) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onClose: () => void;
}

/** Renders the planning action modal with live O(1) impact preview and confirmation buttons.
 * @param props Active mode, form state, computed preview and handlers.
 * @returns Planning modal element.
 */
export function PlanningModalForm({
  ledger,
  summary,
  mode,
  draft,
  planItems,
  preview,
  periodPreview,
  previewError,
  error,
  pending,
  onChange,
  onEditPlan,
  onMovePlan,
  onSubmit,
  onClose,
}: PlanningModalFormProps): JSX.Element {
  const expensePurposes = ledger.purposes.filter(isExpensePurpose);

  return (
    <Modal title={MODE_LABELS[mode]} onClose={onClose} wide={mode === 'plan'}>
      <form className="phase2-form" onSubmit={onSubmit}>
        {(mode === 'goal-create' ||
          mode === 'goal-edit' ||
          mode === 'legacy-goal') && (
          <Field label="Tên mục tiêu" id="goal-name">
            <input
              id="goal-name"
              name="name"
              autoFocus
              maxLength={80}
              value={draft.name}
              onChange={onChange}
              placeholder="Ví dụ: Quỹ dự phòng, Du lịch Đà Lạt…"
            />
          </Field>
        )}
        {mode === 'plan' ? (
          <>
            <div className="phase2-fields">
              <Field label="Ngày bắt đầu áp dụng" id="plan-date">
                <input
                  id="plan-date"
                  name="date"
                  type="date"
                  value={draft.date}
                  onChange={onChange}
                />
              </Field>
              <Field label="Chu kỳ" id="plan-cadence">
                <select
                  id="plan-cadence"
                  name="cadence"
                  value={draft.cadence}
                  onChange={onChange}
                >
                  <option value="month">Theo tháng</option>
                  <option value="week">Theo tuần</option>
                </select>
              </Field>
            </div>
            <p className="caption">
              Kỳ hiện tại: {formatDate(ledger.period.start)} –{' '}
              {formatDate(ledger.period.end)}. Thay đổi áp dụng từ kỳ tiếp theo
              theo thứ tự ưu tiên bên dưới.
            </p>
            <div className="phase2-list">
              {planItems.map(
                /** Renders one priority-ordered budget plan row. @param row Plan item. @param index Row index. @returns Fieldset element. */ (
                  row,
                  index,
                ) => {
                  let name = row.targetId;
                  for (const purpose of ledger.purposes) {
                    if (purpose.id === row.targetId) name = purpose.name;
                  }
                  for (const goal of ledger.goals) {
                    if (goal.id === row.targetId) name = goal.name;
                  }
                  return (
                    <fieldset
                      className="phase2-plan-row"
                      key={`${row.targetType}:${row.targetId}`}
                    >
                      <legend>
                        Ưu tiên #{index + 1} · {name}
                      </legend>
                      <div className="plan-row-controls">
                        <label className="plan-row-amount">
                          Số tiền cấp mỗi kỳ
                          <input
                            name="amount"
                            aria-label={`Số tiền cấp ${name}`}
                            data-index={index}
                            type="number"
                            min="0"
                            value={row.amount}
                            onChange={onEditPlan}
                          />
                        </label>
                        <label className="phase2-checkbox">
                          <input
                            name="auto"
                            aria-label={`Tự động ${name}`}
                            data-index={index}
                            type="checkbox"
                            checked={row.auto}
                            onChange={onEditPlan}
                          />
                          Tự động cấp đầu kỳ
                        </label>
                        <div className="plan-row-priority">
                          <button
                            className="secondary compact-button"
                            type="button"
                            aria-label={`Tăng ưu tiên ${name}`}
                            onClick={
                              /** Moves this item higher in priority. @returns No value. */ () =>
                                onMovePlan(index, -1)
                            }
                            disabled={index === 0}
                          >
                            ↑ Lên
                          </button>
                          <button
                            className="secondary compact-button"
                            type="button"
                            aria-label={`Giảm ưu tiên ${name}`}
                            onClick={
                              /** Moves this item lower in priority. @returns No value. */ () =>
                                onMovePlan(index, 1)
                            }
                            disabled={index === planItems.length - 1}
                          >
                            ↓ Xuống
                          </button>
                        </div>
                      </div>
                    </fieldset>
                  );
                },
              )}
            </div>
          </>
        ) : mode !== 'goal-complete' &&
          mode !== 'goal-cancel' &&
          mode !== 'rebalance' &&
          mode !== 'process-period' ? (
          <>
            {mode === 'transfer' && (
              <Field label="Từ mục đích" id="adjust-source">
                <select
                  id="adjust-source"
                  name="source"
                  value={draft.source}
                  onChange={onChange}
                >
                  {expensePurposes.map(
                    /** Renders one source purpose option. @param purpose Purpose wallet. @returns Option element. */ (
                      purpose,
                    ) => (
                      <option key={purpose.id} value={purpose.id}>
                        {purpose.name}
                      </option>
                    ),
                  )}
                </select>
              </Field>
            )}
            {(mode === 'allocate' ||
              mode === 'reclaim' ||
              mode === 'transfer') && (
              <Field
                label={
                  mode === 'transfer' ? 'Sang mục đích nhận' : 'Ví mục đích'
                }
                id="adjust-target"
              >
                <select
                  id="adjust-target"
                  name="target"
                  value={draft.target}
                  onChange={onChange}
                >
                  {expensePurposes.map(
                    /** Renders one target purpose option. @param purpose Purpose wallet. @returns Option element. */ (
                      purpose,
                    ) => (
                      <option key={purpose.id} value={purpose.id}>
                        {purpose.name}
                      </option>
                    ),
                  )}
                </select>
              </Field>
            )}
            <Field
              label={
                mode === 'goal-create' ||
                mode === 'goal-edit' ||
                mode === 'legacy-goal'
                  ? 'Số tiền mục tiêu'
                  : 'Số tiền'
              }
              id="plan-amount"
            >
              <div className="money-input">
                <input
                  id="plan-amount"
                  name="amount"
                  inputMode="numeric"
                  value={draft.amount}
                  onChange={onChange}
                  placeholder="0"
                />
                <span>₫</span>
              </div>
            </Field>
            {(mode === 'goal-create' || mode === 'goal-edit') && (
              <div className="phase2-fields">
                <Field label="Màu nhận diện" id="goal-color">
                  <input
                    type="color"
                    id="goal-color"
                    name="color"
                    value={draft.color}
                    onChange={onChange}
                  />
                </Field>
                <Field label="Biểu tượng" id="goal-icon">
                  <select
                    id="goal-icon"
                    name="icon"
                    value={draft.icon}
                    onChange={onChange}
                  >
                    <option value="target">Mục tiêu</option>
                    <option value="wallet">Ví</option>
                    <option value="cash">Tiền mặt</option>
                    <option value="bank">Ngân hàng</option>
                    <option value="ewallet">Ví điện tử</option>
                    <option value="food">Ăn uống</option>
                    <option value="shopping">Mua sắm</option>
                    <option value="home">Nhà ở</option>
                    <option value="travel">Đi lại</option>
                  </select>
                </Field>
              </div>
            )}
          </>
        ) : (
          <p className="muted">
            Kiểm tra ảnh hưởng dự kiến trước khi xác nhận. Thao tác này chỉ điều
            chỉnh phân bổ, không làm thay đổi số dư ví nguồn.
          </p>
        )}

        {preview && (
          <div className="allocation-preview">
            {mode === 'process-period' &&
              (apiMode ? (
                <p>
                  Pumo sẽ kiểm tra kỳ đến hạn và cấp theo kế hoạch đã lưu. Xem
                  số thực cấp trong lịch sử phân bổ.
                </p>
              ) : (
                periodPreview && (
                  <div>
                    <p>
                      Kỳ sau xử lý: {formatDate(periodPreview.period.start)} –{' '}
                      {formatDate(periodPreview.period.end)}
                    </p>
                    {periodPreview.grants.map(
                      /** Renders one projected automatic grant line. @param row Grant summary. @returns Paragraph element. */ (
                        row,
                      ) => (
                        <p key={row.id}>
                          {row.name}: dự kiến {formatMoney(row.planned)} · thực
                          cấp {formatMoney(row.actual)} · còn thiếu{' '}
                          {formatMoney(row.missing)}
                        </p>
                      ),
                    )}
                  </div>
                )
              ))}
            <p>
              Ngân sách còn: {formatMoney(summary.budgetRemaining)} →{' '}
              <strong>{formatMoney(preview.budgetRemaining)}</strong>
            </p>
            <p>
              Tiền đang dành: {formatMoney(summary.reserved)} →{' '}
              <strong>{formatMoney(preview.reserved)}</strong>
            </p>
            <p>
              Chưa phân bổ: {formatMoney(summary.unallocated)} →{' '}
              <strong>{formatMoney(preview.unallocated)}</strong>
            </p>
          </div>
        )}
        {apiMode && !preview && mode !== 'process-period' && (
          <p className="caption">
            Máy chủ sẽ kiểm tra điều kiện và cập nhật số liệu chính thức khi bạn
            xác nhận.
          </p>
        )}
        {previewError && <p className="caption">{previewError}</p>}
        {error && (
          <p role="alert" className="error-banner">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            onClick={onClose}
            disabled={pending}
          >
            Hủy
          </button>
          <button type="submit" className="primary" disabled={pending}>
            {pending ? 'Đang lưu…' : 'Xác nhận'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
