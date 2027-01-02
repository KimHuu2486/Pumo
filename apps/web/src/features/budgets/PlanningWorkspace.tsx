/** Purpose: Unify budget monitoring, allocation operations, savings goals and period plan configuration in one cohesive workspace. */
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { apiMode } from '../../app/data/api-client';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerSummary,
  isVisibleGoal,
} from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import {
  buildTargetLookup,
  isActiveGoal,
  type PlanningMode,
  type PlanningTransferPrefill,
} from './planning-helpers';
import { PlanningActionModal } from './PlanningActionModal';
import { PlanningBudgetsTab } from './PlanningBudgetsTab';
import { PlanningGoalsTab } from './PlanningGoalsTab';
import { PlanningHistoryTab } from './PlanningHistoryTab';
import { useViewedPeriodLedger } from './useViewedPeriodLedger';

interface PlanningProps {
  ledger: LedgerState;
  dispatch: (command: FinanceCommand) => Promise<void>;
  section?: 'budgets' | 'goals' | 'history';
  initialPurposeId?: string;
  initialAction?: 'transfer';
  initialFromPurposeId?: string;
  initialAmount?: string;
  onTransferHandoffClose?: () => void;
  onQuickAllocate?: (purposeId?: string) => void;
  onSpendFromGoal?: (goalId: string) => void;
}

interface ActiveModal {
  seq: number;
  mode: Exclude<PlanningMode, null>;
  selectedId: string;
  transferPrefill?: PlanningTransferPrefill;
}

/** Render the unified Planning workspace across Budgets, Goals and Allocation History.
 * @param props Ledger, dispatch and initial planning navigation.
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
  onSpendFromGoal,
  onTransferHandoffClose,
}: PlanningProps): JSX.Element {
  const activeTheme = useActiveTheme();
  const [modal, setModal] = useState<ActiveModal | null>(
    /** Seed initial transfer modal when navigated with deep-link action. @returns Initial modal state. */ () =>
      initialAction === 'transfer'
        ? {
            seq: 1,
            mode: 'transfer',
            selectedId: '',
            transferPrefill: {
              amount: initialAmount ?? '',
              target: initialPurposeId ?? '',
              source: initialFromPurposeId ?? '',
            },
          }
        : null,
  );
  const [notice, setNotice] = useState('');
  const [modalPending, setModalPending] = useState(false);
  const [selectedPeriodId, setPeriodId] = useState(ledger.period.id);
  const [purposeId, setPurposeId] = useState(initialPurposeId ?? '');
  const focusedPurposeRef = useRef<HTMLElement | null>(null);

  const transferSeed =
    initialAction === 'transfer'
      ? `${initialFromPurposeId ?? ''}|${initialPurposeId ?? ''}|${initialAmount ?? ''}`
      : '';
  const [prevSection, setPrevSection] = useState(section);
  const [prevInitialPurposeId, setPrevInitialPurposeId] =
    useState(initialPurposeId);
  const [prevTransferSeed, setPrevTransferSeed] = useState(transferSeed);

  if (prevSection !== section) {
    setPrevSection(section);
    setNotice('');
    if (!modalPending && !transferSeed) {
      setModal(null);
    }
  }
  if (prevInitialPurposeId !== initialPurposeId) {
    setPrevInitialPurposeId(initialPurposeId);
    setPurposeId(initialPurposeId ?? '');
  }
  if (prevTransferSeed !== transferSeed) {
    setPrevTransferSeed(transferSeed);
    if (transferSeed) {
      setPeriodId(ledger.period.id);
      setNotice('');
      setModal(
        /** Open transfer modal with deep-linked prefill values. @param prev Previous modal state. @returns Next modal state. */ (
          prev,
        ) => ({
          seq: (prev?.seq ?? 0) + 1,
          mode: 'transfer',
          selectedId: '',
          transferPrefill: {
            amount: initialAmount ?? '',
            target: initialPurposeId ?? '',
            source: initialFromPurposeId ?? '',
          },
        }),
      );
    }
  }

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

  const viewedPeriod =
    ledger.periods.find(
      /** Match selected budget period. @param period Budget period. @returns Match flag. */ (
        period,
      ) => period.id === selectedPeriodId,
    ) ?? ledger.period;
  const periodId = viewedPeriod.id;
  const plan =
    ledger.budgetPlan && ledger.budgetPlan.effectiveFrom <= viewedPeriod.start
      ? ledger.budgetPlan
      : ledger.currentBudgetPlan;
  const hasAutomaticAllocation =
    plan &&
    plan.effectiveFrom <= viewedPeriod.start &&
    plan.items.some(
      /** Match eligible automatic targets in the selected period. @param item Plan rule. @returns Whether it can receive an allocation. */ (
        item,
      ) => {
        if (!item.auto || item.amount <= 0) return false;
        return item.targetType === 'purpose'
          ? ledger.purposes.some(
              /** Check the wallet is still active. @param wallet Purpose wallet. @returns Match flag. */ (
                wallet,
              ) =>
                wallet.id === item.targetId &&
                wallet.active &&
                wallet.status === 'active',
            )
          : ledger.goals.some(
              /** Check the goal still needs funding. @param goal Savings goal. @returns Match flag. */ (
                goal,
              ) =>
                goal.id === item.targetId &&
                isActiveGoal(goal) &&
                goal.target > goal.held + goal.used,
            );
      },
    );
  const readOnlyBudget =
    section === 'budgets' &&
    (periodId !== ledger.period.id || viewedPeriod.closed);
  const hasOpeningGrant = ledger.allocations.some(
    /** Check actual grants for this period. @param row Allocation entry. @returns Whether funding was granted. */
    (row) =>
      row.periodId === periodId &&
      (row.kind === 'initial' || row.kind === 'auto') &&
      row.amount > 0,
  );
  const viewedPeriodStatus = viewedPeriod.closed
    ? { label: 'Kỳ đã đóng', tone: 'phase2-badge--closed' }
    : viewedPeriod.processed === true
      ? hasOpeningGrant
        ? { label: 'Đã cấp đầu kỳ', tone: '' }
        : null
      : hasAutomaticAllocation
        ? { label: 'Chờ xử lý đầu kỳ', tone: 'phase2-badge--today' }
        : null;
  const viewedLedger = useViewedPeriodLedger(
    ledger,
    viewedPeriod,
    section === 'budgets',
  );

  const summary = getLedgerSummary(ledger);
  const targetLookup = buildTargetLookup(ledger);
  const activeGoalsCount = ledger.goals.filter(isActiveGoal).length;

  /** Open one planning action modal and clear stale notices. @param next Target modal mode. @param id Optional goal or purpose id. @returns No value. */
  function openMode(next: PlanningMode, id = ''): void {
    setNotice('');
    if (!next) {
      setModal(null);
      return;
    }
    setModal(
      /** Mount a fresh modal instance for the requested mode. @param prev Previous modal state. @returns Next modal state. */ (
        prev,
      ) => ({ seq: (prev?.seq ?? 0) + 1, mode: next, selectedId: id }),
    );
  }

  /** Close the open modal unless a save request is currently pending. @returns No value. */
  function closeModal(): void {
    if (!modalPending) {
      setModal(null);
      if (modal?.transferPrefill) onTransferHandoffClose?.();
    }
  }

  /** Close the modal and announce the completed planning action. @param message Success notice text. @returns No value. */
  function handleModalSuccess(message: string): void {
    setModal(null);
    if (modal?.transferPrefill) onTransferHandoffClose?.();
    setNotice(message);
  }

  return (
    <section className={`phase2-workspace phase2-workspace--${section}`}>
      <PageHeader
        title="Kế hoạch"
        inlineActionsFrom={1120}
        actions={
          readOnlyBudget ? (
            periodId !== ledger.period.id && (
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Return to the editable period. @returns Nothing. */ () =>
                    setPeriodId(ledger.period.id)
                }
              >
                Về kỳ hiện tại
              </button>
            )
          ) : section === 'budgets' ? (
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
                  /** Render period-level planning actions. @param closeMenu Popover closer. @returns Popover action list. */ (
                    closeMenu,
                  ) => (
                    <div className="popover-action-list">
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Open automatic budget plan dialog. @returns No value. */ () => {
                            closeMenu();
                            openMode('plan');
                          }
                        }
                      >
                        <Icon name="repeat" /> Kế hoạch tự động
                      </button>
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Open allocation transfer dialog. @returns No value. */ () => {
                            closeMenu();
                            openMode('transfer');
                          }
                        }
                      >
                        <Icon name="swap" /> Chuyển ngân sách
                      </button>
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Open budget reclaim dialog. @returns No value. */ () => {
                            closeMenu();
                            openMode('reclaim');
                          }
                        }
                      >
                        <Icon name="undo" /> Thu hồi ngân sách
                      </button>
                      <hr className="popover-divider" />
                      <button
                        type="button"
                        className="popover-action-item"
                        onClick={
                          /** Open due-period processing dialog. @returns No value. */ () => {
                            closeMenu();
                            openMode('process-period');
                          }
                        }
                      >
                        <Icon name="calendar" /> Xử lý kỳ đến hạn
                      </button>
                    </div>
                  )
                }
              </ActionPopover>
              <button
                type="button"
                className="primary"
                onClick={
                  /** Open quick allocation flow. @returns No value. */ () =>
                    onQuickAllocate ? onQuickAllocate() : openMode('allocate')
                }
              >
                + Phân bổ ngân sách
              </button>
            </>
          ) : section === 'goals' && ledger.goals.some(isVisibleGoal) ? (
            <button
              type="button"
              className="primary"
              onClick={
                /** Open goal creation modal. @returns No value. */ () =>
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

      {!readOnlyBudget && summary.shortfall > 0 && (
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
          <button
            type="button"
            className="primary"
            onClick={
              /** Open shortfall remediation dialog. @returns No value. */ () =>
                openMode(apiMode ? 'reclaim' : 'rebalance')
            }
          >
            {apiMode ? 'Thu hồi về chưa phân bổ' : 'Xem phương án cấp lại'}
          </button>
        </div>
      )}

      {section === 'budgets' && (
        <PlanningBudgetsTab
          ledger={viewedLedger}
          summary={summary}
          periodId={periodId}
          viewedPeriod={viewedPeriod}
          viewedPeriodStatus={viewedPeriodStatus}
          activeTheme={activeTheme}
          initialPurposeId={initialPurposeId}
          focusedPurposeRef={focusedPurposeRef}
          onSelectPeriod={
            /** Clear current notices and actions before switching periods. @param id Period ID. @returns Nothing. */ (
              id,
            ) => {
              setNotice('');
              setModal(null);
              setPeriodId(id);
            }
          }
          onOpenMode={openMode}
          onQuickAllocate={onQuickAllocate}
        />
      )}

      {section === 'goals' && (
        <PlanningGoalsTab
          ledger={ledger}
          activeTheme={activeTheme}
          onOpenMode={openMode}
          onSpendFromGoal={onSpendFromGoal}
        />
      )}

      {section === 'history' && (
        <PlanningHistoryTab
          activeTheme={activeTheme}
          ledger={ledger}
          periodId={periodId}
          purposeId={purposeId}
          targetLookup={targetLookup}
          onSelectPeriod={setPeriodId}
          onSelectPurpose={setPurposeId}
        />
      )}

      {modal && !readOnlyBudget && (
        <PlanningActionModal
          key={modal.seq}
          mode={modal.mode}
          selectedId={modal.selectedId}
          transferPrefill={modal.transferPrefill}
          ledger={ledger}
          summary={summary}
          targetLookup={targetLookup}
          dispatch={dispatch}
          onPendingChange={setModalPending}
          onClose={closeModal}
          onSuccess={handleModalSuccess}
        />
      )}
    </section>
  );
}
