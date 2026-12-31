/** Purpose: Render source, purpose, archived and pending wallet card grids with explicit props and callbacks. */
import { useState, type CSSProperties, type JSX, type RefObject } from 'react';
import { apiMode } from '../../app/data/api-client';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import {
  isUnusedPurposeWallet,
  matchClassificationRule,
} from '../../app/domain/classification-rules';
import { formatDate, getScenarioDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  countsTowardsAssets,
  getLedgerBudget,
  getLedgerReport,
  getLedgerSourceBalance,
  getWalletRestoreDaysRemaining,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { Sparkline } from '../../components/Sparkline';
import { SePayReconcileForm } from './SePayReconcileForm';
import { sourceTypeLabel, walletIcon } from './wallet-helpers';
import { getSourceDailyBalances } from './wallet-series';
import type { Dialog, Wallet, WalletSection } from './wallet-types';

export interface WalletCardGridProps {
  section: Exclude<WalletSection, 'transactions'>;
  ledger: LedgerState;
  sources: LedgerSource[];
  purposes: LedgerPurpose[];
  budgets: ReadonlyMap<string, ReturnType<typeof getLedgerBudget>>;
  archived: Wallet[];
  waiting: LedgerTransaction[];
  focusedSourceId: string;
  focusedSourceRef: RefObject<HTMLElement | null>;
  pending: boolean;
  onOpenDialog: (
    kind: Dialog['kind'],
    wallet?: Wallet,
    transaction?: LedgerTransaction,
  ) => void;
  onTriggerLifecycle: (
    walletId: string,
    action:
      | 'archive'
      | 'pause'
      | 'resume'
      | 'restore'
      | 'delete-archived'
      | 'delete-purpose',
  ) => void;
  onSyncSource: (source: LedgerSource) => Promise<void>;
  onConfirmSePayBalance: (
    source: LedgerSource,
    confirmedBalanceVnd: number,
  ) => Promise<void>;
  onUnlinkSource: (command: FinanceCommand) => void;
  onQuickClassify: (command: FinanceCommand) => Promise<void>;
}

/** Labels the recording mode of a source wallet. @param source Source wallet. @returns The manual, linked or reconciliation label. */
function sourceModeLabel(source: LedgerSource): string {
  if (source.mode !== 'linked') return 'Ghi thủ công';
  return source.awaitingReconciliation ? 'Chờ đối soát' : 'Đã liên kết';
}

/** Describe current spending without drawing a full bar for an unallocated wallet.
 * @param props Current expense envelope.
 * @returns Balance, spending detail and an accessible usage indicator when funded.
 */
function PurposeBudget({
  budget,
}: {
  budget: ReturnType<typeof getLedgerBudget>;
}): JSX.Element {
  const exceeded = budget.over > 0;
  const used =
    budget.ratio === null
      ? null
      : Math.floor((budget.spent * 100) / budget.limit);
  return (
    <div
      className="purpose-amounts"
      data-status={exceeded ? 'over' : budget.status}
    >
      <div className="purpose-figure">
        <div>
          <p className="caption">
            {exceeded ? 'Vượt ngân sách' : 'Còn lại kỳ này'}
          </p>
          <p className="wallet-card-balance">
            {formatMoney(exceeded ? budget.over : budget.remaining)}
          </p>
        </div>
        {used !== null && (
          <span className="purpose-percent">{used}% đã dùng</span>
        )}
      </div>
      {used === null ? (
        <p className="purpose-details">
          {budget.spent > 0
            ? 'Đã chi khi chưa phân bổ'
            : 'Chưa phân bổ ngân sách'}
        </p>
      ) : (
        <>
          <div
            className="purpose-meter"
            role="meter"
            aria-label="Ngân sách đã dùng"
            aria-valuenow={Math.min(100, used)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${formatMoney(budget.spent)} trên ${formatMoney(budget.limit)}`}
          >
            <span
              style={{ width: `${Math.min(100, (budget.ratio ?? 0) * 100)}%` }}
            />
          </div>
          <p className="purpose-details">
            Đã chi <strong>{formatMoney(budget.spent)}</strong> /{' '}
            {formatMoney(budget.limit)}
          </p>
        </>
      )}
    </div>
  );
}

/** Show only realized income from the selected period, with no implied target.
 * @param props Filtered ledger report and wallet identity.
 * @returns Income total, trend and recency.
 */
function PurposeIncome({
  report,
  color,
  name,
}: {
  report: ReturnType<typeof getLedgerReport>;
  color: string;
  name: string;
}): JSX.Element {
  const today = getScenarioDate();
  const values: number[] = [];
  let latest: LedgerTransaction | undefined;
  for (const tx of report.transactions) {
    if (!latest || Date.parse(tx.occurredAt) > Date.parse(latest.occurredAt))
      latest = tx;
  }
  for (const day of report.intervals) {
    if (day.to <= today) values.push(day.cumulativeIncome);
  }
  return (
    <div className="purpose-amounts">
      <div className="purpose-figure">
        <div>
          <p className="caption">
            {report.transactions.length} khoản thu kỳ này
          </p>
          <p className="wallet-card-balance">{formatMoney(report.income)}</p>
        </div>
        {values.length > 1 && (values.at(-1) ?? 0) > 0 && (
          <Sparkline
            values={values}
            color={color}
            label={`Thu nhập lũy kế · ${name}`}
          />
        )}
      </div>
      <p className="purpose-details">
        {latest ? (
          <>
            Gần nhất <strong>{formatMoney(latest.amount)}</strong> ·{' '}
            {formatDate(latest.occurredAt.slice(0, 10))}
          </>
        ) : (
          'Chưa có khoản thu trong kỳ'
        )}
      </p>
    </div>
  );
}

/** Renders the card grid for active sources, purposes, archived wallets or pending synced transactions.
 * @param props Derived wallet lists, focus ref and parent callbacks.
 * @returns Card grid section.
 */
export function WalletCardGrid({
  section,
  ledger,
  sources,
  purposes,
  budgets,
  archived,
  waiting,
  focusedSourceId,
  focusedSourceRef,
  pending,
  onOpenDialog,
  onTriggerLifecycle,
  onSyncSource,
  onConfirmSePayBalance,
  onUnlinkSource,
  onQuickClassify,
}: WalletCardGridProps): JSX.Element {
  const activeTheme = useActiveTheme();
  const [draftSelections, setDraftSelections] = useState<
    Record<string, string>
  >({});
  const [showRules, setShowRules] = useState(false);

  const activeExpensePurposes = ledger.purposes.filter(
    /** Keeps active expense purpose wallets for inline classification. @param purpose Purpose wallet. @returns Match flag. */ (
      purpose,
    ) =>
      purpose.status === 'active' &&
      purpose.active &&
      purpose.kind === 'expense',
  );
  const activeExpensePurposeIds = new Set(
    activeExpensePurposes.map(
      /** Extracts purpose ID. @param purpose Purpose wallet. @returns Purpose ID. */ (
        purpose,
      ) => purpose.id,
    ),
  );
  const rules = ledger.classificationRules ?? [];

  /** Resolves the selected or rule-suggested purpose ID for a pending expense row.
   * @param tx Pending ledger transaction.
   * @returns Selected purpose ID and optional matched rule.
   */
  function resolveDraftPurpose(tx: LedgerTransaction): {
    purposeId: string;
    matchedPattern: string | undefined;
  } {
    const matched = matchClassificationRule(rules, tx, activeExpensePurposeIds);
    const rawDraft = draftSelections[tx.id];
    const hasValidDraft =
      rawDraft !== undefined &&
      (rawDraft === '' || activeExpensePurposeIds.has(rawDraft));
    const chosen = hasValidDraft ? rawDraft : (matched?.purposeId ?? '');
    return { purposeId: chosen, matchedPattern: matched?.pattern };
  }

  /** Clears handled transaction IDs from inline draft selections after a successful save.
   * @param ids Transaction IDs that were committed.
   * @returns Nothing.
   */
  function clearDrafts(ids: readonly string[]): void {
    setDraftSelections(
      /** Removes committed IDs without dropping untouched drafts. @param prev Previous selections. @returns Updated map. */ (
        prev,
      ) => {
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      },
    );
  }
  /** Handles source card for the current view.
   * @param source Source wallet.
   * @returns Rendered interface.
   */
  function sourceCard(source: LedgerSource): JSX.Element {
    const balance = getLedgerSourceBalance(ledger, source.id);
    const included = countsTowardsAssets(source);
    const reconcile =
      source.mode === 'linked' &&
      source.provider === 'sepay' &&
      source.awaitingReconciliation;
    const canReceive =
      source.mode === 'manual' &&
      source.active &&
      sources.some(
        /** Check for a different manual wallet to pay from. @param other Candidate source. @returns Whether eligible. */
        (other) =>
          other.id !== source.id && other.active && other.mode === 'manual',
      );
    const isFocused = source.id === focusedSourceId;

    const walletColor = displayColor(source.color, activeTheme);
    const txCount = ledger.transactions.filter(
      /** Count transactions belonging to this source wallet. @param tx Transaction row. @returns Match flag. */ (
        tx,
      ) => tx.sourceId === source.id,
    ).length;
    const sparkValues =
      txCount > 0 && !ledger.hitEntryCap
        ? getSourceDailyBalances(
            ledger,
            source.id,
            ledger.period,
            getScenarioDate(),
          )
        : [];
    const change = (sparkValues.at(-1) ?? 0) - (sparkValues[0] ?? 0);
    return (
      <article
        ref={isFocused ? focusedSourceRef : undefined}
        className={`card phase2-wallet wallet-card-clean${isFocused ? ' is-focused-target' : ''}`}
        style={{ '--wallet-color': walletColor } as CSSProperties}
        key={source.id}
      >
        <div className="wallet-card-top">
          <div className="wallet-card-identity">
            <button
              type="button"
              className="wallet-icon-pill"
              aria-label="Đổi biểu tượng & màu sắc"
              title="Đổi biểu tượng & màu sắc"
              onClick={
                /** Open appearance customization dialog for this source wallet. @returns No value. */ () =>
                  onOpenDialog('customize', source)
              }
            >
              <Icon name={walletIcon(source.icon)} />
            </button>
            <div>
              <h2>
                <button
                  type="button"
                  className="wallet-name-button"
                  title="Sửa thông tin ví"
                  onClick={
                    /** Open edit dialog for this source wallet. @returns No value. */ () =>
                      onOpenDialog('source', source)
                  }
                >
                  {source.name}
                </button>
              </h2>
              <p className="caption">
                <span className="meta-phrase">
                  {sourceTypeLabel(source.sourceType)}
                </span>{' '}
                <span
                  className="meta-phrase wallet-mode"
                  data-waiting={source.awaitingReconciliation}
                  data-linked={
                    source.mode === 'linked' && !source.awaitingReconciliation
                  }
                >
                  {sourceModeLabel(source)}
                </span>
              </p>
            </div>
          </div>
          <ActionPopover label={`Tùy chọn ví ${source.name}`}>
            {
              /** Runs the callback for the current operation. @param closeMenu Callback that closes the active menu. @returns Rendered interface. */ (
                closeMenu,
              ) => (
                <div className="popover-action-list">
                  <button
                    type="button"
                    className="popover-action-item popover-action-danger"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () => {
                        closeMenu();
                        onTriggerLifecycle(source.id, 'archive');
                      }
                    }
                  >
                    <Icon name="archive" /> Lưu trữ / Xóa ví
                  </button>
                </div>
              )
            }
          </ActionPopover>
        </div>

        <div className="source-balance">
          <div>
            <p className="wallet-card-balance">{formatMoney(balance)}</p>
            {ledger.hitEntryCap ? (
              <p className="wallet-empty-note">Lịch sử chưa đầy đủ</p>
            ) : txCount === 0 ? (
              <p className="wallet-empty-note">Chưa có giao dịch</p>
            ) : (
              sparkValues.length > 1 && (
                <p
                  className="wallet-delta"
                  data-direction={
                    change > 0 ? 'up' : change < 0 ? 'down' : undefined
                  }
                >
                  <span>
                    {change > 0 ? '+' : ''}
                    {formatMoney(change)}
                  </span>{' '}
                  so với {formatDate(ledger.period.start).slice(0, 5)}
                </p>
              )
            )}
          </div>
          {sparkValues.length > 1 && (
            <Sparkline
              values={sparkValues}
              color={walletColor}
              label={`Biến động số dư ${source.name}`}
            />
          )}
        </div>
        {!included && (
          <p className="source-excluded">
            <Icon name="info" />
            Chưa tính vào tổng tài sản
          </p>
        )}
        {source.balanceConfirmedAt && !reconcile && (
          <p className="caption">
            Xác nhận gần nhất:{' '}
            {new Date(source.balanceConfirmedAt).toLocaleString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh',
            })}
          </p>
        )}

        {reconcile && (
          <SePayReconcileForm
            source={source}
            pending={pending}
            onConfirm={
              /** Confirms the typed bank balance. @param value Confirmed balance in VND. @returns No value. */ (
                value,
              ) => void onConfirmSePayBalance(source, value)
            }
          />
        )}

        <div className="wallet-card-footer source-footer">
          <div className="wallet-card-footer-actions">
            {txCount === 0 && !ledger.hitEntryCap && canReceive && (
              <button
                type="button"
                className="secondary compact-button"
                onClick={
                  /** Open transfer dialog to fund an empty wallet. @returns Nothing. */ () =>
                    onOpenDialog('transfer', source)
                }
              >
                Chuyển tiền vào
              </button>
            )}
            {source.mode === 'manual' ? (
              <button
                type="button"
                className="secondary compact-button"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    onOpenDialog('link', source)
                }
              >
                Liên kết tài khoản
              </button>
            ) : (
              <button
                type="button"
                className="secondary compact-button"
                disabled={pending}
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    void onSyncSource(source)
                }
              >
                {apiMode
                  ? source.provider === 'sepay'
                    ? 'Đồng bộ SePay'
                    : 'Đồng bộ XePay'
                  : 'Đồng bộ mô phỏng'}
              </button>
            )}
            {source.mode === 'linked' && source.linkedAccountId && (
              <button
                type="button"
                className="secondary compact-button"
                disabled={
                  pending ||
                  (source.awaitingReconciliation && source.provider !== 'sepay')
                }
                title={
                  source.awaitingReconciliation && source.provider !== 'sepay'
                    ? 'Đồng bộ thành công trước khi ngắt liên kết'
                    : undefined
                }
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    onUnlinkSource({
                      type: 'unlinkSource',
                      walletId: source.id,
                      accountId: source.linkedAccountId!,
                      balance: source.linkedBalance ?? 0,
                    })
                }
              >
                Ngắt liên kết
              </button>
            )}
            {(txCount > 0 || ledger.hitEntryCap) && (
              <a
                className="subtle-link"
                href={`#/wallets/transactions?sourceId=${encodeURIComponent(source.id)}`}
              >
                Xem giao dịch{' '}
                {!ledger.hitEntryCap && (
                  <span className="source-count">{txCount}</span>
                )}{' '}
                <Icon name="arrow" />
              </a>
            )}
          </div>
        </div>
      </article>
    );
  }

  /** Handles purpose card for the current view.
   * @param purpose Purpose wallet.
   * @returns Rendered interface.
   */
  function purposeCard(purpose: LedgerPurpose): JSX.Element {
    const budget = budgets.get(purpose.id);
    const txCount = ledger.transactions.filter(
      /** Count transactions assigned to this purpose wallet. @param tx Transaction row. @returns Match flag. */ (
        tx,
      ) => tx.purposeId === purpose.id,
    ).length;

    const income =
      purpose.active && purpose.kind === 'income' && !ledger.hitEntryCap
        ? getLedgerReport(ledger, {
            from: ledger.period.start,
            to: ledger.period.end,
            purposeId: purpose.id,
            type: 'income',
          })
        : null;
    const purposeColor = displayColor(purpose.color, activeTheme);
    return (
      <article
        className={`card phase2-wallet wallet-card-clean${purpose.active ? '' : ' phase2-wallet--paused'}`}
        style={{ '--wallet-color': purposeColor } as CSSProperties}
        key={purpose.id}
      >
        <div className="wallet-card-top">
          <div className="wallet-card-identity">
            <button
              type="button"
              className="wallet-icon-pill"
              style={{ color: purposeColor }}
              aria-label="Đổi biểu tượng & màu sắc"
              title="Đổi biểu tượng & màu sắc"
              onClick={
                /** Open appearance customization dialog for this purpose wallet. @returns No value. */ () =>
                  onOpenDialog('customize', purpose)
              }
            >
              <Icon name={walletIcon(purpose.icon)} />
            </button>
            <div>
              <h2>
                <button
                  type="button"
                  className="wallet-name-button"
                  title="Sửa tên mục đích"
                  onClick={
                    /** Open edit dialog for this purpose wallet. @returns No value. */ () =>
                      onOpenDialog('purpose', purpose)
                  }
                >
                  {purpose.name}
                </button>
              </h2>
              <div className="wallet-status">
                <span className="caption">
                  {purpose.kind === 'expense' ? 'Ví chi' : 'Ví thu'}
                </span>
                <span
                  className={`phase2-badge${purpose.active ? '' : ' phase2-badge--closed'}`}
                >
                  {purpose.active ? 'Đang dùng' : 'Tạm ngưng'}
                </span>
              </div>
            </div>
          </div>

          <ActionPopover label={`Tùy chọn mục đích ${purpose.name}`}>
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
                        onTriggerLifecycle(
                          purpose.id,
                          purpose.active ? 'pause' : 'resume',
                        );
                      }
                    }
                  >
                    <Icon name={purpose.active ? 'pause' : 'play'} />
                    {purpose.active ? 'Tạm ngưng sử dụng' : 'Kích hoạt lại'}
                  </button>
                  {!apiMode && (
                    <>
                      <hr className="popover-divider" />
                      <button
                        type="button"
                        className="popover-action-item popover-action-danger"
                        onClick={
                          /** Handles activation of this control. @returns No value. */ () => {
                            closeMenu();
                            onTriggerLifecycle(purpose.id, 'archive');
                          }
                        }
                      >
                        <Icon name="archive" /> Lưu trữ / Xóa ví
                      </button>
                    </>
                  )}
                  {isUnusedPurposeWallet(ledger, purpose.id) && (
                    <>
                      <hr className="popover-divider" />
                      <button
                        type="button"
                        className="popover-action-item popover-action-danger"
                        onClick={
                          /** Opens confirmation to permanently delete an unused purpose wallet. @returns No value. */ () => {
                            closeMenu();
                            onTriggerLifecycle(purpose.id, 'delete-purpose');
                          }
                        }
                      >
                        <Icon name="archive" /> Xóa vĩnh viễn
                      </button>
                    </>
                  )}
                </div>
              )
            }
          </ActionPopover>
        </div>

        {purpose.active && budget && <PurposeBudget budget={budget} />}
        {income && (
          <PurposeIncome
            report={income}
            color={purposeColor}
            name={purpose.name}
          />
        )}
        {purpose.active && purpose.kind === 'income' && ledger.hitEntryCap && (
          <p className="caption">Chưa đủ dữ liệu để tính tổng thu trong kỳ.</p>
        )}
        <div className="wallet-card-footer">
          {!purpose.active && (
            <button
              type="button"
              className="wallet-resume"
              disabled={pending}
              aria-label={`Kích hoạt lại ${purpose.name}`}
              onClick={
                /** Review activation for this paused purpose. @returns Nothing. */ () =>
                  onTriggerLifecycle(purpose.id, 'resume')
              }
            >
              <Icon name="play" /> Kích hoạt lại
            </button>
          )}
          {!purpose.active && budget && budget.spent > 0 && (
            <span className="wallet-tx-count">
              Đã chi {formatMoney(budget.spent)} kỳ này
            </span>
          )}
          {!ledger.hitEntryCap && (
            <span className="wallet-tx-count">{txCount} giao dịch</span>
          )}
          <a
            className="subtle-link"
            href={`#/wallets/transactions?purposeId=${encodeURIComponent(purpose.id)}`}
          >
            Xem giao dịch <Icon name="arrow" />
          </a>
        </div>
      </article>
    );
  }

  /** Handles archived card for the current view.
   * @param wallet Wallet being accessed.
   * @returns Rendered interface.
   */
  function archivedCard(wallet: Wallet): JSX.Element {
    const days = getWalletRestoreDaysRemaining(ledger, wallet);
    const typeLabel =
      'sourceType' in wallet
        ? sourceTypeLabel(wallet.sourceType)
        : wallet.kind === 'expense'
          ? 'Mục đích chi'
          : 'Mục đích thu';
    const recoverable = wallet.status === 'archived' && days > 0;
    return (
      <article className="ledger-row wallet-inbox-row" key={wallet.id}>
        <span
          className="ledger-icon"
          style={{
            color: recoverable
              ? displayColor(wallet.color, activeTheme)
              : 'var(--ink-3)',
          }}
        >
          <Icon name={recoverable ? walletIcon(wallet.icon) : 'archive'} />
        </span>
        <div className="ledger-copy">
          <div className="ledger-title">
            <h2>{recoverable ? wallet.name : 'Ví đã xóa'}</h2>
            {recoverable && typeLabel !== wallet.name && (
              <span className="phase2-badge">{typeLabel}</span>
            )}
          </div>
          <p className="ledger-meta">
            {recoverable && 'sourceType' in wallet && (
              <span>{sourceModeLabel(wallet)}</span>
            )}
            <span>
              {recoverable
                ? `Còn ${days} ngày để khôi phục`
                : 'Đã hết hạn khôi phục. Lịch sử giao dịch vẫn được giữ.'}
            </span>
          </p>
        </div>
        {recoverable && (
          <div className="ledger-amount">
            {'sourceType' in wallet
              ? formatMoney(getLedgerSourceBalance(ledger, wallet.id))
              : wallet.kind === 'expense' && (
                  <>
                    {' '}
                    <small>Còn lại kỳ này</small>
                    {formatMoney(getLedgerBudget(ledger, wallet.id).remaining)}
                  </>
                )}
          </div>
        )}
        {recoverable && (
          <div className="phase2-actions">
            <button
              type="button"
              className="secondary compact-button"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  onTriggerLifecycle(wallet.id, 'restore')
              }
            >
              Khôi phục ví
            </button>
            {'sourceType' in wallet && (
              <button
                type="button"
                className="secondary compact-button popover-action-danger"
                onClick={
                  /** Opens permanent deletion review for this archived source wallet. @returns No value. */ () =>
                    onTriggerLifecycle(wallet.id, 'delete-archived')
                }
              >
                Xóa vĩnh viễn
              </button>
            )}
          </div>
        )}
      </article>
    );
  }

  /** Handles pending card for the current view.
   * @param transaction Ledger transaction.
   * @returns Rendered interface.
   */
  function pendingCard(transaction: LedgerTransaction): JSX.Element {
    const source = ledger.sources.find(
      /** Matches the record being looked up.
       * @param item Current item in the collection.
       * @returns Whether the record matches.
       */
      (item) => item.id === transaction.sourceId,
    );
    const isActiveSource = source?.status === 'active';
    const isExpense = transaction.type === 'expense';
    const { purposeId, matchedPattern } = resolveDraftPurpose(transaction);
    return (
      <article className="ledger-row wallet-inbox-row" key={transaction.id}>
        <span
          className="ledger-icon"
          style={{
            color:
              transaction.type === 'income'
                ? 'var(--pos)'
                : 'var(--chart-series-expense)',
          }}
        >
          <Icon name={transaction.type === 'income' ? 'income' : 'expense'} />
        </span>
        <div className="ledger-copy">
          <div className="ledger-title">
            <h2>{transaction.note || 'Biến động đồng bộ'}</h2>
          </div>
          <p className="ledger-meta">
            <span>{source?.name ?? 'Ví liên kết'}</span>
            <span>{formatDate(transaction.occurredAt.slice(0, 10))}</span>
            {matchedPattern && isActiveSource && (
              <span className="phase2-badge">
                Gợi ý theo quy tắc: {matchedPattern}
              </span>
            )}
          </p>
          {source?.status === 'archived' && (
            <p className="ledger-meta">
              Ví nguồn đang lưu trữ.{' '}
              <a className="subtle-link" href="#/wallets/archived">
                Khôi phục ví để phân loại
              </a>
            </p>
          )}
        </div>
        <strong
          className={`ledger-amount${transaction.type === 'income' ? ' money-positive' : ''}`}
        >
          {transaction.type === 'income' ? '+' : '−'}
          {formatMoney(transaction.amount)}
        </strong>
        <div className="phase2-actions wallet-pending-actions">
          {isActiveSource && isExpense && activeExpensePurposes.length > 0 && (
            <select
              className="wallet-pending-select"
              aria-label={`Chọn ví mục đích cho ${transaction.note || 'giao dịch'}`}
              value={purposeId}
              disabled={pending}
              onChange={
                /** Updates inline purpose selection for this row. @param event Select change event. @returns No value. */ (
                  event,
                ) =>
                  setDraftSelections(
                    /** Merges row selection into state map. @param prev Previous selections. @returns Updated map. */ (
                      prev,
                    ) => ({
                      ...prev,
                      [transaction.id]: event.target.value,
                    }),
                  )
              }
            >
              <option value="">Chọn ví mục đích…</option>
              {activeExpensePurposes.map(
                /** Renders an expense purpose option. @param purpose Purpose wallet. @returns Option element. */ (
                  purpose,
                ) => (
                  <option key={purpose.id} value={purpose.id}>
                    {purpose.name}
                  </option>
                ),
              )}
            </select>
          )}
          {isActiveSource && isExpense && purposeId && (
            <button
              type="button"
              className="primary compact-button"
              disabled={pending}
              onClick={
                /** Approves the selected purpose inline without opening a popup. @returns No value. */ async () => {
                  try {
                    await onQuickClassify({
                      type: 'classifyTransaction',
                      transactionId: transaction.id,
                      purposeId,
                      operationId: crypto.randomUUID(),
                    });
                    clearDrafts([transaction.id]);
                  } catch {
                    // Error banner is surfaced by WalletManager; keep user draft for retry.
                  }
                }
              }
            >
              Duyệt
            </button>
          )}
          {isActiveSource && !isExpense && apiMode && (
            <button
              type="button"
              className="primary compact-button"
              disabled={pending}
              onClick={
                /** Confirms a synced income entry inline. @returns No value. */ () =>
                  void onQuickClassify({
                    type: 'classifyTransaction',
                    transactionId: transaction.id,
                    operationId: crypto.randomUUID(),
                  })
              }
            >
              Xác nhận thu
            </button>
          )}
          {isActiveSource && (
            <button
              type="button"
              className="secondary compact-button"
              disabled={pending}
              onClick={
                /** Skips this pending entry without assigning a purpose wallet. @returns No value. */ async () => {
                  try {
                    await onQuickClassify({
                      type: 'classifyTransaction',
                      transactionId: transaction.id,
                      skip: true,
                      operationId: crypto.randomUUID(),
                    });
                    clearDrafts([transaction.id]);
                  } catch {
                    // Error banner is surfaced by WalletManager; keep user draft for retry.
                  }
                }
              }
            >
              Bỏ qua
            </button>
          )}
          <button
            type="button"
            className="secondary compact-button"
            disabled={!isActiveSource || pending}
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                onOpenDialog('classify', undefined, transaction)
            }
          >
            Phân loại ngay
          </button>
        </div>
      </article>
    );
  }

  if (section === 'purposes' && purposes.length) {
    const active = purposes.filter(
      /** Keep enabled purposes in the main grid. @param item Purpose. @returns Enabled flag. */ (
        item,
      ) => item.active,
    );
    const paused = purposes.filter(
      /** Keep paused purposes accessible below active wallets. @param item Purpose. @returns Paused flag. */ (
        item,
      ) => !item.active,
    );
    return (
      <>
        {active.length > 0 && (
          <section className="wallet-group">
            <h2 className="wallet-group-title">
              Đang sử dụng <span>{active.length}</span>
            </h2>
            <div className="phase2-grid wallet-collection">
              {active.map(purposeCard)}
            </div>
          </section>
        )}
        {paused.length > 0 && (
          <section className="wallet-group">
            <h2 className="wallet-group-title">
              Ví tạm ngưng <span>{paused.length}</span>
            </h2>
            <div className="phase2-grid wallet-paused-list">
              {paused.map(purposeCard)}
            </div>
          </section>
        )}
      </>
    );
  }
  if (section === 'sources' && sources.length) {
    return (
      <section className="wallet-group">
        <h2 className="wallet-group-title">
          Ví nguồn của bạn <span>{sources.length}</span>
        </h2>
        <div className="phase2-grid wallet-collection source-collection">
          {sources.map(sourceCard)}
        </div>
      </section>
    );
  }

  const batchItems =
    section === 'pending'
      ? waiting.flatMap(
          /** Collects active pending expense items with a chosen or rule-suggested purpose. @param tx Transaction row. @returns Batch entry list. */ (
            tx,
          ) => {
            const source = ledger.sources.find(
              /** Matches source wallet. @param item Source wallet. @returns Match flag. */ (
                item,
              ) => item.id === tx.sourceId,
            );
            if (source?.status !== 'active' || tx.type !== 'expense') return [];
            const { purposeId } = resolveDraftPurpose(tx);
            return purposeId ? [{ transactionId: tx.id, purposeId }] : [];
          },
        )
      : [];
  const batchSlice = batchItems.slice(0, 100);
  const batchButtonLabel =
    batchItems.length > 100
      ? `Duyệt ${batchSlice.length}/${batchItems.length} khoản chi`
      : `Duyệt ${batchItems.length} khoản chi đã chọn`;
  return (
    <div
      className={
        section === 'pending' || section === 'archived'
          ? 'ledger-list wallet-inbox'
          : 'phase2-grid'
      }
    >
      {section === 'sources' && (
        <div className="phase2-empty">
          <p>Chưa có ví nguồn nào.</p>
          <button
            type="button"
            className="primary"
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                onOpenDialog('source')
            }
          >
            + Tạo ví nguồn đầu tiên
          </button>
        </div>
      )}
      {section === 'purposes' && (
        <div className="phase2-empty">
          <p>Chưa có ví mục đích nào.</p>
          <button
            type="button"
            className="primary"
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                onOpenDialog('purpose')
            }
          >
            + Tạo ví mục đích
          </button>
        </div>
      )}
      {section === 'archived' &&
        (archived.length ? (
          archived.map(archivedCard)
        ) : (
          <div className="phase2-empty">Không có ví lưu trữ.</div>
        ))}
      {section === 'pending' && (
        <>
          {ledger.classificationRulesLoadFailed && (
            <p className="caption" role="status">
              Không tải được danh sách quy tắc gợi ý. Bạn vẫn có thể phân loại
              thủ công.
            </p>
          )}
          {(batchItems.length > 0 || rules.length > 0) && (
            <div className="card filter-bar-card">
              <div className="wallet-pending-toolbar">
                <div className="wallet-pending-toolbar-actions">
                  {batchItems.length > 0 && (
                    <button
                      type="button"
                      className="primary compact-button"
                      disabled={pending}
                      onClick={
                        /** Approves up to 100 pending expense rows with a chosen or rule-suggested purpose. @returns No value. */ async () => {
                          try {
                            await onQuickClassify({
                              type: 'batchClassifyTransactions',
                              items: batchSlice,
                              operationId: crypto.randomUUID(),
                            });
                            clearDrafts(
                              batchSlice.map(
                                /** Selects committed transaction ID. @param item Batch entry. @returns Transaction ID. */ (
                                  item,
                                ) => item.transactionId,
                              ),
                            );
                          } catch {
                            // Error banner is surfaced by WalletManager; preserve drafts for retry.
                          }
                        }
                      }
                    >
                      {batchButtonLabel}
                    </button>
                  )}
                  {rules.length > 0 && (
                    <button
                      type="button"
                      className="secondary compact-button"
                      onClick={
                        /** Toggles saved keyword rules drawer. @returns No value. */ () =>
                          setShowRules(
                            /** Flips visibility boolean. @param prev Previous flag. @returns Next flag. */ (
                              prev,
                            ) => !prev,
                          )
                      }
                    >
                      Quy tắc gợi ý ({rules.length})
                    </button>
                  )}
                </div>
                <span className="caption">
                  Quy tắc chỉ điền sẵn gợi ý — luôn chờ bạn bấm Duyệt.
                </span>
              </div>
              {showRules && rules.length > 0 && (
                <div className="wallet-rule-list">
                  {rules.map(
                    /** Renders a removable saved keyword rule chip. @param rule Classification rule. @returns Rule chip element. */ (
                      rule,
                    ) => {
                      const targetPurpose = ledger.purposes.find(
                        /** Matches rule target purpose. @param item Purpose wallet. @returns Match flag. */ (
                          item,
                        ) => item.id === rule.purposeId,
                      );
                      return (
                        <span
                          key={rule.id}
                          className="phase2-badge wallet-rule-chip"
                        >
                          {rule.pattern} →{' '}
                          {targetPurpose?.name ?? 'Ví mục đích'}
                          <button
                            type="button"
                            className="wallet-rule-remove"
                            aria-label={`Xóa quy tắc ${rule.pattern}`}
                            disabled={pending}
                            onClick={
                              /** Removes the saved keyword rule. @returns No value. */ () =>
                                void onQuickClassify({
                                  type: 'deleteClassificationRule',
                                  ruleId: rule.id,
                                  operationId: crypto.randomUUID(),
                                })
                            }
                          >
                            ×
                          </button>
                        </span>
                      );
                    },
                  )}
                </div>
              )}
            </div>
          )}
          {waiting.length ? (
            waiting.map(pendingCard)
          ) : (
            <div className="phase2-empty">
              Không có giao dịch chờ phân loại.
            </div>
          )}
        </>
      )}
    </div>
  );
}
