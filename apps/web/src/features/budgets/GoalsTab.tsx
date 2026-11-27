/** Purpose: Render savings goals progress cards, legacy reserve conversion banner and goal action menus. */
import type { JSX } from 'react';
import { formatMoney } from '../../app/domain/money';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { LedgerState } from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { Actions, Card, InfoRows } from '../../components/FeatureUI';
import type { PlanningMode } from './planning-preview';

interface GoalsTabProps {
  ledger: LedgerState;
  onOpenMode: (mode: PlanningMode, id?: string) => void;
}

/** Renders the savings goals grid, legacy reserve banner and creation CTA.
 * @param props Current ledger snapshot and modal opener.
 * @returns Goals tab JSX element.
 */
export function GoalsTab({ ledger, onOpenMode }: GoalsTabProps): JSX.Element {
  const goals = ledger.goals;

  return (
    <>
      {ledger.legacyReservedGoalAmount > 0 && (
        <Card className="legacy-goal">
          <div>
            <h2>Khoản để dành chưa đặt mốc</h2>
            <p className="caption">
              Chuyển khoản tích lũy cũ thành mục tiêu cụ thể để theo dõi tiến độ
            </p>
            <p className="large-money">
              {formatMoney(ledger.legacyReservedGoalAmount)}
            </p>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={
              /** Opens legacy reserve conversion modal. @returns No value. */ () =>
                onOpenMode('legacy-goal')
            }
          >
            Cài mốc mục tiêu
          </button>
        </Card>
      )}
      <div className="phase2-grid">
        {goals.map(
          /** Renders one savings goal card. @param goal Savings goal record. @returns Goal card element. */ (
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
                        /** Renders goal lifecycle popover actions. @param closeMenu Popover close callback. @returns Menu list. */ (
                          closeMenu,
                        ) => (
                          <div className="popover-action-list">
                            <button
                              type="button"
                              className="popover-action-item"
                              onClick={
                                /** Opens goal edit modal. @returns No value. */ () => {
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
                                /** Opens goal withdraw modal. @returns No value. */ () => {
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
                                /** Opens goal completion confirmation modal. @returns No value. */ () => {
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
                                /** Opens goal cancellation modal. @returns No value. */ () => {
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
                      background: goal.color,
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
                        /** Opens goal funding modal. @returns No value. */ () =>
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
              </article>
            );
          },
        )}
      </div>
      {goals.length === 0 && (
        <div className="phase2-empty">
          <p>Chưa có mục tiêu tiết kiệm nào.</p>
          <button
            type="button"
            className="primary"
            onClick={
              /** Opens goal creation modal. @returns No value. */ () =>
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
