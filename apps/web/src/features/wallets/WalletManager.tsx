/** Purpose: Orchestrate unified wallet tabs, linked bank sync, transaction history, pending classification and impact review dialogs. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { apiMode, businessNow } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import {
  getLedgerBudget,
  getLedgerSummary,
  getManualUsage,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';
import { hasPendingSePayOAuthResult } from '../../app/platform/sepay-oauth';
import { preferredScrollBehavior } from '../../app/platform/ui-preferences';
import { useWorkspace } from '../../app/use-workspace';
import { PageHeader, Tabs } from '../../components/FeatureUI';
import { Field } from '../../components/FormField';
import { Modal } from '../../components/Modal';
import { BankLinkForm } from './BankLinkForm';
import { ClassificationForm } from './ClassificationForm';
import { CustomizeForm } from './CustomizeForm';
import { EditTransactionForm } from './EditTransactionForm';
import { ImpactPreview } from './ImpactPreview';
import { TransactionEditor } from './TransactionEditor';
import { TransactionHistory } from './TransactionHistory';
import { TransferForm } from './TransferForm';
import {
  dialogTitle,
  failureMessage,
  transactionIdFromQuery,
  type Wallet,
  type WalletDialog,
  type WalletSection,
} from './wallet-helpers';
import { previewWalletCommand } from './wallet-preview';
import { WalletCardGrid } from './WalletCardGrid';
import { WalletForm } from './WalletForm';

export type { WalletSection } from './wallet-helpers';

interface ManagerProps {
  ledger: LedgerState;
  dispatch: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring?: (command: RecurringCommand) => Promise<void>;
  query?: URLSearchParams;
  section?: WalletSection;
}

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
  const testTools =
    new URLSearchParams(location.search).get('demoTools') === '1';
  const [dialog, setDialog] = useState<WalletDialog | null>(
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

  const goalId =
    query?.get('action') === 'expense' ? (query.get('goalId') ?? '') : '';
  const focusedSourceId = query?.get('sourceId') ?? '';
  const focusedSourceRef = useRef<HTMLElement | null>(null);
  const routeKey =
    transactionIdFromQuery(query) || (goalId ? `goal:${goalId}` : '');
  const transactionId = query?.get('transactionId') ?? '';
  const requested = ledger.transactions.find(
    /** Matches the deep-linked transaction ID. @param tx Ledger transaction. @returns Match flag. */ (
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

  const summary = useMemo(
    /** Computes workspace KPI summary once per ledger snapshot. @returns Ledger summary. */ () =>
      getLedgerSummary(ledger),
    [ledger],
  );
  const sources = ledger.sources.filter(
    /** Keeps active source wallets. @param item Source wallet. @returns Keep flag. */ (
      item,
    ) => item.status === 'active',
  );
  const purposes = ledger.purposes.filter(
    /** Keeps active purpose wallets. @param item Purpose wallet. @returns Keep flag. */ (
      item,
    ) => item.status === 'active',
  );
  const archived = [...ledger.sources, ...ledger.purposes].filter(
    /** Keeps archived or deleted wallets. @param item Wallet record. @returns Keep flag. */ (
      item,
    ) => item.status !== 'active',
  );
  const waiting = ledger.transactions.filter(
    /** Keeps pending unclassified synced movements. @param tx Transaction row. @returns Keep flag. */ (
      tx,
    ) => tx.classification === 'pending',
  );
  const refreshedPendingRef = useRef(false);

  useEffect(
    /** Refreshes server state once when opening the pending classification queue in API mode. @returns No value. */ () => {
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
  const reviewPreviewResult = useMemo(
    /** Computes O(1) impact preview for the active confirmation command without cloning the ledger. @returns Impact preview or error. */ () => {
      if (!review) {
        return { preview: null, error: '' };
      }
      const computed = previewWalletCommand(ledger, review, summary);
      return {
        preview: computed.preview,
        error: apiMode ? '' : computed.error,
      };
    },
    [ledger, review, summary],
  );

  const pausedPurpose =
    review?.type === 'updatePurpose' && review.active === false
      ? ledger.purposes.find(
          /** Matches the paused purpose wallet. @param item Purpose wallet. @returns Match flag. */ (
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

  /** Opens a specific wallet or transaction workflow modal.
   * @param kind Modal kind.
   * @param wallet Optional target wallet.
   * @param transaction Optional target transaction.
   * @returns No value.
   */
  function openDialog(
    kind: WalletDialog['kind'],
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

  /** Closes the active dialog or review modal when idle.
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

  /** Validates a command via lightweight O(1) preview before entering confirmation review.
   * @param command Requested finance command.
   * @returns Promise settling once validated.
   */
  async function preview(command: FinanceCommand): Promise<void> {
    if (!apiMode) {
      const checked = previewWalletCommand(ledger, command, summary);
      if (checked.error) {
        throw new Error(checked.error);
      }
    }
    setReview(command);
    setError('');
  }

  /** Persists a source or purpose wallet creation/edit directly without a secondary review step.
   * @param command Wallet save command.
   * @returns Promise settling once saved.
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

  /** Commits the currently reviewed command through the active gateway.
   * @returns Promise settling once mutation finishes.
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

  /** Returns from the confirmation review screen back to the open editor form.
   * @returns No value.
   */
  function back(): void {
    if (!pending) {
      setReview(null);
      setError('');
    }
  }

  /** Opens impact confirmation for pause, resume, archive or restore lifecycle transitions.
   * @param id Target wallet ID.
   * @param action Lifecycle transition to perform.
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

  /** Triggers manual synchronization for a linked bank source wallet.
   * @param source Linked source wallet.
   * @returns Promise settling after sync or opening simulated sync review.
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

  /** Transitions the open transaction detail dialog into delete confirmation review.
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
    <span className="phase2-badge header-quota-badge">
      {getManualUsage(ledger, getScenarioDate())}/200 thao tác hôm nay
    </span>
  );

  return (
    <div className="phase2-workspace">
      <PageHeader
        title="Ví & Giao dịch"
        actions={
          section === 'sources' ? (
            <>
              {sandboxQuotaBadge}
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Opens internal transfer dialog. @returns No value. */ () =>
                    openDialog('transfer')
                }
              >
                Chuyển giữa ví
              </button>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Opens bank linking dialog. @returns No value. */ () =>
                    openDialog('link')
                }
              >
                Liên kết ngân hàng
              </button>
              <button
                type="button"
                className="primary"
                onClick={
                  /** Opens source wallet creation dialog. @returns No value. */ () =>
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
                  /** Opens purpose wallet creation dialog. @returns No value. */ () =>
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
                  /** Opens manual income dialog. @returns No value. */ () =>
                    openDialog('income')
                }
              >
                + Ghi thu
              </button>
              <button
                type="button"
                className="secondary"
                onClick={
                  /** Opens internal transfer dialog. @returns No value. */ () =>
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
        <section className="card kpi-strip-card">
          <div className="kpi-strip-item">
            <span className="caption">Tổng tài sản ví nguồn</span>
            <strong className="large-money">
              {formatMoney(summary.assets)}
            </strong>
          </div>
          <div className="kpi-strip-item">
            <span className="caption">Tiền chưa phân bổ</span>
            <strong>{formatMoney(summary.unallocated)}</strong>
          </div>
          <div className="kpi-strip-item">
            <span className="caption">Tiền đang dành</span>
            <strong>{formatMoney(summary.reserved)}</strong>
          </div>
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
                /** Updates the active mock sync scenario. @param event Change event. @returns No value. */ (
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
        <WalletCardGrid
          ledger={ledger}
          section={section}
          sources={sources}
          purposes={purposes}
          archived={archived}
          waiting={waiting}
          focusedSourceId={focusedSourceId}
          focusedSourceRef={focusedSourceRef}
          pending={pending}
          onOpenDialog={openDialog}
          onTriggerLifecycle={triggerLifecycle}
          onSyncSource={syncSource}
          onRequestUnlink={setReview}
        />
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
              <BankLinkForm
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
                    <strong>{selectedTransaction.note || 'Giao dịch'}</strong> ·{' '}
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
                  /** Checks whether the restored wallet is a source wallet. @param s Source wallet. @returns Match flag. */ (
                    s,
                  ) => s.id === review.walletId,
                ) && (
                  <label>
                    Tên ví khi khôi phục
                    <input
                      value={
                        review.name ??
                        ledger.sources.find(
                          /** Matches the archived source wallet. @param s Source wallet. @returns Match flag. */ (
                            s,
                          ) => s.id === review.walletId,
                        )?.name ??
                        ''
                      }
                      onChange={
                        /** Updates restored source wallet name. @param e Input event. @returns No value. */ (
                          e,
                        ) => setReview({ ...review, name: e.target.value })
                      }
                    />
                  </label>
                )}
              <ImpactPreview
                before={ledger}
                preview={reviewPreviewResult.preview}
                command={review}
                warningId={pausedRemaining > 0 ? reviewWarningId : undefined}
              />
              {(error || reviewPreviewResult.error) && (
                <p role="alert" className="error-banner">
                  {error || reviewPreviewResult.error}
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
                    /** Confirms the reviewed mutation. @returns No value. */ () =>
                      void confirm()
                  }
                  disabled={
                    pending || (!apiMode && !reviewPreviewResult.preview)
                  }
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
