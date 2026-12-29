/** Purpose: Manage expected schedules and handle due occurrences separately from actual payments. */
import { useState, type JSX } from 'react';
import { addCalendarDays, getScenarioDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState, Occurrence, Schedule } from '../../app/models/index';
import { RecurringIcon } from '../../components/RecurringIcon';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { Modal } from '../../components/Modal';
import { OccurrenceDialog } from './OccurrenceDialog';
import { ScheduleDialog } from './ScheduleDialog';

interface Props {
  ledger: LedgerState;
  history?: boolean;
  initialOccurrenceId?: string;
  dispatch: (command: RecurringCommand) => Promise<void>;
}

/** Render schedule and occurrence workflow with clean overflow menus and modal delete confirmation.
 * @returns Rendered interface.
 */
export function RecurringPage({
  ledger,
  dispatch,
  history = false,
  initialOccurrenceId,
}: Props): JSX.Element {
  const [tab, setTab] = useState<'pending' | 'history' | 'schedules'>(
    history ? 'history' : 'pending',
  );
  const [prevHistory, setPrevHistory] = useState(history);
  const [filter, setFilter] = useState('all');
  const [edit, setEdit] = useState<Schedule | null | undefined>();
  const [selected, setSelected] = useState<Occurrence | undefined>(
    ledger.occurrences.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === initialOccurrenceId,
    ),
  );
  const [prevInitialOccurrenceId, setPrevInitialOccurrenceId] =
    useState(initialOccurrenceId);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [error, setError] = useState('');

  if (prevHistory !== history) {
    setPrevHistory(history);
    setTab(history ? 'history' : 'pending');
  }
  if (prevInitialOccurrenceId !== initialOccurrenceId) {
    setPrevInitialOccurrenceId(initialOccurrenceId);
    setSelected(
      ledger.occurrences.find(
        /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
          item,
        ) => item.id === initialOccurrenceId,
      ),
    );
  }

  /** Handles run for the current view.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function run(command: RecurringCommand): Promise<void> {
    setError('');
    try {
      await dispatch(command);
      setDeleteTarget(null);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Chưa lưu được thay đổi',
      );
    }
  }

  const pendingTotal = ledger.occurrences.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status === 'pending',
  ).length;
  const activeSchedules = ledger.schedules.filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status !== 'deleted',
  );

  const theme = useActiveTheme();
  const purposes = new Map(
    ledger.purposes.map(
      /** Index wallet appearances for the current list. @param wallet Purpose wallet. @returns Lookup entry. */ (
        wallet,
      ) => [wallet.id, wallet],
    ),
  );
  const today = getScenarioDate();
  const upcomingCutoff = addCalendarDays(today, 7);
  const sourceNames = new Map(
    ledger.sources.map(
      /** Maps each source wallet ID to its display name.
       * @param source Source wallet record.
       * @returns Tuple of source wallet ID and name.
       */
      (source) => [source.id, source.name],
    ),
  );

  const rows = ledger.occurrences
    .filter(
      /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
        item,
      ) =>
        tab === 'history'
          ? item.status !== 'pending'
          : item.status === 'pending' &&
            (filter === 'all' ||
              (filter === 'overdue' && item.dueDate < today) ||
              (filter === 'today' && item.dueDate === today) ||
              (filter === 'upcoming' &&
                item.dueDate > today &&
                item.dueDate <= upcomingCutoff)),
    )
    .sort(
      /** Compares entries for display order. @param a A used by this operation. @param b B used by this operation. @returns Comparison result. */ (
        a,
        b,
      ) => a.dueDate.localeCompare(b.dueDate),
    );

  return (
    <section className="phase2-page recurring-page">
      <PageHeader
        title="Lịch định kỳ"
        actions={
          <button
            type="button"
            className="primary"
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                setEdit(null)
            }
          >
            + Tạo lịch định kỳ
          </button>
        }
      />

      <Tabs
        label="Lịch định kỳ"
        items={[
          {
            id: 'pending',
            label: 'Chờ xử lý',
            badge: pendingTotal,
            active: tab === 'pending',
            onClick:
              /** Handles on click for the current view. @returns No value. */ () =>
                setTab('pending'),
          },
          {
            id: 'history',
            label: 'Lịch sử kỳ',
            active: tab === 'history',
            onClick:
              /** Handles on click for the current view. @returns No value. */ () =>
                setTab('history'),
          },
          {
            id: 'schedules',
            label: 'Danh sách lịch',
            badge: activeSchedules.length,
            active: tab === 'schedules',
            onClick:
              /** Handles on click for the current view. @returns No value. */ () =>
                setTab('schedules'),
          },
        ]}
      />

      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}

      {tab === 'pending' && (
        <div
          className="recurring-filters"
          role="group"
          aria-label="Trạng thái hạn"
        >
          {(
            [
              ['all', 'Tất cả'],
              ['overdue', 'Quá hạn'],
              ['today', 'Hôm nay'],
              ['upcoming', '7 ngày tới'],
            ] as const
          ).map(
            /** Offer each due window directly. @param option Filter value and caption. @returns Filter button. */ ([
              value,
              label,
            ]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={
                  /** Select this due window. @returns Nothing. */ () =>
                    setFilter(value)
                }
              >
                {label}
              </button>
            ),
          )}
        </div>
      )}

      <div className="ledger-list recurring-list">
        {tab === 'schedules'
          ? activeSchedules.map(
              /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
                item,
              ) => (
                <article className="recurring-row ledger-row" key={item.id}>
                  <RecurringIcon
                    item={item}
                    purposes={purposes}
                    theme={theme}
                  />
                  <div className="ledger-copy">
                    <div className="ledger-title">
                      <h2>{item.name}</h2>
                      <span
                        className={`phase2-badge ${item.status === 'active' ? '' : 'phase2-badge--closed'}`}
                      >
                        {item.status === 'active' ? 'Đang lặp' : 'Tạm dừng'}
                      </span>
                    </div>
                    <p className="ledger-meta">
                      <span>
                        {item.kind === 'expense' ? 'Khoản chi' : 'Khoản thu'}
                      </span>

                      <span>
                        {sourceNames.get(item.sourceId) || 'Chưa gán ví nguồn'}
                      </span>
                    </p>
                  </div>
                  <strong
                    className={`ledger-amount${item.kind === 'income' ? ' money-positive' : ''}`}
                  >
                    {item.kind === 'income' ? '+' : '−'}
                    {formatMoney(item.amount)}
                  </strong>
                  <div className="phase2-actions">
                    <button
                      type="button"
                      className="secondary compact-button"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () =>
                          setEdit(item)
                      }
                    >
                      Sửa lịch
                    </button>
                    <ActionPopover label={`Tùy chọn lịch ${item.name}`}>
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
                                  void run({
                                    type:
                                      item.status === 'active'
                                        ? 'pauseSchedule'
                                        : 'resumeSchedule',
                                    scheduleId: item.id,
                                  });
                                }
                              }
                            >
                              <Icon
                                name={
                                  item.status === 'active' ? 'pause' : 'play'
                                }
                              />
                              {item.status === 'active'
                                ? 'Tạm dừng lặp'
                                : 'Tiếp tục lặp'}
                            </button>
                            <hr className="popover-divider" />
                            <button
                              type="button"
                              className="popover-action-item popover-action-danger"
                              onClick={
                                /** Handles activation of this control. @returns No value. */ () => {
                                  closeMenu();
                                  setDeleteTarget(item);
                                }
                              }
                            >
                              <Icon name="trash" /> Xóa lịch định kỳ
                            </button>
                          </div>
                        )
                      }
                    </ActionPopover>
                  </div>
                </article>
              ),
            )
          : rows.map(
              /** Transforms one element for the caller. @param item Current item in the collection. @returns Transformed element. */ (
                item,
              ) => (
                <article className="recurring-row ledger-row" key={item.id}>
                  <RecurringIcon
                    item={item}
                    purposes={purposes}
                    theme={theme}
                  />
                  <div className="ledger-copy">
                    <div className="ledger-title">
                      <h2>{item.name}</h2>
                      <span
                        className={`phase2-badge phase2-badge--${item.status !== 'pending' ? 'closed' : item.dueDate < today ? 'overdue' : item.dueDate === today ? 'today' : 'upcoming'}`}
                      >
                        {item.status === 'confirmed'
                          ? 'Đã hoàn thành'
                          : item.status === 'skipped'
                            ? 'Đã bỏ qua'
                            : item.dueDate < today
                              ? 'Quá hạn'
                              : item.dueDate === today
                                ? 'Hôm nay'
                                : 'Sắp đến hạn'}
                      </span>
                    </div>
                    <p className="ledger-meta">
                      <span>
                        Hạn: {item.dueDate.split('-').reverse().join('/')}
                      </span>

                      <span>
                        {sourceNames.get(item.sourceId) || 'Chưa cài đặt ví'}
                      </span>
                    </p>
                  </div>
                  <strong
                    className={`ledger-amount${item.kind === 'income' ? ' money-positive' : ''}`}
                  >
                    {item.kind === 'income' ? '+' : '−'}
                    {formatMoney(item.amount)}
                  </strong>
                  <div className="phase2-actions">
                    <button
                      type="button"
                      className="secondary compact-button"
                      onClick={
                        /** Handles activation of this control. @returns No value. */ () =>
                          setSelected(item)
                      }
                    >
                      {item.status === 'pending' ? 'Xử lý kỳ' : 'Chi tiết'}
                    </button>
                  </div>
                </article>
              ),
            )}

        {tab !== 'schedules' && rows.length === 0 && (
          <div className="phase2-empty">
            Không có kỳ định kỳ nào phù hợp với bộ lọc hiện tại.
          </div>
        )}
        {tab === 'schedules' && activeSchedules.length === 0 && (
          <div className="phase2-empty">
            <p>Bạn chưa thiết lập lịch thu chi định kỳ nào.</p>
            <button
              type="button"
              className="primary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  setEdit(null)
              }
            >
              + Tạo lịch đầu tiên
            </button>
          </div>
        )}
      </div>

      {deleteTarget && (
        <Modal
          title="Xác nhận xóa lịch định kỳ"
          onClose={
            /** Closes the current dialog. @returns No value. */ () =>
              setDeleteTarget(null)
          }
        >
          <p>
            Bạn có chắc muốn xóa lịch <strong>{deleteTarget.name}</strong>? Các
            kỳ đã đến hạn và lịch sử đối chiếu trước đó vẫn được giữ nguyên.
          </p>
          <div className="dialog-actions">
            <button
              type="button"
              className="secondary"
              autoFocus
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  setDeleteTarget(null)
              }
            >
              Giữ lại lịch
            </button>
            <button
              type="button"
              className="primary danger-solid"
              onClick={
                /** Handles activation of this control. @returns No value. */ () => {
                  void run({
                    type: 'deleteSchedule',
                    scheduleId: deleteTarget.id,
                  });
                }
              }
            >
              Xác nhận xóa
            </button>
          </div>
        </Modal>
      )}

      {edit !== undefined && (
        <ScheduleDialog
          ledger={ledger}
          schedule={edit ?? undefined}
          onClose={
            /** Closes the current dialog. @returns No value. */ () =>
              setEdit(undefined)
          }
          onSave={
            /** Saves the current selection. @param schedule Recurring schedule. @returns No value. */ (
              schedule,
            ) => dispatch({ type: 'saveSchedule', schedule })
          }
        />
      )}

      {selected && (
        <OccurrenceDialog
          ledger={ledger}
          occurrence={
            ledger.occurrences.find(
              /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
                item,
              ) => item.id === selected.id,
            ) ?? selected
          }
          dispatch={dispatch}
          onClose={
            /** Closes the current dialog. @returns No value. */ () =>
              setSelected(undefined)
          }
        />
      )}
    </section>
  );
}
