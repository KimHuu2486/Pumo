/** Purpose: Render the modal dialogs for budget allocations, period plan editing and goal lifecycle operations. */
import { TargetOptions } from '../../components/TargetOptions';
import { useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import {
  addCalendarDays,
  formatBudgetPeriod,
  getScenarioDate,
} from '../../app/domain/dates';
import { formatMoney, parseMoney } from '../../app/domain/money';
import { Icon } from '../../components/Button';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { walletIcon } from '../wallets/wallet-helpers';
import { nextPaletteColor, displayColor } from '../../app/domain/palette';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
  getVisibleGoal,
} from '../../app/domain/phase2-selectors';
import type { BudgetPlan, LedgerState } from '../../app/models/index';
import { ColorSwatchRow } from '../../components/ColorSwatchRow';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import {
  isActiveGoal,
  isExpensePurpose,
  MODE_LABELS,
  resolveTargetName,
  type PlanningMode,
  type PlanningTargetLookup,
  type PlanningTransferPrefill,
} from './planning-helpers';

interface PlanningActionModalProps {
  mode: Exclude<PlanningMode, null>;
  selectedId: string;
  transferPrefill?: PlanningTransferPrefill;
  ledger: LedgerState;
  summary: ReturnType<typeof getLedgerSummary>;
  targetLookup: PlanningTargetLookup;
  dispatch: (command: FinanceCommand) => Promise<void>;
  onPendingChange: (pending: boolean) => void;
  onClose: () => void;
  onSuccess: (notice: string) => void;
}

/** Builds the financial rows for a valid preview. @param summary Current totals. @param preview Totals after the action. @param goalSavings Selected goal savings before and after funding or withdrawal. @returns Impact rows. */
function buildImpactRows(
  summary: PlanningActionModalProps['summary'],
  preview: PlanningActionModalProps['summary'],
  goalSavings?: { before: number; after: number },
) {
  return [
    {
      key: 'budget',
      label: 'Ngân sách còn',
      before: summary.budgetRemaining,
      after: preview.budgetRemaining,
    },
    goalSavings
      ? {
          key: 'goal-saved',
          label: 'Số dư quỹ',
          ...goalSavings,
        }
      : {
          key: 'reserved',
          label: 'Tiền đang dành',
          before: summary.reserved,
          after: preview.reserved,
        },
    {
      key: 'unallocated',
      label: 'Chưa phân bổ',
      before: summary.unallocated,
      after: preview.unallocated,
    },
  ].filter(
    /** Includes changed totals and keeps unallocated funds visible in a savings preview. @param row Impact row. @returns Whether to display the row. */ (
      row,
    ) => row.before !== row.after || (goalSavings && row.key === 'unallocated'),
  );
}

/** Build the ordered editable budget plan items retaining existing suspended-purpose rules. @param ledger Active ledger snapshot. @param targetLookup Pre-built purpose/goal lookup maps. @returns Normalized plan items ordered by priority. */
function buildEditablePlan(
  ledger: LedgerState,
  targetLookup: PlanningTargetLookup,
): BudgetPlan['items'] {
  const expensePurposes = ledger.purposes.filter(isExpensePurpose);
  const active: BudgetPlan['items'] = [
    ...expensePurposes.map(
      /** Seed plan row from active expense purpose. @param purpose Purpose wallet. @param index Priority index. @returns Plan item. */ (
        purpose,
        index,
      ) => ({
        targetId: purpose.id,
        targetType: 'purpose' as const,
        amount: getLedgerBudget(ledger, purpose.id).limit,
        priority: index,
        auto: false,
      }),
    ),
    ...ledger.goals.filter(isActiveGoal).map(
      /** Seed plan row from active savings goal. @param goal Savings goal. @param index Offset index. @returns Plan item. */ (
        goal,
        index,
      ) => ({
        targetId: goal.id,
        targetType: 'goal' as const,
        amount: goal.plannedAmount,
        priority: expensePurposes.length + index,
        auto: goal.auto,
      }),
    ),
  ];

  const activeKeys = new Set(
    active.map(
      /** Build target key. @param item Plan item. @returns Composite key. */ (
        item,
      ) => `${item.targetType}:${item.targetId}`,
    ),
  );
  const rows: BudgetPlan['items'] = [];
  const seen = new Set<string>();

  for (const saved of [...(ledger.budgetPlan?.items ?? [])].sort(
    /** Sort saved plan rules by priority. @param left First rule. @param right Second rule. @returns Comparator value. */ (
      left,
      right,
    ) => left.priority - right.priority,
  )) {
    const key = `${saved.targetType}:${saved.targetId}`;
    // R2-WEB-03 (#136): retain existing suspended-purpose rules without adding new ones.
    const savedPurpose =
      saved.targetType === 'purpose'
        ? targetLookup.purposes.get(saved.targetId)
        : undefined;
    if (
      (savedPurpose &&
        !savedPurpose.active &&
        savedPurpose.status !== 'deleted') ||
      activeKeys.has(key)
    ) {
      rows.push({ ...saved });
      seen.add(key);
    }
  }
  for (const target of active) {
    if (!seen.has(`${target.targetType}:${target.targetId}`)) {
      rows.push(target);
    }
  }
  return rows.map(
    /** Re-index contiguous priorities. @param row Plan item. @param priority New zero-based priority. @returns Indexed plan item. */ (
      row,
      priority,
    ) => ({ ...row, priority }),
  );
}

/** Build initial modal form values for the opened planning mode. @param ledger Active ledger snapshot. @param mode Active modal mode. @param selectedId Selected goal or purpose id. @param targetLookup Pre-built lookup maps. @param transferPrefill Optional deep-link transfer prefill. @returns Initial draft fields. */
function buildInitialDraft(
  ledger: LedgerState,
  mode: Exclude<PlanningMode, null>,
  selectedId: string,
  targetLookup: PlanningTargetLookup,
  transferPrefill?: PlanningTransferPrefill,
): {
  name: string;
  amount: string;
  target: string;
  source: string;
  date: string;
  cadence: string;
  color: string;
  icon: string;
} {
  const goal = selectedId ? targetLookup.goals.get(selectedId) : undefined;
  const defaultPurpose = ledger.purposes.find(isExpensePurpose)?.id ?? '';
  const today = getScenarioDate();
  const initialPlanDate =
    apiMode && ledger.period.start < today ? today : ledger.period.start;
  const defaultDate =
    ledger.budgetPlan &&
    (!apiMode || ledger.budgetPlan.effectiveFrom > ledger.period.end)
      ? ledger.budgetPlan.effectiveFrom
      : ledger.period.persisted === true || ledger.period.processed
        ? addCalendarDays(ledger.period.end, 1)
        : initialPlanDate;

  return {
    name: goal?.name ?? '',
    amount:
      transferPrefill?.amount ??
      (mode === 'goal-edit' ? String(goal?.target ?? '') : ''),
    target:
      transferPrefill?.target ??
      ((mode === 'allocate' || mode === 'reclaim') && selectedId
        ? selectedId
        : defaultPurpose),
    source:
      transferPrefill?.source ??
      (mode === 'transfer' && selectedId ? selectedId : defaultPurpose),
    date: defaultDate,
    cadence: ledger.budgetPlan?.cadence ?? 'month',
    color:
      goal?.color ??
      nextPaletteColor([
        ...ledger.purposes
          .filter(
            /** Keep active purposes. @param item Purpose wallet. @returns Active flag. */ (
              item,
            ) => item.active && item.status === 'active',
          )
          .map(
            /** Read purpose color. @param item Purpose wallet. @returns Color hex. */ (
              item,
            ) => item.color,
          ),
        ...ledger.goals
          .filter(isActiveGoal)
          .map(
            /** Read goal color. @param item Savings goal. @returns Color hex. */ (
              item,
            ) => item.color,
          ),
      ]),
    icon: goal?.icon ?? 'target',
  };
}

/** Render the active planning action modal with live summary preview and command submission. @param props Active mode, ledger state, lookup maps and callbacks. @returns Modal element. */
export function PlanningActionModal({
  mode,
  selectedId,
  transferPrefill,
  ledger,
  summary,
  targetLookup,
  dispatch,
  onPendingChange,
  onClose,
  onSuccess,
}: PlanningActionModalProps): JSX.Element {
  const [draft, setDraft] = useState(
    /** Seed initial modal draft on open. @returns Initial draft state. */ () =>
      buildInitialDraft(
        ledger,
        mode,
        selectedId,
        targetLookup,
        transferPrefill,
      ),
  );
  const [planItems, setPlanItems] = useState<BudgetPlan['items']>(
    /** Seed ordered budget plan items on open. @returns Editable plan items. */ () =>
      buildEditablePlan(ledger, targetLookup),
  );
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const activeTheme = useActiveTheme();
  const editingGoal = mode === 'goal-create' || mode === 'goal-edit';
  const [validateAmount, setValidateAmount] = useState(false);
  let amountError = '';
  if (editingGoal && validateAmount) {
    try {
      parseMoney(draft.amount);
    } catch (failure) {
      amountError = !draft.amount.trim()
        ? 'Nhập số tiền cần tiết kiệm.'
        : failure instanceof Error
          ? failure.message
          : 'Kiểm tra số tiền mục tiêu';
    }
  }
  const [operationId, setOperationId] = useState(
    /** Seed operation idempotency key. @returns Random UUID. */ () =>
      crypto.randomUUID(),
  );

  /** Update a modal form field and rotate operation idempotency key. @param event Change event. @returns No value. */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
    setOperationId(crypto.randomUUID());
  }

  /** Update one plan item's amount or auto-grant toggle with bounded whole VND validation. @param event Input change event. @returns No value. */
  function editPlan(event: ChangeEvent<HTMLInputElement>): void {
    const index = Number(event.target.dataset.index);
    const field = event.target.name;
    const checked = event.target.checked;
    // R2-WEB-03 (#136): send only finite whole VND in the API input range.
    const parsed = Number(event.target.value);
    const amount = Number.isFinite(parsed)
      ? Math.min(1_000_000_000_000_000, Math.max(0, Math.round(parsed)))
      : 0;
    setPlanItems(
      planItems.map(
        /** Apply edit to target row index. @param item Plan item. @param position Row index. @returns Updated item. */ (
          item,
          position,
        ) =>
          position === index
            ? {
                ...item,
                ...(field === 'auto' ? { auto: checked } : { amount }),
              }
            : item,
      ),
    );
  }

  /** Reorder one plan row up or down by one slot. @param index Row index. @param step Direction (-1 or +1). @returns No value. */
  function movePlan(index: number, step: number): void {
    const to = index + step;
    if (to < 0 || to >= planItems.length) return;
    const next = [...planItems];
    const item = next[index];
    const swap = next[to];
    if (!item || !swap) return;
    next[index] = swap;
    next[to] = item;
    setPlanItems(
      next.map(
        /** Recompute priority indices after swap. @param row Plan item. @param priority New priority. @returns Updated item. */ (
          row,
          priority,
        ) => ({ ...row, priority }),
      ),
    );
  }

  /** Build the FinanceCommand represented by the active modal inputs. @returns Constructed FinanceCommand. */
  function command(): FinanceCommand {
    const identity = { operationId };
    if (mode === 'process-period')
      return { type: 'processDuePeriods', ...identity };
    if (mode === 'plan') {
      return {
        type: 'saveBudgetPlan',
        plan: {
          cadence: draft.cadence === 'week' ? 'week' : 'month',
          effectiveFrom: draft.date,
          items: planItems,
        },
        ...identity,
      };
    }
    if (mode === 'rebalance') return { type: 'rebalanceBudget', ...identity };
    if (mode === 'goal-delete')
      return { type: 'deleteGoal', goalId: selectedId };
    if (mode === 'goal-complete' || mode === 'goal-cancel') {
      return {
        type: mode === 'goal-complete' ? 'completeGoal' : 'cancelGoal',
        goalId: selectedId,
        ...identity,
      };
    }
    const amount = parseMoney(draft.amount);
    if (mode === 'legacy-goal') {
      return {
        type: 'convertLegacyReserve',
        id: `goal-${operationId}`,
        name: draft.name,
        target: amount,
        ...identity,
      };
    }
    if (mode === 'goal-create') {
      return {
        type: 'createGoal',
        id: `goal-${operationId}`,
        name: draft.name,
        target: amount,
        color: draft.color,
        icon: draft.icon,
        ...identity,
      };
    }
    if (mode === 'goal-edit') {
      return {
        type: 'updateGoal',
        goalId: selectedId,
        name: draft.name,
        target: amount,
        color: draft.color,
        icon: draft.icon,
        ...identity,
      };
    }
    if (mode === 'goal-fund' || mode === 'goal-withdraw') {
      return {
        type: mode === 'goal-fund' ? 'fundGoal' : 'withdrawGoal',
        goalId: selectedId,
        amount,
        ...identity,
      };
    }
    if (mode === 'transfer') {
      return {
        type: 'transferAllocation',
        fromPurposeId: draft.source,
        toPurposeId: draft.target,
        amount,
        ...identity,
      };
    }
    return {
      type: mode === 'reclaim' ? 'reclaimAllocation' : 'allocateBudget',
      purposeId: draft.target,
      amount,
      ...identity,
    };
  }

  let candidate: LedgerState | null = null;
  let preview: ReturnType<typeof getLedgerSummary> | null = null;
  let previewError = '';
  if (apiMode && mode === 'process-period') {
    preview = summary;
  } else {
    try {
      candidate = applyFinance(ledger, command());
      preview = getLedgerSummary(candidate);
    } catch (failure) {
      if (!apiMode) {
        previewError =
          failure instanceof Error ? failure.message : 'Kiểm tra lại dữ liệu';
      }
    }
  }

  /** Validate and dispatch the modal command. @param event Form submit event. @returns Promise settling after completion. */
  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      if (editingGoal) {
        try {
          parseMoney(draft.amount);
        } catch {
          setValidateAmount(true);
          event.currentTarget
            .querySelector<HTMLInputElement>('#plan-amount')
            ?.focus();
          return;
        }
      }
      const submitted = command();
      setPending(true);
      onPendingChange(true);
      await dispatch(submitted);
      onSuccess(
        mode === 'goal-delete'
          ? 'Đã xóa mục tiêu.'
          : mode === 'process-period'
            ? 'Đã kiểm tra kỳ đến hạn.'
            : 'Đã cập nhật kế hoạch tài chính.',
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Chưa thể lưu.');
    } finally {
      setPending(false);
      onPendingChange(false);
    }
  }

  const expensePurposeOptions = (
    <TargetOptions
      rawIds
      purposes={ledger.purposes.filter(isExpensePurpose)}
      amountLabel={
        /** Show available budget before adjusting. @param id Wallet ID. @returns Remaining balance. */ (
          id,
        ) => 'Còn ' + formatMoney(getLedgerBudget(ledger, id).remaining)
      }
    />
  );

  const savingGoal =
    mode === 'goal-fund' || mode === 'goal-withdraw'
      ? targetLookup.goals.get(selectedId)
      : undefined;
  const updatedGoal =
    candidate && savingGoal
      ? getVisibleGoal(candidate.goals, savingGoal.id)
      : undefined;
  const changedTotals = preview
    ? buildImpactRows(
        summary,
        preview,
        savingGoal && updatedGoal
          ? { before: savingGoal.held, after: updatedGoal.held }
          : undefined,
      )
    : [];

  return (
    <Modal
      protectDraft={editingGoal}
      title={MODE_LABELS[mode]}
      onClose={onClose}
      wide={mode === 'plan'}
    >
      <form className="phase2-form" onSubmit={save}>
        {mode === 'goal-fund' && savingGoal && (
          <div className="plan-fund-summary">
            <strong>{savingGoal.name}</strong>
            <span>
              Số dư quỹ <b>{formatMoney(savingGoal.held)}</b>
            </span>
          </div>
        )}
        {mode === 'goal-delete' && (
          <p>Mục tiêu sẽ ẩn khỏi danh sách, lịch sử giao dịch vẫn được giữ.</p>
        )}
        {(mode === 'goal-create' ||
          mode === 'goal-edit' ||
          mode === 'legacy-goal') && (
          <Field label="Tên mục tiêu" id="goal-name">
            <input
              id="goal-name"
              name="name"
              autoFocus
              maxLength={apiMode ? 100 : 80}
              value={draft.name}
              onChange={change}
              placeholder="Ví dụ: Quỹ dự phòng"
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
                  min={apiMode ? getScenarioDate() : undefined}
                  value={draft.date}
                  onChange={change}
                />
              </Field>
              <Field label="Chu kỳ" id="plan-cadence">
                <select
                  id="plan-cadence"
                  name="cadence"
                  value={draft.cadence}
                  onChange={change}
                >
                  <option value="month">Theo tháng</option>
                  <option value="week">Theo tuần</option>
                </select>
              </Field>
            </div>
            <p className="caption">
              Kỳ hiện tại: {formatBudgetPeriod(ledger.period)}. Thay đổi áp dụng
              từ kỳ tiếp theo.
            </p>
            <div className="phase2-list">
              {planItems.map(
                /** Render one plan priority fieldset row. @param row Plan item. @param index Priority index. @returns Fieldset element. */ (
                  row,
                  index,
                ) => {
                  const purpose =
                    row.targetType === 'purpose'
                      ? targetLookup.purposes.get(row.targetId)
                      : undefined;
                  const suspended = Boolean(purpose && !purpose.active);
                  const name = resolveTargetName(
                    targetLookup,
                    row.targetType === 'goal'
                      ? { goalId: row.targetId }
                      : { purposeId: row.targetId },
                    row.targetId,
                  );
                  return (
                    <fieldset
                      className="phase2-plan-row"
                      disabled={suspended}
                      key={`${row.targetType}:${row.targetId}`}
                    >
                      <legend>
                        Ưu tiên {index + 1}: {name}
                      </legend>
                      {suspended && (
                        <p className="caption">
                          Đang tạm ngưng – bỏ qua khi cấp tự động
                        </p>
                      )}
                      <div className="plan-row-controls">
                        <label className="plan-row-amount">
                          Số tiền cấp mỗi kỳ
                          <input
                            name="amount"
                            aria-label={`Số tiền cấp ${name}`}
                            data-index={index}
                            type="number"
                            min="0"
                            max="1000000000000000"
                            step="1"
                            value={row.amount}
                            onChange={editPlan}
                          />
                        </label>
                        <label className="phase2-checkbox">
                          <input
                            name="auto"
                            aria-label={`Tự động ${name}`}
                            data-index={index}
                            type="checkbox"
                            checked={row.auto}
                            onChange={editPlan}
                          />
                          Tự động cấp đầu kỳ
                        </label>
                        <div className="plan-row-priority">
                          <button
                            className="secondary compact-button"
                            type="button"
                            aria-label={`Tăng ưu tiên ${name}`}
                            onClick={
                              /** Move item higher in priority. @returns No value. */ () =>
                                movePlan(index, -1)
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
                              /** Move item lower in priority. @returns No value. */ () =>
                                movePlan(index, 1)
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
          mode !== 'goal-delete' &&
          mode !== 'rebalance' &&
          mode !== 'process-period' ? (
          <>
            {mode === 'transfer' && (
              <Field label="Từ mục đích" id="adjust-source">
                <select
                  className="transaction-target"
                  id="adjust-source"
                  name="source"
                  value={draft.source}
                  onChange={change}
                >
                  {expensePurposeOptions}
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
                  className="transaction-target"
                  id="adjust-target"
                  name="target"
                  value={draft.target}
                  onChange={change}
                >
                  {expensePurposeOptions}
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
              error={amountError}
            >
              <div className="money-input">
                <input
                  id="plan-amount"
                  aria-invalid={!!amountError}
                  aria-describedby={
                    amountError ? 'plan-amount-error' : undefined
                  }

                  name="amount"
                  inputMode="numeric"
                  value={draft.amount}
                  onChange={change}
                  placeholder="0"
                />
                <span>₫</span>
              </div>
            </Field>
            {(mode === 'goal-create' || mode === 'goal-edit') && (
              <div className="phase2-fields">
                <Field label="Màu nhận diện" id="goal-color">
                  <ColorSwatchRow
                    id="goal-color"
                    value={draft.color}
                    onSelect={
                      /** Select a preset or a custom color. @param color New color. @returns Nothing. */ (
                        color,
                      ) => {
                        setDraft({ ...draft, color });
                        setOperationId(crypto.randomUUID());
                        setError('');
                      }
                    }
                  />
                </Field>
                <Field label="Biểu tượng" id="goal-icon">
                  <div className="goal-icon-preview">
                    <span
                      aria-hidden="true"
                      style={{ color: displayColor(draft.color, activeTheme) }}
                    >
                      <Icon name={walletIcon(draft.icon)} />
                    </span>
                    <select
                      id="goal-icon"
                      name="icon"
                      value={draft.icon}
                      onChange={change}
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
                  </div>
                </Field>
              </div>
            )}
          </>
        ) : (
          <p className="muted">Số dư ví nguồn không đổi.</p>
        )}

        {preview && (mode === 'process-period' || changedTotals.length > 0) && (
          <div className="phase2-impact-wrap">
            {mode === 'process-period' &&
              (apiMode ? (
                <p className="caption">
                  Pumo sẽ kiểm tra kỳ đến hạn và cấp theo kế hoạch đã lưu.
                </p>
              ) : (
                candidate && (
                  <div className="allocation-preview">
                    <p>Kỳ sau xử lý: {formatBudgetPeriod(candidate.period)}</p>
                    {candidate.allocations.slice(ledger.allocations.length).map(
                      /** Render one simulated period grant line. @param row Allocation record. @returns Preview paragraph. */ (
                        row,
                      ) => {
                        const name = resolveTargetName(
                          targetLookup,
                          {
                            purposeId: row.purposeId,
                            goalId: row.goalId,
                          },
                          row.purposeId || row.goalId || '',
                        );
                        return (
                          <p key={row.id}>
                            {name}: dự kiến{' '}
                            {formatMoney(row.planned ?? row.amount)}, thực cấp{' '}
                            {formatMoney(row.actual ?? row.amount)}, còn thiếu{' '}
                            {formatMoney(row.missing ?? 0)}
                          </p>
                        );
                      },
                    )}
                  </div>
                )
              ))}
            {changedTotals.length > 0 && (
              <dl className="impact-delta-list">
                {changedTotals.map(
                  /** Renders one changed planning summary total. @param row Changed total. @returns Definition row. */ (
                    row,
                  ) => (
                    <div key={row.key} className="impact-delta-row">
                      <dt>{row.label}</dt>
                      <dd>
                        <span className="expense-preview-before">
                          {formatMoney(row.before)}
                        </span>{' '}
                        <span aria-hidden="true">→</span>{' '}
                        <strong>{formatMoney(row.after)}</strong>
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            )}
          </div>
        )}

        {apiMode && !preview && mode !== 'process-period' && (
          <p className="caption">
            Số liệu chính thức được cập nhật khi xác nhận.
          </p>
        )}
        {!editingGoal &&
          (mode !== 'goal-fund' || draft.amount.trim() !== '') &&
          previewError && <p className="caption">{previewError}</p>}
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
          <button
            type="submit"
            className={
              mode === 'goal-delete' ? 'secondary danger-outline' : 'primary'
            }
            disabled={pending}
          >
            {pending
              ? 'Đang lưu…'
              : mode === 'goal-delete'
                ? 'Xóa mục tiêu'
                : mode === 'goal-create'
                  ? 'Tạo mục tiêu'
                  : mode === 'goal-edit'
                    ? 'Lưu mục tiêu'
                    : 'Xác nhận'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
