/** Purpose: Provide unified wallet lifecycle, linked bank sync, transaction history, pending classification and money workflows. */
import { useEffect, useId, useRef, useState } from 'react';
import type { JSX } from 'react';
import { apiMode, businessNow } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import {
  applyFinance,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import {
  DELETED_GOAL_LABEL,
  getLedgerBudget,
  getLedgerSummary,
  getManualUsage,
  getVisibleGoal,
  isActionablePendingTransaction,
  isActivePendingTransaction,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';
import { resolveDemoTools } from '../../app/platform/demo-tools';
import { hasPendingSePayOAuthResult } from '../../app/platform/sepay-oauth';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import { useWorkspace } from '../../app/use-workspace';
import { Icon } from '../../components/Button';
import { usePageChrome } from '../../components/page-chrome-context';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { ActionPopover } from '../../components/ActionPopover';
import { LinkForm } from './BankLinkForm';
import { ClassificationForm } from './ClassificationForm';
import { CustomizeForm } from './CustomizeForm';
import { EditTransactionForm } from './EditTransactionForm';
import { ImpactPreview } from './ImpactPreview';
import { TransactionEditor } from './TransactionEditor';
import { TransactionDetails } from './TransactionDetails';
import { TransactionHistory } from './TransactionHistory';
import { TransferForm } from './TransferForm';
import { WalletTotals } from './WalletTotals';
import { PendingInbox } from './PendingInbox';
import { WalletCardGrid } from './WalletCardGrid';
import { WalletForm } from './WalletForm';
import { reconcileSePayBalance } from './sepay-reconciliation';
import {
  MAX_WALLET_VND,
  dialogTitle,
  directSaveNotice,
  reviewAction,
  reviewTitle,
  failureMessage,
  transactionIdFromQuery,
} from './wallet-helpers';
import type {
  Dialog,
  ManagerProps,
  Wallet,
  WalletSection,
} from './wallet-types';

export type { WalletSection };

/** Render the unified Wallets & Transactions workspace over the authoritative ledger.
 * @param props Ledger, dispatch callbacks and requested route.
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
  const requestedSource = requested
    ? ledger.sources.find(
        /** Matches the source wallet owning the deep-linked transaction. @param item Source wallet. @returns Whether the record matches. */ (
          item,
        ) => item.id === requested.sourceId,
      )
    : undefined;

  const currentDialog =
    dialog ??
    (requested && dismissed !== routeKey
      ? {
          // R2-WEB-02 (#136): pending deep links open the actionable classification form only for active sources.
          kind:
            section === 'pending' &&
            requested.classification === 'pending' &&
            requestedSource?.status === 'active'
              ? ('classify' as const)
              : ('transaction' as const),
          transaction: requested,
        }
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
  const budgets = new Map<string, ReturnType<typeof getLedgerBudget>>();
  const spending =
    section === 'purposes'
      ? { limit: 0, spent: 0, remaining: 0, over: 0 }
      : undefined;
  if (spending) {
    for (const purpose of purposes) {
      if (purpose.kind !== 'expense') continue;
      const budget = getLedgerBudget(ledger, purpose.id);
      budgets.set(purpose.id, budget);
      spending.limit += budget.limit;
      spending.spent += budget.spent;
      spending.remaining += budget.remaining;
      spending.over += budget.over;
    }
  }
  const archived = [...ledger.sources, ...ledger.purposes].filter(
    /** Filters entries for this view.
     * @param item Current item in the collection.
     * @returns Whether to keep the entry.
     */
    (item) => item.status !== 'active',
  );
  const waiting = ledger.transactions.filter(
    /** Filters pending movements whose source wallet is active or recoverable.
     * @param tx Ledger transaction.
     * @returns Whether to keep the entry.
     */
    (tx) => isActionablePendingTransaction(ledger, tx),
  );
  const activeWaitingCount = waiting.filter(
    /** Counts only pending movements on active source wallets for the tab badge.
     * @param tx Ledger transaction.
     * @returns True when active source wallet is pending.
     */
    (tx) => isActivePendingTransaction(ledger, tx),
  ).length;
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
      if (!apiMode || review.type === 'deleteTransferSources') {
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
      review.type === 'deleteArchivedWallet' ||
      review.type === 'deleteUnusedPurpose' ||
      review.type === 'deleteTransaction' ||
      review.type === 'deleteTransferSources'),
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

  /** Saves routine submissions and stages operations requiring review.
   * @param command Requested operation.
   * @returns Promise that settles when the operation finishes.
   */
  async function submitCommand(command: FinanceCommand): Promise<void> {
    if (pending) return;
    setError('');
    const notice = directSaveNotice(command);
    if (notice) {
      setPending(true);
      try {
        await dispatch(command);
        setDialog(null);
        setReview(null);
        setDismissed(routeKey);
        setNotice(
          command.type === 'classifyTransaction' && command.skip
            ? 'Đã xác nhận giao dịch không gắn mục đích.'
            : notice,
        );
      } finally {
        setPending(false);
      }
      return;
    }

    if (!apiMode) {
      applyFinance(ledger, command);
    }
    setReview(command);
  }

  /** Opens a destructive review for both legs of the selected transfer. @param transferId Transfer pair identifier. @returns Nothing. */
  function previewTransferDeletion(transferId: string): void {
    setError('');
    setNotice('');
    setReview({ type: 'deleteTransferSources', transferId });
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
        setNotice(
          command.type === 'transferSources'
            ? 'Đã lưu khoản chuyển giữa hai ví.'
            : command.type === 'customizeWallet'
              ? 'Đã lưu giao diện ví.'
              : 'Đã lưu thông tin ví.',
        );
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
    action:
      | 'pause'
      | 'resume'
      | 'archive'
      | 'restore'
      | 'delete-archived'
      | 'delete-purpose',
  ): void {
    let command: FinanceCommand;
    if (action === 'pause' || action === 'resume') {
      command = {
        type: 'updatePurpose',
        purposeId: id,
        active: action === 'resume',
      };
    } else if (action === 'delete-archived') {
      command = { type: 'deleteArchivedWallet', walletId: id };
    } else if (action === 'delete-purpose') {
      command = { type: 'deleteUnusedPurpose', purposeId: id };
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

  /** Executes inline classification, skip, batch approval or rule deletion directly without a review modal.
   * @param command Finance command to dispatch.
   * @returns Promise settling after dispatch.
   */
  async function quickClassify(command: FinanceCommand): Promise<void> {
    if (pending) {
      return;
    }
    setPending(true);
    setError('');
    try {
      await dispatch(command);
      setNotice(
        command.type === 'deleteClassificationRule'
          ? 'Đã xóa quy tắc gợi ý.'
          : command.type === 'batchClassifyTransactions'
            ? `Đã duyệt ${command.items.length} giao dịch.`
            : command.type === 'classifyTransaction' && command.skip
              ? 'Đã xác nhận giao dịch không gắn mục đích.'
              : 'Đã phân loại giao dịch.',
      );
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setPending(false);
    }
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
  const selectedGoalId = selectedTransaction?.goalId;
  const selectedGoal = selectedGoalId
    ? getVisibleGoal(ledger.goals, selectedGoalId)
    : undefined;
  const transferDetail =
    currentDialog?.kind === 'transaction' && selectedTransaction?.internal
      ? selectedTransaction
      : undefined;
  // BUG-12 (#118): manual expenses of a completed or cancelled goal are read-only (FR-2-09, U211 4d).
  const selectedGoalClosed = Boolean(
    selectedGoalId && selectedGoal?.status !== 'active',
  );
  let mutable = false;
  if (selectedTransaction) {
    for (const source of ledger.sources) {
      if (source.id === selectedTransaction.sourceId) {
        mutable =
          source.status === 'active' &&
          source.mode === 'manual' &&
          selectedTransaction.origin !== 'sync' &&
          !selectedTransaction.internal &&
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

  const mobile = usePageChrome()?.isMobile ?? false;
  const walletTab = section === 'sources' || section === 'purposes';
  const createLabel =
    section === 'sources' ? '+ Tạo ví nguồn' : '+ Tạo ví mục đích';
  const createWallet = walletTab && (
    <button
      type="button"
      className="primary wallet-create"
      aria-label={createLabel}
      onClick={
        /** Open the creation form for this tab. @returns Nothing. */ () =>
          openDialog(section === 'sources' ? 'source' : 'purpose')
      }
    >
      {mobile ? (
        <>
          <Icon name="plus" /> Tạo ví
        </>
      ) : (
        createLabel
      )}
    </button>
  );
  const sourceActions = section === 'sources' && (
    <>
      <button
        type="button"
        className="secondary"
        aria-label="Chuyển giữa ví"
        onClick={
          /** Transfer between source wallets. @returns Nothing. */ () =>
            openDialog('transfer')
        }
      >
        {mobile ? (
          <>
            <Icon name="swap" /> Chuyển tiền
          </>
        ) : (
          'Chuyển giữa ví'
        )}
      </button>
      <button
        type="button"
        className="secondary"
        aria-label="Liên kết ngân hàng"
        onClick={
          /** Link a bank account. @returns Nothing. */ () => openDialog('link')
        }
      >
        {mobile ? (
          <>
            <Icon name="bank" /> Liên kết
          </>
        ) : (
          'Liên kết ngân hàng'
        )}
      </button>
    </>
  );
  return (
    <div
      className="phase2-workspace wallet-workspace"
      data-has-pending={activeWaitingCount > 0 && section !== 'pending'}
    >
      <PageHeader
        title="Ví & Giao dịch"
        inlineActionsFrom={1360}
        mobileAction={createWallet}
        actions={
          walletTab
            ? mobile
              ? null
              : sandboxQuotaBadge
            : section === 'transactions' || section === 'pending'
              ? getManualUsage(ledger, getScenarioDate()) >= 180
                ? sandboxQuotaBadge
                : null
              : sandboxQuotaBadge
        }
      />

      <Tabs
        label="Ví và giao dịch"
        compactRoutes={mobile}
        menuNote={walletTab ? sandboxQuotaBadge : undefined}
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
            shortLabel: 'Lịch sử',
            href: '#/wallets/transactions',
            active: section === 'transactions',
          },
          {
            label: 'Chờ phân loại',
            shortLabel: 'Chờ xử lý',
            href: '#/wallets/pending',
            active: section === 'pending',
            badge: activeWaitingCount,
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

      {walletTab && (
        <section className="wallet-summary">
          <WalletTotals
            summary={summary}
            period={ledger.period}
            spending={spending}
            actions={mobile && sourceActions}
          />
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
          onDeleteTransfer={previewTransferDeletion}
          onDeleteTransaction={
            /** Review deletion directly from history. @param transactionId Selected manual entry. @returns Nothing. */ (
              transactionId,
            ) => {
              setError('');
              setNotice('');
              setReview({
                type: 'deleteTransaction',
                transactionId,
                operationId: crypto.randomUUID(),
              });
            }
          }
          onEditTransaction={
            /** Open transaction editor directly from History without switching tabs. @param tx Transaction to edit. @returns No value. */ (
              tx,
            ) => {
              setError('');
              setNotice('');
              setDialog({ kind: 'transaction', transaction: tx });
            }
          }
          onClassifyTransaction={
            /** Open classification dialog directly from History without switching tabs. @param tx Pending transaction. @returns No value. */ (
              tx,
            ) => {
              setError('');
              setNotice('');
              setDialog({ kind: 'classify', transaction: tx });
            }
          }
        />
      ) : section === 'pending' ? (
        <PendingInbox
          ledger={ledger}
          waiting={waiting}
          pending={pending}
          onQuickClassify={quickClassify}
          onSubmitClassification={submitCommand}
          onCreateManual={createManualSourceForClassification}
          dialogOpen={Boolean(currentDialog)}
        />
      ) : (
        <WalletCardGrid
          actions={
            !mobile &&
            walletTab && (
              <div className="wallet-list-actions">
                {section === 'sources' && (
                  <>
                    <button
                      type="button"
                      className="secondary compact-button"
                      aria-label="Chuyển giữa ví"
                      onClick={
                        /** Start a transfer. @returns Nothing. */ () =>
                          openDialog('transfer')
                      }
                    >
                      <Icon name="swap" />
                      Chuyển tiền
                    </button>
                    <ActionPopover label="Thao tác ví nguồn">
                      {
                        /** Bank tools. @param close Dismiss menu. @returns Menu. */ (
                          close,
                        ) => (
                          <button
                            type="button"
                            className="popover-action-item"
                            onClick={
                              /** Open bank linking. @returns Nothing. */ () => {
                                close();
                                openDialog('link');
                              }
                            }
                          >
                            <Icon name="bank" /> Liên kết ngân hàng
                          </button>
                        )
                      }
                    </ActionPopover>
                  </>
                )}
                {createWallet}
              </div>
            )
          }
          section={section}
          ledger={ledger}
          sources={sources}
          purposes={purposes}
          budgets={budgets}
          archived={archived}

          focusedSourceId={focusedSourceId}
          focusedSourceRef={focusedSourceRef}
          pending={pending}
          onOpenDialog={openDialog}
          onTriggerLifecycle={triggerLifecycle}
          onSyncSource={syncSource}
          onConfirmSePayBalance={confirmSePayBalance}
          onUnlinkSource={
            /** Opens a fresh, idempotent unlink review. @param command Requested unlink. @returns No value. */
            (command) => {
              setError('');
              setNotice('');
              setReview({ ...command, operationId: crypto.randomUUID() });
            }
          }
        />
      )}

      {transferDetail && !review && (
        <TransactionDetails
          state={ledger}
          transaction={transferDetail}
          onClose={close}
          onDeleteTransfer={previewTransferDeletion}
        />
      )}
      {((currentDialog && !transferDetail) || review) && (
        <Modal
          title={review ? reviewTitle(review) : dialogTitle(currentDialog!)}
          dismissDisabled={pending}
          onClose={close}
          wide={apiMode && !review && currentDialog?.kind === 'link'}
        >
          <div hidden={Boolean(review)} inert={pending}>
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
                pending={pending}
                wallet={currentDialog.wallet}
                onSave={saveWallet}
                onClose={close}
              />
            )}
            {currentDialog?.kind === 'link' && (
              <LinkForm
                ledger={ledger}
                wallet={currentDialog.wallet}
                onSave={submitCommand}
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
                onSave={submitCommand}
                onClose={close}
              />
            )}
            {currentDialog?.kind === 'transfer' && (
              <TransferForm
                destinationId={currentDialog.wallet?.id}
                ledger={ledger}
                pending={pending}
                onSave={saveWallet}
                onClose={close}
              />
            )}
            {currentDialog?.kind === 'transaction' &&
              selectedTransaction &&
              !transferDetail &&
              (mutable ? (
                <>
                  <EditTransactionForm
                    pending={pending}
                    ledger={ledger}
                    transaction={selectedTransaction}
                    onSave={submitCommand}
                    onClose={close}
                  />
                  <div className="dialog-danger-zone">
                    <button
                      type="button"
                      className="secondary danger-outline"
                      onClick={deleteSelected}
                    >
                      Xóa giao dịch
                    </button>
                  </div>
                </>
              ) : (
                <div className="phase2-list">
                  {selectedGoalId && !selectedGoal && (
                    <p>{DELETED_GOAL_LABEL}</p>
                  )}
                  <p className="muted">
                    {selectedGoalClosed
                      ? 'Khoản chi thuộc mục tiêu đã đóng chỉ được phép xem.'
                      : 'Giao dịch thuộc ví liên kết, ví lưu trữ hoặc ví đã xóa chỉ được phép xem.'}
                  </p>
                  <p>
                    <strong>{selectedTransaction.note || 'Giao dịch'}</strong>:{' '}
                    {formatMoney(selectedTransaction.amount)}
                  </p>
                  {isActivePendingTransaction(ledger, selectedTransaction) && (
                    <button
                      type="button"
                      className="primary"
                      onClick={
                        /** Open classification dialog in place without switching tabs. @returns No value. */ () => {
                          setError('');
                          setNotice('');
                          setDialog({
                            kind: 'classify',
                            transaction: selectedTransaction,
                          });
                        }
                      }
                    >
                      Phân loại giao dịch
                    </button>
                  )}
                </div>
              ))}
            {currentDialog?.kind === 'classify' && selectedTransaction && (
              <ClassificationForm
                pending={pending}
                ledger={ledger}
                transaction={selectedTransaction}
                initialMode={currentDialog.initialClassifyMode}
                onCreateManualSource={
                  /** Opens manual source wallet creation and returns to this classification dialog. @returns No value. */ () =>
                    createManualSourceForClassification(selectedTransaction)
                }
                onSave={submitCommand}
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
                  <Field label="Tên ví khi khôi phục" id="restore-wallet-name">
                    <input
                      id="restore-wallet-name"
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
                  </Field>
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
                  {currentDialog && review.type !== 'deleteTransaction'
                    ? 'Quay lại chỉnh sửa'
                    : 'Hủy'}
                </button>
                <button
                  type="button"
                  className={
                    review.type === 'deleteTransferSources' ||
                    review.type === 'deleteTransaction'
                      ? 'secondary danger-outline'
                      : 'primary'
                  }
                  aria-describedby={
                    pausedRemaining > 0 ? reviewWarningId : undefined
                  }
                  onClick={
                    /** Handles activation of this control. @returns No value. */ () =>
                      void confirm()
                  }
                  disabled={pending || (!apiMode && !candidate)}
                >
                  {pending ? 'Đang lưu…' : reviewAction(review)}
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
