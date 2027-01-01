/** Purpose: Render the focused one-column Minimalist Mode workspace ("Pumo Tối giản"). */
import { MetaDivider } from '../../components/MetaDivider';
import { useMemo, useState } from 'react';
import type { CSSProperties, FormEvent, JSX } from 'react';
import {
  formatDate,
  getScenarioDate,
  parseCalendarDate,
} from '../../app/domain/dates';
import { formatAmountNumber, formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import { isActivePendingTransaction } from '../../app/domain/phase2-selectors';
import {
  getDefaultReportRange,
  getReport,
  getSummary,
} from '../../app/domain/prototype-selectors';
import {
  getTransferDirections,
  transferLegLabel,
} from '../../app/domain/transfer-display';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type { RoutePath } from '../../app/hash-router';
import type { LedgerState, LedgerTransaction } from '../../app/models/index';
import { useUiPreferences } from '../../app/platform/ui-preferences';
import { BrandLogo } from '../../components/BrandLogo';
import { Icon } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { usePageChrome } from '../../components/page-chrome-context';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { reconcileOverviewBudgets } from '../overview/budget-reconciliation';
import { usePumiPanel } from '../pumi/pumi-panel-context';

export interface MinimalViewProps {
  ledger: LedgerState;
  onExitMinimal: (targetPath?: RoutePath) => void;
  onExpense: () => void;
  onOpenTransaction: (transactionId: string) => void;
  onOpenPendingQueue: () => void;
  stale?: boolean;
}

const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/** Format a calendar date deterministically in Vietnamese without browser timezone drift.
 * @param today Calendar date in YYYY-MM-DD format.
 * @returns Capitalized Vietnamese weekday, day, and month.
 */
function formatMinimalDate(today: string): string {
  const [year = '', month = '', day = ''] = today.split('-');
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const formatted = dateFormatter.format(date);
  return formatted.charAt(0).toLocaleUpperCase('vi-VN') + formatted.slice(1);
}

/** Order transactions by descending occurrence time and identifier.
 * @param left First transaction to compare.
 * @param right Second transaction to compare.
 * @returns Comparison result for newest-first ordering.
 */
function compareRecentTransactions(
  left: LedgerTransaction,
  right: LedgerTransaction,
): number {
  return (
    right.occurredAt.localeCompare(left.occurredAt) ||
    right.id.localeCompare(left.id)
  );
}

/** Describe outstanding actionable work in one concise alert label.
 * @param pendingCount Number of transactions awaiting classification.
 * @param overdueCount Number of recurring occurrences due by today.
 * @returns Vietnamese alert label.
 */
function getAlertLabel(pendingCount: number, overdueCount: number): string {
  if (pendingCount > 0 && overdueCount > 0) {
    return `Có ${pendingCount + overdueCount} việc cần xem`;
  }
  if (pendingCount > 0) {
    return `${pendingCount} giao dịch chờ phân loại`;
  }
  return `${overdueCount} khoản định kỳ đến hạn`;
}

/** Render the focused Minimalist Mode workspace with daily spending guidance and quick actions.
 * @param props Ledger data, navigation callbacks, and freshness state.
 * @returns Minimalist Mode workspace element.
 */
export function MinimalView({
  ledger,
  onExitMinimal,
  onExpense,
  onOpenTransaction,
  onOpenPendingQueue,
  stale = false,
}: MinimalViewProps): JSX.Element {
  const { resolvedTheme, setTheme } = useUiPreferences();
  const activeTheme = useActiveTheme();
  const pageChrome = usePageChrome();
  const pumiPanel = usePumiPanel();
  const [prompt, setPrompt] = useState('');
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const today = getScenarioDate();
  const dateLabel = formatMinimalDate(today);

  const { summary, reconciliation } = useMemo(
    /** Reuse overview reporting and budget reconciliation rules. @returns Current summary and reconciled budgets. */ () => {
      const nextSummary = getSummary(ledger);
      const range = getDefaultReportRange(ledger);
      const report = getReport(ledger, range);
      const nextReconciliation = reconcileOverviewBudgets(
        ledger,
        report,
        report.expense,
      );
      return { summary: nextSummary, reconciliation: nextReconciliation };
    },
    [ledger],
  );

  const { pendingCount, overdueCount, recentTransactions } = useMemo(
    /** Collect actionable counts and the five most recent transactions. @returns Counts and recent transaction rows. */ () => {
      let pending = 0;
      let overdue = 0;

      for (const tx of ledger.transactions) {
        if (isActivePendingTransaction(ledger, tx)) {
          pending += 1;
        }
      }

      for (const occurrence of ledger.occurrences) {
        if (occurrence.status === 'pending' && occurrence.dueDate <= today) {
          overdue += 1;
        }
      }

      const recent = [...ledger.transactions]
        .sort(compareRecentTransactions)
        .slice(0, 5);

      return {
        pendingCount: pending,
        overdueCount: overdue,
        recentTransactions: recent,
      };
    },
    [ledger, today],
  );

  const transferDirections = useMemo(
    /** Resolve human-readable transfer direction labels from ledger sources and transactions. @returns Transfer direction map. */ () =>
      getTransferDirections(ledger),
    [ledger],
  );

  const sourceNames = useMemo(
    /** Map source wallet IDs to display names. @returns Source name lookup map. */ () =>
      new Map(
        ledger.sources.map(
          /** Pair source ID with source name. @param source Source wallet record. @returns ID/name tuple. */ (
            source,
          ) => [source.id, source.name],
        ),
      ),
    [ledger.sources],
  );

  const purposeMap = useMemo(
    /** Map purpose wallet IDs to records for icon and color lookup. @returns Purpose wallet map. */ () =>
      new Map(
        ledger.purposes.map(
          /** Pair purpose ID with purpose record. @param purpose Purpose wallet record. @returns ID/record tuple. */ (
            purpose,
          ) => [purpose.id, purpose],
        ),
      ),
    [ledger.purposes],
  );

  const totalBalance = summary.assets;
  const remainingDays = Math.max(
    1,
    Math.round(
      (parseCalendarDate(ledger.period.end.slice(0, 10)) -
        parseCalendarDate(today)) /
        86_400_000,
    ) + 1,
  );
  const budgetRemaining =
    reconciliation.budgetLimit - reconciliation.budgetSpent;
  const hasBudget = reconciliation.budgetLimit > 0;
  const isOverBudget = budgetRemaining < 0;
  const heroLabel = isOverBudget
    ? 'Đã vượt hạn mức kỳ này'
    : 'Có thể chi hôm nay';
  const heroAmountValue = isOverBudget
    ? Math.abs(budgetRemaining)
    : Math.floor(budgetRemaining / remainingDays);
  const heroAmount = isOverBudget
    ? `−${formatMoney(heroAmountValue)}`
    : formatMoney(heroAmountValue);

  const nextTheme = ({ light: 'warm', warm: 'dark', dark: 'light' } as const)[
    resolvedTheme
  ];
  const themeIcon =
    nextTheme === 'warm' ? 'book' : nextTheme === 'dark' ? 'moon' : 'sun';
  const themeLabel =
    nextTheme === 'warm'
      ? 'Chuyển sang giao diện giấy ấm'
      : nextTheme === 'dark'
        ? 'Chuyển sang giao diện tối'
        : 'Chuyển sang giao diện sáng';

  /** Return to the full workspace.
   * @returns Nothing.
   */
  function handleExitMinimal(): void {
    onExitMinimal();
  }

  /** Advance to the next appearance theme.
   * @returns Nothing.
   */
  function handleCycleTheme(): void {
    setTheme(nextTheme);
  }

  /** Open budget setup in the full workspace.
   * @returns Nothing.
   */
  function handleSetupBudget(): void {
    onExitMinimal('/budgets');
  }

  /** Open the breakdown modal explaining today's spending figure.
   * @returns Nothing.
   */
  function handleOpenBreakdown(): void {
    setBreakdownOpen(true);
  }

  /** Close the breakdown modal.
   * @returns Nothing.
   */
  function handleCloseBreakdown(): void {
    setBreakdownOpen(false);
  }

  /** Open Pumi in receipt-scanning mode.
   * @returns Nothing.
   */
  function handleScanReceipt(): void {
    pumiPanel?.open(undefined, 'capture');
  }

  /** Prioritize pending classifications over recurring obligations.
   * @returns Nothing.
   */
  function handleOpenAlert(): void {
    if (pendingCount > 0) {
      onOpenPendingQueue();
      return;
    }
    onExitMinimal('/recurring');
  }

  /** Open the complete transaction history in full mode.
   * @returns Nothing.
   */
  function handleOpenHistory(): void {
    onExitMinimal('/wallets/transactions');
  }

  /** Keep the Pumi composer text synchronized.
   * @param event Input event from the text field.
   * @returns Nothing.
   */
  function handlePromptChange(event: FormEvent<HTMLInputElement>): void {
    setPrompt(event.currentTarget.value);
  }

  /** Submit the question to Pumi and clear the composer field.
   * @param event Form submission event.
   * @returns Nothing.
   */
  function handleAskPumi(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    pumiPanel?.open(prompt.trim() || undefined, 'text');
    setPrompt('');
  }

  /** Close the breakdown modal before opening the pending classification queue.
   * @returns Nothing.
   */
  function handleBreakdownPending(): void {
    setBreakdownOpen(false);
    onOpenPendingQueue();
  }

  /** Render one recent transaction row with semantic icon, subtitle, and signed amount.
   * @param tx Ledger transaction record.
   * @returns Interactive transaction button row.
   */
  function renderRecentTransaction(tx: LedgerTransaction): JSX.Element {
    const purpose = purposeMap.get(tx.purposeId);
    const iconName = tx.internal
      ? 'swap'
      : purpose
        ? getWalletIconName(purpose)
        : tx.type === 'income'
          ? 'income'
          : 'expense';
    const color = tx.internal
      ? 'var(--ink-3)'
      : tx.type === 'income'
        ? 'var(--pos)'
        : purpose
          ? displayColor(purpose.color, activeTheme)
          : 'var(--brand-text)';
    const sourceLabel = sourceNames.get(tx.sourceId) ?? '';
    const date = formatDate(tx.occurredAt.slice(0, 10));
    const subParts = tx.internal
      ? [transferDirections.get(tx.transferId ?? '') ?? sourceLabel]
      : [purpose?.name, sourceLabel];
    const subLabel = subParts.filter(Boolean).join(' · ');
    const label =
      tx.note || (tx.internal ? transferLegLabel(tx.type) : 'Giao dịch');
    const isIncome = tx.type === 'income' && !tx.internal;
    const amount = `${tx.type === 'income' ? '+' : '−'}${formatMoney(tx.amount)}`;

    /** Open this transaction's quick-detail modal in place.
     * @returns Nothing.
     */
    function handleOpenTx(): void {
      onOpenTransaction(tx.id);
    }

    return (
      <button
        key={tx.id}
        type="button"
        className="minimal-tx-row"
        onClick={handleOpenTx}
      >
        <span
          className="minimal-tx-icon"
          style={{ '--c': color } as CSSProperties}
        >
          <Icon name={iconName} />
        </span>
        <span className="minimal-tx-meta">
          <strong>{label}</strong>
          <small>
            <time dateTime={tx.occurredAt.slice(0, 10)}>{date}</time>
            {subLabel && (
              <>
                <MetaDivider />
                {subLabel}
              </>
            )}
          </small>
        </span>
        <span className={`minimal-tx-amount${isIncome ? ' is-income' : ''}`}>
          {amount}
        </span>
      </button>
    );
  }

  return (
    <div className="minimal-view">
      <header className="minimal-topbar">
        <a href="#/overview" aria-label="Pumo">
          <BrandLogo className="brand-logo" width={104} height={34} />
        </a>

        <div className="minimal-topbar-actions">
          <button
            type="button"
            className="minimal-exit-button"
            onClick={handleExitMinimal}
            aria-label="Chuyển sang giao diện đầy đủ"
            title="Chuyển sang giao diện đầy đủ"
          >
            <Icon name="maximize" />
            <span>Đầy đủ</span>
          </button>
          <button
            type="button"
            className="header-round minimal-theme"
            onClick={handleCycleTheme}
            aria-label={themeLabel}
            title={themeLabel}
          >
            <Icon name={themeIcon} />
          </button>
          {pageChrome?.bell}
        </div>
      </header>

      <main className="minimal-main">
        <p className="minimal-date">{dateLabel}</p>

        <section className="minimal-hero" aria-label="Tổng quan tài chính">
          {!hasBudget ? (
            <>
              <div className="minimal-hero-label">Tổng dư</div>
              <div className="minimal-hero-amount-static">
                {formatAmountNumber(totalBalance)}
                <span className="minimal-hero-cur">₫</span>
              </div>
              <button
                type="button"
                className="minimal-setup-link"
                onClick={handleSetupBudget}
              >
                Thiết lập ngân sách →
              </button>
            </>
          ) : (
            <>
              <div className="minimal-hero-label">{heroLabel}</div>
              <button
                type="button"
                className="minimal-hero-trigger"
                onClick={handleOpenBreakdown}
                aria-haspopup="dialog"
                aria-expanded={breakdownOpen}
              >
                <span
                  className={`minimal-hero-amount${isOverBudget ? ' is-over' : ''}`}
                >
                  {isOverBudget ? '−' : ''}
                  {formatAmountNumber(heroAmountValue)}
                  <span className="minimal-hero-cur">₫</span>
                </span>
                <span className="minimal-hero-hint">Chạm để xem cách tính</span>
              </button>
              <div className="minimal-secondary-balance">
                Tổng dư · {formatMoney(totalBalance)}
              </div>
            </>
          )}

          {stale && (
            <div className="minimal-stale-note" role="status">
              <Icon name="info" />
              <span>Số liệu có thể chưa cập nhật.</span>
            </div>
          )}
        </section>

        <div className="minimal-actions">
          <button
            type="button"
            className="minimal-action-primary"
            onClick={onExpense}
          >
            <Icon name="plus" />
            <span>Ghi nhanh</span>
          </button>
          <button
            type="button"
            className="minimal-action-secondary"
            onClick={handleScanReceipt}
          >
            <Icon name="camera" />
            <span>Quét hóa đơn</span>
          </button>
        </div>

        {(pendingCount > 0 || overdueCount > 0) && (
          <button
            type="button"
            className="minimal-alert-row"
            onClick={handleOpenAlert}
          >
            <Icon name="info" />
            <span>{getAlertLabel(pendingCount, overdueCount)}</span>
            <Icon name="arrow" />
          </button>
        )}

        <section
          className="minimal-recent"
          aria-labelledby="minimal-recent-title"
        >
          <div className="minimal-recent-head">
            <h2 id="minimal-recent-title">Gần đây</h2>
            <button type="button" onClick={handleOpenHistory}>
              Xem thêm →
            </button>
          </div>

          {recentTransactions.length > 0 ? (
            <div className="minimal-tx-list">
              {recentTransactions.map(renderRecentTransaction)}
            </div>
          ) : (
            <p className="minimal-empty">Chưa có giao dịch nào.</p>
          )}
        </section>
      </main>

      <div className="minimal-pumi-bar-wrap">
        <form className="minimal-pumi-bar" onSubmit={handleAskPumi}>
          <Icon name="sparkles" />
          <input
            type="text"
            placeholder="Hỏi Pumi điều gì đó..."
            aria-label="Hỏi Pumi"
            value={prompt}
            onChange={handlePromptChange}
          />
          <button
            type="submit"
            className="minimal-pumi-send"
            aria-label="Gửi cho Pumi"
          >
            <Icon name="send" />
          </button>
        </form>
      </div>

      {breakdownOpen && hasBudget && (
        <Modal title="Cách tính hôm nay" onClose={handleCloseBreakdown}>
          <div className="minimal-breakdown">
            <div className="minimal-breakdown-summary">
              <span>{heroLabel}</span>
              <strong>{heroAmount}</strong>
            </div>

            <div className="minimal-breakdown-list">
              <div className="minimal-breakdown-row">
                <span>Hạn mức kỳ này</span>
                <strong>{formatMoney(reconciliation.budgetLimit)}</strong>
              </div>
              <div className="minimal-breakdown-row">
                <span>Đã chi trong ngân sách</span>
                <strong>{formatMoney(reconciliation.budgetSpent)}</strong>
              </div>
              <div className="minimal-breakdown-row">
                <span>{isOverBudget ? 'Đã vượt' : 'Còn lại'}</span>
                <strong>{formatMoney(Math.abs(budgetRemaining))}</strong>
              </div>
              <div className="minimal-breakdown-row">
                <span>Số ngày còn lại (tính cả hôm nay)</span>
                <strong>{remainingDays}</strong>
              </div>
            </div>

            {reconciliation.budgetedPurposes.length > 0 && (
              <div className="minimal-breakdown-list">
                {reconciliation.budgetedPurposes.map(
                  /** Render remaining allowance and limit for one budgeted purpose wallet. @param row Reconciled purpose row. @returns Breakdown row element. */ (
                    row,
                  ) => (
                    <div className="minimal-breakdown-row" key={row.purpose.id}>
                      <span>{row.purpose.name}</span>
                      <strong>
                        {formatMoney(row.budget.remaining)} /{' '}
                        {formatMoney(row.budget.limit)}
                      </strong>
                    </div>
                  ),
                )}
              </div>
            )}

            <p className="minimal-breakdown-note">
              Đây là mức chi gợi ý từ các ví mục đích có đặt hạn mức, không bao
              gồm mục tiêu tiết kiệm.
            </p>

            {reconciliation.pending.count > 0 && (
              <button
                type="button"
                className="minimal-breakdown-alert"
                onClick={handleBreakdownPending}
              >
                Còn {reconciliation.pending.count} giao dịch chờ phân loại (
                {formatMoney(reconciliation.pending.total)}). Xem ngay →
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
