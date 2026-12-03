/** Purpose: Provide unified wallet lifecycle, linked bank sync, transaction history, pending classification and money workflows. */
import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, JSX } from 'react';
import { apiMode, businessNow } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
  getManualUsage,
  getWalletRestoreDaysRemaining,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';
import { resolveDemoTools } from '../../app/platform/demo-tools';
import { hasPendingSePayOAuthResult } from '../../app/platform/sepay-oauth';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import { useWorkspace } from '../../app/use-workspace';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { FigureRow, KpiFigure, MoneyHero } from '../../components/MoneyHero';
import { Sparkline } from '../../components/Sparkline';
import { LinkForm } from './BankLinkForm';
import { ClassificationForm } from './ClassificationForm';
import { CustomizeForm } from './CustomizeForm';
import { EditTransactionForm } from './EditTransactionForm';
import { ImpactPreview } from './ImpactPreview';
import { TransactionEditor } from './TransactionEditor';
import { TransactionHistory } from './TransactionHistory';
import { TransferForm } from './TransferForm';
import { WalletForm } from './WalletForm';
import {
  dialogTitle,
  failureMessage,
  sourceTypeLabel,
  transactionIdFromQuery,
  walletIcon,
} from './wallet-helpers';
import { getSourceDailyBalances } from './wallet-series';
import type {
  Dialog,
  ManagerProps,
  Wallet,
  WalletSection,
} from './wallet-types';

export type { WalletSection };

/** Render the unified Wallets & Transactions workspace over the authoritative ledger.
 * @returns Rendered interface.
 */
export function WalletManager({
  ledger,
  dispatch,
  dispatchRecurring,
  query,
  section = 'sources',
}: ManagerProps): JSX.Element {
  const { reload } = useWorkspace();
  const testTools = resolveDemoTools(apiMode, [location.search]);
  const [dialog, setDialog] = useState<Dialog | null>(
    /** Opens the link dialog immediately when a SePay OAuth redirect callback is pending. @returns Initial dialog state. */ () =>
      apiMode && hasPendingSePayOAuthResult() ? { kind: 'link' } : null,
  );
  const [review, setReview] = useState<FinanceCommand | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dismissed, setDismissed] = useState('');
  const [syncScenario, setSyncScenario] = useState('expense');
  const [resumeClassifyTx, setResumeClassifyTx] =
    useState<LedgerTransaction | null>(null);
  const [prevSection, setPrevSection] = useState(section);

  const goalId =
    query?.get('action') === 'expense' ? (query.get('goalId') ?? '') : '';
  const focusedSourceId = query?.get('sourceId') ?? '';
  const focusedSourceRef = useRef<HTMLElement | null>(null);
  const routeKey =
    transactionIdFromQuery(query) || (goalId ? `goal:${goalId}` : '');

  if (prevSection !== section) {
    setPrevSection(section);
    setNotice('');
    setError('');
    setDismissed('');
    if (!pending) {
      setDialog(null);
      setReview(null);
      setResumeClassifyTx(null);
    }
  }
  if (dismissed && routeKey !== dismissed) {
    setDismissed('');
  }
  const transactionId = query?.get('transactionId') ?? '';
  const requested = ledger.transactions.find(
    /** Matches the record being looked up. @param tx Ledger transaction. @returns Whether the record matches. */ (
      tx,
    ) => tx.id === transactionId,
  );

  const currentDialog =
    dialog ??
    (requested && dismissed !== routeKey
      ? { kind: 'transaction' as const, transaction: requested }
      : goalId && dismissed !== routeKey
        ? { kind: 'expense' as const }
        : null);

  const summary = getLedgerSummary(ledger);
  const sources = ledger.sources.filter(
    /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
      item,
    ) => item.status === 'active',
  );
  const purposes = ledger.purposes.filter(
    /** Filters entries for this view. @param item Current item in the collection. @returns Whether to keep the entry. */ (
      item,
    ) => item.status === 'active',
  );
  const archived = [...ledger.sources, ...ledger.purposes].filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status !== 'active',
  );
  const waiting = ledger.transactions.filter(
    /** Filters entries for this view.
     * @param tx Ledger transaction.
     * @returns Whether to keep the entry.
     */
    (tx) => tx.classification === 'pending',
  );
  const refreshedPendingRef = useRef(false);

  useEffect(
    /** Synchronizes this view with external state. @returns Cleanup callback when needed. */ () => {
      if (!apiMode || section !== 'pending') {
        refreshedPendingRef.current = false;
        return;
      }
      if (refreshedPendingRef.current) {
        return;
      }
      refreshedPendingRef.current = true;
      void reload();
    },
    [section, reload],
  );

  useEffect(
    /** Scrolls a deep-linked source wallet card into view. @returns No value. */ () => {
      if (section === 'sources' && focusedSourceId) {
        focusedSourceRef.current?.scrollIntoView({
          block: 'center',
          behavior: preferredScrollBehavior(),
        });
      }
    },
    [section, focusedSourceId],
  );

  const reviewWarningId = useId();
  let candidate: LedgerState | undefined;
  let reviewError = '';
  if (review) {
    try {
      candidate = applyFinance(ledger, review);
    } catch (failure) {
      if (!apiMode) {
        reviewError = failureMessage(failure);
      }
    }
  }
  const pausedPurpose =
    review?.type === 'updatePurpose' && review.active === false
      ? ledger.purposes.find(
          /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
            item,
          ) => item.id === review.purposeId,
        )
      : undefined;
  const pausedRemaining =
    pausedPurpose && !ledger.period.closed && pausedPurpose.kind === 'expense'
      ? getLedgerBudget(ledger, pausedPurpose.id).remaining
      : 0;
  const isDestructiveOrWarningReview = Boolean(
    review &&
    (pausedRemaining > 0 ||
      review.type === 'archiveWallet' ||
      review.type === 'deleteTransaction'),
  );

  /** Opens dialog.
   * @param kind Kind of operation or record.
   * @param wallet Wallet being accessed.
   * @param transaction Ledger transaction.
   * @returns No value.
   */
  function openDialog(
    kind: Dialog['kind'],
    wallet?: Wallet,
    transaction?: LedgerTransaction,
  ): void {
    setDialog({
      kind,
      ...(wallet ? { wallet } : {}),
      ...(transaction ? { transaction } : {}),
    });
    setReview(null);
    setError('');
    setNotice('');
  }

  /** Handles close for the current view.
   * @returns No value.
   */
  function close(): void {
    if (pending) {
      return;
    }
    setDialog(null);
    setResumeClassifyTx(null);
    setReview(null);
    setError('');
    setDismissed(routeKey);
  }

  /** Returns from manual source creation back to the active classification dialog.
   * @returns No value.
   */
  function returnToClassify(): void {
    if (pending) {
      return;
    }
    if (resumeClassifyTx) {
      setDialog({
        kind: 'classify',
        transaction: resumeClassifyTx,
        initialClassifyMode: 'manual',
      });
      setResumeClassifyTx(null);
      setReview(null);
      setError('');
      return;
    }
    close();
  }

  /** Switches from the classification dialog to manual source wallet creation.
   * @param tx Pending synced transaction to resume classifying after creation.
   * @returns No value.
   */
  function createManualSourceForClassification(tx: LedgerTransaction): void {
    setResumeClassifyTx(tx);
    setDialog({ kind: 'source' });
    setReview(null);
    setError('');
    setNotice('');
  }

  /** Handles preview for the current view.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function preview(command: FinanceCommand): Promise<void> {
    if (!apiMode) {
      applyFinance(ledger, command);
    }
    setReview(command);
    setError('');
  }

  /** Saves wallet.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function saveWallet(command: FinanceCommand): Promise<void> {
    if (pending) {
      return;
    }
    setPending(true);
    try {
      await dispatch(command);
      if (resumeClassifyTx && command.type === 'createSource') {
        setDialog({
          kind: 'classify',
          transaction: resumeClassifyTx,
          initialClassifyMode: 'manual',
        });
        setResumeClassifyTx(null);
        setReview(null);
        setNotice(
          'Đã tạo ví nguồn thủ công. Bạn có thể chọn ví vừa tạo để phân loại ngay.',
        );
      } else {
        setDialog(null);
        setResumeClassifyTx(null);
        setReview(null);
        setNotice('Đã lưu thông tin ví.');
      }
    } finally {
      setPending(false);
    }
  }

  /** Handles confirm for the current view.
   * @returns Promise that settles when the operation finishes.
   */
  async function confirm(): Promise<void> {
    if (!review || pending) {
      return;
    }
    setPending(true);
    setError('');
    try {
      await dispatch(review);
      setDialog(null);
      setReview(null);
      setDismissed(routeKey);
      setNotice(
        review.type === 'receiveSyncBatch'
          ? 'Đã nhận lô đồng bộ mô phỏng. Lặp lại lô không tạo giao dịch trùng.'
          : 'Đã cập nhật dữ liệu ví.',
      );
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setPending(false);
    }
  }

  /** Handles back for the current view.
   * @returns No value.
   */
  function back(): void {
    if (!pending) {
      setReview(null);
      setError('');
    }
  }

  /** Handles trigger lifecycle for the current view.
   * @param id ID of the record being accessed.
   * @param action Workspace action to apply.
   * @returns No value.
   */
  function triggerLifecycle(
    id: string,
    action: 'pause' | 'resume' | 'archive' | 'restore',
  ): void {
    let command: FinanceCommand;
    if (action === 'pause' || action === 'resume') {
      command = {
        type: 'updatePurpose',
        purposeId: id,
        active: action === 'resume',
      };
    } else {
      command = {
        type: action === 'restore' ? 'restoreWallet' : 'archiveWallet',
        walletId: id,
      };
    }
    setReview({ ...command, operationId: crypto.randomUUID() });
    setError('');
    setNotice('');
  }

  /** Handles sync source for the current view.
   * @param source Source wallet.
   * @returns Promise that settles when the operation finishes.
   */
  async function syncSource(source: LedgerSource): Promise<void> {
    if (pending) {
      return;
    }
    if (apiMode) {
      setPending(true);
      setError('');
      try {
        await dispatch({
          type: 'receiveSyncBatch',
          sourceId: source.id,
          batchId: '',
          balance: source.linkedBalance ?? 0,
          transactions: [],
          version: 0,
        });
        setNotice(
          source.provider === 'sepay'
            ? 'Đã đồng bộ biến động mới từ SePay.'
            : 'Đã đồng bộ biến động mới từ XePay.',
        );
      } catch (failure) {
        setError(failureMessage(failure));
      } finally {
        setPending(false);
      }
      return;
    }
    if (testTools && syncScenario === 'failure') {
      if (!dispatchRecurring) {
        return;
      }
      setPending(true);
      try {
        await dispatchRecurring({
          type: 'recordSyncError',
          sourceId: source.id,
          failureId: `mock-${source.linkedAccountId}-failure-v1`,
          message:
            'Kết nối nguồn mô phỏng bị gián đoạn. Số dư và giao dịch đã biết được giữ nguyên.',
        });
        setError(
          'Chưa thể đồng bộ. Bạn có thể thử lại với lô biến động hoặc xem Thông báo.',
        );
      } catch (failure) {
        setError(failureMessage(failure));
      } finally {
        setPending(false);
      }
      return;
    }
    const activeScenario = testTools ? syncScenario : 'expense';
    const income = activeScenario === 'income';
    const amount = activeScenario === 'small-expense' ? 60000 : 120000;
    const batchId =
      activeScenario === 'expense'
        ? `mock-${source.linkedAccountId}-20261111-v1`
        : `mock-${source.linkedAccountId}-20261111-${activeScenario}-v1`;
    const balance = source.linkedBalance ?? 0;
    setReview({
      type: 'receiveSyncBatch',
      sourceId: source.id,
      batchId,
      version: (source.syncVersion ?? 0) + 1,
      balance: Math.max(balance + (income ? amount : -amount), 0),
      transactions: [
        {
          externalId:
            activeScenario === 'expense'
              ? `mock-${source.linkedAccountId}-expense-20261111`
              : `${batchId}-movement`,
          type: income ? 'income' : 'expense',
          amount,
          occurredAt: businessNow(),
          note: income
            ? 'Nhận chuyển khoản mẫu sau liên kết'
            : activeScenario === 'small-expense'
              ? 'Chi tiêu mẫu bổ sung sau liên kết'
              : 'Chi tiêu mẫu sau liên kết',
        },
      ],
    });
    setError('');
    setNotice('');
  }

  /** Handles source card for the current view.
   * @param source Source wallet.
   * @returns Rendered interface.
   */
  function sourceCard(source: LedgerSource): JSX.Element {
    const balance = getLedgerSourceBalance(ledger, source.id);
    const isFocused = source.id === focusedSourceId;
    const activeTheme =
      typeof document !== 'undefined' &&
      document.documentElement.dataset.theme === 'dark'
        ? 'dark'
        : 'light';
    const walletColor = displayColor(source.color, activeTheme);
    const txCount = ledger.transactions.filter(
      /** Count transactions belonging to this source wallet. @param tx Transaction row. @returns Match flag. */ (
        tx,
      ) => tx.sourceId === source.id,
    ).length;
    const sparkValues =
      txCount > 0
        ? getSourceDailyBalances(
            ledger,
            source.id,
            ledger.period,
            getScenarioDate(),
          )
        : [];
    return (
      <article
        ref={isFocused ? focusedSourceRef : undefined}
        className={`card phase2-wallet wallet-card-clean${isFocused ? ' is-focused-target' : ''}`}
        style={{ '--wallet-color': walletColor } as CSSProperties}
        key={source.id}
      >
        <div className="wallet-card-top">
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill">
              <Icon name={walletIcon(source.icon)} />
            </span>
            <div>
              <h2>{source.name}</h2>
              <p className="caption">
                <span className="meta-phrase">
                  {sourceTypeLabel(source.sourceType)},
                </span>{' '}
                <span className="meta-phrase">
                  {source.mode === 'linked'
                    ? source.awaitingReconciliation
                      ? 'Chờ đối soát'
                      : 'Đã liên kết'
                    : 'Ghi thủ công'}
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
                    className="popover-action-item"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () => {
                        closeMenu();
                        openDialog('source', source);
                      }
                    }
                  >
                    Sửa thông tin ví
                  </button>
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () => {
                        closeMenu();
                        openDialog('customize', source);
                      }
                    }
                  >
                    Đổi biểu tượng & màu sắc
                  </button>
                  <hr className="popover-divider" />
                  <button
                    type="button"
                    className="popover-action-item popover-action-danger"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () => {
                        closeMenu();
                        triggerLifecycle(source.id, 'archive');
                      }
                    }
                  >
                    Lưu trữ / Xóa ví
                  </button>
                </div>
              )
            }
          </ActionPopover>
        </div>

        <p className="wallet-card-balance">{formatMoney(balance)}</p>

        {txCount > 0 ? (
          <Sparkline
            values={sparkValues}
            color={walletColor}
            label={`Biến động số dư ${source.name}`}
          />
        ) : (
          <p className="wallet-empty-note">Chưa có giao dịch</p>
        )}

        {source.balanceConfirmedAt && (
          <p className="caption">
            Xác nhận gần nhất:{' '}
            {new Date(source.balanceConfirmedAt).toLocaleString('vi-VN', {
              timeZone: 'Asia/Ho_Chi_Minh',
            })}
          </p>
        )}

        <div className="wallet-card-footer">
          {txCount > 0 && (
            <span className="wallet-tx-count">{txCount} giao dịch</span>
          )}
          <div className="wallet-card-footer-actions">
            {txCount === 0 && (
              <button
                type="button"
                className="secondary compact-button"
                onClick={
                  /** Open transfer dialog to fund an empty wallet. @returns Nothing. */ () =>
                    openDialog('transfer')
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
                    openDialog('link', source)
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
                    void syncSource(source)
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
                disabled={pending || source.awaitingReconciliation}
                title={
                  source.awaitingReconciliation
                    ? 'Đồng bộ thành công trước khi ngắt liên kết'
                    : undefined
                }
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    setReview({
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
            {txCount > 0 && (
              <a
                className="subtle-link"
                href={`#/wallets/transactions?sourceId=${encodeURIComponent(source.id)}`}
              >
                Xem giao dịch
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
    const budget =
      purpose.kind === 'expense' ? getLedgerBudget(ledger, purpose.id) : null;
    return (
      <article
        className={`card phase2-wallet wallet-card-clean${purpose.active ? '' : ' phase2-wallet--paused'}`}
        style={{ '--wallet-color': purpose.color } as CSSProperties}
        key={purpose.id}
      >
        <div className="wallet-card-top">
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color: purpose.color }}>
              <Icon name={walletIcon(purpose.icon)} />
            </span>
            <div>
              <h2>{purpose.name}</h2>
              <div className="wallet-status">
                <span className="caption">
                  {purpose.kind === 'expense' ? 'Mục đích chi' : 'Mục đích thu'}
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
                        openDialog('purpose', purpose);
                      }
                    }
                  >
                    Sửa tên mục đích
                  </button>
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () => {
                        closeMenu();
                        openDialog('customize', purpose);
                      }
                    }
                  >
                    Đổi biểu tượng & màu sắc
                  </button>
                  <button
                    type="button"
                    className="popover-action-item"
                    onClick={
                      /** Handles activation of this control. @returns No value. */ () => {
                        closeMenu();
                        triggerLifecycle(
                          purpose.id,
                          purpose.active ? 'pause' : 'resume',
                        );
                      }
                    }
                  >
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
                            triggerLifecycle(purpose.id, 'archive');
                          }
                        }
                      >
                        Lưu trữ / Xóa ví
                      </button>
                    </>
                  )}
                </div>
              )
            }
          </ActionPopover>
        </div>

        {budget && (
          <div className="purpose-card-budget">
            <div className="budget-usage">
              <span className="caption">Còn lại kỳ này</span>
              <strong>{formatMoney(budget.remaining)}</strong>
            </div>
            <div className="progress">
              <i
                style={{
                  width: `${Math.min((budget.ratio ?? 0) * 100, 100)}%`,
                  background: purpose.color,
                }}
              />
            </div>
          </div>
        )}

        <div className="wallet-card-footer">
          <button
            type="button"
            className="secondary compact-button"
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                openDialog('purpose', purpose)
            }
          >
            Chỉnh sửa
          </button>
          <a
            className="subtle-link"
            href={`#/wallets/transactions?purposeId=${encodeURIComponent(purpose.id)}`}
          >
            Giao dịch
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
    const recoverable = wallet.status === 'archived' && days > 0;
    return (
      <article className="card phase2-wallet wallet-card-clean" key={wallet.id}>
        <h2>
          {wallet.status === 'deleted' || !recoverable
            ? 'Ví đã xóa'
            : wallet.name}
        </h2>
        <p className="muted">
          {recoverable
            ? `Còn ${days} ngày để khôi phục`
            : 'Đã hết hạn khôi phục. Lịch sử giao dịch vẫn được giữ.'}
        </p>
        {recoverable && (
          <div className="wallet-card-footer">
            <button
              type="button"
              className="secondary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  triggerLifecycle(wallet.id, 'restore')
              }
            >
              Khôi phục ví
            </button>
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
    return (
      <article
        className="card phase2-wallet wallet-card-clean"
        key={transaction.id}
      >
        <div className="wallet-card-top">
          <div>
            <span className="phase2-badge phase2-badge--today">
              {transaction.type === 'income'
                ? 'Khoản thu đồng bộ'
                : 'Khoản chi đồng bộ'}
            </span>
            <h2>{transaction.note || 'Biến động đồng bộ'}</h2>
          </div>
          <strong className={`transaction-money ${transaction.type}`}>
            {transaction.type === 'income' ? '+' : '−'}
            {formatMoney(transaction.amount)}
          </strong>
        </div>
        <p className="caption">
          {source?.name ?? 'Ví liên kết'}, {transaction.occurredAt.slice(0, 10)}
        </p>
        <div className="wallet-card-footer">
          <button
            type="button"
            className="primary"
            disabled={source?.status !== 'active'}
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                openDialog('classify', undefined, transaction)
            }
          >
            Phân loại ngay
          </button>
        </div>
      </article>
    );
  }

  /** Handles delete selected for the current view.
   * @returns No value.
   */
  function deleteSelected(): void {
    if (!currentDialog?.transaction) {
      return;
    }
    setReview({
      type: 'deleteTransaction',
      transactionId: currentDialog.transaction.id,
      operationId: crypto.randomUUID(),
    });
    setError('');
  }

  const selectedTransaction = currentDialog?.transaction;
  let mutable = false;
  if (selectedTransaction) {
    for (const source of ledger.sources) {
      if (source.id === selectedTransaction.sourceId) {
        mutable =
          source.status === 'active' &&
          source.mode === 'manual' &&
          selectedTransaction.origin !== 'sync' &&
          !(apiMode && selectedTransaction.internal);
      }
    }
  }

  const sandboxQuotaBadge = apiMode ? null : (
    <span className="header-quota-line">
      <span className="phase2-badge header-quota-badge">
        {getManualUsage(ledger, getScenarioDate())}/200 thao tác hôm nay
      </span>
    </span>
  );

  return (
    <div className="phase2-workspace">
      <PageHeader
        title="Ví & Giao dịch"
        inlineActionsFrom={1360}
        actions={
          section === 'sources' ? (
            <>
              {sandboxQuotaBadge}
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openDialog('transfer')
                }
              >
                Chuyển giữa ví
              </button>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openDialog('link')
                }
              >
                Liên kết ngân hàng
              </button>
              <button
                type="button"
                className="primary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openDialog('source')
                }
              >
                + Tạo ví nguồn
              </button>
            </>
          ) : section === 'purposes' ? (
            <>
              {sandboxQuotaBadge}
              <button
                type="button"
                className="primary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openDialog('purpose')
                }
              >
                + Tạo ví mục đích
              </button>
            </>
          ) : section === 'transactions' ? (
            <>
              {sandboxQuotaBadge}
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openDialog('income')
                }
              >
                + Ghi thu
              </button>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    openDialog('transfer')
                }
              >
                Chuyển giữa ví
              </button>
            </>
          ) : (
            sandboxQuotaBadge
          )
        }
      />

      <Tabs
        label="Ví và giao dịch"
        items={[
          {
            label: 'Ví nguồn',
            href: '#/wallets/sources',
            active: section === 'sources',
          },
          {
            label: 'Ví mục đích',
            href: '#/wallets/purposes',
            active: section === 'purposes',
          },
          {
            label: 'Lịch sử giao dịch',
            href: '#/wallets/transactions',
            active: section === 'transactions',
          },
          {
            label: 'Chờ phân loại',
            href: '#/wallets/pending',
            active: section === 'pending',
            badge: waiting.length,
          },
          {
            label: 'Lưu trữ',
            href: '#/wallets/archived',
            active: section === 'archived',
            badge: archived.length,
          },
        ]}
      />

      {notice && (
        <p role="status" className="success-notice">
          {notice}
        </p>
      )}
      {error && !review && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}

      {section !== 'transactions' && (
        <section className="wallet-summary">
          <FigureRow
            hero={
              <MoneyHero
                label="Tổng tài sản ví nguồn"
                amount={summary.assets}
              />
            }
          >
            <KpiFigure label="Tiền chưa phân bổ" amount={summary.unallocated} />
            <KpiFigure label="Tiền đang dành" amount={summary.reserved} />
          </FigureRow>
          {summary.shortfall > 0 && (
            <p role="alert" className="warning">
              Thiếu hụt: {formatMoney(summary.shortfall)}
            </p>
          )}
        </section>
      )}

      {section === 'sources' && testTools && (
        <div className="card filter-bar-card">
          <Field
            label="Kịch bản đồng bộ mô phỏng cục bộ"
            id="mock-sync-scenario"
          >
            <select
              id="mock-sync-scenario"
              value={syncScenario}
              onChange={
                /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                  event,
                ) => setSyncScenario(event.target.value)
              }
            >
              <option value="expense">Chi 120.000 ₫ (mặc định)</option>
              <option value="income">
                Nhận 120.000 ₫ (đối ứng chuyển tiền)
              </option>
              <option value="small-expense">Chi bổ sung 60.000 ₫</option>
              {dispatchRecurring && (
                <option value="failure">Lỗi kết nối mô phỏng</option>
              )}
            </select>
          </Field>
        </div>
      )}

      {section === 'transactions' ? (
        <TransactionHistory
          state={ledger}
          query={query ?? new URLSearchParams()}
        />
      ) : (
        <div
          className={`phase2-grid${section === 'pending' ? ' pending-grid' : ''}`}
        >
          {section === 'sources' &&
            (sources.length ? (
              sources.map(sourceCard)
            ) : (
              <div className="phase2-empty">
                <p>Chưa có ví nguồn nào.</p>
                <button
                  type="button"
                  className="primary"
                  onClick={
                    /** Handles activation of this control. @returns No value. */ () =>
                      openDialog('source')
                  }
                >
                  + Tạo ví nguồn đầu tiên
                </button>
              </div>
            ))}
          {section === 'purposes' &&
            (purposes.length ? (
              purposes.map(purposeCard)
            ) : (
              <div className="phase2-empty">
                <p>Chưa có ví mục đích nào.</p>
                <button
                  type="button"
                  className="primary"
                  onClick={
                    /** Handles activation of this control. @returns No value. */ () =>
                      openDialog('purpose')
                  }
                >
                  + Tạo ví mục đích
                </button>
              </div>
            ))}
          {section === 'archived' &&
            (archived.length ? (
              archived.map(archivedCard)
            ) : (
              <div className="phase2-empty">Không có ví lưu trữ.</div>
            ))}
          {section === 'pending' &&
            (waiting.length ? (
              waiting.map(pendingCard)
            ) : (
              <div className="phase2-empty">
                Không có giao dịch chờ phân loại. Mọi biến động đồng bộ đã được
                xử lý!
              </div>
            ))}
        </div>
      )}

      {(currentDialog || review) && (
        <Modal
          title={review ? 'Xem trước thay đổi' : dialogTitle(currentDialog!)}
          onClose={close}
          wide
        >
          <div hidden={Boolean(review)}>
            {currentDialog?.kind === 'source' && (
              <WalletForm
                ledger={ledger}
                wallet={currentDialog.wallet}
                kind="source"
                onSave={saveWallet}
                onClose={resumeClassifyTx ? returnToClassify : close}
              />
            )}
            {currentDialog?.kind === 'purpose' && (
              <WalletForm
                ledger={ledger}
                wallet={currentDialog.wallet}
                kind="purpose"
                onSave={saveWallet}
                onClose={close}
              />
            )}
            {currentDialog?.kind === 'customize' && currentDialog.wallet && (
              <CustomizeForm
                ledger={ledger}
                wallet={currentDialog.wallet}
                onSave={preview}
                onClose={close}
              />
            )}
            {currentDialog?.kind === 'link' && (
              <LinkForm
                ledger={ledger}
                wallet={currentDialog.wallet}
                onSave={preview}
                onClose={close}
              />
            )}
            {(currentDialog?.kind === 'income' ||
              currentDialog?.kind === 'expense') && (
              <TransactionEditor
                ledger={ledger}
                initial={{
                  type:
                    currentDialog.kind === 'income'
                      ? 'recordIncome'
                      : 'recordExpense',
                  ...(goalId ? { goalId } : {}),
                }}
                onSave={preview}
                onClose={close}
              />
            )}
            {currentDialog?.kind === 'transfer' && (
              <TransferForm ledger={ledger} onSave={preview} onClose={close} />
            )}
            {currentDialog?.kind === 'transaction' &&
              selectedTransaction &&
              (mutable ? (
                <>
                  <EditTransactionForm
                    ledger={ledger}
                    transaction={selectedTransaction}
                    onSave={preview}
                    onClose={close}
                  />
                  <div className="dialog-danger-zone">
                    <button
                      type="button"
                      className="secondary danger-outline"
                      onClick={deleteSelected}
                    >
                      Xóa giao dịch
                      {selectedTransaction.internal ? ' (cả cặp chuyển)' : ''}
                    </button>
                  </div>
                </>
              ) : (
                <div className="phase2-list">
                  <p className="muted">
                    {apiMode && selectedTransaction.internal
                      ? 'Giao dịch chuyển nội bộ chỉ được phép xem khi kết nối máy chủ.'
                      : 'Giao dịch thuộc ví liên kết hoặc ví lưu trữ chỉ được phép xem.'}
                  </p>
                  <p>
                    <strong>{selectedTransaction.note || 'Giao dịch'}</strong>:{' '}
                    {formatMoney(selectedTransaction.amount)}
                  </p>
                  {selectedTransaction.classification === 'pending' && (
                    <a
                      className="primary"
                      href="#/wallets/pending"
                      onClick={close}
                    >
                      Mở hàng chờ phân loại
                    </a>
                  )}
                </div>
              ))}
            {currentDialog?.kind === 'classify' && selectedTransaction && (
              <ClassificationForm
                ledger={ledger}
                transaction={selectedTransaction}
                initialMode={currentDialog.initialClassifyMode}
                onCreateManualSource={
                  /** Opens manual source wallet creation and returns to this classification dialog. @returns No value. */ () =>
                    createManualSourceForClassification(selectedTransaction)
                }
                onSave={preview}
                onClose={close}
              />
            )}
          </div>
          {review && (
            <>
              {review.type === 'restoreWallet' &&
                ledger.sources.some(
                  /** Checks whether this entry meets the condition. @param s Source wallet being considered. @returns Whether the entry matches. */ (
                    s,
                  ) => s.id === review.walletId,
                ) && (
                  <label>
                    Tên ví khi khôi phục
                    <input
                      value={
                        review.name ??
                        ledger.sources.find(
                          /** Matches the record being looked up. @param s Source wallet being considered. @returns Whether the record matches. */ (
                            s,
                          ) => s.id === review.walletId,
                        )?.name ??
                        ''
                      }
                      onChange={
                        /** Updates the form using the new field value. @param e E used by this operation. @returns No value. */ (
                          e,
                        ) => setReview({ ...review, name: e.target.value })
                      }
                    />
                  </label>
                )}
              <ImpactPreview
                before={ledger}
                after={candidate}
                command={review}
                warningId={pausedRemaining > 0 ? reviewWarningId : undefined}
              />
              {(error || reviewError) && (
                <p role="alert" className="error-banner">
                  {error || reviewError}
                </p>
              )}
              <div className="dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  autoFocus={isDestructiveOrWarningReview}
                  onClick={currentDialog ? back : close}
                  disabled={pending}
                >
                  {currentDialog ? 'Quay lại chỉnh sửa' : 'Hủy'}
                </button>
                <button
                  type="button"
                  className="primary"
                  aria-describedby={
                    pausedRemaining > 0 ? reviewWarningId : undefined
                  }
                  onClick={
                    /** Handles activation of this control. @returns No value. */ () =>
                      void confirm()
                  }
                  disabled={pending || (!apiMode && !candidate)}
                >
                  {pending
                    ? 'Đang lưu…'
                    : review.type === 'unlinkSource'
                      ? 'Ngắt liên kết và tự ghi giao dịch từ bây giờ'
                      : 'Xác nhận thay đổi'}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
