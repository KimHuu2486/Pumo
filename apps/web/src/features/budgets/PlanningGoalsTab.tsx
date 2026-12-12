/** Purpose: Render the Goals tab with legacy reserve conversion, goal cards and empty state. */
import type { JSX } from 'react';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import { isVisibleGoal } from '../../app/domain/phase2-selectors';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { LedgerState } from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { Actions, Card, InfoRows } from '../../components/FeatureUI';
import type { ActiveTheme } from '../../hooks/useActiveTheme';
import type { PlanningMode } from './planning-helpers';

interface PlanningGoalsTabProps {
  ledger: LedgerState;
  activeTheme: ActiveTheme;
  onOpenMode: (mode: PlanningMode, id?: string) => void;
}

/** Render the savings goals grid, optional legacy reserve banner and empty CTA. @param props Ledger state, active theme and modal trigger callback. @returns Goals tab markup. */
export function PlanningGoalsTab({
  ledger,
  activeTheme,
  onOpenMode,
}: PlanningGoalsTabProps): JSX.Element {
  const visibleGoals = ledger.goals.filter(isVisibleGoal);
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
      <div className="phase2-grid">
        {visibleGoals.map(
          /** Render one savings goal card. @param goal Savings goal. @returns Goal card article. */ (
            goal,
          ) => {
            const missing = Math.max(goal.target - goal.held - goal.used, 0);
            const pct = goal.target
              ? Math.min(
                  100,
                  Math.round(((goal.held + goal.used) / goal.target) * 100),
                )
              : 0;
            return (
              <article className="phase2-card goal-card" key={goal.id}>
                <div className="goal-card-heading">
                  <div className="wallet-card-identity">
                    <span
                      className="wallet-icon-pill"
                      style={{ color: goal.color }}
                    >
                      <Icon name={getWalletIconName(goal)} />
                    </span>
                    <div>
                      <h2>{goal.name}</h2>
                      <span
                        className={`phase2-badge ${goal.status === 'active' ? '' : 'phase2-badge--closed'}`}
                      >
                        {goal.status === 'active'
                          ? `Đang tích lũy ${pct}%`
                          : goal.status === 'completed'
                            ? 'Đã hoàn thành'
                            : 'Đã hủy'}
                      </span>
                    </div>
                  </div>
                  {goal.status === 'active' && (
                    <ActionPopover label={`Tùy chọn mục tiêu ${goal.name}`}>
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
                              Sửa tên / mốc mục tiêu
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
                              Thu hồi tiền về chưa phân bổ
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
                              Đánh dấu hoàn thành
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
                      background: displayColor(goal.color, activeTheme),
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
                        /** Open goal funding dialog. @returns No value. */ () =>
                          onOpenMode('goal-fund', goal.id)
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
              </article>
            );
          },
        )}
      </div>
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
            + Tạo mục tiêu đầu tiên
          </button>
        </div>
      )}
    </>
  );
}
