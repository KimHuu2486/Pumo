/** Purpose: Unify budget monitoring, allocation operations, savings goals and period plan configuration in one cohesive workspace. */
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { addCalendarDays, formatDate } from '../../app/domain/dates';
import { formatMoney, parseMoney } from '../../app/domain/money';
import { displayColor, nextPaletteColor } from '../../app/domain/palette';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import type { BudgetPlan, LedgerState } from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { ColorSwatchRow } from '../../components/ColorSwatchRow';
import {
  Actions,
  Card,
  InfoRows,
  PageHeader,
  Tabs,
} from '../../components/FeatureUI';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';

interface PlanningProps {
  ledger: LedgerState;
  dispatch: (command: FinanceCommand) => Promise<void>;
  section?: 'budgets' | 'goals' | 'history';
  initialPurposeId?: string;
  initialAction?: 'transfer';
  initialFromPurposeId?: string;
  initialAmount?: string;
  onQuickAllocate?: (purposeId?: string) => void;
}

type PlanningMode =
  | 'legacy-goal'
  | 'goal-create'
  | 'goal-edit'
  | 'goal-fund'
  | 'goal-withdraw'
  | 'goal-complete'
  | 'goal-cancel'
  | 'allocate'
  | 'transfer'
  | 'reclaim'
  | 'rebalance'
  | 'process-period'
  | 'plan'
  | null;

const MODE_LABELS: Record<Exclude<PlanningMode, null>, string> = {
  'legacy-goal': 'Cài mốc khoản để dành',
  'goal-create': 'Tạo mục tiêu mới',
  'goal-edit': 'Sửa thông tin mục tiêu',
  'goal-fund': 'Bổ sung tiền mục tiêu',
  'goal-withdraw': 'Thu hồi tiền mục tiêu',
  'goal-complete': 'Hoàn thành mục tiêu',
  'goal-cancel': 'Hủy mục tiêu',
  allocate: 'Phân bổ ngân sách',
  transfer: 'Điều chuyển ngân sách',
  reclaim: 'Thu hồi ngân sách',
  rebalance: 'Cấp lại ngân sách',
  'process-period': 'Xử lý đầu kỳ đến hạn',
  plan: 'Thiết lập kế hoạch kỳ',
};

/** Render the unified Planning workspace across Budgets, Goals and Allocation History.
 * @returns Rendered interface.
 */
export function PlanningWorkspace({
  ledger,
  dispatch,
  section = 'budgets',
  initialPurposeId,
  initialAction,
  initialFromPurposeId,
  initialAmount,
  onQuickAllocate,
}: PlanningProps): JSX.Element {
  const [mode, setMode] = useState<PlanningMode>(
    initialAction === 'transfer' ? 'transfer' : null,
  );
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState({
    name: '',
    amount: initialAction === 'transfer' && initialAmount ? initialAmount : '',
    target:
      initialAction === 'transfer' && initialPurposeId ? initialPurposeId : '',
    source:
      initialAction === 'transfer' && initialFromPurposeId
        ? initialFromPurposeId
        : '',
    date: addCalendarDays(ledger.period.end, 1),
    cadence: 'month',
    color: '#00583b',
    icon: 'target',
  });
  const [planItems, setPlanItems] = useState<BudgetPlan['items']>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [selectedPeriodId, setPeriodId] = useState(ledger.period.id);
  const periodId = ledger.periods.some(
    /** Checks whether this entry meets the condition.
     * @param period Budget period.
     * @returns Whether the entry matches.
     */
    (period) => period.id === selectedPeriodId,
  )
    ? selectedPeriodId
    : ledger.period.id;
  const viewedPeriod =
    ledger.periods.find(
      /** Matches the currently selected budget period.
       * @param period Budget period.
       * @returns Whether the period matches.
       */
      (period) => period.id === periodId,
    ) ?? ledger.period;
  const viewedPeriodStatus = viewedPeriod.closed
    ? { label: 'Kỳ đã đóng', tone: 'phase2-badge--closed' }
    : viewedPeriod.processed
      ? { label: 'Đã cấp đầu kỳ', tone: '' }
      : { label: 'Chờ xử lý đầu kỳ', tone: 'phase2-badge--today' };
  const [purposeId, setPurposeId] = useState(initialPurposeId ?? '');
  const focusedPurposeRef = useRef<HTMLElement | null>(null);
  const [operationId, setOperationId] = useState(
    /** Runs the callback for the current operation. @returns Result of the operation. */ () =>
      crypto.randomUUID(),
  );

  useEffect(
    /** Scrolls a deep-linked purpose budget row into view. @returns No value. */ () => {
      if (section === 'budgets' && initialPurposeId) {
        focusedPurposeRef.current?.scrollIntoView({
          block: 'center',
          behavior: preferredScrollBehavior(),
        });
      }
    },
    [section, initialPurposeId],
  );

  const summary = getLedgerSummary(ledger);
  const goals = ledger.goals;
  const activeGoalsCount = goals.filter(
    /** Filters entries for this view.
     * @param goal Savings goal.
     * @returns Whether to keep the entry.
     */
    (goal) => goal.status === 'active',
  ).length;

  /** Handles expense purpose for the current view.
   * @param purpose Purpose wallet.
   * @returns Whether the condition holds.
   */
  function expensePurpose(purpose: LedgerState['purposes'][number]): boolean {
    return purpose.active && purpose.kind === 'expense';
  }

  /** Handles active goal for the current view.
   * @param goal Savings goal.
   * @returns Whether the condition holds.
   */
  function activeGoal(goal: LedgerState['goals'][number]): boolean {
    return goal.status === 'active';
  }

  /** Handles next period start for the current view.
   * @returns Computed text.
   */
  function nextPeriodStart(): string {
    const date = new Date(`${ledger.period.end}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  }

  /** Handles editable plan for the current view.
   * @returns Result of the operation.
   */
  function editablePlan(): BudgetPlan['items'] {
    const active = [
      ...ledger.purposes.filter(expensePurpose).map(
        /** Transforms one element for the caller. @param purpose Purpose wallet. @param index Zero-based position in the input array. @returns Transformed element. */ (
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
      ...ledger.goals.filter(activeGoal).map(
        /** Transforms one element for the caller. @param goal Savings goal. @param index Zero-based position in the input array. @returns Transformed element. */ (
          goal,
          index,
        ) => ({
          targetId: goal.id,
          targetType: 'goal' as const,
          amount: goal.plannedAmount,
          priority: ledger.purposes.filter(expensePurpose).length + index,
          auto: goal.auto,
        }),
      ),
    ];
    const rows: BudgetPlan['items'] = [];
    for (const saved of [...(ledger.budgetPlan?.items ?? [])].sort(
      /** Compares entries for display order.
       * @param left First item to compare.
       * @param right Second item to compare.
       * @returns Comparison result.
       */
      (left, right) => left.priority - right.priority,
    )) {
      for (const target of active) {
        if (
          saved.targetType === target.targetType &&
          saved.targetId === target.targetId
        ) {
          rows.push({ ...saved });
        }
      }
    }
    for (const target of active) {
      const retained = rows.some(
        /** Checks whether this entry meets the condition.
         * @param row Current record in the list.
         * @returns Whether the entry matches.
         */
        (row) =>
          row.targetType === target.targetType &&
          row.targetId === target.targetId,
      );
      if (!retained) {
        rows.push(target);
      }
    }
    return rows.map(
      /** Transforms one element for the caller. @param row Current record in the list. @param priority Order used when allocating funds. @returns Transformed element. */ (
        row,
        priority,
      ) => ({ ...row, priority }),
    );
  }

  /** Opens mode.
   * @param next Value to apply after the update.
   * @param id ID of the record being accessed.
   * @returns No value.
   */
  function openMode(next: PlanningMode, id = ''): void {
    const goal = goals.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === id,
    );
    const defaultPurpose = ledger.purposes.find(expensePurpose)?.id ?? '';
    setMode(next);
    setSelected(id);
    setError('');
    setNotice('');
    setOperationId(crypto.randomUUID());
    setDraft({
      name: goal?.name ?? '',
      amount: next === 'goal-edit' ? String(goal?.target ?? '') : '',
      target:
        (next === 'allocate' || next === 'reclaim') && id ? id : defaultPurpose,
      source: next === 'transfer' && id ? id : defaultPurpose,
      date:
        ledger.budgetPlan &&
        (!apiMode || ledger.budgetPlan.effectiveFrom > ledger.period.end)
          ? ledger.budgetPlan.effectiveFrom
          : apiMode && !ledger.period.processed
            ? ledger.demoNow.slice(0, 10)
            : nextPeriodStart(),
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
            .filter(
              /** Keep active goals. @param item Savings goal. @returns Active flag. */ (
                item,
              ) => item.status === 'active',
            )
            .map(
              /** Read goal color. @param item Savings goal. @returns Color hex. */ (
                item,
              ) => item.color,
            ),
        ]),
      icon: goal?.icon ?? 'target',
    });
    setPlanItems(editablePlan());
  }

  /** Handles close for the current view.
   * @returns No value.
   */
  function close(): void {
    if (!pending) {
      setMode(null);
      setError('');
    }
  }

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
    setOperationId(crypto.randomUUID());
  }

  /** Handles edit plan for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function editPlan(event: ChangeEvent<HTMLInputElement>): void {
    const index = Number(event.target.dataset.index);
    const field = event.target.name;
    const value = event.target.value;
    const checked = event.target.checked;
    setPlanItems(
      planItems.map(
        /** Transforms one element for the caller. @param item Current item in the collection. @param position Position used by this operation. @returns Transformed element. */ (
          item,
          position,
        ) =>
          position === index
            ? {
                ...item,
                ...(field === 'auto'
                  ? { auto: checked }
                  : { amount: value ? Number(value) : 0 }),
              }
            : item,
      ),
    );
  }

  /** Handles move plan for the current view.
   * @param index Zero-based position in the input array.
   * @param step Step to apply.
   * @returns No value.
   */
  function movePlan(index: number, step: number): void {
    const to = index + step;
    if (to < 0 || to >= planItems.length) {
      return;
    }
    const next = [...planItems];
    const item = next[index];
    const swap = next[to];
    if (!item || !swap) {
      return;
    }
    next[index] = swap;
    next[to] = item;
    setPlanItems(
      next.map(
        /** Transforms one element for the caller. @param row Current record in the list. @param priority Order used when allocating funds. @returns Transformed element. */ (
          row,
          priority,
        ) => ({ ...row, priority }),
      ),
    );
  }

  /** Handles command for the current view.
   * @returns Result of type `FinanceCommand`.
   */
  function command(): FinanceCommand {
    const identity = { operationId };
    if (mode === 'process-period') {
      return { type: 'processDuePeriods', ...identity };
    }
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
    if (mode === 'rebalance') {
      return { type: 'rebalanceBudget', ...identity };
    }
    if (mode === 'goal-complete' || mode === 'goal-cancel') {
      return {
        type: mode === 'goal-complete' ? 'completeGoal' : 'cancelGoal',
        goalId: selected,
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
        goalId: selected,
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
        goalId: selected,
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

  let preview: ReturnType<typeof getLedgerSummary> | null = null;
  let previewError = '';
  if (mode) {
    if (apiMode && mode === 'process-period') {
      preview = summary;
    } else {
      try {
        preview = getLedgerSummary(applyFinance(ledger, command()));
      } catch (failure) {
        if (!apiMode) {
          previewError =
            failure instanceof Error ? failure.message : 'Kiểm tra lại dữ liệu';
        }
      }
    }
  }

  /** Handles save for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) {
      return;
    }
    setError('');
    try {
      const submitted = command();
      setPending(true);
      await dispatch(submitted);
      setMode(null);
      setNotice(
        mode === 'process-period'
          ? 'Đã kiểm tra kỳ đến hạn.'
          : 'Đã cập nhật kế hoạch tài chính.',
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Chưa thể lưu.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={`phase2-workspace phase2-workspace--${section}`}>
      <PageHeader
        title="Kế hoạch"
        actions={
          section === 'budgets' ? (
            <>
              <ActionPopover
                label="Thao tác ngân sách nâng cao"
                triggerClassName="secondary"
                triggerContent={
                  <>
                    <span>Thao tác kỳ</span>
                    <Icon name="down" />
                  </>
                }
              >
                {
                  /** Runs the callback for the current operation. @param closeMenu Callback that closes the active menu. @returns Rendered interface. */ (
                    closeMenu,
                  ) => (
                    <div className="popover-action-list">
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Handles activation of this control. @returns No value. */ () => {
                            closeMenu();
                            openMode('plan');
                          }
                        }
                      >
                        Thiết lập kế hoạch tự động
                      </button>
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Handles activation of this control. @returns No value. */ () => {
                            closeMenu();
                            openMode('transfer');
                          }
                        }
                      >
                        Điều chuyển giữa mục đích
                      </button>
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Handles activation of this control. @returns No value. */ () => {
                            closeMenu();
                            openMode('reclaim');
                          }
                        }
                      >
                        Thu hồi về chưa phân bổ
                      </button>
                      <hr className="popover-divider" />
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Handles activation of this control. @returns No value. */ () => {
                            closeMenu();
                            openMode('process-period');
                          }
                        }
                      >
                        Kiểm tra & xử lý kỳ đến hạn
                      </button>
                    </div>
                  )
                }
              </ActionPopover>
              <button
                type="button"
                className="primary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    onQuickAllocate ? onQuickAllocate() : openMode('allocate')
                }
              >
                + Phân bổ ngân sách
              </button>
            </>
          ) : section === 'goals' ? (
            <button
              type="button"
              className="primary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  openMode('goal-create')
              }
            >
              + Tạo mục tiêu
            </button>
          ) : undefined
        }
      />

      <Tabs
        label="Kế hoạch"
        items={[
          {
            label: 'Ngân sách',
            href: '#/budgets',
            active: section === 'budgets',
          },
          {
            label: 'Mục tiêu',
            href: '#/goals',
            active: section === 'goals',
            badge: activeGoalsCount,
          },
          {
            label: 'Lịch sử phân bổ',
            href: '#/budgets/history',
            active: section === 'history',
          },
        ]}
      />

      {notice && (
        <p role="status" className="success-notice">
          {notice}
        </p>
      )}

      {summary.shortfall > 0 && (
        <div role="alert" className="shortfall-banner">
          <div>
            <strong>Cần cân đối lại tiền đang dành</strong>
            <p>
              Đang thiếu {formatMoney(summary.shortfall)} để bảo đảm toàn bộ
              ngân sách chưa chi và quỹ mục tiêu.
              {apiMode
                ? ' Hãy thu hồi ngân sách dư hoặc rút từ mục tiêu để cân đối lại.'
                : ''}
            </p>
          </div>
          {apiMode ? (
            <button
              type="button"
              className="primary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  openMode('reclaim')
              }
            >
              Thu hồi về chưa phân bổ
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  openMode('rebalance')
              }
            >
              Xem phương án cấp lại
            </button>
          )}
        </div>
      )}

      {section === 'budgets' && (
        <>
          <section className="card kpi-strip-card">
            <div className="kpi-strip-item">
              <span className="caption">Tiền chưa phân bổ</span>
              <strong className="large-money">
                {formatMoney(summary.unallocated)}
              </strong>
            </div>
            <div className="kpi-strip-item">
              <span className="caption">Ngân sách còn lại kỳ này</span>
              <strong>{formatMoney(summary.budgetRemaining)}</strong>
            </div>
            <div className="kpi-strip-item">
              <span className="caption">Quỹ mục tiêu đang dành</span>
              <strong>{formatMoney(ledger.reservedGoalAmount)}</strong>
            </div>
          </section>

          <section className="card budget-list">
            <div className="budget-list-heading">
              <h2>Ngân sách theo mục đích</h2>
              <div className="budget-period-select">
                <span
                  className={`phase2-badge ${viewedPeriodStatus.tone}`.trim()}
                >
                  {viewedPeriodStatus.label}
                </span>
                <label htmlFor="budget-period-choice" className="sr-only">
                  Kỳ ngân sách
                </label>
                <select
                  id="budget-period-choice"
                  aria-label="Kỳ ngân sách"
                  value={periodId}
                  onChange={
                    /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                      event,
                    ) => setPeriodId(event.target.value)
                  }
                >
                  {ledger.periods.map(periodOption)}
                </select>
              </div>
            </div>

            {ledger.purposes
              .filter(
                /** Filters entries for this view.
                 * @param purpose Purpose wallet.
                 * @returns Whether to keep the entry.
                 */
                (purpose) =>
                  purpose.kind === 'expense' && purpose.status === 'active',
              )
              .map(
                /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                  purpose,
                ) => {
                  const budget = getLedgerBudget(ledger, purpose.id, periodId);
                  const statusLabel =
                    budget.status === 'normal'
                      ? 'Trong hạn mức'
                      : budget.status === 'near'
                        ? 'Gần hết'
                        : budget.status === 'exhausted'
                          ? 'Đã hết'
                          : budget.status === 'over'
                            ? 'Vượt hạn mức'
                            : 'Chưa cấp';
                  const isCurrentPeriod = periodId === ledger.period.id;

                  const isFocused = purpose.id === initialPurposeId;
                  return (
                    <article
                      ref={isFocused ? focusedPurposeRef : undefined}
                      className={`budget-row ${budget.status}${isFocused ? ' is-focused-target' : ''}`}
                      key={purpose.id}
                    >
                      <div className="budget-purpose-icon">
                        <Icon name={getWalletIconName(purpose)} />
                      </div>
                      <div className="budget-row-main">
                        <div className="budget-row-title">
                          <h3>{purpose.name}</h3>
                          {budget.status !== 'normal' && (
                            <span className={`status-badge ${budget.status}`}>
                              {statusLabel}
                            </span>
                          )}
                        </div>
                        <div className="budget-usage">
                          <span>
                            Đã dùng <strong>{formatMoney(budget.spent)}</strong>{' '}
                            / {formatMoney(budget.limit)}
                          </span>
                        </div>
                        <div className="progress">
                          <i
                            style={{
                              width: `${Math.min((budget.ratio ?? 0) * 100, 100)}%`,
                              background: displayColor(
                                purpose.color,
                                typeof document !== 'undefined' &&
                                  document.documentElement.dataset.theme ===
                                    'dark'
                                  ? 'dark'
                                  : 'light',
                              ),
                            }}
                          />
                        </div>
                      </div>
                      <div className="budget-row-end">
                        <strong className={budget.over ? 'negative' : ''}>
                          {budget.over
                            ? `Vượt ${formatMoney(budget.over)}`
                            : `Còn ${formatMoney(budget.remaining)}`}
                        </strong>
                        {isCurrentPeriod && purpose.active && (
                          <div className="budget-row-actions">
                            <button
                              type="button"
                              className="secondary compact-button"
                              onClick={
                                /** Handles activation of this control. @returns No value. */ () =>
                                  onQuickAllocate
                                    ? onQuickAllocate(purpose.id)
                                    : openMode('allocate', purpose.id)
                              }
                            >
                              + Phân bổ
                            </button>
                            <ActionPopover
                              label={`Tùy chọn ngân sách ${purpose.name}`}
                            >
                              {
                                /** Runs the callback for the current operation. @param closeMenu Callback that closes the active menu. @returns Rendered interface. */ (
                                  closeMenu,
                                ) => (
                                  <div className="popover-action-list">
                                    <button
                                      type="button"
                                      className="popover-action-item"
                                      onClick={
                                        /** Handles activation of this control. @returns No value. */ () => {
                                          closeMenu();
                                          openMode('transfer', purpose.id);
                                        }
                                      }
                                    >
                                      Điều chuyển sang mục đích khác
                                    </button>
                                    <button
                                      type="button"
                                      className="popover-action-item"
                                      onClick={
                                        /** Handles activation of this control. @returns No value. */ () => {
                                          closeMenu();
                                          openMode('reclaim', purpose.id);
                                        }
                                      }
                                    >
                                      Thu hồi về chưa phân bổ
                                    </button>
                                  </div>
                                )
                              }
                            </ActionPopover>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                },
              )}
          </section>
        </>
      )}

      {section === 'goals' && (
        <>
          {ledger.legacyReservedGoalAmount > 0 && (
            <Card className="legacy-goal">
              <div>
                <h2>Khoản để dành chưa đặt mốc</h2>
                <p className="caption">
                  Chuyển khoản tích lũy cũ thành mục tiêu cụ thể để theo dõi
                  tiến độ
                </p>
                <p className="large-money">
                  {formatMoney(ledger.legacyReservedGoalAmount)}
                </p>
              </div>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openMode('legacy-goal')
                }
              >
                Cài mốc mục tiêu
              </button>
            </Card>
          )}
          <div className="phase2-grid">{goals.map(goalCard)}</div>
          {goals.length === 0 && (
            <div className="phase2-empty">
              <p>Chưa có mục tiêu tiết kiệm nào.</p>
              <button
                type="button"
                className="primary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openMode('goal-create')
                }
              >
                + Tạo mục tiêu đầu tiên
              </button>
            </div>
          )}
        </>
      )}

      {section === 'history' && (
        <>
          <div className="card filter-bar-card">
            <Field label="Kỳ ngân sách" id="allocation-period">
              <select
                id="allocation-period"
                value={periodId}
                onChange={
                  /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                    event,
                  ) => setPeriodId(event.target.value)
                }
              >
                {ledger.periods.map(periodOption)}
              </select>
            </Field>
            <Field label="Mục đích hoặc mục tiêu" id="allocation-purpose">
              <select
                id="allocation-purpose"
                value={purposeId}
                onChange={
                  /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                    event,
                  ) => setPurposeId(event.target.value)
                }
              >
                <option value="">Tất cả hạng mục</option>
                {ledger.purposes.filter(expensePurpose).map(purposeOption)}
                {goals.map(goalOption)}
              </select>
            </Field>
          </div>
          <div className="phase2-list">
            {ledger.allocations.filter(historyMatch).map(historyRow)}
          </div>
          {!ledger.allocations.some(historyMatch) && (
            <div className="phase2-empty">
              Chưa có bản ghi phân bổ nào khớp bộ lọc này.
            </div>
          )}
        </>
      )}

      {mode && (
        <Modal title={MODE_LABELS[mode]} onClose={close} wide={mode === 'plan'}>
          <form className="phase2-form" onSubmit={save}>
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
                  onChange={change}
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
                  Kỳ hiện tại: {formatDate(ledger.period.start)} –{' '}
                  {formatDate(ledger.period.end)}. Thay đổi áp dụng từ kỳ tiếp
                  theo theo thứ tự ưu tiên bên dưới.
                </p>
                <div className="phase2-list">{planItems.map(planRow)}</div>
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
                      onChange={change}
                    >
                      {ledger.purposes
                        .filter(expensePurpose)
                        .map(purposeOption)}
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
                      onChange={change}
                    >
                      {ledger.purposes
                        .filter(expensePurpose)
                        .map(purposeOption)}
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
                      onChange={change}
                      placeholder="0"
                    />
                    <span>₫</span>
                  </div>
                </Field>
                {(mode === 'goal-create' || mode === 'goal-edit') && (
                  <div className="phase2-fields">
                    <Field label="Màu nhận diện" id="goal-color">
                      <div className="color-picker-row">
                        <input
                          type="color"
                          id="goal-color"
                          name="color"
                          value={draft.color}
                          onChange={change}
                        />
                        <ColorSwatchRow
                          value={draft.color}
                          onSelect={
                            /** Update draft goal color from palette swatch. @param hex Selected light hex. @returns Nothing. */ (
                              hex,
                            ) =>
                              setDraft(
                                /** Merge selected color into draft. @param prev Previous draft. @returns Updated draft. */ (
                                  prev,
                                ) => ({ ...prev, color: hex }),
                              )
                          }
                        />
                      </div>
                    </Field>
                    <Field label="Biểu tượng" id="goal-icon">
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
                    </Field>
                  </div>
                )}
              </>
            ) : (
              <p className="muted">
                Kiểm tra ảnh hưởng dự kiến trước khi xác nhận. Thao tác này chỉ
                điều chỉnh phân bổ, không làm thay đổi số dư ví nguồn.
              </p>
            )}

            {preview && (
              <div className="allocation-preview">
                {mode === 'process-period' && periodPreview()}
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
                Máy chủ sẽ kiểm tra điều kiện và cập nhật số liệu chính thức khi
                bạn xác nhận.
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
                onClick={close}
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
      )}
    </section>
  );

  /** Handles goal card for the current view.
   * @param goal Savings goal.
   * @returns Rendered interface.
   */
  function goalCard(goal: LedgerState['goals'][number]): JSX.Element {
    const missing = Math.max(goal.target - goal.held - goal.used, 0);
    const pct = goal.target
      ? Math.min(100, Math.round(((goal.held + goal.used) / goal.target) * 100))
      : 0;

    return (
      <article className="phase2-card goal-card" key={goal.id}>
        <div className="goal-card-heading">
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color: goal.color }}>
              <Icon name={getWalletIconName(goal)} />
            </span>
            <div>
              <h2>{goal.name}</h2>
              <span
                className={`phase2-badge ${goal.status === 'active' ? '' : 'phase2-badge--closed'}`}
              >
                {goal.status === 'active'
                  ? `Đang tích lũy · ${pct}%`
                  : goal.status === 'completed'
                    ? 'Đã hoàn thành'
                    : 'Đã hủy'}
              </span>
            </div>
          </div>
          {goal.status === 'active' && (
            <ActionPopover label={`Tùy chọn mục tiêu ${goal.name}`}>
              {
                /** Runs the callback for the current operation. @param closeMenu Callback that closes the active menu. @returns Rendered interface. */ (
                  closeMenu,
                ) => (
                  <div className="popover-action-list">
                    <button
                      type="button"
                      className="popover-action-item"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () => {
                          closeMenu();
                          openMode('goal-edit', goal.id);
                        }
                      }
                    >
                      Sửa tên / mốc mục tiêu
                    </button>
                    <button
                      type="button"
                      className="popover-action-item"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () => {
                          closeMenu();
                          openMode('goal-withdraw', goal.id);
                        }
                      }
                    >
                      Thu hồi tiền về chưa phân bổ
                    </button>
                    <button
                      type="button"
                      className="popover-action-item"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () => {
                          closeMenu();
                          openMode('goal-complete', goal.id);
                        }
                      }
                    >
                      Đánh dấu hoàn thành
                    </button>
                    <hr className="popover-divider" />
                    <button
                      type="button"
                      className="popover-action-item popover-action-danger"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () => {
                          closeMenu();
                          openMode('goal-cancel', goal.id);
                        }
                      }
                    >
                      Hủy mục tiêu
                    </button>
                  </div>
                )
              }
            </ActionPopover>
          )}
        </div>

        <div
          className="progress"
          role="progressbar"
          aria-label={`Tiến độ ${goal.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <i
            style={{
              width: `${pct}%`,
              background: displayColor(
                goal.color,
                typeof document !== 'undefined' &&
                  document.documentElement.dataset.theme === 'dark'
                  ? 'dark'
                  : 'light',
              ),
            }}
          />
        </div>

        <InfoRows
          items={[
            { label: 'Mốc mục tiêu', value: formatMoney(goal.target) },
            { label: 'Đang dành', value: formatMoney(goal.held) },
            { label: 'Đã chi', value: formatMoney(goal.used) },
            { label: 'Còn thiếu', value: formatMoney(missing) },
          ]}
        />

        {goal.status === 'active' && (
          <Actions className="goal-actions-primary">
            <button
              type="button"
              className="primary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  openMode('goal-fund', goal.id)
              }
            >
              + Bổ sung tiền
            </button>
            <a
              className="secondary"
              href={`#/wallets/manage?action=expense&goalId=${goal.id}`}
            >
              Chi từ mục tiêu
            </a>
          </Actions>
        )}
      </article>
    );
  }

  /** Handles period option for the current view.
   * @param period Budget period.
   * @returns Rendered interface.
   */
  function periodOption(period: LedgerState['period']): JSX.Element {
    return (
      <option key={period.id} value={period.id}>
        {formatDate(period.start)} – {formatDate(period.end)}
      </option>
    );
  }

  /** Handles goal option for the current view.
   * @param goal Savings goal.
   * @returns Rendered interface.
   */
  function goalOption(goal: LedgerState['goals'][number]): JSX.Element {
    return (
      <option key={goal.id} value={goal.id}>
        Mục tiêu · {goal.name}
      </option>
    );
  }

  /** Handles purpose option for the current view.
   * @param purpose Purpose wallet.
   * @returns Rendered interface.
   */
  function purposeOption(
    purpose: LedgerState['purposes'][number],
  ): JSX.Element {
    return (
      <option key={purpose.id} value={purpose.id}>
        {purpose.name}
      </option>
    );
  }

  /** Handles period preview for the current view.
   * @returns Rendered interface.
   */
  function periodPreview(): JSX.Element {
    if (apiMode) {
      return (
        <p>
          Pumo sẽ kiểm tra kỳ đến hạn và cấp theo kế hoạch đã lưu. Xem số thực
          cấp trong lịch sử phân bổ.
        </p>
      );
    }
    const candidate = applyFinance(ledger, command());
    return (
      <div>
        <p>
          Kỳ sau xử lý: {formatDate(candidate.period.start)} –{' '}
          {formatDate(candidate.period.end)}
        </p>
        {candidate.allocations.slice(ledger.allocations.length).map(
          /** Transforms one element for the caller. @param row Current record in the list. @returns Transformed element. */ (
            row,
          ) => {
            let name = row.purposeId || row.goalId;
            for (const purpose of ledger.purposes) {
              if (purpose.id === row.purposeId) {
                name = purpose.name;
              }
            }
            for (const goal of goals) {
              if (goal.id === row.goalId) {
                name = goal.name;
              }
            }
            return (
              <p key={row.id}>
                {name}: dự kiến {formatMoney(row.planned ?? row.amount)} · thực
                cấp {formatMoney(row.actual ?? row.amount)} · còn thiếu{' '}
                {formatMoney(row.missing ?? 0)}
              </p>
            );
          },
        )}
      </div>
    );
  }

  /** Handles history match for the current view.
   * @param row Current record in the list.
   * @returns Whether the condition holds.
   */
  function historyMatch(row: LedgerState['allocations'][number]): boolean {
    return (
      row.periodId === periodId &&
      (!purposeId || row.purposeId === purposeId || row.goalId === purposeId)
    );
  }

  /** Handles history row for the current view.
   * @param row Current record in the list.
   * @returns Rendered interface.
   */
  function historyRow(row: LedgerState['allocations'][number]): JSX.Element {
    let name = 'Ví đã xóa';
    for (const purpose of ledger.purposes) {
      if (purpose.id === row.purposeId) {
        name = purpose.status === 'deleted' ? 'Ví đã xóa' : purpose.name;
      }
    }
    for (const goal of ledger.goals) {
      if (goal.id === row.goalId) {
        name = goal.name;
      }
    }
    const period = ledger.periods.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === row.periodId,
    );
    const kindLabel =
      {
        initial: 'Đầu kỳ',
        supplement: 'Bổ sung',
        auto: 'Cấp tự động',
        transfer: 'Điều chuyển',
        reclaim: 'Thu hồi',
        rebalance: 'Cấp lại',
      }[row.kind] ?? row.kind;

    return (
      <details className="card phase2-card history-disclosure" key={row.id}>
        <summary>
          <span className="history-summary-title">
            <strong>{name}</strong>
            <span className="phase2-badge">{kindLabel}</span>
          </span>
          <strong className="history-summary-amount">
            {formatMoney(row.amount)}
          </strong>
        </summary>
        <div className="history-disclosure-body">
          <p>
            Kỳ áp dụng:{' '}
            {period
              ? `${formatDate(period.start)} – ${formatDate(period.end)}`
              : 'Kỳ trước'}
          </p>
          {row.planned !== undefined && (
            <p>
              Dự kiến: {formatMoney(row.planned)} · Thực cấp:{' '}
              {formatMoney(row.actual ?? 0)} · Còn thiếu:{' '}
              {formatMoney(row.missing ?? 0)}
            </p>
          )}
          <p className="caption">
            Thời điểm ghi nhận:{' '}
            {new Date(row.createdAt).toLocaleString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh',
            })}
          </p>
        </div>
      </details>
    );
  }

  /** Handles plan row for the current view.
   * @param row Current record in the list.
   * @param index Zero-based position in the input array.
   * @returns Rendered interface.
   */
  function planRow(
    row: BudgetPlan['items'][number],
    index: number,
  ): JSX.Element {
    let name = row.targetId;
    for (const purpose of ledger.purposes) {
      if (purpose.id === row.targetId) {
        name = purpose.name;
      }
    }
    for (const goal of ledger.goals) {
      if (goal.id === row.targetId) {
        name = goal.name;
      }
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
                /** Handles activation of this control. @returns No value. */ () =>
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
                /** Handles activation of this control. @returns No value. */ () =>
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
  }
}
