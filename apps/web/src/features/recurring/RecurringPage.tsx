/** Purpose: Manage expected schedules and handle due occurrences separately from actual payments. */
import { MetaDivider } from '../../components/MetaDivider';
import { useState, type JSX } from 'react';
import {
  addCalendarDays,
  formatDate,
  getScenarioDate,
} from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type { LedgerState, Occurrence, Schedule } from '../../app/models/index';
import { RecurringIcon } from '../../components/RecurringIcon';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { usePageChrome } from '../../components/page-chrome-context';
import './recurring.css';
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

/** Render schedule and occurrence workflow with inline details and modal delete confirmation.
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
  const mobile = usePageChrome()?.isMobile;
  const [expanded, setExpanded] = useState<string>();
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

  const payments = new Map(
    ledger.transactions.map(
      /** Index linked payments. @param tx Actual transaction. @returns Lookup pair. */ (
        tx,
      ) => [tx.id, tx],
    ),
  );
  const nextDates = new Map<string, string>();
  const forecast = { income: 0, expense: 0 };
  for (const item of ledger.occurrences) {
    if (item.status !== 'pending' || item.dueDate < today) continue;
    if (item.dueDate < (nextDates.get(item.scheduleId) ?? '9999-12-31'))
      nextDates.set(item.scheduleId, item.dueDate);
    if (item.dueDate > today && item.dueDate <= upcomingCutoff)
      forecast[item.kind] += item.amount;
  }
  /** Prefer the actual booking date for completed payments. @param item Scheduled payment. @returns Calendar day. */
  function displayDate(item: Occurrence): string {
    return (
      (item.status === 'confirmed' &&
        item.transactionId &&
        payments.get(item.transactionId)?.occurredAt.slice(0, 10)) ||
      item.dueDate
    );
  }
  /** Group adjacent pending payments by urgency. @param date Due day. @returns Group heading. */
  function group(date: string): string {
    return date < today ? 'Quá hạn' : date === today ? 'Hôm nay' : 'Sắp tới';
  }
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
      ) =>
        tab === 'history'
          ? displayDate(b).localeCompare(displayDate(a))
          : a.dueDate.localeCompare(b.dueDate),
    );

  const createButton = (
    <button
      type="button"
      className="primary"
      aria-label="+ Tạo lịch định kỳ"
      onClick={
        /** Start a new schedule. @returns Nothing. */ () => setEdit(null)
      }
    >
      + Tạo lịch{!mobile && ' định kỳ'}
    </button>
  );
  const entries: (Schedule | Occurrence)[] =
    tab === 'schedules' ? activeSchedules : rows;
  return (
    <section className="phase2-page recurring-page">
      <PageHeader
        title="Lịch định kỳ"
        actions={mobile ? undefined : createButton}
        mobileAction={createButton}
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
              /** Handles on click for the current view. @returns No value. */ () => {
                setExpanded(undefined);
                setTab('pending');
              },
          },
          {
            id: 'history',
            label: 'Lịch sử kỳ',
            active: tab === 'history',
            onClick:
              /** Handles on click for the current view. @returns No value. */ () => {
                setExpanded(undefined);
                setTab('history');
              },
          },
          {
            id: 'schedules',
            label: 'Danh sách lịch',
            badge: activeSchedules.length,
            active: tab === 'schedules',
            onClick:
              /** Handles on click for the current view. @returns No value. */ () => {
                setExpanded(undefined);
                setTab('schedules');
              },
          },
        ]}
      />

      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}

      {tab === 'pending' && (
        <div className="rc-tools">
          <div className="rc-forecast">
            <strong>7 ngày tới</strong>
            <span>
              Thu{' '}
              <b className="money-positive">{formatMoney(forecast.income)}</b>
            </span>
            <span>
              Chi <b>{formatMoney(forecast.expense)}</b>
            </span>
          </div>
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
                    /** Select this due window. @returns Nothing. */ () => {
                      setExpanded(undefined);
                      setFilter(value);
                    }
                  }
                >
                  {label}
                </button>
              ),
            )}
          </div>
        </div>
      )}
      <div className="rc-list">
        {entries.map(
          /** Render a single expandable schedule or payment. @param item Ledger entry. @param index List position. @returns Disclosure. */ (
            item,
            index,
          ) => {
            const schedule = 'unit' in item ? item : undefined;
            const period = 'dueDate' in item ? item : undefined;
            const actual =
              period?.status === 'confirmed' && period.transactionId
                ? payments.get(period.transactionId)
                : undefined;
            const day = period ? displayDate(period) : '';
            const heading = period && tab === 'pending' ? group(day) : '';
            const groupId = heading
              ? 'rc-group-' +
                (day < today ? 'late' : day === today ? 'today' : 'upcoming')
              : undefined;
            const open = expanded === item.id;
            const wallet =
              sourceNames.get(actual?.sourceId || item.sourceId) ||
              'Chưa gán ví';
            const frequency = schedule
              ? (schedule.interval === 1 ? 'Hằng ' : schedule.interval + ' ') +
                { day: 'ngày', week: 'tuần', month: 'tháng', year: 'năm' }[
                  schedule.unit
                ]
              : '';
            const next = schedule
              ? (nextDates.get(schedule.id) ?? schedule.nextDueDate)
              : '';
            const status = schedule
              ? schedule.status === 'active'
                ? 'Kỳ tới ' + formatDate(next)
                : 'Tạm dừng'
              : period?.status === 'confirmed'
                ? actual
                  ? 'Đã ghi'
                  : 'Đã xác nhận · Dự kiến'
                : period?.status === 'skipped'
                  ? 'Đã bỏ qua'
                  : '';
            return (
              <article
                key={item.id}
                className="rc-entry"
                aria-describedby={groupId}
              >
                {heading &&
                  (!index || group(rows[index - 1]!.dueDate) !== heading) && (
                    <h3
                      id={groupId}
                      className={'rc-group' + (day < today ? ' late' : '')}
                    >
                      {heading}
                    </h3>
                  )}
                <div className="rc-summary">
                  <RecurringIcon
                    item={item}
                    purposes={purposes}
                    theme={theme}
                  />
                  <div className="rc-copy">
                    <h2 id={`rc-name-${item.id}`}>{item.name}</h2>
                    <button
                      aria-describedby={`rc-name-${item.id}`}
                      type="button"
                      aria-expanded={open}
                      aria-label={
                        schedule
                          ? 'Tùy chọn lịch ' + item.name
                          : tab === 'pending'
                            ? 'Xử lý kỳ'
                            : 'Chi tiết'
                      }
                      onClick={
                        /** Toggle the selected entry. @returns Nothing. */ () =>
                          setExpanded(open ? undefined : item.id)
                      }
                    >
                      <Icon name="down" className="rc-arrow" />
                    </button>
                    <span>
                      {frequency || formatDate(day)}
                      <MetaDivider />
                      {wallet}
                    </span>
                  </div>
                  <div className="rc-value">
                    <strong
                      className={
                        item.status === 'skipped'
                          ? 'rc-skipped'
                          : item.kind === 'income'
                            ? 'money-positive'
                            : ''
                      }
                    >
                      {item.kind === 'income' ? '+' : '−'}
                      {formatMoney(actual?.amount ?? item.amount)}
                    </strong>
                    {status && <span>{status}</span>}
                  </div>
                </div>
                {open && schedule && (
                  <div className="rc-actions">
                    <button
                      className="secondary"
                      type="button"
                      onClick={
                        /** Edit the schedule. @returns Nothing. */ () =>
                          setEdit(schedule)
                      }
                    >
                      Sửa lịch
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      onClick={
                        /** Change recurrence state. @returns Nothing. */ () =>
                          void run({
                            type:
                              schedule.status === 'active'
                                ? 'pauseSchedule'
                                : 'resumeSchedule',
                            scheduleId: schedule.id,
                          })
                      }
                    >
                      {schedule.status === 'active'
                        ? 'Tạm dừng lặp'
                        : 'Tiếp tục lặp'}
                    </button>
                    <button
                      className="rc-delete"
                      type="button"
                      aria-label="Xóa lịch định kỳ"
                      onClick={
                        /** Ask before deleting. @returns Nothing. */ () =>
                          setDeleteTarget(schedule)
                      }
                    >
                      <Icon name="trash" /> Xóa
                    </button>
                  </div>
                )}
                {open && period && (
                  <OccurrenceDialog
                    inline
                    ledger={ledger}
                    occurrence={period}
                    dispatch={dispatch}
                    onClose={
                      /** Collapse after handling. @returns Nothing. */ () =>
                        setExpanded(undefined)
                    }
                  />
                )}
              </article>
            );
          },
        )}
        {!entries.length && (
          <div className="phase2-empty">
            {tab === 'history'
              ? 'Chưa có kỳ nào được xử lý.'
              : tab === 'schedules'
                ? 'Bạn chưa tạo lịch định kỳ.'
                : filter === 'all'
                  ? 'Không có kỳ nào chờ xử lý.'
                  : 'Không có kỳ nào trong khoảng này.'}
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
