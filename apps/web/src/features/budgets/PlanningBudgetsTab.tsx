/** Purpose: Render the Budgets tab hero summary, paced purpose budget list and active goal progress rings. */
import { MetaDivider } from '../../components/MetaDivider';
import { useState, type CSSProperties, type JSX, type RefObject } from 'react';
import { budgetChip, getPaceRatio } from '../../app/domain/budget-pace';
import {
  formatBudgetPeriod,
  getScenarioDate,
  parseCalendarDate,
} from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import {
  getLedgerBudget,
  type getLedgerSummary,
} from '../../app/domain/phase2-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { LedgerState } from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { BudgetBar } from '../../components/BudgetBar';
import { Icon } from '../../components/Button';
import { BalanceSummary } from '../../components/BalanceSummary';
import { ProgressRing } from '../../components/ProgressRing';
import type { ActiveTheme } from '../../hooks/useActiveTheme';
import { isActiveGoal, type PlanningMode } from './planning-helpers';

interface PlanningBudgetsTabProps {
  ledger: LedgerState;
  summary: ReturnType<typeof getLedgerSummary>;
  periodId: string;
  viewedPeriod: LedgerState['period'];
  viewedPeriodStatus: { label: string; tone: string } | null;
  activeTheme: ActiveTheme;
  initialPurposeId?: string;
  focusedPurposeRef: RefObject<HTMLElement | null>;
  onSelectPeriod: (periodId: string) => void;
  onOpenMode: (mode: PlanningMode, id?: string) => void;
  onQuickAllocate?: (purposeId?: string) => void;
}

/** Render the Budgets tab with period hero metrics, paced budget rows and goal progress rings. @param props Ledger state, selected period, theme and action callbacks. @returns Budgets tab markup. */
export function PlanningBudgetsTab({
  ledger,
  summary,
  periodId,
  viewedPeriod,
  viewedPeriodStatus,
  activeTheme,
  initialPurposeId,
  focusedPurposeRef,
  onSelectPeriod,
  onOpenMode,
  onQuickAllocate,
}: PlanningBudgetsTabProps): JSX.Element {
  const [expanded, setExpanded] = useState<string>();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const today = getScenarioDate();
  const viewedPace = getPaceRatio(viewedPeriod, today);
  const daysRemaining =
    today <= viewedPeriod.end
      ? Math.max(
          1,
          Math.round(
            (parseCalendarDate(viewedPeriod.end) -
              parseCalendarDate(
                today < viewedPeriod.start ? viewedPeriod.start : today,
              )) /
              86_400_000,
          ) + 1,
        )
      : 0;
  const activePurposes = ledger.purposes.filter(
    /** Keep non-archived expense purposes for budget monitoring. @param purpose Purpose wallet. @returns Match flag. */ (
      purpose,
    ) => purpose.kind === 'expense' && purpose.status === 'active',
  );
  const current = periodId === ledger.period.id && !viewedPeriod.closed;
  let totalSpent = 0;
  const rows = [];
  let totalLimit = 0;
  let totalRemaining = 0;
  for (const purpose of activePurposes) {
    const b = getLedgerBudget(ledger, purpose.id, periodId);
    rows.push({ purpose, budget: b });
    totalSpent += b.spent;
    totalLimit += b.limit;
    totalRemaining += b.remaining;
  }
  const search = query.trim().toLocaleLowerCase('vi');
  const showFilters = rows.length >= 5;
  const filteredRows = !showFilters
    ? rows
    : rows.filter(
        /** Match name and spending range without affecting totals. @param row Wallet and budget. @returns Whether visible. */
        ({ purpose, budget }) => {
          if (!purpose.name.toLocaleLowerCase('vi').includes(search))
            return false;
          if (!status) return true;
          if (budget.over > 0) return status === 'over';
          return status === 'near'
            ? budget.status === 'near' || budget.status === 'exhausted'
            : budget.status === status;
        },
      );
  const activeGoals = ledger.goals.filter(isActiveGoal);

  return (
    <>
      <section className="plan-hero" aria-label="Ngân sách còn lại">
        <BalanceSummary
          label="Ngân sách còn lại"
          amount={totalRemaining}
          note={
            <>
              <Icon name="calendar" />
              {current && totalLimit === 0 ? (
                'Phân bổ ngân sách để đặt hạn mức chi'
              ) : daysRemaining > 0 && current ? (
                <span>
                  Còn {daysRemaining} ngày
                  <MetaDivider />
                  {formatMoney(Math.round(totalRemaining / daysRemaining))} mỗi
                  ngày
                </span>
              ) : (
                formatBudgetPeriod(viewedPeriod)
              )}
            </>
          }
          first={['Tổng hạn mức', totalLimit]}
          second={
            current
              ? ['Chưa phân bổ', summary.unallocated]
              : ['Đã chi trong kỳ', totalSpent]
          }
        />
      </section>

      <div className={current ? 'plan-grid' : 'plan-grid plan-grid--readonly'}>
        <section className="plan-panel budget-list">
          <div className="plan-panel-head">
            <h2>Ngân sách theo mục đích</h2>
            <div className="budget-period-select">
              {viewedPeriodStatus && (
                <span
                  className={`phase2-badge ${viewedPeriodStatus.tone}`.trim()}
                >
                  {viewedPeriodStatus.label}
                </span>
              )}
              <label htmlFor="budget-period-choice" className="sr-only">
                Kỳ ngân sách
              </label>
              <select
                id="budget-period-choice"
                aria-label="Kỳ ngân sách"
                value={periodId}
                onChange={
                  /** Update selected budget period. @param event Select change event. @returns No value. */ (
                    event,
                  ) => {
                    setExpanded(undefined);
                    setQuery('');
                    setStatus('');
                    onSelectPeriod(event.target.value);
                  }
                }
              >
                {ledger.periods.map(
                  /** Render one period option. @param period Budget period. @returns Option element. */ (
                    period,
                  ) => (
                    <option key={period.id} value={period.id}>
                      {formatBudgetPeriod(period)}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>

          {rows.length > 0 ? (
            <>
              {showFilters && (
                <div className="budget-filters">
                  <input
                    type="search"
                    aria-label="Tìm ví mục đích"
                    placeholder="Tìm ví…"
                    value={query}
                    onChange={
                      /** Update wallet name search. @param event Search input. @returns Nothing. */ (
                        event,
                      ) => setQuery(event.target.value)
                    }
                  />
                  <select
                    aria-label="Trạng thái ngân sách"
                    value={status}
                    onChange={
                      /** Select a budget status. @param event Select change. @returns Nothing. */ (
                        event,
                      ) => setStatus(event.target.value)
                    }
                  >
                    <option value="">Tất cả</option>
                    <option value="unallocated">Chưa phân bổ</option>
                    <option value="near">Sắp hết</option>
                    <option value="over">Vượt ngân sách</option>
                  </select>
                </div>
              )}
              {filteredRows.length === 0 && (
                <div className="panel-empty">
                  <p>Không tìm thấy ví phù hợp.</p>
                  <button
                    type="button"
                    className="subtle-link"
                    onClick={
                      /** Clear both filters. @returns Nothing. */ () => {
                        setQuery('');
                        setStatus('');
                      }
                    }
                  >
                    Xóa bộ lọc
                  </button>
                </div>
              )}
              <div className="plan-rows">
                {filteredRows.map(
                  /** Render one paced budget row with remaining balance and quick actions. @param row Purpose wallet and period figures. @returns Budget article row. */ ({
                    purpose,
                    budget,
                  }) => {
                    const chip =
                      budget.over > 0
                        ? { tone: 'bad', label: 'Vượt ngân sách' }
                        : budgetChip(budget.spent, budget.limit, viewedPace);

                    const collapsible =
                      current && purpose.active && budget.limit > 0;
                    const open = expanded === purpose.id;
                    const isFocused = purpose.id === initialPurposeId;
                    const color = displayColor(purpose.color, activeTheme);
                    return (
                      <article
                        ref={isFocused ? focusedPurposeRef : undefined}
                        className={`budget-row plan-row ${budget.status}${budget.over || budget.remaining >= 10000000 ? ' is-large-amount' : ''}${isFocused ? ' is-focused-target' : ''}`}
                        key={purpose.id}
                        data-disclosure={
                          collapsible ? (open ? 'open' : 'closed') : undefined
                        }
                      >
                        {collapsible && (
                          <button
                            type="button"
                            className="plan-disclosure"
                            aria-label={`Chi tiết ngân sách ${purpose.name}`}
                            aria-expanded={open}
                            onClick={
                              /** Toggle the budget details on compact screens. @returns Nothing. */ () =>
                                setExpanded(open ? undefined : purpose.id)
                            }
                          >
                            <Icon name="down" />
                          </button>
                        )}
                        <div
                          className="plan-row-icon"
                          style={{ '--c': color } as CSSProperties}
                        >
                          <Icon name={getWalletIconName(purpose)} />
                        </div>
                        <div className="plan-row-name">
                          <h3>{purpose.name}</h3>
                          {!purpose.active && (
                            <span className="phase2-badge">Tạm ngưng</span>
                          )}
                          {chip && (
                            <span
                              className={`chip ${chip.tone === 'bad' ? 'chip-bad' : 'chip-warn'}`}
                            >
                              {chip.label}
                            </span>
                          )}
                        </div>
                        <div className="plan-row-body">
                          {budget.limit > 0 ? (
                            <>
                              <BudgetBar
                                label={`Đã dùng ${purpose.name}`}
                                spent={budget.spent}
                                limit={budget.limit}
                                color={
                                  budget.over > 0
                                    ? 'var(--neg)'
                                    : budget.status === 'exhausted'
                                      ? 'var(--warn)'
                                      : color
                                }
                                pace={viewedPace}
                              />
                              <p className="plan-row-usage">
                                Đã chi{' '}
                                <strong>{formatMoney(budget.spent)}</strong> /{' '}
                                {formatMoney(budget.limit)}
                                <span>
                                  {Math.round(
                                    (budget.spent * 100) / budget.limit,
                                  )}
                                  %
                                </span>
                              </p>
                            </>
                          ) : (
                            <p className="plan-row-usage">
                              {budget.spent > 0
                                ? 'Đã chi khi chưa phân bổ'
                                : 'Chưa phân bổ ngân sách'}
                            </p>
                          )}
                        </div>
                        <div className="plan-row-right">
                          {(budget.limit > 0 || budget.over > 0) && (
                            <strong
                              className={`plan-row-remaining${budget.over ? ' negative' : ''}`}
                            >
                              {budget.over
                                ? `Vượt ${formatMoney(budget.over)}`
                                : formatMoney(budget.remaining)}
                            </strong>
                          )}
                          {budget.limit > 0 && !budget.over && (
                            <span className="plan-row-sub">còn lại</span>
                          )}
                          {current && purpose.active && (
                            <div className="plan-row-actions">
                              <button
                                type="button"
                                className="secondary compact-button"
                                onClick={
                                  /** Open quick allocation modal for this purpose. @returns No value. */ () =>
                                    onQuickAllocate
                                      ? onQuickAllocate(purpose.id)
                                      : onOpenMode('allocate', purpose.id)
                                }
                              >
                                + Phân bổ
                              </button>
                              <ActionPopover
                                label={`Tùy chọn ngân sách ${purpose.name}`}
                              >
                                {
                                  /** Render budget transfer and reclaim options. @param closeMenu Menu closer. @returns Popover action list. */ (
                                    closeMenu,
                                  ) => (
                                    <div className="popover-action-list">
                                      <button
                                        type="button"
                                        className="popover-action-item"
                                        onClick={
                                          /** Open transfer dialog for this purpose. @returns No value. */ () => {
                                            closeMenu();
                                            onOpenMode('transfer', purpose.id);
                                          }
                                        }
                                      >
                                        <Icon name="swap" /> Chuyển ngân sách
                                      </button>
                                      <button
                                        type="button"
                                        className="popover-action-item"
                                        onClick={
                                          /** Open reclaim dialog for this purpose. @returns No value. */ () => {
                                            closeMenu();
                                            onOpenMode('reclaim', purpose.id);
                                          }
                                        }
                                      >
                                        <Icon name="undo" /> Thu hồi ngân sách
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
              </div>
            </>
          ) : (
            <div className="panel-empty">
              <p className="muted">Chưa có ví mục đích chi tiêu.</p>
              <a className="secondary compact-button" href="#/wallets/purposes">
                + Tạo ví mục đích
              </a>
            </div>
          )}
        </section>

        {current && (
          <section
            className="plan-panel plan-goals"
            aria-labelledby="plan-goals-heading"
          >
            <div className="plan-panel-head">
              <h2 id="plan-goals-heading">Mục tiêu đang giữ</h2>
              <a className="subtle-link" href="#/goals">
                Tất cả <Icon name="arrow" />
              </a>
            </div>
            {activeGoals.length > 0 ? (
              <div className="plan-goals-list">
                {activeGoals.map(
                  /** Render one active goal summary with circular ProgressRing. @param goal Savings goal. @returns Goal summary block. */ (
                    goal,
                  ) => {
                    const color = displayColor(goal.color, activeTheme);
                    return (
                      <div className="plan-goal-item" key={goal.id}>
                        <ProgressRing
                          value={goal.held + goal.used}
                          max={goal.target}
                          color={color}
                          label={`Tiến độ tổng hợp ${goal.name}`}
                        />
                        <div className="plan-goal-meta">
                          <strong>{goal.name}</strong>
                          <span className="plan-goal-amounts">
                            {formatMoney(goal.held + goal.used)}{' '}
                            <span>trên {formatMoney(goal.target)}</span>
                          </span>
                          {goal.used > 0 && (
                            <span className="plan-goal-breakdown">
                              Số dư quỹ {formatMoney(goal.held)}
                              <MetaDivider />
                              Đã chi {formatMoney(goal.used)}
                            </span>
                          )}
                          <button
                            type="button"
                            className="secondary compact-button"
                            onClick={
                              /** Open funding modal for this goal. @returns Nothing. */ () =>
                                onOpenMode('goal-fund', goal.id)
                            }
                          >
                            + Bổ sung tiền
                          </button>
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
            ) : (
              <div className="panel-empty">
                <Icon name="target" />
                <p className="muted">Chưa có mục tiêu đang giữ.</p>
                <button
                  type="button"
                  className="secondary compact-button"
                  onClick={
                    /** Open goal creation dialog. @returns Nothing. */ () =>
                      onOpenMode('goal-create')
                  }
                >
                  Tạo mục tiêu
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
