/** Purpose: Render the Goals tab with legacy reserve conversion, goal cards and empty state. */
import type { JSX } from 'react';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import { isActiveGoal } from './planning-helpers';
import { isVisibleGoal } from '../../app/domain/phase2-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { LedgerState } from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { Actions, Card } from '../../components/FeatureUI';
import { ProgressRing } from '../../components/ProgressRing';
import type { ActiveTheme } from '../../hooks/useActiveTheme';
import type { PlanningMode } from './planning-helpers';

interface PlanningGoalsTabProps {
  ledger: LedgerState;
  activeTheme: ActiveTheme;
  onOpenMode: (mode: PlanningMode, id?: string) => void;
  onSpendFromGoal?: (goalId: string) => void;
}

/** Render the savings goals list, optional legacy reserve banner and empty CTA. @param props Ledger state, active theme and modal trigger callbacks. @returns Goals tab markup. */
export function PlanningGoalsTab({
  ledger,
  activeTheme,
  onOpenMode,
  onSpendFromGoal,
}: PlanningGoalsTabProps): JSX.Element {
  const visibleGoals = ledger.goals.filter(isVisibleGoal);
  const groups = [
    { title: 'Đang thực hiện', goals: visibleGoals.filter(isActiveGoal) },
    {
      title: 'Đã kết thúc',
      goals: visibleGoals.filter(
        /** Include completed and cancelled goals. @param goal Visible savings goal. @returns Whether inactive. */
        (goal) => !isActiveGoal(goal),
      ),
    },
  ];
  let held = 0;
  let used = 0;
  for (const goal of visibleGoals) {
    held += goal.held;
    used += goal.used;
  }
  return (
    <>
      {ledger.legacyReservedGoalAmount > 0 && (
        <Card className="legacy-goal">
          <div>
            <h2>Khoản để dành chưa đặt mốc</h2>
            <p className="large-money">
              {formatMoney(ledger.legacyReservedGoalAmount)}
            </p>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={
              /** Open legacy goal conversion modal. @returns No value. */ () =>
                onOpenMode('legacy-goal')
            }
          >
            Cài mốc mục tiêu
          </button>
        </Card>
      )}
      {visibleGoals.length > 0 && (
        <dl className="savings-totals">
          <div>
            <dt>Tổng tích lũy</dt>
            <dd>{formatMoney(held + used)}</dd>
          </div>
          <div>
            <dt>Số dư quỹ</dt>
            <dd>{formatMoney(held)}</dd>
          </div>
          <div>
            <dt>Đã chi</dt>
            <dd>{formatMoney(used)}</dd>
          </div>
        </dl>
      )}
      {groups.map(
        /** Group goals by lifecycle. @param group Goal list and title. @returns Nonempty section. */
        ({ title, goals }) =>
          goals.length > 0 && (
            <section key={title} className="savings-group">
              <h2>
                {title} <span>({goals.length})</span>
              </h2>
              <div className="savings-grid">
                {goals.map(
                  /** Render one savings goal card. @param goal Savings goal. @returns Goal card article. */ (
                    goal,
                  ) => {
                    const missing = Math.max(
                      goal.target - goal.held - goal.used,
                      0,
                    );
                    const color = displayColor(goal.color, activeTheme);
                    return (
                      <article className="phase2-card goal-card" key={goal.id}>
                        <details
                          className="goal-disclosure"
                          name="savings-goals"
                        >
                          <summary>
                            <div className="wallet-card-identity">
                              <span
                                className="wallet-icon-pill"
                                style={{ color }}
                              >
                                <Icon name={getWalletIconName(goal)} />
                              </span>
                              <div>
                                <h2>{goal.name}</h2>
                                <span
                                  className={
                                    goal.status === 'active'
                                      ? 'sr-only'
                                      : 'goal-state'
                                  }
                                >
                                  {goal.status === 'active'
                                    ? 'Đang tích lũy'
                                    : goal.status === 'completed'
                                      ? 'Đã hoàn thành'
                                      : 'Đã hủy'}
                                </span>
                              </div>
                            </div>

                            <ProgressRing
                              value={goal.held + goal.used}
                              max={goal.target}
                              color={color}
                              label={`Tiến độ ${goal.name}`}
                            />
                            <div className="goal-values">
                              <div className="goal-held">
                                <span>Số dư quỹ</span>
                                <strong>{formatMoney(goal.held)}</strong>
                              </div>
                              <div className="goal-spent">
                                <span>Đã chi</span>
                                <strong>{formatMoney(goal.used)}</strong>
                              </div>
                              <div className="goal-target">
                                <span>Mục tiêu</span>
                                <strong>{formatMoney(goal.target)}</strong>
                              </div>
                            </div>
                            <Icon name="down" />
                          </summary>
                          <div className="goal-expanded">
                            <dl className="goal-figures">
                              <div>
                                <dt>Đã tích lũy</dt>
                                <dd>{formatMoney(goal.held + goal.used)}</dd>
                              </div>
                              <div className="goal-mobile-target">
                                <dt>Mục tiêu</dt>
                                <dd>{formatMoney(goal.target)}</dd>
                              </div>
                              <div>
                                <dt>Còn thiếu</dt>
                                <dd>{formatMoney(missing)}</dd>
                              </div>
                            </dl>

                            {goal.status === 'active' && (
                              <Actions className="goal-actions-primary">
                                <button
                                  type="button"
                                  className="primary"
                                  onClick={
                                    /** Open goal funding dialog. @returns No value. */ () =>
                                      onOpenMode('goal-fund', goal.id)
                                  }
                                >
                                  + Bổ sung tiền
                                </button>
                                {goal.held > 0 &&
                                  (onSpendFromGoal ? (
                                    <button
                                      type="button"
                                      className="secondary"
                                      onClick={
                                        /** Open goal expense dialog in place without switching routes. @returns No value. */ () =>
                                          onSpendFromGoal(goal.id)
                                      }
                                    >
                                      Ghi khoản chi
                                    </button>
                                  ) : (
                                    <a
                                      className="secondary"
                                      href={`#/wallets/manage?action=expense&goalId=${goal.id}`}
                                    >
                                      Ghi khoản chi
                                    </a>
                                  ))}
                              </Actions>
                            )}
                            {goal.status === 'cancelled' && (
                              <Actions>
                                <button
                                  type="button"
                                  className="secondary"
                                  onClick={
                                    /** Open the cancelled goal deletion confirmation. @returns No value. */ () =>
                                      onOpenMode('goal-delete', goal.id)
                                  }
                                >
                                  Xóa mục tiêu
                                </button>
                              </Actions>
                            )}
                          </div>
                        </details>
                        {goal.status === 'active' && (
                          <ActionPopover
                            label={`Tùy chọn mục tiêu ${goal.name}`}
                          >
                            {
                              /** Render goal popover actions. @param closeMenu Menu closer. @returns Popover action list. */ (
                                closeMenu,
                              ) => (
                                <div className="popover-action-list">
                                  <button
                                    type="button"
                                    className="popover-action-item"
                                    onClick={
                                      /** Open edit goal dialog. @returns No value. */ () => {
                                        closeMenu();
                                        onOpenMode('goal-edit', goal.id);
                                      }
                                    }
                                  >
                                    <Icon name="pencil" /> Sửa mục tiêu
                                  </button>
                                  <button
                                    type="button"
                                    className="popover-action-item"
                                    onClick={
                                      /** Open withdraw goal dialog. @returns No value. */ () => {
                                        closeMenu();
                                        onOpenMode('goal-withdraw', goal.id);
                                      }
                                    }
                                  >
                                    <Icon name="undo" /> Rút về chưa phân bổ
                                  </button>
                                  <button
                                    type="button"
                                    className="popover-action-item"
                                    onClick={
                                      /** Open complete goal dialog. @returns No value. */ () => {
                                        closeMenu();
                                        onOpenMode('goal-complete', goal.id);
                                      }
                                    }
                                  >
                                    <Icon name="check" /> Đánh dấu hoàn thành
                                  </button>
                                  <hr className="popover-divider" />
                                  <button
                                    type="button"
                                    className="popover-action-item popover-action-danger"
                                    onClick={
                                      /** Open cancel goal dialog. @returns No value. */ () => {
                                        closeMenu();
                                        onOpenMode('goal-cancel', goal.id);
                                      }
                                    }
                                  >
                                    <Icon name="x" /> Hủy mục tiêu
                                  </button>
                                </div>
                              )
                            }
                          </ActionPopover>
                        )}
                      </article>
                    );
                  },
                )}
              </div>
            </section>
          ),
      )}
      {visibleGoals.length === 0 && (
        <div className="phase2-empty">
          <p>Chưa có mục tiêu tiết kiệm nào.</p>
          <button
            type="button"
            className="primary"
            onClick={
              /** Open goal creation dialog. @returns No value. */ () =>
                onOpenMode('goal-create')
            }
          >
            + Tạo mục tiêu
          </button>
        </div>
      )}
    </>
  );
}
