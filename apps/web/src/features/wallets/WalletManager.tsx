/** Purpose: Provide unified wallet lifecycle, linked bank sync, transaction history, pending classification and money workflows. */
import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, FormEvent, JSX } from 'react';
import {
  completeSePayOAuth,
  createXePayAccount,
  disconnectSePayConnection,
  fetchProviderBankAccounts,
  fetchSePayStatus,
  startSePayOAuth,
  type ApiSePayStatusDto,
  type ApiXePayAccountDto,
} from '../../app/adapters/http/ledger-api';
import { apiMode, businessNow, businessTime } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { formatMoney, parseMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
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
import { isNativeMobile } from '../../app/platform/runtime';
import {
  clearPendingSePayOAuthResult,
  consumePendingSePayOAuthResult,
  getSePayRedirectUri,
  hasPendingSePayOAuthResult,
  parseSePayOAuthPayload,
  SEPAY_OAUTH_CHANNEL,
  SEPAY_OAUTH_STORAGE_KEY,
  shouldUseSameTabSePayOAuth,
  type SePayOAuthCallbackPayload,
} from '../../app/platform/sepay-oauth';
import { useWorkspace } from '../../app/use-workspace';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import { ActionPopover } from '../../components/ActionPopover';
import { Icon } from '../../components/Button';
import { ColorSwatchRow } from '../../components/ColorSwatchRow';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { FigureRow, KpiFigure, MoneyHero } from '../../components/MoneyHero';
import { Sparkline } from '../../components/Sparkline';
import { TransactionEditor } from './TransactionEditor';
import { TransactionHistory } from './TransactionHistory';
import { getSourceDailyBalances } from './wallet-series';
import { reconcileSePayBalance } from './sepay-reconciliation';

type Wallet = LedgerSource | LedgerPurpose;
export type WalletSection =
  'sources' | 'purposes' | 'transactions' | 'pending' | 'archived';

interface ManagerProps {
  ledger: LedgerState;
  dispatch: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring?: (command: RecurringCommand) => Promise<void>;
  query?: URLSearchParams;
  section?: WalletSection;
}

type Dialog = {
  kind:
    | 'source'
    | 'purpose'
    | 'customize'
    | 'link'
    | 'income'
    | 'expense'
    | 'transfer'
    | 'transaction'
    | 'classify';
  wallet?: Wallet;
  transaction?: LedgerTransaction;
  initialClassifyMode?: string;
};

interface WorkflowProps {
  ledger: LedgerState;
  onSave: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
}

const catalog = [
  {
    id: 'bank-a',
    name: 'Ngân hàng A',
    balance: 500000,
    sourceType: 'bank' as const,
    hasAuthoritativeBalance: true,
  },
  {
    id: 'bank-b',
    name: 'Ngân hàng B',
    balance: 300000,
    sourceType: 'bank' as const,
    hasAuthoritativeBalance: true,
  },
  {
    id: 'ewallet',
    name: 'Ví điện tử',
    balance: 250000,
    sourceType: 'ewallet' as const,
    hasAuthoritativeBalance: true,
  },
];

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
  const { reload, token } = useWorkspace();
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

  /** Confirms the owner's real bank balance for a SePay wallet awaiting reconciliation (BUG-07).
   * @param source SePay source wallet awaiting reconciliation.
   * @param confirmedBalanceVnd Balance the owner read in the bank app.
   * @returns Promise that settles when the operation finishes.
   */
  async function confirmSePayBalance(
    source: LedgerSource,
    confirmedBalanceVnd: number,
  ): Promise<void> {
    if (pending) {
      return;
    }
    setPending(true);
    setError('');
    try {
      setNotice(
        await reconcileSePayBalance(
          source,
          confirmedBalanceVnd,
          apiMode,
          token,
          dispatch,
        ),
      );
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setPending(false);
    }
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

        {source.mode === 'linked' &&
          source.provider === 'sepay' &&
          source.awaitingReconciliation && (
            <SePayReconcileForm
              source={source}
              pending={pending}
              onConfirm={
                /** Confirms the typed bank balance. @param value Confirmed balance in VND. @returns No value. */ (
                  value,
                ) => void confirmSePayBalance(source, value)
              }
            />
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
  // BUG-12 (#118): manual expenses of a completed or cancelled goal are read-only (FR-2-09, U211 4d).
  const selectedGoalClosed =
    Boolean(selectedTransaction?.goalId) &&
    ledger.goals.some(
      /** Checks whether the transaction's goal is no longer active. @param goal Savings goal. @returns Whether the goal is closed. */ (
        goal,
      ) => goal.id === selectedTransaction?.goalId && goal.status !== 'active',
    );
  let mutable = false;
  if (selectedTransaction) {
    for (const source of ledger.sources) {
      if (source.id === selectedTransaction.sourceId) {
        mutable =
          source.status === 'active' &&
          source.mode === 'manual' &&
          selectedTransaction.origin !== 'sync' &&
          !(apiMode && selectedTransaction.internal) &&
          !selectedGoalClosed;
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
                    {selectedGoalClosed
                      ? 'Khoản chi thuộc mục tiêu đã đóng chỉ được phép xem.'
                      : apiMode && selectedTransaction.internal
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
                      maxLength={100}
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
              {review.type === 'unlinkSource' &&
                ledger.sources.some(
                  /** Checks whether the wallet is a SePay wallet awaiting reconciliation. @param s Source wallet being considered. @returns Whether the entry matches. */ (
                    s,
                  ) =>
                    s.id === review.walletId &&
                    s.provider === 'sepay' &&
                    s.awaitingReconciliation,
                ) && (
                  <label>
                    Số dư mang sang ví thủ công (theo ứng dụng ngân hàng)
                    <div className="money-input">
                      <input
                        inputMode="numeric"
                        value={String(review.balance)}
                        onChange={
                          /** Updates the balance carried into the manual wallet. @param e Input change event. @returns No value. */ (
                            e,
                          ) =>
                            setReview({
                              ...review,
                              balance: Math.min(
                                Number(e.target.value.replace(/\D/g, '') || 0),
                                MAX_WALLET_VND,
                              ),
                            })
                        }
                      />
                      <span>₫</span>
                    </div>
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

/** Renders the impact preview component.
 * @returns Rendered interface.
 */
function ImpactPreview({
  before,
  after,
  command,
  warningId,
}: {
  before: LedgerState;
  after?: LedgerState;
  command: FinanceCommand;
  warningId?: string | undefined;
}): JSX.Element {
  const original = getLedgerSummary(before);
  const next = after ? getLedgerSummary(after) : original;
  const pausedPurpose =
    command.type === 'updatePurpose' && command.active === false
      ? before.purposes.find(
          /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
            item,
          ) => item.id === command.purposeId,
        )
      : undefined;
  const pausedRemaining =
    pausedPurpose && !before.period.closed && pausedPurpose.kind === 'expense'
      ? getLedgerBudget(before, pausedPurpose.id).remaining
      : 0;
  let explanation = '';
  if (command.type === 'updatePurpose' && command.active === false)
    explanation =
      'Ví mục đích tạm ngưng sẽ ẩn khỏi danh sách ghi chi mới nhưng vẫn giữ nguyên lịch sử giao dịch.';
  if (command.type === 'updatePurpose' && command.active === true)
    explanation =
      'Kích hoạt lại ví mục đích để tiếp tục ghi nhận khoản chi mới và phân bổ ngân sách.';
  if (command.type === 'unlinkSource') {
    const wallet = before.sources.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === command.walletId,
    );
    explanation = `Chuyển sang ví thủ công với số dư ${formatMoney(command.balance)}${wallet?.balanceConfirmedAt ? ' (đối soát ' + new Date(wallet.balanceConfirmedAt).toLocaleString('vi-VN') + ')' : ''}. Từ bây giờ bạn tự ghi giao dịch. Lịch sử được giữ nguyên.`;
  }
  if (command.type === 'archiveWallet')
    explanation =
      'Ví rỗng không giao dịch và số dư bằng 0 sẽ được xóa ngay. Ví khác được lưu trữ 30 ngày; nguồn bị loại khỏi tài sản, ngân sách được cấp lại theo ưu tiên, tự động và lịch liên quan được tắt/gỡ ví.';
  if (command.type === 'restoreWallet')
    explanation =
      'Khôi phục ví và số dư. Ngân sách, phân bổ tự động và cấu hình ví của lịch cũ không được tự khôi phục.';
  if (command.type === 'deleteTransaction')
    explanation =
      'Hoàn trả tác động của giao dịch; khoản chuyển được xóa cả cặp. Kỳ định kỳ liên quan trở về chưa hoàn thành khi mất giao dịch.';
  if (command.type === 'updateTransaction')
    explanation =
      'Cập nhật theo chênh lệch, không tạo khoản thu/chi mới. Sửa chuyển nội bộ tác động cả cặp.';
  if (
    command.type === 'pairLinkedManual' ||
    command.type === 'pairLinkedTransactions'
  )
    explanation =
      command.type === 'pairLinkedManual'
        ? 'Tạo đối ứng thủ công, cập nhật số dư ví đó và loại cả hai phía khỏi báo cáo thu chi.'
        : 'Ghép hai giao dịch đã có và loại cả hai phía khỏi báo cáo thu chi.';
  if (command.type === 'linkSource')
    explanation = !apiMode
      ? 'Mô phỏng cục bộ: thay số dư hiện tại bằng snapshot tài khoản mẫu, không tạo thu nhập. Lịch sử thủ công được giữ và chỉ đọc.'
      : command.initialBalance !== undefined
        ? `Liên kết SePay với số dư khởi tạo ${formatMoney(command.initialBalance)} (chỉ thiết lập một lần lúc liên kết). Các giao dịch mới sau thời điểm này sẽ tự cộng/trừ vào số dư ví.`
        : 'Liên kết tài khoản ngân hàng: thay số dư hiện tại bằng số dư xác nhận từ ngân hàng, không tạo thu nhập. Lịch sử thủ công cũ được giữ và chỉ đọc.';
  if (command.type === 'receiveSyncBatch')
    explanation = apiMode
      ? 'Đồng bộ biến động và số dư mới nhất từ XePay.'
      : `Mô phỏng cục bộ: lô ${command.batchId}, snapshot ${formatMoney(command.balance)}. Lặp lại lô không nhân bản giao dịch.`;
  if (command.type === 'classifyTransaction')
    explanation =
      'Giữ nguyên số dư nguồn đồng bộ; phân loại đúng kỳ của ngày giao dịch.';

  /** Handles balance row for the current view.
   * @param source Source wallet.
   * @returns Result of type `JSX.Element | null`.
   */
  function balanceRow(source: LedgerSource): JSX.Element | null {
    if (!after) return null;
    const current = getLedgerSourceBalance(before, source.id);
    const changed = getLedgerSourceBalance(after, source.id);
    return current !== changed ? (
      <p key={source.id}>
        {source.name}: {formatMoney(current)} →{' '}
        <strong>{formatMoney(changed)}</strong>
      </p>
    ) : null;
  }

  /** Handles budget row for the current view.
   * @param purpose Purpose wallet.
   * @returns Result of type `JSX.Element | null`.
   */
  function budgetRow(purpose: LedgerPurpose): JSX.Element | null {
    if (!after || purpose.kind !== 'expense') return null;
    const current = getLedgerBudget(before, purpose.id).remaining;
    const changed = getLedgerBudget(after, purpose.id).remaining;
    return current !== changed ? (
      <p key={purpose.id}>
        Ngân sách {purpose.name}: {formatMoney(current)} →{' '}
        <strong>{formatMoney(changed)}</strong>
      </p>
    ) : null;
  }

  return (
    <div className="expense-preview phase2-impact">
      {pausedPurpose && pausedRemaining > 0 && (
        <p id={warningId} className="warning">
          Cảnh báo: Ví mục đích &ldquo;{pausedPurpose.name}&rdquo; đang còn dư{' '}
          <strong>{formatMoney(pausedRemaining)}</strong> ngân sách chưa dùng
          trong kỳ hiện tại. Khi bạn xác nhận tạm ngưng, khoản tiền này sẽ được
          tự động thu hồi về quỹ <strong>Chưa phân bổ</strong>.
        </p>
      )}
      {explanation && <p className="muted">{explanation}</p>}
      {apiMode && !after ? (
        <p className="caption">Số liệu chính thức được tính khi bạn lưu.</p>
      ) : (
        <>
          <p>
            Tài sản: {formatMoney(original.assets)} →{' '}
            <strong>{formatMoney(next.assets)}</strong>
          </p>
          <p>
            Tiền đã dành: {formatMoney(original.reserved)} →{' '}
            <strong>{formatMoney(next.reserved)}</strong>
          </p>
          <p>
            Chưa phân bổ: {formatMoney(original.unallocated)} →{' '}
            <strong>{formatMoney(next.unallocated)}</strong>
          </p>
          {next.shortfall > 0 && (
            <p className="warning">
              Thiếu hụt sau thay đổi: {formatMoney(next.shortfall)}
            </p>
          )}
        </>
      )}
      {before.sources.map(balanceRow)}
      {before.purposes.map(budgetRow)}
      {after &&
        before.goals.map(
          /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
            goal,
          ) => {
            const changed = after.goals.find(
              /** Matches the record being looked up.
               * @param nextGoal Next goal used by this operation.
               * @returns Whether the record matches.
               */
              (nextGoal) => nextGoal.id === goal.id,
            );
            return changed && changed.held !== goal.held ? (
              <p key={goal.id}>
                Mục tiêu {goal.name}: {formatMoney(goal.held)} →{' '}
                <strong>{formatMoney(changed.held)}</strong>
              </p>
            ) : null;
          },
        )}
    </div>
  );
}

/** Handles failure message for the current view.
 * @param failure Error raised by the operation.
 * @returns Computed text.
 */
function failureMessage(failure: unknown): string {
  return failure instanceof Error
    ? failure.message
    : 'Chưa thể lưu. Dữ liệu được giữ nguyên; hãy thử lại.';
}

/** Handles source type label for the current view.
 * @param type Operation or record type.
 * @returns Computed text.
 */
function sourceTypeLabel(type: LedgerSource['sourceType']): string {
  return type === 'cash'
    ? 'Tiền mặt'
    : type === 'bank'
      ? 'Ngân hàng'
      : 'Ví điện tử';
}

/** Handles dialog title for the current view.
 * @param dialog Dialog to open.
 * @returns Computed text.
 */
function dialogTitle(dialog: Dialog): string {
  if (dialog.kind === 'source')
    return dialog.wallet ? 'Sửa ví nguồn' : 'Tạo ví nguồn';
  if (dialog.kind === 'purpose')
    return dialog.wallet ? 'Sửa ví mục đích' : 'Tạo ví mục đích';
  if (dialog.kind === 'customize') return 'Tùy chỉnh giao diện ví';
  if (dialog.kind === 'link') return 'Liên kết tài khoản ngân hàng / ví';
  if (dialog.kind === 'transfer') return 'Chuyển tiền giữa hai ví';
  if (dialog.kind === 'transaction') return 'Chi tiết & chỉnh sửa giao dịch';
  if (dialog.kind === 'classify') return 'Phân loại giao dịch đồng bộ';
  return dialog.kind === 'income' ? 'Ghi khoản thu' : 'Ghi khoản chi';
}

/** Renders the wallet form component.
 * @returns Rendered interface.
 */
function WalletForm({
  ledger,
  wallet,
  kind,
  onSave,
  onClose,
}: WorkflowProps & {
  wallet?: Wallet;
  kind: 'source' | 'purpose';
}): JSX.Element {
  const [draft, setDraft] = useState({
    name: wallet?.name ?? '',
    balance: '0',
    sourceType: wallet && 'sourceType' in wallet ? wallet.sourceType : 'cash',
    purposeType:
      wallet && 'mode' in wallet ? 'expense' : (wallet?.kind ?? 'expense'),
  });
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const operationIdRef = useRef<string>(crypto.randomUUID());

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    operationIdRef.current = crypto.randomUUID();
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
  }

  let opening = 0;
  try {
    opening = draft.balance === '0' ? 0 : parseMoney(draft.balance);
  } catch {
    /* Submit reports invalid input. */
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      const operationId = operationIdRef.current;
      let command: FinanceCommand;
      if (kind === 'source')
        command = wallet
          ? {
              type: 'updateSource',
              operationId,
              sourceId: wallet.id,
              name: draft.name,
              ...('mode' in wallet && wallet.mode === 'linked'
                ? {}
                : {
                    sourceType: draft.sourceType as LedgerSource['sourceType'],
                  }),
            }
          : {
              type: 'createSource',
              operationId,
              id: crypto.randomUUID(),
              name: draft.name,
              openingBalance:
                draft.balance === '0' ? 0 : parseMoney(draft.balance),
              sourceType: draft.sourceType as LedgerSource['sourceType'],
            };
      else
        command = wallet
          ? {
              type: 'updatePurpose',
              operationId,
              purposeId: wallet.id,
              name: draft.name,
              kind: draft.purposeType as 'income' | 'expense',
            }
          : {
              type: 'createPurpose',
              operationId,
              id: crypto.randomUUID(),
              name: draft.name,
              kind: draft.purposeType as 'income' | 'expense',
            };
      if (apiMode) {
        if (!draft.name.trim()) {
          throw new Error('Vui lòng nhập tên ví.');
        }
      } else {
        applyFinance(ledger, command);
      }
      setPending(true);
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      <Field label="Tên ví" id="wallet-name">
        <input
          id="wallet-name"
          name="name"
          autoFocus
          value={draft.name}
          maxLength={apiMode ? 100 : 80}
          onChange={change}
          placeholder={
            kind === 'source'
              ? 'Ví dụ: Tiền mặt cá nhân, Vietcombank…'
              : 'Ví dụ: Ăn uống, Di chuyển, Giải trí…'
          }
        />
      </Field>
      {kind === 'source' ? (
        <>
          <Field label="Loại ví nguồn" id="wallet-type">
            <select
              id="wallet-type"
              name="sourceType"
              value={draft.sourceType}
              disabled={Boolean(
                wallet && 'mode' in wallet && wallet.mode === 'linked',
              )}
              onChange={change}
            >
              <option value="cash">Tiền mặt</option>
              <option value="bank">Ngân hàng</option>
              <option value="ewallet">Ví điện tử</option>
            </select>
          </Field>
          {!wallet && (
            <Field label="Số dư ban đầu" id="wallet-opening">
              <div className="money-input">
                <input
                  id="wallet-opening"
                  name="balance"
                  inputMode="numeric"
                  value={draft.balance}
                  onChange={change}
                />
                <span>₫</span>
              </div>
            </Field>
          )}
          <p className="expense-preview">
            {wallet
              ? 'Số dư không sửa trực tiếp.'
              : `Tài sản sau lưu: ${formatMoney(getLedgerSummary(ledger).assets + opening)}. Số dư ban đầu không tính là thu nhập.`}
          </p>
        </>
      ) : (
        <>
          {!apiMode && (
            <Field label="Loại mục đích" id="wallet-purpose-kind">
              <select
                id="wallet-purpose-kind"
                name="purposeType"
                value={draft.purposeType}
                onChange={change}
              >
                <option value="expense">Chi tiêu</option>
                <option value="income">Thu nhập</option>
              </select>
            </Field>
          )}
          {wallet && (
            <p className="expense-preview">
              Chỉ đổi loại được khi chưa có giao dịch hoặc phân bổ.
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={onClose}
        >
          Hủy
        </button>
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Đang lưu…' : 'Lưu ví'}
        </button>
      </div>
    </form>
  );
}

/** Renders the customize form component.
 * @returns Rendered interface.
 */
function CustomizeForm({
  wallet,
  onSave,
  onClose,
}: WorkflowProps & { wallet: Wallet }): JSX.Element {
  const [color, setColor] = useState(wallet.color);
  const [icon, setIcon] = useState(wallet.icon);
  const [error, setError] = useState('');

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    if (event.target.name === 'color') setColor(event.target.value);
    else setIcon(event.target.value);
  }

  /** Handles reset for the current view.
   * @returns No value.
   */
  function reset(): void {
    setColor('#00583b');
    setIcon('wallet');
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      await onSave({
        type: 'customizeWallet',
        walletId: wallet.id,
        color,
        icon,
        operationId: crypto.randomUUID(),
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  const activeTheme =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.theme === 'dark'
      ? 'dark'
      : 'light';
  const shownColor = displayColor(color, activeTheme);

  return (
    <form className="phase2-form" onSubmit={submit}>
      <div className="phase2-fields">
        <Field label="Màu nhận diện" id="wallet-color">
          <div className="color-picker-row">
            <input
              type="color"
              id="wallet-color"
              name="color"
              value={color}
              onChange={change}
            />
            <ColorSwatchRow value={color} onSelect={setColor} />
          </div>
        </Field>
        <Field label="Biểu tượng" id="wallet-icon">
          <select id="wallet-icon" name="icon" value={icon} onChange={change}>
            <option value="wallet">Ví</option>
            <option value="cash">Tiền mặt</option>
            <option value="bank">Ngân hàng</option>
            <option value="ewallet">Ví điện tử</option>
            <option value="food">Ăn uống</option>
            <option value="shopping">Mua sắm</option>
            <option value="home">Nhà ở</option>
            <option value="travel">Đi lại</option>
            <option value="target">Mục tiêu</option>
          </select>
        </Field>
      </div>
      <div className="wallet-customization-preview">
        <p className="caption">Xem trước thẻ ví</p>
        <article
          aria-label={`Xem trước ví ${wallet.name}`}
          className={`card phase2-wallet wallet-card-clean${'kind' in wallet && !wallet.active ? ' phase2-wallet--paused' : ''}`}
          style={{ '--wallet-color': shownColor } as CSSProperties}
        >
          <div className="wallet-card-identity">
            <span className="wallet-icon-pill" style={{ color: shownColor }}>
              <Icon name={walletIcon(icon)} />
            </span>
            <h2>{wallet.name}</h2>
          </div>
        </article>
      </div>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={reset}>
          Mặc định
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button type="submit" className="primary">
          Xem trước thay đổi
        </button>
      </div>
    </form>
  );
}

interface LinkAccountOption {
  id: string;
  name: string;
  balance: number;
  sourceType: 'bank' | 'ewallet';
  hasAuthoritativeBalance: boolean;
}

/** Maps a bank provider account snapshot into a wallet link option.
 * @param provider Provider identifier (`sepay` or `xepay`).
 * @param row Raw account snapshot from the API.
 * @returns Normalized link account option.
 */
function mapProviderAccount(
  provider: 'sepay' | 'xepay',
  row: ApiXePayAccountDto,
): LinkAccountOption {
  return {
    id: row.id,
    name: row.name,
    balance: row.balanceVnd,
    sourceType:
      provider === 'xepay' &&
      ['nono', 'zolapay', 'shopipay'].includes(row.id.split('-')[0] ?? '')
        ? 'ewallet'
        : 'bank',
    hasAuthoritativeBalance:
      provider === 'sepay' ? false : (row.hasAuthoritativeBalance ?? true),
  };
}

/** Per-wallet balance ceiling shared with the .NET API (10^15 VND, BUG-17). */
const MAX_WALLET_VND = 1_000_000_000_000_000;

/** Parses a non-negative whole-VND initial balance entered during wallet link initialization.
 * @param raw Raw text entered by the user.
 * @returns Non-negative integer VND or null when invalid.
 */
function parseInitialLinkBalance(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (!/^(?:\d+|[1-9]\d{0,2}(?:[.,]\d{3})+)$/.test(cleaned)) return null;
  const value = Number(cleaned.replaceAll('.', '').replaceAll(',', ''));
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_WALLET_VND) {
    return null;
  }
  return value;
}

/** Renders the owner balance confirmation form for a SePay wallet awaiting reconciliation (BUG-07, U209 6c).
 * @param props Component props.
 * @param props.source SePay source wallet awaiting reconciliation.
 * @param props.pending Whether another wallet operation is running.
 * @param props.onConfirm Callback receiving the confirmed balance in VND.
 * @returns Rendered interface.
 */
function SePayReconcileForm({
  source,
  pending,
  onConfirm,
}: {
  source: LedgerSource;
  pending: boolean;
  onConfirm: (confirmedBalanceVnd: number) => void;
}): JSX.Element {
  const inputId = useId();
  const [raw, setRaw] = useState('');
  const [invalid, setInvalid] = useState(false);

  /** Validates the entered bank balance and confirms it.
   * @param event Form submit event.
   * @returns No value.
   */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const value = parseInitialLinkBalance(raw);
    if (value === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onConfirm(value);
  }

  return (
    <form
      className="sepay-reconcile-form"
      aria-label={`Xác nhận số dư ${source.name}`}
      onSubmit={submit}
    >
      <p className="caption">
        Ví đang chờ đối soát. Nhập số dư hiện tại trong ứng dụng ngân hàng để ví
        tiếp tục tự cập nhật.
      </p>
      <label htmlFor={inputId}>Số dư thực tế trên ngân hàng</label>
      <div className="money-input">
        <input
          id={inputId}
          inputMode="numeric"
          value={raw}
          aria-invalid={invalid}
          disabled={pending}
          onChange={
            /** Stores the typed balance. @param e Input change event. @returns No value. */ (
              e,
            ) => setRaw(e.target.value)
          }
        />
        <span>₫</span>
      </div>
      {invalid && (
        <p role="alert" className="error-banner">
          Nhập số dư nguyên từ 0 đến 1.000.000.000.000.000 ₫.
        </p>
      )}
      <button
        type="submit"
        className="secondary compact-button"
        disabled={pending || !raw.trim()}
      >
        Xác nhận số dư
      </button>
    </form>
  );
}

let inFlightSePayComplete: Promise<ApiSePayStatusDto> | null = null;

/** Completes one SePay OAuth authorization code exchange while deduplicating concurrent StrictMode invocations.
 * @param token Active bearer JWT token.
 * @param code Authorization code returned by SePay.
 * @param state Signed OAuth state token.
 * @param redirectUri Registered OAuth redirect URI.
 * @returns Promise resolving to the updated SePay connection status.
 */
function completeSePayOAuthOnce(
  token: string,
  code: string,
  state: string,
  redirectUri: string,
): Promise<ApiSePayStatusDto> {
  if (inFlightSePayComplete) {
    return inFlightSePayComplete;
  }
  const request = completeSePayOAuth(token, { code, state, redirectUri });
  inFlightSePayComplete = request;
  void request.finally(
    /** Schedules cleanup of the deduplication slot after settlement. @returns No value. */ () => {
      window.setTimeout(
        /** Clears the completed OAuth promise reference. @returns No value. */ () => {
          if (inFlightSePayComplete === request) {
            inFlightSePayComplete = null;
          }
        },
        3000,
      );
    },
  );
  return request;
}

/** Renders the link form component supporting multi-user SePay OAuth 2.0 and XePay demo accounts.
 * @returns Rendered interface.
 */
function LinkForm({
  ledger,
  wallet,
  onSave,
  onClose,
}: WorkflowProps & { wallet?: Wallet }): JSX.Element {
  const { token } = useWorkspace();
  const [provider, setProvider] = useState<'sepay' | 'xepay'>(
    apiMode ? 'sepay' : 'xepay',
  );
  const [sePayStatus, setSePayStatus] = useState<ApiSePayStatusDto | null>(
    null,
  );
  const [accounts, setAccounts] = useState<LinkAccountOption[]>(
    apiMode ? [] : catalog,
  );
  const [accountId, setAccountId] = useState(apiMode ? '' : 'bank-a');
  const [name, setName] = useState(wallet?.name ?? '');
  const [initialBalance, setInitialBalance] = useState(
    /** Seeds initial balance with the existing manual wallet balance when upgrading a manual source. @returns Initial balance text. */ () =>
      wallet ? String(getLedgerSourceBalance(ledger, wallet.id)) : '0',
  );
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(apiMode);
  const [authorizing, setAuthorizing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [institution, setInstitution] = useState('techcumbank');
  const oauthCleanupRef = useRef<(() => void) | null>(null);
  const sourcesRef = useRef(ledger.sources);

  useEffect(
    /** Keeps the latest source wallet list accessible inside async OAuth callbacks. @returns No value. */ () => {
      sourcesRef.current = ledger.sources;
    },
    [ledger.sources],
  );

  useEffect(
    /** Cleans up any active OAuth popup listener when the dialog unmounts. @returns Cleanup callback. */ () => {
      return /** Releases popup listener and timer. @returns No value. */ () => {
        oauthCleanupRef.current?.();
        oauthCleanupRef.current = null;
      };
    },
    [],
  );

  /** Finds the first unlinked account identifier in the provided list.
   * @param options Candidate provider accounts.
   * @returns Account identifier or empty string.
   */
  function pickFirstUnlinked(options: LinkAccountOption[]): string {
    return (
      options.find(
        /** Checks whether the provider account is not yet linked. @param item Candidate account. @returns Whether unlinked. */ (
          item,
        ) =>
          !sourcesRef.current.some(
            /** Matches active source wallets linked to the account. @param source Existing source wallet. @returns Whether linked. */ (
              source,
            ) =>
              source.linkedAccountId === item.id && source.status !== 'deleted',
          ),
      )?.id ?? ''
    );
  }

  /** Loads unlinked accounts from the selected banking provider.
   * @param targetProvider Provider identifier (`sepay` or `xepay`).
   * @returns Mapped account options.
   */
  async function fetchProviderAccounts(
    targetProvider: 'sepay' | 'xepay',
  ): Promise<LinkAccountOption[]> {
    const rows = await fetchProviderBankAccounts(token, targetProvider);
    return rows.map(
      /** Maps one provider row. @param row Raw account row. @returns Normalized option. */ (
        row,
      ) => mapProviderAccount(targetProvider, row),
    );
  }

  useEffect(
    /** Synchronizes SePay status, completes any pending redirect OAuth callback and loads initial provider accounts. @returns Cleanup callback when needed. */ () => {
      if (!apiMode) return;
      let cancelled = false;

      /** Loads SePay status, consumes pending OAuth callbacks and fetches provider accounts.
       * @returns Promise settling once initial loading finishes.
       */
      async function loadInitial(): Promise<void> {
        try {
          const pendingResult = consumePendingSePayOAuthResult();
          let status: ApiSePayStatusDto;
          if (pendingResult) {
            setProvider('sepay');
            if (pendingResult.error) {
              setError(
                pendingResult.errorDescription ||
                  `SePay từ chối cấp quyền (${pendingResult.error}).`,
              );
              status = await fetchSePayStatus(token);
            } else if (pendingResult.code && pendingResult.state) {
              setAuthorizing(true);
              try {
                status = await completeSePayOAuthOnce(
                  token,
                  pendingResult.code,
                  pendingResult.state,
                  getSePayRedirectUri(),
                );
              } finally {
                if (!cancelled) setAuthorizing(false);
              }
            } else {
              setError('Không nhận được mã xác thực OAuth từ SePay.');
              status = await fetchSePayStatus(token);
            }
          } else if (inFlightSePayComplete) {
            setProvider('sepay');
            setAuthorizing(true);
            try {
              status = await inFlightSePayComplete;
            } finally {
              if (!cancelled) setAuthorizing(false);
            }
          } else {
            status = await fetchSePayStatus(token);
          }

          if (cancelled) return;
          setSePayStatus(status);
          const initialProvider: 'sepay' | 'xepay' =
            status.oAuthEnabled || !status.xePayEnabled ? 'sepay' : 'xepay';
          setProvider(initialProvider);
          if (initialProvider === 'xepay' || status.connected) {
            const rows = await fetchProviderBankAccounts(
              token,
              initialProvider,
            );
            if (cancelled) return;
            const options = rows.map(
              /** Maps one provider row. @param row Raw account row. @returns Normalized option. */ (
                row,
              ) => mapProviderAccount(initialProvider, row),
            );
            setAccounts(options);
            setAccountId(
              options.find(
                /** Checks whether the account is not yet linked. @param item Candidate account. @returns Whether unlinked. */ (
                  item,
                ) =>
                  !sourcesRef.current.some(
                    /** Checks active wallets for an existing link. @param source Existing source wallet. @returns Whether linked. */ (
                      source,
                    ) =>
                      source.linkedAccountId === item.id &&
                      source.status !== 'deleted',
                  ),
              )?.id ?? '',
            );
          }
        } catch (failure: unknown) {
          if (!cancelled) {
            setError(failureMessage(failure));
            try {
              const fallbackStatus = await fetchSePayStatus(token);
              if (!cancelled) setSePayStatus(fallbackStatus);
            } catch {
              // ignore secondary status fetch error
            }
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadInitial();
      return /** Cancels state updates after unmount. @returns No value. */ () => {
        cancelled = true;
      };
    },
    [token],
  );

  /** Switches between SePay and XePay providers and loads accounts if ready.
   * @param next Target provider.
   * @returns Promise that settles when the switch finishes.
   */
  async function switchProvider(next: 'sepay' | 'xepay'): Promise<void> {
    if (next === provider || authorizing || disconnecting) return;
    setProvider(next);
    setError('');
    setAccounts([]);
    setAccountId('');
    if (!apiMode) return;
    if (next === 'sepay' && !sePayStatus?.connected) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const options = await fetchProviderAccounts(next);
      setAccounts(options);
      setAccountId(pickFirstUnlinked(options));
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  /** Refreshes the connected user's SePay bank account list.
   * @returns Promise that settles when refresh finishes.
   */
  async function refreshSePayAccounts(): Promise<void> {
    if (loading || authorizing) return;
    setLoading(true);
    setError('');
    try {
      const options = await fetchProviderAccounts('sepay');
      setAccounts(options);
      setAccountId(pickFirstUnlinked(options));
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setLoading(false);
    }
  }

  /** Launches the per-user SePay OAuth 2.0 flow (same-tab redirect on mobile/PWA, multi-channel popup on desktop).
   * @returns Promise that settles when authorization succeeds or fails.
   */
  async function connectSePay(): Promise<void> {
    if (authorizing) return;
    setError('');
    clearPendingSePayOAuthResult();

    const redirectUri = getSePayRedirectUri();
    const useSameTab = shouldUseSameTabSePayOAuth();
    let popup: Window | null = null;

    if (!useSameTab) {
      const width = 560;
      const height = 720;
      const left = Math.max(
        0,
        Math.round(window.screenX + (window.outerWidth - width) / 2),
      );
      const top = Math.max(
        0,
        Math.round(window.screenY + (window.outerHeight - height) / 2),
      );
      popup = window.open(
        'about:blank',
        'pumo-sepay-oauth',
        `popup=yes,width=${width},height=${height},left=${left},top=${top},noopener=no`,
      );
    }

    setAuthorizing(true);
    try {
      const started = await startSePayOAuth(token, redirectUri);

      if (isNativeMobile) {
        window.open(started.authorizeUrl, '_blank', 'noopener,noreferrer');
      } else if (!popup) {
        window.location.assign(started.authorizeUrl);
        return;
      } else {
        popup.location.href = started.authorizeUrl;
      }

      await new Promise<void>(
        /** Waits for the callback payload across postMessage, localStorage, BroadcastChannel and focus events. @param resolve Success resolver. @param reject Failure rejector. @returns No value. */ (
          resolve,
          reject,
        ) => {
          let settled = false;
          let processing = false;
          const channel =
            typeof BroadcastChannel !== 'undefined'
              ? new BroadcastChannel(SEPAY_OAUTH_CHANNEL)
              : null;

          /** Removes all OAuth window/storage/channel listeners. @returns No value. */
          const cleanup = (): void => {
            window.clearInterval(pollTimer);
            window.removeEventListener('message', onWindowMessage);
            window.removeEventListener('storage', onStorage);
            window.removeEventListener('focus', checkStoredResult);
            document.removeEventListener('visibilitychange', checkStoredResult);
            if (channel) {
              channel.onmessage = null;
              channel.close();
            }
            oauthCleanupRef.current = null;
          };

          /** Settles the OAuth promise exactly once. @param err Optional error. @returns No value. */
          const finish = (err?: Error): void => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve();
          };

          /** Consumes one valid SePay callback payload and completes token exchange. @param payload Callback payload. @returns No value. */
          const handlePayload = (
            payload: SePayOAuthCallbackPayload | null,
          ): void => {
            if (
              settled ||
              processing ||
              !payload ||
              payload.type !== 'pumo-sepay-oauth'
            ) {
              return;
            }
            processing = true;
            clearPendingSePayOAuthResult();
            try {
              channel?.postMessage({
                type: 'pumo-sepay-oauth-ack',
                ts: Date.now(),
              });
            } catch {
              // ignore BroadcastChannel ack error
            }
            try {
              if (popup && !popup.closed) popup.close();
            } catch {
              // ignore cross-window close restriction
            }
            if (payload.error) {
              finish(
                new Error(
                  payload.errorDescription ||
                    `SePay từ chối cấp quyền (${payload.error}).`,
                ),
              );
              return;
            }
            if (!payload.code || !payload.state) {
              finish(new Error('Không nhận được mã xác thực OAuth từ SePay.'));
              return;
            }
            void completeSePayOAuthOnce(
              token,
              payload.code,
              payload.state,
              redirectUri,
            )
              .then(
                /** Updates status and fetches the newly authorized user's bank accounts. @param status Updated SePay status. @returns Promise resolving after loading accounts. */ async (
                  status,
                ) => {
                  setSePayStatus(status);
                  const options = await fetchProviderAccounts('sepay');
                  setAccounts(options);
                  setAccountId(pickFirstUnlinked(options));
                  finish();
                },
              )
              .catch(
                /** Rejects the OAuth promise when completion fails. @param failure Error from API. @returns No value. */ (
                  failure: unknown,
                ) => {
                  finish(
                    failure instanceof Error
                      ? failure
                      : new Error(failureMessage(failure)),
                  );
                },
              );
          };

          /** Handles `postMessage` callbacks from `sepay-callback.html`. @param event Window message event. @returns No value. */
          const onWindowMessage = (event: MessageEvent): void => {
            if (event.origin !== window.location.origin) return;
            handlePayload(event.data as SePayOAuthCallbackPayload | null);
          };

          /** Handles cross-tab `localStorage` callback writes under COOP isolation. @param event Storage event. @returns No value. */
          const onStorage = (event: StorageEvent): void => {
            if (event.key !== SEPAY_OAUTH_STORAGE_KEY) return;
            handlePayload(parseSePayOAuthPayload(event.newValue));
          };

          /** Checks `localStorage` when the user switches back to the Pumo tab. @returns No value. */
          const checkStoredResult = (): void => {
            const stored = consumePendingSePayOAuthResult();
            if (stored) handlePayload(stored);
          };

          if (channel) {
            channel.onmessage =
              /** Receives callback payloads via BroadcastChannel. @param event Broadcast message event. @returns No value. */ (
                event: MessageEvent,
              ): void => {
                handlePayload(event.data as SePayOAuthCallbackPayload | null);
              };
          }

          oauthCleanupRef.current =
            /** Aborts the OAuth flow when the user cancels or the dialog unmounts. @returns No value. */ () => {
              try {
                if (popup && !popup.closed) popup.close();
              } catch {
                // ignore
              }
              finish();
            };

          window.addEventListener('message', onWindowMessage);
          window.addEventListener('storage', onStorage);
          window.addEventListener('focus', checkStoredResult);
          document.addEventListener('visibilitychange', checkStoredResult);
          const pollTimer = window.setInterval(checkStoredResult, 200);
          checkStoredResult();
        },
      );
    } catch (failure) {
      try {
        if (popup && !popup.closed) popup.close();
      } catch {
        // ignore
      }
      setError(failureMessage(failure));
    } finally {
      setAuthorizing(false);
    }
  }

  /** Disconnects the current user's stored SePay OAuth 2.0 connection.
   * @returns Promise that settles when disconnect finishes.
   */
  async function disconnectSePay(): Promise<void> {
    if (disconnecting || authorizing) return;
    setDisconnecting(true);
    setError('');
    try {
      await disconnectSePayConnection(token);
      setSePayStatus(
        /** Clears connection flags while keeping capability flags. @param current Current SePay status. @returns Updated status. */ (
          current,
        ) =>
          current
            ? {
                ...current,
                connected: false,
                connectedAt: null,
                webhookRegistered: false,
              }
            : current,
      );
      setAccounts([]);
      setAccountId('');
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setDisconnecting(false);
    }
  }

  const account = accounts.find(
    /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
      item,
    ) => item.id === accountId,
  );

  /** Opens a new simulated XePay demo account.
   * @returns Promise that settles when the operation finishes.
   */
  async function openAccount(): Promise<void> {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      const label = {
        nono: 'NoNo',
        zolapay: 'ZolaPay',
        shopipay: 'ShopiPay',
        techcumbank: 'Techcumbank',
        mdbank: 'Mdbank',
      }[institution]!;
      const row = await createXePayAccount(token, {
        institution,
        name: `${label} ${crypto.randomUUID().slice(0, 6)}`,
        openingBalanceVnd: 0,
      });
      setAccounts(
        /** Appends the newly opened XePay account option. @param current Existing options. @returns Updated options. */ (
          current,
        ) => [...current, mapProviderAccount('xepay', row)],
      );
      setAccountId(row.id);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setOpening(false);
    }
  }

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    if (event.target.name === 'name') setName(event.target.value);
    else if (event.target.name === 'initialBalance')
      setInitialBalance(event.target.value);
    else setAccountId(event.target.value);
    setError('');
  }

  const parsedInitialBalance = parseInitialLinkBalance(initialBalance);
  const needsInitialBalance = Boolean(
    account && !account.hasAuthoritativeBalance,
  );
  const effectiveBalance = account
    ? account.hasAuthoritativeBalance
      ? account.balance
      : parsedInitialBalance
    : null;

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!account) return;
    if (effectiveBalance === null) {
      setError('Nhập số dư ban đầu hợp lệ (số nguyên không âm theo VND).');
      return;
    }
    try {
      await onSave({
        type: 'linkSource',
        id: wallet?.id ?? crypto.randomUUID(),
        name: name.trim() || account.name,
        linkedAccountId: account.id,
        balance: effectiveBalance,
        initialBalance: account.hasAuthoritativeBalance
          ? undefined
          : effectiveBalance,
        sourceType: account.sourceType,
        provider: apiMode ? provider : undefined,
        operationId: crypto.randomUUID(),
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Renders one option element for a linkable bank account.
   * @param item Candidate account option.
   * @returns Rendered option element.
   */
  function accountOption(item: LinkAccountOption): JSX.Element {
    const linked = ledger.sources.some(
      /** Checks whether this entry meets the condition.
       * @param source Source wallet.
       * @returns Whether the entry matches.
       */
      (source) =>
        source.linkedAccountId === item.id && source.status !== 'deleted',
    );
    return (
      <option key={item.id} value={item.id} disabled={linked}>
        {item.name},{' '}
        {item.hasAuthoritativeBalance
          ? formatMoney(item.balance)
          : 'Nhập số dư ban đầu'}
        {linked ? ' (đã liên kết)' : ''}
      </option>
    );
  }

  const showProviderSwitch = Boolean(apiMode && sePayStatus?.xePayEnabled);
  const showSePayConnect =
    apiMode && provider === 'sepay' && !sePayStatus?.connected;

  return (
    <form className="phase2-form" onSubmit={submit}>
      {showProviderSwitch && (
        <div
          className="dialog-actions"
          style={{ justifyContent: 'flex-start' }}
        >
          <button
            type="button"
            className={
              provider === 'sepay'
                ? 'primary compact-button'
                : 'secondary compact-button'
            }
            disabled={authorizing || disconnecting}
            onClick={
              /** Switches to the SePay provider tab. @returns No value. */ () =>
                void switchProvider('sepay')
            }
          >
            SePay (ngân hàng thật)
          </button>
          <button
            type="button"
            className={
              provider === 'xepay'
                ? 'primary compact-button'
                : 'secondary compact-button'
            }
            disabled={authorizing || disconnecting}
            onClick={
              /** Switches to the XePay provider tab. @returns No value. */ () =>
                void switchProvider('xepay')
            }
          >
            XePay (tài khoản mẫu)
          </button>
        </div>
      )}

      {!apiMode && (
        <p className="caption">Mô phỏng cục bộ, dùng tài khoản mẫu.</p>
      )}

      {apiMode && provider === 'sepay' && (
        <div className="link-simulator-box">
          {loading && !sePayStatus ? (
            <p className="caption">Đang kiểm tra trạng thái kết nối SePay…</p>
          ) : !sePayStatus?.oAuthEnabled ? (
            <p className="caption">
              Máy chủ chưa cấu hình <code>SePay:ClientId</code> và{' '}
              <code>SePay:ClientSecret</code>. Hãy tạo OAuth App trên{' '}
              <code>my.sepay.vn</code> và nạp vào cấu hình API.
            </p>
          ) : !sePayStatus.connected ? (
            <>
              <p className="caption">
                Bấm nút bên dưới để mở popup đăng nhập SePay của riêng bạn và
                cấp quyền đọc tài khoản / giao dịch cho Pumo.
              </p>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '8px',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  className="primary"
                  disabled={authorizing}
                  onClick={
                    /** Starts the SePay OAuth authorization flow. @returns No value. */ () =>
                      void connectSePay()
                  }
                >
                  {authorizing
                    ? 'Đang chờ xác nhận từ SePay…'
                    : 'Kết nối tài khoản SePay'}
                </button>
                {authorizing && (
                  <button
                    type="button"
                    className="secondary compact-button"
                    onClick={
                      /** Cancels the active SePay OAuth popup wait. @returns No value. */ () =>
                        oauthCleanupRef.current?.()
                    }
                  >
                    Hủy
                  </button>
                )}
              </div>
            </>
          ) : (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '8px',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
              }}
            >
              <span className="caption">
                Đã kết nối SePay
                {sePayStatus.webhookRegistered
                  ? ', đồng bộ realtime'
                  : ', đồng bộ thủ công'}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="secondary compact-button"
                  disabled={loading || disconnecting}
                  onClick={
                    /** Refreshes the user's SePay account list. @returns No value. */ () =>
                      void refreshSePayAccounts()
                  }
                >
                  {loading ? 'Đang tải…' : 'Làm mới'}
                </button>
                <button
                  type="button"
                  className="secondary compact-button"
                  disabled={loading || disconnecting}
                  onClick={
                    /** Disconnects the user's SePay OAuth connection. @returns No value. */ () =>
                      void disconnectSePay()
                  }
                >
                  {disconnecting ? 'Đang ngắt…' : 'Ngắt SePay'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!showSePayConnect && (
        <div className="phase2-fields">
          <Field label="Tên hiển thị ví" id="link-name">
            <input
              id="link-name"
              name="name"
              maxLength={apiMode ? 100 : 80}
              value={name}
              onChange={change}
              placeholder={account?.name}
            />
          </Field>
          <Field
            label={
              apiMode && provider === 'sepay'
                ? 'Tài khoản ngân hàng SePay'
                : 'Tài khoản mẫu'
            }
            id="link-account"
          >
            <select
              id="link-account"
              name="accountId"
              value={accountId}
              onChange={change}
            >
              {!account && (
                <option value="">
                  {loading
                    ? 'Đang tải…'
                    : apiMode && provider === 'sepay'
                      ? 'Chưa có tài khoản khả dụng trên SePay'
                      : 'Chọn tài khoản'}
                </option>
              )}
              {accounts.map(accountOption)}
            </select>
          </Field>
          {needsInitialBalance && (
            <Field label="Số dư ban đầu (VND)" id="link-initial-balance">
              <input
                id="link-initial-balance"
                name="initialBalance"
                inputMode="numeric"
                value={initialBalance}
                onChange={change}
                placeholder="0"
              />
            </Field>
          )}
        </div>
      )}

      {apiMode && provider === 'xepay' && (
        <div className="link-simulator-box">
          <Field label="Mở thêm tài khoản mẫu mới" id="link-institution">
            <select
              id="link-institution"
              value={institution}
              onChange={
                /** Updates the form using the new field value. @param event Event dispatched by the current control. @returns No value. */ (
                  event,
                ) => setInstitution(event.target.value)
              }
            >
              <option value="techcumbank">Techcumbank</option>
              <option value="mdbank">Mdbank</option>
              <option value="nono">NoNo</option>
              <option value="zolapay">ZolaPay</option>
              <option value="shopipay">ShopiPay</option>
            </select>
          </Field>
          <button
            type="button"
            className="secondary"
            disabled={opening || loading}
            onClick={
              /** Handles activation of this control. @returns No value. */ () =>
                void openAccount()
            }
          >
            {opening ? 'Đang mở…' : '+ Mở tài khoản mẫu'}
          </button>
        </div>
      )}
      {account && (
        <p className="expense-preview">
          {account.hasAuthoritativeBalance ? (
            <>
              Số dư đồng bộ ban đầu:{' '}
              <strong>{formatMoney(account.balance)}</strong>.{' '}
            </>
          ) : (
            <>
              Tài khoản này chưa đồng bộ số dư từ ngân hàng. Số dư khởi tạo:{' '}
              <strong>
                {effectiveBalance !== null
                  ? formatMoney(effectiveBalance)
                  : 'Chưa hợp lệ'}
              </strong>{' '}
              (chỉ nhập một lần lúc liên kết; các giao dịch mới sẽ tự cộng/trừ
              vào số dư này).{' '}
            </>
          )}
          {wallet
            ? `Thay số dư ${formatMoney(getLedgerSourceBalance(ledger, wallet.id))} của ví hiện tại; lịch sử thủ công cũ vẫn giữ nhưng chỉ đọc.`
            : 'Tạo ví nguồn liên kết mới.'}
        </p>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button
          type="submit"
          className="primary"
          disabled={
            !account ||
            effectiveBalance === null ||
            opening ||
            authorizing ||
            disconnecting
          }
        >
          Xem trước liên kết
        </button>
      </div>
    </form>
  );
}

/** Renders the transfer form component.
 * @returns Rendered interface.
 */
function TransferForm({ ledger, onSave, onClose }: WorkflowProps): JSX.Element {
  const eligible = ledger.sources.filter(
    /** Filters entries for this view.
     * @param source Source wallet.
     * @returns Whether to keep the entry.
     */
    (source) => source.status === 'active' && source.mode === 'manual',
  );
  const [draft, setDraft] = useState({
    from: eligible[0]?.id ?? '',
    to: eligible[1]?.id ?? '',
    amount: '',
    date: getScenarioDate(),
    time: businessTime(),
    note: '',
  });
  const [error, setError] = useState('');
  const operationIdRef = useRef<string>(crypto.randomUUID());

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    operationIdRef.current = crypto.randomUUID();
    setDraft({ ...draft, [event.target.name]: event.target.value });
    setError('');
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      await onSave({
        type: 'transferSources',
        fromSourceId: draft.from,
        toSourceId: draft.to,
        amount: parseMoney(draft.amount),
        date: draft.date,
        time: draft.time,
        note: draft.note,
        operationId: operationIdRef.current,
      });
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Handles option for the current view.
   * @param source Source wallet.
   * @returns Rendered interface.
   */
  function option(source: LedgerSource): JSX.Element {
    return (
      <option key={source.id} value={source.id}>
        {source.name} ({formatMoney(getLedgerSourceBalance(ledger, source.id))})
      </option>
    );
  }

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      {eligible.length < 2 && (
        <p role="alert" className="warning">
          Cần ít nhất hai ví thủ công đang sử dụng để chuyển nội bộ.
        </p>
      )}
      <div className="phase2-fields">
        <Field label="Ví chuyển" id="transfer-from">
          <select
            id="transfer-from"
            name="from"
            value={draft.from}
            onChange={change}
          >
            {eligible.map(option)}
          </select>
        </Field>
        <Field label="Ví nhận" id="transfer-to">
          <select id="transfer-to" name="to" value={draft.to} onChange={change}>
            {eligible.map(option)}
          </select>
        </Field>
        <Field label="Số tiền chuyển" id="transfer-amount">
          <div className="money-input">
            <input
              id="transfer-amount"
              name="amount"
              inputMode="numeric"
              value={draft.amount}
              onChange={change}
              placeholder="0"
            />
            <span>₫</span>
          </div>
        </Field>
        <Field label="Ngày chuyển" id="transfer-date">
          <input
            id="transfer-date"
            name="date"
            type="date"
            max={getScenarioDate()}
            value={draft.date}
            onChange={change}
          />
        </Field>
        <Field label="Giờ chuyển" id="transfer-time">
          <input
            id="transfer-time"
            name="time"
            type="time"
            value={draft.time}
            onChange={change}
          />
        </Field>
      </div>
      <Field label="Ghi chú" id="transfer-note">
        <input
          id="transfer-note"
          name="note"
          value={draft.note}
          maxLength={apiMode ? 500 : 200}
          onChange={change}
        />
      </Field>
      <p className="expense-preview">
        Hai phía ghi nhận cùng số tiền; tổng tài sản được bảo toàn và không tính
        vào thu chi.
      </p>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Hủy
        </button>
        <button
          className="primary"
          type="submit"
          disabled={eligible.length < 2}
        >
          Xem trước chuyển tiền
        </button>
      </div>
    </form>
  );
}

/** Renders the edit transaction form component.
 * @returns Rendered interface.
 */
function EditTransactionForm({
  ledger,
  transaction,
  onSave,
  onClose,
}: WorkflowProps & { transaction: LedgerTransaction }): JSX.Element {
  const closed = ledger.goals.some(
    /** Checks whether this entry meets the condition.
     * @param goal Savings goal.
     * @returns Whether the entry matches.
     */
    (goal) => goal.id === transaction.goalId && goal.status !== 'active',
  );
  const [draft, setDraft] = useState({
    kind: transaction.type,
    sourceId: transaction.sourceId,
    amount: String(transaction.amount),
    target: transaction.goalId
      ? `goal:${transaction.goalId}`
      : transaction.purposeId
        ? `purpose:${transaction.purposeId}`
        : '',
    date: transaction.occurredAt.slice(0, 10),
    time: transaction.occurredAt.slice(11, 16),
    note: transaction.note,
  });
  const [error, setError] = useState('');

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ): void {
    setDraft({
      ...draft,
      [event.target.name]: event.target.value,
      ...(event.target.name === 'kind' ? { target: '' } : {}),
    });
    setError('');
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      const command: Extract<FinanceCommand, { type: 'updateTransaction' }> = {
        type: 'updateTransaction',
        transactionId: transaction.id,
        date: draft.date,
        time: draft.time,
        note: draft.note,
        operationId: crypto.randomUUID(),
      };
      if (!closed) command.amount = parseMoney(draft.amount);
      if (!transaction.internal) {
        command.sourceId = draft.sourceId;
        if (!closed) {
          command.transactionType = draft.kind;
          const [kind, id] = draft.target.split(':');
          command.purposeId = kind === 'purpose' ? id : '';
          command.goalId = kind === 'goal' ? id : '';
        }
      }
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  return (
    <form className="phase2-form" onSubmit={submit} noValidate>
      {transaction.internal && (
        <p className="caption">
          Khoản chuyển nội bộ: số tiền, ngày giờ và ghi chú được cập nhật đồng
          thời cho cả hai phía.
        </p>
      )}
      {closed && (
        <p className="caption">
          Mục tiêu đã đóng: giữ nguyên số tiền, loại và đích. Bạn vẫn có thể sửa
          ví nguồn, ngày giờ hoặc ghi chú.
        </p>
      )}
      <div className="phase2-fields">
        {!transaction.internal && (
          <>
            <Field label="Loại giao dịch" id="edit-kind">
              <select
                id="edit-kind"
                name="kind"
                value={draft.kind}
                disabled={closed || apiMode}
                onChange={change}
              >
                <option value="expense">Chi tiêu</option>
                <option value="income">Thu nhập</option>
              </select>
            </Field>
            <Field label="Ví nguồn" id="edit-source">
              <select
                id="edit-source"
                name="sourceId"
                value={draft.sourceId}
                onChange={change}
              >
                {ledger.sources
                  .filter(
                    /** Filters entries for this view.
                     * @param source Source wallet.
                     * @returns Whether to keep the entry.
                     */
                    (source) =>
                      source.status === 'active' && source.mode === 'manual',
                  )
                  .map(
                    /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
                      source,
                    ) => (
                      <option key={source.id} value={source.id}>
                        {source.name}
                      </option>
                    ),
                  )}
              </select>
            </Field>
          </>
        )}
        <Field label="Số tiền" id="edit-amount">
          <div className="money-input">
            <input
              id="edit-amount"
              name="amount"
              inputMode="numeric"
              value={draft.amount}
              disabled={closed}
              onChange={change}
            />
            <span>₫</span>
          </div>
        </Field>
        {!transaction.internal && (!apiMode || draft.kind === 'expense') && (
          <Field label="Mục đích hoặc mục tiêu" id="edit-target">
            <select
              id="edit-target"
              name="target"
              value={draft.target}
              disabled={closed || (apiMode && Boolean(transaction.goalId))}
              onChange={change}
            >
              <option value="">Không chọn</option>
              {(!apiMode || !transaction.goalId) &&
                ledger.purposes
                  .filter(
                    /** Filters entries for this view.
                     * @param purpose Purpose wallet.
                     * @returns Whether to keep the entry.
                     */
                    (purpose) =>
                      purpose.kind === draft.kind &&
                      ((purpose.active && purpose.status === 'active') ||
                        purpose.id === transaction.purposeId),
                  )
                  .map(
                    /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                      purpose,
                    ) => (
                      <option key={purpose.id} value={`purpose:${purpose.id}`}>
                        {purpose.name}
                      </option>
                    ),
                  )}
              {draft.kind === 'expense' &&
                (!apiMode || Boolean(transaction.goalId)) &&
                ledger.goals
                  .filter(
                    /** Filters entries for this view.
                     * @param goal Savings goal.
                     * @returns Whether to keep the entry.
                     */
                    (goal) =>
                      goal.status === 'active' ||
                      goal.id === transaction.goalId,
                  )
                  .map(
                    /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
                      goal,
                    ) => (
                      <option key={goal.id} value={`goal:${goal.id}`}>
                        Mục tiêu: {goal.name}
                      </option>
                    ),
                  )}
            </select>
          </Field>
        )}
        <Field label="Ngày giao dịch" id="edit-date">
          <input
            id="edit-date"
            name="date"
            type="date"
            max={getScenarioDate()}
            value={draft.date}
            onChange={change}
          />
        </Field>
        <Field label="Giờ giao dịch" id="edit-time">
          <input
            id="edit-time"
            name="time"
            type="time"
            value={draft.time}
            onChange={change}
          />
        </Field>
      </div>
      <Field label="Ghi chú" id="edit-note">
        <input
          id="edit-note"
          name="note"
          value={draft.note}
          maxLength={apiMode ? 500 : 200}
          onChange={change}
        />
      </Field>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button className="secondary" type="button" onClick={onClose}>
          Hủy
        </button>
        <button className="primary" type="submit">
          Xem trước sửa giao dịch
        </button>
      </div>
    </form>
  );
}

/** Renders the classification form component.
 * @returns Rendered interface.
 */
function ClassificationForm({
  ledger,
  transaction,
  initialMode,
  onCreateManualSource,
  onSave,
  onClose,
}: WorkflowProps & {
  transaction: LedgerTransaction;
  initialMode?: string;
  onCreateManualSource?: () => void;
}): JSX.Element {
  const activePurposes = ledger.purposes.filter(
    /** Filters entries for this view.
     * @param purpose Purpose wallet.
     * @returns Whether to keep the entry.
     */
    (purpose) =>
      purpose.status === 'active' &&
      purpose.active &&
      purpose.kind === transaction.type,
  );
  const activeGoals = ledger.goals.filter(
    /** Filters entries for this view. @param goal Savings goal. @returns Whether to keep the entry. */ (
      goal,
    ) => goal.status === 'active',
  );
  const manualSources = ledger.sources.filter(
    /** Filters entries for this view.
     * @param source Source wallet.
     * @returns Whether to keep the entry.
     */
    (source) => source.status === 'active' && source.mode === 'manual',
  );
  const linkedSources = ledger.sources.filter(
    /** Filters active linked source wallets.
     * @param source Source wallet.
     * @returns Whether the source is an active linked wallet.
     */
    (source) => source.status === 'active' && source.mode === 'linked',
  );
  const currentSource = ledger.sources.find(
    /** Finds the source wallet of the synced transaction.
     * @param source Source wallet.
     * @returns Whether the source owns the transaction.
     */
    (source) => source.id === transaction.sourceId,
  );

  const [mode, setMode] = useState(
    initialMode ??
      (apiMode && transaction.type === 'income' ? 'income' : 'purpose'),
  );
  const [target, setTarget] = useState(
    initialMode === 'manual' && manualSources.length === 1
      ? (manualSources[0]?.id ?? '')
      : '',
  );
  const [error, setError] = useState('');

  /** Handles eligible linked for the current view.
   * @param row Current record in the list.
   * @returns Whether the condition holds.
   */
  function eligibleLinked(row: LedgerTransaction): boolean {
    const active = ledger.sources.some(
      /** Checks whether this entry meets the condition.
       * @param source Source wallet.
       * @returns Whether the entry matches.
       */
      (source) =>
        source.id === row.sourceId &&
        source.mode === 'linked' &&
        source.status === 'active',
    );
    return (
      active &&
      row.id !== transaction.id &&
      row.sourceId !== transaction.sourceId &&
      row.classification === 'pending' &&
      row.type !== transaction.type &&
      row.amount === transaction.amount &&
      !row.internal
    );
  }

  /** Handles eligible manual for the current view.
   * @param row Current record in the list.
   * @returns Whether the condition holds.
   */
  function eligibleManual(row: LedgerTransaction): boolean {
    return (
      row.origin !== 'sync' &&
      !row.internal &&
      !row.goalId &&
      !row.occurrenceId &&
      row.type !== transaction.type &&
      row.amount === transaction.amount &&
      ledger.sources.some(
        /** Checks whether this entry meets the condition.
         * @param source Source wallet.
         * @returns Whether the entry matches.
         */
        (source) =>
          source.id === row.sourceId &&
          source.mode === 'manual' &&
          source.active,
      )
    );
  }

  const eligibleLinkedRows = ledger.transactions.filter(eligibleLinked);
  const eligibleManualRows = ledger.transactions.filter(eligibleManual);

  /** Handles change for the current view.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function change(event: ChangeEvent<HTMLSelectElement>): void {
    if (event.target.name === 'mode') {
      setMode(event.target.value);
      setTarget('');
    } else {
      setTarget(event.target.value);
    }
    setError('');
  }

  /** Resolves a mode-specific validation message when no target is selected.
   * @returns Localized error message matching the current classification mode.
   */
  function missingTargetMessage(): string {
    if (mode === 'manual') {
      return manualSources.length === 0
        ? 'Bạn chưa có ví nguồn thủ công nào (như Tiền mặt, MoMo tự ghi) để tạo giao dịch nội bộ đối ứng.'
        : 'Vui lòng chọn ví nguồn thủ công đối ứng trước khi xác nhận.';
    }
    if (mode === 'linked') {
      return eligibleLinkedRows.length === 0
        ? 'Không có biến động ngân hàng liên kết ngược chiều cùng số tiền để ghép cặp.'
        : 'Vui lòng chọn biến động ngân hàng đối ứng trước khi xác nhận.';
    }
    if (mode === 'existing-manual') {
      return eligibleManualRows.length === 0
        ? 'Không có giao dịch ví nguồn thủ công ngược chiều cùng số tiền để ghép cặp.'
        : 'Vui lòng chọn giao dịch thủ công đối ứng trước khi xác nhận.';
    }
    if (mode === 'goal') {
      return 'Vui lòng chọn mục tiêu tiết kiệm cho khoản chi này trước khi xác nhận.';
    }
    return 'Vui lòng chọn ví mục đích cho giao dịch này trước khi xác nhận.';
  }

  /** Handles submit for the current view.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    try {
      if (!target && mode !== 'income') {
        throw new Error(missingTargetMessage());
      }
      let command: FinanceCommand;
      const operationId = crypto.randomUUID();
      if (mode === 'manual') {
        command = {
          type: 'pairLinkedManual',
          transactionId: transaction.id,
          manualSourceId: target,
          operationId,
        };
      } else if (mode === 'linked' || mode === 'existing-manual') {
        command = {
          type: 'pairLinkedTransactions',
          transactionId: transaction.id,
          counterpartId: target,
          operationId,
        };
      } else {
        command = {
          type: 'classifyTransaction',
          transactionId: transaction.id,
          ...(mode === 'goal'
            ? { goalId: target }
            : mode === 'purpose'
              ? { purposeId: target }
              : {}),
          operationId,
        };
      }
      await onSave(command);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  /** Handles linked option for the current view.
   * @param row Current record in the list.
   * @returns Rendered interface.
   */
  function linkedOption(row: LedgerTransaction): JSX.Element {
    const source = ledger.sources.find(
      /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
        item,
      ) => item.id === row.sourceId,
    );
    return (
      <option key={row.id} value={row.id}>
        {source?.name ?? ''}, {row.type === 'income' ? 'Thu' : 'Chi'}{' '}
        {formatMoney(row.amount)}, {row.occurredAt.slice(0, 10)}, {row.note}
      </option>
    );
  }

  const hasTargetOptions =
    mode === 'purpose'
      ? activePurposes.length > 0
      : mode === 'goal'
        ? activeGoals.length > 0
        : mode === 'manual'
          ? manualSources.length > 0
          : mode === 'linked'
            ? eligibleLinkedRows.length > 0
            : mode === 'existing-manual'
              ? eligibleManualRows.length > 0
              : true;

  const targetPlaceholder =
    mode === 'purpose'
      ? activePurposes.length > 0
        ? 'Chọn ví mục đích…'
        : 'Chưa có ví mục đích đang hoạt động'
      : mode === 'goal'
        ? activeGoals.length > 0
          ? 'Chọn mục tiêu tiết kiệm…'
          : 'Chưa có mục tiêu tiết kiệm đang hoạt động'
        : mode === 'manual'
          ? manualSources.length > 0
            ? 'Chọn ví nguồn thủ công (Tiền mặt, MoMo…)…'
            : 'Chưa có ví nguồn thủ công nào (như Tiền mặt, MoMo…)'
          : mode === 'existing-manual'
            ? eligibleManualRows.length > 0
              ? 'Chọn giao dịch thủ công đối ứng…'
              : 'Không có giao dịch thủ công ngược chiều cùng số tiền'
            : eligibleLinkedRows.length > 0
              ? 'Chọn biến động ngân hàng đối ứng…'
              : 'Không có biến động ngân hàng ngược chiều cùng số tiền';

  const modeHelperText =
    mode === 'manual' || mode === 'existing-manual' || mode === 'linked'
      ? 'Chuyển nội bộ không tính vào thu chi.'
      : '';

  const otherLinkedNames = linkedSources
    .filter(
      /** Excludes the current transaction's source wallet.
       * @param source Linked source wallet.
       * @returns Whether it is a different linked wallet.
       */
      (source) => source.id !== transaction.sourceId,
    )
    .map(
      /** Extracts the wallet display name.
       * @param source Linked source wallet.
       * @returns Wallet name.
       */
      (source) => source.name,
    )
    .join(', ');

  return (
    <form className="phase2-form" onSubmit={submit}>
      <p>
        <strong>{transaction.note || 'Biến động đồng bộ'}</strong>:{' '}
        {currentSource ? `${currentSource.name}, ` : ''}
        {transaction.type === 'income' ? 'Thu' : 'Chi'}{' '}
        <strong>{formatMoney(transaction.amount)}</strong>
      </p>
      <Field label="Phân loại là" id="classify-mode">
        <select id="classify-mode" name="mode" value={mode} onChange={change}>
          <optgroup label="Thu / Chi thực tế (tính vào ngân sách & tài sản)">
            {apiMode && transaction.type === 'income' ? (
              <option value="income">Xác nhận khoản thu</option>
            ) : (
              <option value="purpose">
                Mục đích {transaction.type === 'income' ? 'thu' : 'chi'}
              </option>
            )}
            {transaction.type === 'expense' && (
              <option value="goal">Chi từ mục tiêu</option>
            )}
          </optgroup>
          <optgroup label="Chuyển tiền nội bộ giữa các ví nguồn (không gắn mục đích/mục tiêu)">
            <option value="manual">
              Giao dịch nội bộ: tạo đối ứng ở ví nguồn thủ công
              {manualSources.length === 0
                ? ' (chưa có ví thủ công)'
                : ` (${manualSources.length} ví)`}
            </option>
            {apiMode && (
              <option value="existing-manual">
                Giao dịch nội bộ: ghép giao dịch thủ công có sẵn (
                {eligibleManualRows.length} khớp)
              </option>
            )}
            <option value="linked">
              Giao dịch nội bộ: ghép biến động ngân hàng liên kết (
              {eligibleLinkedRows.length} khớp)
            </option>
          </optgroup>
        </select>
        {modeHelperText && <p className="caption">{modeHelperText}</p>}
      </Field>
      {mode !== 'income' && (
        <Field
          label={
            mode === 'manual'
              ? 'Ví thủ công đối ứng'
              : mode === 'linked' || mode === 'existing-manual'
                ? 'Biến động đối ứng'
                : mode === 'goal'
                  ? 'Mục tiêu'
                  : 'Ví mục đích'
          }
          id="classify-target"
        >
          <select
            id="classify-target"
            name="target"
            value={target}
            onChange={change}
            disabled={!hasTargetOptions}
          >
            <option value="">{targetPlaceholder}</option>
            {mode === 'purpose' &&
              activePurposes.map(
                /** Transforms one element for the caller. @param purpose Purpose wallet. @returns Transformed element. */ (
                  purpose,
                ) => (
                  <option key={purpose.id} value={purpose.id}>
                    {purpose.name}
                  </option>
                ),
              )}
            {mode === 'goal' &&
              activeGoals.map(
                /** Transforms one element for the caller. @param goal Savings goal. @returns Transformed element. */ (
                  goal,
                ) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.name}, đang dành {formatMoney(goal.held)}
                  </option>
                ),
              )}
            {mode === 'manual' &&
              manualSources.map(
                /** Transforms one element for the caller. @param source Source wallet. @returns Transformed element. */ (
                  source,
                ) => (
                  <option key={source.id} value={source.id}>
                    {source.name},{' '}
                    {formatMoney(getLedgerSourceBalance(ledger, source.id))}
                  </option>
                ),
              )}
            {mode === 'linked' && eligibleLinkedRows.map(linkedOption)}
            {mode === 'existing-manual' && eligibleManualRows.map(linkedOption)}
          </select>
        </Field>
      )}
      {mode === 'manual' && manualSources.length === 0 && (
        <div className="phase2-plan-row">
          <p className="caption">
            Hiện bạn chưa có <strong>Ví nguồn thủ công</strong> nào (như Tiền
            mặt, MoMo tự ghi). Các ví ngân hàng đã liên kết
            {otherLinkedNames ? ` (${otherLinkedNames})` : ''} không xuất hiện ở
            đây — nếu chuyển giữa 2 ngân hàng liên kết, hãy chọn{' '}
            <strong>Ghép biến động ngân hàng liên kết</strong>.
          </p>
          <p className="caption">
            Nếu muốn theo dõi cả ví bên kia trên Pumo, hãy tạo ví nguồn thủ công
            bên dưới; còn nếu không quản lý ví đó trên Pumo, hãy chọn{' '}
            <strong>
              {apiMode && transaction.type === 'income'
                ? 'Xác nhận khoản thu'
                : `Mục đích ${transaction.type === 'income' ? 'thu' : 'chi'}`}
            </strong>
            .
          </p>
          {onCreateManualSource && (
            <div>
              <button
                type="button"
                className="secondary compact-button"
                onClick={onCreateManualSource}
              >
                + Tạo ví nguồn thủ công (MoMo, Tiền mặt…)
              </button>
            </div>
          )}
        </div>
      )}
      {mode === 'linked' && eligibleLinkedRows.length === 0 && (
        <p className="caption">
          Chưa thấy biến động chờ phân loại ngược chiều (
          {transaction.type === 'income' ? 'Chi' : 'Thu'}{' '}
          {formatMoney(transaction.amount)}) trên ví ngân hàng liên kết khác
          {otherLinkedNames ? ` (${otherLinkedNames})` : ''}. Hãy kiểm tra xem
          ngân hàng kia đã đồng bộ biến động này chưa.
        </p>
      )}
      {mode === 'existing-manual' && eligibleManualRows.length === 0 && (
        <p className="caption">
          Chưa có giao dịch ghi tay ngược chiều (
          {transaction.type === 'income' ? 'Chi' : 'Thu'}{' '}
          {formatMoney(transaction.amount)}) trên ví nguồn thủ công. Nếu bạn
          chưa ghi tay ở ví kia, hãy đổi sang{' '}
          <strong>Tạo đối ứng ở ví nguồn thủ công</strong>.
        </p>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onClose}>
          Để sau
        </button>
        <button type="submit" className="primary">
          Xem trước phân loại
        </button>
      </div>
    </form>
  );
}

/** Handles wallet icon for the current view.
 * @param icon Icon to display.
 * @returns Computed text.
 */
function walletIcon(icon: string): string {
  const names: Record<string, string> = {
    food: 'fork',
    shopping: 'layers',
    home: 'house',
    travel: 'car',
    bank: 'bank',
    cash: 'cash',
    ewallet: 'ewallet',
    target: 'target',
  };
  return names[icon] ?? 'wallet';
}

/** Handles transaction id from query for the current view.
 * @param query Query used by this operation.
 * @returns Computed text.
 */
function transactionIdFromQuery(query?: URLSearchParams): string {
  return query?.get('transactionId') ?? '';
}
