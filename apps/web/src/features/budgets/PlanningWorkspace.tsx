/** Purpose: Unify budget monitoring, allocation operations, savings goals and period plan configuration in one cohesive workspace. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { addCalendarDays } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { getLedgerSummary } from '../../app/domain/phase2-selectors';
import type { BudgetPlan, LedgerState } from '../../app/models/index';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { AllocationHistoryTab } from './AllocationHistoryTab';
import { BudgetsTab } from './BudgetsTab';
import { GoalsTab } from './GoalsTab';
import {
  buildEditablePlan,
  buildPlanningCommand,
  getNextPeriodStart,
  isActiveGoal,
  isExpensePurpose,
  previewPlanningCommand,
  type PlanningDraft,
  type PlanningMode,
  type PlanningPreviewResult,
} from './planning-preview';
import { PlanningModalForm } from './PlanningModalForm';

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
  const [draft, setDraft] = useState<PlanningDraft>({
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
  const [purposeId, setPurposeId] = useState(initialPurposeId ?? '');
  const focusedPurposeRef = useRef<HTMLElement | null>(null);
  const [operationId, setOperationId] = useState(
    /** Seeds an initial operation UUID for idempotent submissions. @returns UUID string. */ () =>
      crypto.randomUUID(),
  );

  const periodId = ledger.periods.some(
    /** Checks whether the selected period exists in the ledger. @param period Budget period. @returns Match flag. */ (
      period,
    ) => period.id === selectedPeriodId,
  )
    ? selectedPeriodId
    : ledger.period.id;

  const viewedPeriod =
    ledger.periods.find(
      /** Matches the currently selected budget period. @param period Budget period. @returns Match flag. */ (
        period,
      ) => period.id === periodId,
    ) ?? ledger.period;

  const viewedPeriodStatus = viewedPeriod.closed
    ? { label: 'Kỳ đã đóng', tone: 'phase2-badge--closed' }
    : viewedPeriod.processed
      ? { label: 'Đã cấp đầu kỳ', tone: '' }
      : { label: 'Chờ xử lý đầu kỳ', tone: 'phase2-badge--today' };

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

  const summary = useMemo(
    /** Derives ledger summary metrics once per ledger snapshot. @returns Ledger summary. */ () =>
      getLedgerSummary(ledger),
    [ledger],
  );
  const activeGoalsCount = ledger.goals.filter(isActiveGoal).length;

  /** Opens a planning modal pre-populated with relevant entity defaults.
   * @param next Modal mode to open.
   * @param id Optional target goal or purpose ID.
   * @returns No value.
   */
  function openMode(next: PlanningMode, id = ''): void {
    const goal = ledger.goals.find(
      /** Matches target savings goal. @param item Savings goal. @returns Match flag. */ (
        item,
      ) => item.id === id,
    );
    const defaultPurpose = ledger.purposes.find(isExpensePurpose)?.id ?? '';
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
            : getNextPeriodStart(ledger.period.end),
      cadence: ledger.budgetPlan?.cadence ?? 'month',
      color: goal?.color ?? '#00583b',
      icon: goal?.icon ?? 'target',
    });
    setPlanItems(buildEditablePlan(ledger));
  }

  /** Closes the active planning modal when idle.
   * @returns No value.
   */
  function close(): void {
    if (!pending) {
      setMode(null);
      setError('');
    }
  }

  /** Updates modal draft input values and refreshes the idempotency token.
   * @param event Input or select change event.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    const fieldName = event.target.name;
    const fieldValue = event.target.value;
    setDraft(
      /** Updates one draft field cleanly. @param prev Previous draft. @returns Updated draft. */ (
        prev,
      ) => ({ ...prev, [fieldName]: fieldValue }),
    );
    setError('');
    setOperationId(crypto.randomUUID());
  }

  /** Edits amount or auto-allocation toggle on one budget plan row.
   * @param event Input change event from a plan row.
   * @returns No value.
   */
  function editPlan(event: ChangeEvent<HTMLInputElement>): void {
    const index = Number(event.target.dataset.index);
    const field = event.target.name;
    const value = event.target.value;
    const checked = event.target.checked;
    setPlanItems(
      /** Updates the targeted row inside the plan list. @param current Existing plan rows. @returns Updated plan rows. */ (
        current,
      ) =>
        current.map(
          /** Patches matching index row. @param item Plan item. @param position Row index. @returns Updated row. */ (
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

  /** Reorders a budget plan item up or down by one priority slot.
   * @param index Current item index.
   * @param step Priority delta (`-1` or `1`).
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
        /** Re-assigns zero-based priority indices. @param row Plan row. @param priority New priority index. @returns Re-indexed row. */ (
          row,
          priority,
        ) => ({ ...row, priority }),
      ),
    );
  }

  const previewResult: PlanningPreviewResult = useMemo(
    /** Computes O(1) preview impact without cloning or Zod-validating the ledger. @returns Preview summary, period preview and optional error. */ () => {
      if (!mode) {
        return { summary: null, periodPreview: null, error: '' };
      }
      try {
        const command = buildPlanningCommand(
          mode,
          selected,
          draft,
          planItems,
          operationId,
        );
        return previewPlanningCommand(ledger, summary, command);
      } catch (failure) {
        return {
          summary: null,
          periodPreview: null,
          error: apiMode
            ? ''
            : failure instanceof Error
              ? failure.message
              : 'Kiểm tra lại dữ liệu',
        };
      }
    },
    [mode, selected, draft, planItems, operationId, ledger, summary],
  );

  /** Dispatches the active modal planning command.
   * @param event Form submission event.
   * @returns Promise settling after dispatch finishes.
   */
  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || !mode) {
      return;
    }
    setError('');
    try {
      const submitted = buildPlanningCommand(
        mode,
        selected,
        draft,
        planItems,
        operationId,
      );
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
                  /** Renders advanced period-level budget actions. @param closeMenu Popover close callback. @returns Menu list. */ (
                    closeMenu,
                  ) => (
                    <div className="popover-action-list">
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Opens automatic budget plan editor. @returns No value. */ () => {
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
                          /** Opens budget transfer modal. @returns No value. */ () => {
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
                          /** Opens budget reclaim modal. @returns No value. */ () => {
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
                          /** Opens due period processor modal. @returns No value. */ () => {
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
                  /** Opens quick allocation modal. @returns No value. */ () =>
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
                /** Opens goal creation modal. @returns No value. */ () =>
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
                /** Opens budget reclaim modal to resolve shortfall. @returns No value. */ () =>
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
                /** Opens automatic rebalance modal in sandbox mode. @returns No value. */ () =>
                  openMode('rebalance')
              }
            >
              Xem phương án cấp lại
            </button>
          )}
        </div>
      )}

      {section === 'budgets' && (
        <BudgetsTab
          ledger={ledger}
          summary={summary}
          periodId={periodId}
          viewedPeriodStatus={viewedPeriodStatus}
          initialPurposeId={initialPurposeId}
          focusedPurposeRef={focusedPurposeRef}
          onPeriodChange={setPeriodId}
          onQuickAllocate={onQuickAllocate}
          onOpenMode={openMode}
        />
      )}

      {section === 'goals' && (
        <GoalsTab ledger={ledger} onOpenMode={openMode} />
      )}

      {section === 'history' && (
        <AllocationHistoryTab
          ledger={ledger}
          periodId={periodId}
          purposeId={purposeId}
          onPeriodChange={setPeriodId}
          onPurposeChange={setPurposeId}
        />
      )}

      {mode && (
        <PlanningModalForm
          ledger={ledger}
          summary={summary}
          mode={mode}
          draft={draft}
          planItems={planItems}
          preview={previewResult.summary}
          periodPreview={previewResult.periodPreview}
          previewError={previewResult.error}
          error={error}
          pending={pending}
          onChange={change}
          onEditPlan={editPlan}
          onMovePlan={movePlan}
          onSubmit={save}
          onClose={close}
        />
      )}
    </section>
  );
}
