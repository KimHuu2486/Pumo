/** Purpose: Render date-scoped financial reports, interactive summary KPIs and history drill-down. */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import {
  type ApiSpendingGroupDto,
  LEDGER_RECENT_ENTRIES_CAP,
  fetchLedgerReport,
} from '../../app/adapters/http/ledger-api';
import { ApiError, apiMode } from '../../app/data/api-client';
import { getLatestReportDate } from '../../app/domain/dates';
import {
  formatDate,
  getDefaultReportRange,
  getReport,
  validateRange,
} from '../../app/domain/prototype-selectors';
import { navigate } from '../../app/hash-router';
import type { FinancialSnapshot as PrototypeState } from '../../app/models/index';
import { WorkspaceContext } from '../../app/workspace-context';
import { Icon } from '../../components/Button';
import { PageHeader } from '../../components/FeatureUI';
import { FigureRow, KpiFigure, MoneyHero } from '../../components/MoneyHero';
import { CashflowChart } from './CashflowChart';
import {
  ExpenseBreakdown,
  type ExpenseBreakdownSlice,
} from './ExpenseBreakdown';
import { ReportComparison } from './ReportComparison';
import { ReportRangeDialog } from './ReportRangeDialog';

interface ReportsProps {
  phase2?: boolean;
  state: PrototypeState;
  query: URLSearchParams;
}

/** Advances an ISO calendar date (`YYYY-MM-DD`) by one day for exclusive backend report windows.
 * @param isoDate Inclusive end date (`YYYY-MM-DD`).
 * @returns Next calendar date (`YYYY-MM-DD`).
 */
function nextIsoDate(isoDate: string): string {
  return new Date(Date.parse(isoDate) + 86400000).toISOString().slice(0, 10);
}

/** Render a report from inclusive selected dates with clickable drill-down KPIs.
 * @param props Report state, selected dates and feature mode.
 * @returns Rendered interface.
 */
export function ReportsPage({
  state,
  query,
  phase2 = false,
}: ReportsProps): JSX.Element {
  const workspace = useContext(WorkspaceContext);
  const token = workspace?.token ?? '';
  const clearSession = workspace?.clearSession;
  const [rangeOpen, setRangeOpen] = useState(false);
  const [serverGroups, setServerGroups] = useState<{
    key: string;
    groups: ApiSpendingGroupDto[] | null;
  } | null>(null);
  const defaults = getDefaultReportRange(state);
  let from = query.get('from') ?? defaults.from;
  let to = query.get('to') ?? defaults.to;
  let invalid = '';
  try {
    validateRange(from, to, getLatestReportDate(state));
  } catch {
    invalid =
      'Khoảng ngày trên đường dẫn không hợp lệ. Đang hiển thị kỳ mặc định.';
    from = defaults.from;
    to = defaults.to;
  }
  const hitEntryCap =
    apiMode &&
    'goals' in state &&
    (state.hitEntryCap === true ||
      state.transactions.length >= LEDGER_RECENT_ENTRIES_CAP);
  const requestKey = `${from}:${to}`;
  const matchedServer = serverGroups?.key === requestKey ? serverGroups : null;
  const activeGroups = matchedServer?.groups ?? null;
  const loadingServer = hitEntryCap && !!token && !matchedServer;

  useEffect(
    /** Fetches exact server-side totals whenever local transactions hit the 5,000-entry pagination cap.
     * @returns Cleanup callback cancelling stale responses.
     */
    () => {
      if (!hitEntryCap || !token) {
        return;
      }
      let cancelled = false;
      fetchLedgerReport(token, from, nextIsoDate(to))
        .then(
          /** Applies server-aggregated groups when the effect is still active.
           * @param groups Server report groups.
           * @returns No value.
           */
          (groups) => {
            if (!cancelled) {
              setServerGroups({ key: requestKey, groups });
            }
          },
        )
        .catch(
          /** Invalidates session on 401 or keeps local fallback totals when the server report request fails.
           * @param failure Error raised by the report request.
           * @returns No value.
           */
          (failure: unknown) => {
            if (failure instanceof ApiError && failure.status === 401) {
              void clearSession?.(token);
              return;
            }
            if (!cancelled) {
              setServerGroups({ key: requestKey, groups: null });
            }
          },
        );
      return /** Marks the in-flight server report request as cancelled. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [
      hitEntryCap,
      token,
      clearSession,
      from,
      to,
      requestKey,
      state.transactions,
    ],
  );

  const localReport = getReport(state, { from, to });
  const report = useMemo(
    /** Overlays exact server-aggregated totals and breakdown when local transactions reach the 5,000-entry cap.
     * @returns Derived report view model.
     */
    () => {
      if (!hitEntryCap || !activeGroups || !('goals' in state)) {
        return localReport;
      }
      let income = 0;
      let expense = 0;
      const merged = new Map<
        string,
        {
          purposeId: string;
          goalId?: string;
          name: string;
          amount: number;
          color: string;
        }
      >();
      for (const group of activeGroups) {
        if (!group.isExpense) {
          income += group.totalVnd;
          continue;
        }
        expense += group.totalVnd;
        const key = group.goalId ?? group.purposeWalletId ?? 'pending';
        let name = 'Chưa phân loại';
        let color = '#7a8695';
        for (const item of state.purposes) {
          if (item.id === key) {
            name = item.status === 'deleted' ? 'Ví đã xóa' : item.name;
            color = item.color;
          }
        }
        for (const goal of state.goals) {
          if (goal.id === key) {
            name = goal.name;
            color = goal.color;
          }
        }
        const existing = merged.get(key) ?? {
          purposeId: group.purposeWalletId ?? key,
          ...(group.goalId ? { goalId: group.goalId } : {}),
          name,
          amount: 0,
          color,
        };
        existing.amount += group.totalVnd;
        merged.set(key, existing);
      }
      return {
        ...localReport,
        income,
        expense,
        net: income - expense,
        breakdown: [...merged.values()],
      };
    },
    [hitEntryCap, activeGroups, state, localReport],
  );
  const close = useCallback(
    /** Runs the callback for the current operation. @returns No value. */ () =>
      setRangeOpen(false),
    [],
  );

  /** Handles apply for the current view.
   * @param start Start of the date range.
   * @param end End of the date range.
   * @returns No value.
   */
  function apply(start: string, end: string): void {
    navigate('/reports', new URLSearchParams({ from: start, to: end }));
    setRangeOpen(false);
  }

  /** Handles breakdown slice drill-down to the filtered transaction history.
   * @param slice Selected breakdown slice descriptor.
   * @returns No value.
   */
  function selectBreakdown(slice: ExpenseBreakdownSlice): void {
    const params = new URLSearchParams({ from, to, type: 'expense' });
    if (slice.kind === 'purpose' && slice.id) {
      params.set('purposeId', slice.id);
    } else if (slice.kind === 'goal' && slice.id) {
      params.set('goalId', slice.id);
    } else if (slice.kind === 'unclassified') {
      params.set('classification', 'pending');
    }
    navigate('/wallets/transactions', params);
  }

  /** Build the history link for one transaction type within the selected dates.
   * @param type Income or expense.
   * @returns Hash link to the filtered transaction history.
   */
  function drillHref(type: 'income' | 'expense'): string {
    return `#/wallets/transactions?${new URLSearchParams({ from, to, type }).toString()}`;
  }

  return (
    <div className="reports-page phase2-page">
      <PageHeader
        title="Báo cáo thu chi"
        actions={
          <button
            type="button"
            className="secondary range-pill-button"
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                setRangeOpen(true)
            }
            aria-label="Chọn khoảng ngày báo cáo"
          >
            <Icon name="calendar" />
            <span>
              {formatDate(from)} – {formatDate(to)}
            </span>
            <Icon name="down" />
          </button>
        }
      />

      {invalid && (
        <p role="alert" className="warning">
          {invalid}
        </p>
      )}

      {loadingServer ? (
        <p role="status">Đang tải báo cáo…</p>
      ) : (
        <section className="report-summary" aria-label="Tổng thu chi trong kỳ">
          <FigureRow
            hero={
              <MoneyHero
                label="Chênh lệch Thu − Chi"
                amount={report.net}
                sign="auto"
              />
            }
          >
            <KpiFigure
              label="Tổng thu"
              amount={report.income}
              tone="pos"
              href={drillHref('income')}
              linkLabel="Xem giao dịch thu"
            />
            <KpiFigure
              label="Tổng chi"
              amount={report.expense}
              tone="neg"
              href={drillHref('expense')}
              linkLabel="Xem giao dịch chi"
            />
          </FigureRow>
        </section>
      )}

      {!loadingServer &&
        report.transactions.length === 0 &&
        report.income === 0 &&
        report.expense === 0 && (
          <div className="empty-notice" role="status">
            <p>Không có giao dịch thu chi trong khoảng ngày này.</p>
            <button
              type="button"
              className="secondary"
              onClick={
                /** Open the report range picker from the empty state. @returns No value. */ () =>
                  setRangeOpen(true)
              }
            >
              Đổi khoảng ngày
            </button>
          </div>
        )}

      {hitEntryCap && (
        <p className="empty-notice" role="status">
          Tài khoản có trên 5.000 giao dịch: tổng thu, tổng chi và cơ cấu danh
          mục được tổng hợp trực tiếp từ máy chủ; biểu đồ theo ngày hiển thị tối
          đa 5.000 giao dịch gần nhất.
        </p>
      )}

      {phase2 && (
        <ReportComparison
          state={state}
          from={from}
          to={to}
          currentTotals={
            hitEntryCap && activeGroups
              ? { income: report.income, expense: report.expense }
              : undefined
          }
        />
      )}

      {!loadingServer && (
        <div className="report-charts">
          <CashflowChart report={report} variant="range" />
          <ExpenseBreakdown report={report} onSelect={selectBreakdown} />
        </div>
      )}

      {rangeOpen && (
        <ReportRangeDialog
          from={from}
          to={to}
          maxDate={getLatestReportDate(state)}
          onClose={close}
          onApply={apply}
        />
      )}
    </div>
  );
}
