/** Purpose: Review pending bank transactions and classify them in context. */
import { MetaDivider } from '../../components/MetaDivider';
import { useState, type JSX } from 'react';

import { matchClassificationRule } from '../../app/domain/classification-rules';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { LedgerState, LedgerTransaction } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { walletIcon } from './wallet-helpers';
import { displayColor } from '../../app/domain/palette';
import { useActiveTheme } from '../../hooks/useActiveTheme';
import { ClassificationForm } from './ClassificationForm';
/** Normalize Vietnamese search. @param text User input. @returns Folded text. */
function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd')
    .trim();
}

/** Pending list, filters, and batch actions. @param props Ledger, pending transactions and action handlers. @returns Pending inbox. */
export function PendingInbox({
  ledger,
  waiting,
  pending,
  onQuickClassify,
  onSubmitClassification,
  onCreateManual,
  dialogOpen,
}: {
  ledger: LedgerState;
  waiting: LedgerTransaction[];
  pending: boolean;
  onQuickClassify: (command: FinanceCommand) => Promise<void>;
  onSubmitClassification: (command: FinanceCommand) => Promise<void>;
  onCreateManual: (tx: LedgerTransaction) => void;
  dialogOpen: boolean;
}): JSX.Element {
  const theme = useActiveTheme();
  const [opened, open] = useState('');
  const [query, search] = useState('');
  const [kind, setKind] = useState('');
  const [wallet, setWallet] = useState('');
  const [filters, toggleFilters] = useState(false);
  const [summary, toggleSummary] = useState(false);
  const sources = new Map(
    ledger.sources.map(
      /** Index wallets. @param source Wallet. @returns Entry. */ (source) => [
        source.id,
        source,
      ],
    ),
  );
  const activeWallet =
    wallet &&
    waiting.some(
      /** Check for remaining entries. @param tx Movement. @returns Match. */ (
        tx,
      ) => tx.sourceId === wallet,
    )
      ? wallet
      : '';
  if (wallet && !activeWallet) setWallet('');
  const needle = fold(query);
  const visible = waiting
    .filter(
      /** Filter before computing batches. @param tx Transaction. @returns Match. */ (
        tx,
      ) =>
        (!activeWallet || tx.sourceId === activeWallet) &&
        (!kind || tx.type === kind) &&
        fold(
          [
            tx.note,
            sources.get(tx.sourceId)?.name,
            tx.amount,
            formatMoney(tx.amount),
          ].join(' '),
        ).includes(needle),
    )
    .sort(
      /** Most recent first. @param a First. @param b Second. @returns Order. */ (
        a,
        b,
      ) => {
        const delta = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
        return (
          (Number.isNaN(delta)
            ? b.occurredAt.localeCompare(a.occurredAt)
            : delta) || b.sequence - a.sequence
        );
      },
    );
  const days = new Map<string, LedgerTransaction[]>();
  const totals = { income: 0, expense: 0 };
  const linked = new Map<string, Set<string>>();
  for (const tx of waiting) {
    const source = sources.get(tx.sourceId);
    if (source?.status !== 'active' || source.mode !== 'linked' || tx.internal)
      continue;
    const key = tx.type + tx.amount;
    const ids = linked.get(key) ?? new Set<string>();
    ids.add(tx.sourceId);
    linked.set(key, ids);
  }
  for (const tx of visible) {
    const day = tx.occurredAt.slice(0, 10);
    const rows = days.get(day) ?? [];
    rows.push(tx);
    days.set(day, rows);
    totals[tx.type] += tx.amount;
  }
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
  const batchItems = visible.flatMap(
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
  );
  const batchSlice = batchItems.slice(0, 100);
  const batchButtonLabel =
    batchItems.length > 100
      ? `Duyệt ${batchSlice.length}/${batchItems.length} khoản chi`
      : `Duyệt ${batchItems.length} khoản chi đã chọn`;

  /** Render a single expandable item. @param tx Synced movement. @returns Row. */
  function row(tx: LedgerTransaction): JSX.Element {
    const source = sources.get(tx.sourceId);
    const active = source?.status === 'active';

    const income = tx.type === 'income';
    const { purposeId, matchedPattern } = resolveDraftPurpose(tx);
    const opposite = linked.get((income ? 'expense' : 'income') + tx.amount);
    const pair =
      source?.mode === 'linked' &&
      opposite &&
      (opposite.size > 1 || !opposite.has(tx.sourceId));
    const note = tx.note || (income ? 'Khoản thu' : 'Khoản chi');
    const expanded = active && opened === tx.id;
    const purpose = activeExpensePurposes.find(
      /** Resolve draft. @param item Purpose. @returns Match. */ (item) =>
        item.id === purposeId,
    );
    return (
      <article
        key={tx.id}
        className="wallet-inbox-row pending-item"
        data-open={expanded}
      >
        <button
          type="button"
          className="pending-toggle"
          disabled={!active || pending}
          aria-expanded={expanded}
          aria-label={expanded ? 'Thu gọn' : 'Phân loại ngay'}
          aria-describedby={'pending-' + tx.id + ' amount-' + tx.id}
          onClick={
            /** Expand a single item. @returns Nothing. */ () =>
              open(expanded ? '' : tx.id)
          }
        >
          <span
            className={income ? 'pending-symbol incoming' : 'pending-symbol'}
          >
            <Icon name={income ? 'income' : 'expense'} />
          </span>
          <span className="pending-copy" id={'pending-' + tx.id}>
            <strong>{note}</strong>
            <small>
              {source?.name}
              <MetaDivider />
              {tx.occurredAt.slice(11, 16)}
            </small>
          </span>
          <span className="pending-hint">
            {!active
              ? 'Ví nguồn đang lưu trữ'
              : purpose
                ? !expanded && (
                    <span className="pending-purpose">
                      <span
                        style={{ color: displayColor(purpose.color, theme) }}
                      >
                        <Icon name={walletIcon(purpose.icon)} />
                      </span>
                      <span>
                        {matchedPattern &&
                          draftSelections[tx.id] === undefined &&
                          'Gợi ý · '}
                        {purpose.name}
                      </span>
                    </span>
                  )
                : pair
                  ? 'Có thể ghép nội bộ'
                  : ''}
          </span>
          <strong
            id={'amount-' + tx.id}
            className={
              income ? 'pending-value money-positive' : 'pending-value'
            }
          >
            {income ? '+' : '−'}
            {formatMoney(tx.amount)}
          </strong>
          <span className="pending-arrow">
            <Icon name="down" />
          </span>
        </button>
        {!active && (
          <a className="subtle-link" href="#/wallets/archived">
            Khôi phục ví để phân loại
          </a>
        )}
        {expanded && !dialogOpen && (
          <div className="pending-panel">
            {matchedPattern && draftSelections[tx.id] === undefined && (
              <small>Gợi ý theo quy tắc: {matchedPattern}</small>
            )}
            <ClassificationForm
              ledger={ledger}
              transaction={tx}
              pending={pending}
              inline={{
                purposeId,
                choose:
                  /** Preserve expense choices. @param id Purpose. @returns Nothing. */ (
                    id,
                  ) =>
                    setDraftSelections(
                      /** Save draft. @param prev Drafts. @returns Updated map. */ (
                        prev,
                      ) => ({ ...prev, [tx.id]: id }),
                    ),
              }}
              onCreateManualSource={
                /** Resume after creating a wallet. @returns Nothing. */ () => {
                  open('');
                  onCreateManual(tx);
                }
              }
              onClose={/** Collapse editor. @returns Nothing. */ () => open('')}
              onSave={
                /** Clear only a successfully saved classification. @param command Requested operation. @returns Save completion. */ async (
                  command,
                ) => {
                  await onSubmitClassification(command);
                  if (command.type === 'classifyTransaction') {
                    clearDrafts([tx.id]);
                    open('');
                  }
                }
              }
            />
          </div>
        )}
      </article>
    );
  }
  return (
    <section className="history-card pending-inbox">
      {waiting.length > 0 && (
        <>
          <div className="history-toolbar">
            <div className="history-search">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Tìm giao dịch"
                placeholder="Tìm giao dịch…"
                value={query}
                onChange={
                  /** Search. @param e Input. @returns Nothing. */ (e) =>
                    search(e.target.value)
                }
              />
            </div>
            <button
              type="button"
              className="secondary filter-button"
              aria-expanded={filters}
              onClick={
                /** Toggle filters. @returns Nothing. */ () =>
                  toggleFilters(!filters)
              }
            >
              Lọc
              {(activeWallet || kind) &&
                ' · ' + (Number(!!activeWallet) + Number(!!kind))}
            </button>
          </div>
          {filters && (
            <div className="pending-filters">
              <select
                aria-label="Loại giao dịch"
                value={kind}
                onChange={
                  /** Filter direction. @param e Input. @returns Nothing. */ (
                    e,
                  ) => setKind(e.target.value)
                }
              >
                <option value="">Tất cả giao dịch</option>
                <option value="expense">Khoản chi</option>
                <option value="income">Khoản thu</option>
              </select>
              <select
                aria-label="Ví nguồn"
                value={activeWallet}
                onChange={
                  /** Filter wallet. @param e Input. @returns Nothing. */ (e) =>
                    setWallet(e.target.value)
                }
              >
                <option value="">Tất cả ví nguồn</option>
                {Array.from(
                  new Set(
                    waiting.map(
                      /** Identify wallet. @param tx Movement. @returns ID. */ (
                        tx,
                      ) => tx.sourceId,
                    ),
                  ),
                ).map(
                  /** Offer available sources. @param id Wallet ID. @returns Option. */ (
                    id,
                  ) => (
                    <option key={id} value={id}>
                      {sources.get(id)?.name}
                    </option>
                  ),
                )}
              </select>
              <button
                type="button"
                className="text-link"
                onClick={
                  /** Reset filters. @returns Nothing. */ () => {
                    setWallet('');
                    setKind('');
                  }
                }
              >
                Đặt lại
              </button>
            </div>
          )}
          <div className="pending-meta">
            <span aria-live="polite">
              {visible.length} giao dịch chờ phân loại
            </span>
            <button
              type="button"
              className="text-link"
              aria-expanded={summary}
              onClick={
                /** Toggle totals. @returns Nothing. */ () =>
                  toggleSummary(!summary)
              }
            >
              Tổng kết <Icon name="down" />
            </button>
          </div>
          {summary && (
            <div className="pending-sums">
              <span>
                Tiền vào{' '}
                <strong className="money-positive">
                  {formatMoney(totals.income)}
                </strong>
              </span>
              <span>
                Tiền ra <strong>{formatMoney(totals.expense)}</strong>
              </span>
            </div>
          )}
        </>
      )}
      {ledger.classificationRulesLoadFailed && (
        <p className="caption" role="status">
          Không tải được danh sách quy tắc gợi ý. Bạn vẫn có thể phân loại thủ
          công.
        </p>
      )}
      {(batchItems.length > 1 || rules.length > 0) && (
        <div className="card filter-bar-card">
          <div className="wallet-pending-toolbar">
            <div className="wallet-pending-toolbar-actions">
              {batchItems.length > 1 && (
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
              Gợi ý chỉ được lưu khi bạn xác nhận.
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
                      {rule.pattern} → {targetPurpose?.name ?? 'Ví mục đích'}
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

      {visible.length ? (
        <div className="pending-days">
          {Array.from(
            days,
            /** Group by posting day. @param entry Date and transactions. @returns Group. */ ([
              date,
              rows,
            ]) => (
              <section key={date}>
                <h2>{formatDate(date)}</h2>
                {rows.map(row)}
              </section>
            ),
          )}
        </div>
      ) : waiting.length ? (
        <div className="phase2-empty">
          Không tìm thấy giao dịch.
          <button
            type="button"
            className="text-link"
            onClick={
              /** Clear all. @returns Nothing. */ () => {
                search('');
                setWallet('');
                setKind('');
              }
            }
          >
            Xóa bộ lọc
          </button>
        </div>
      ) : (
        <div className="pending-clear">
          <Icon name="check" />
          <strong>Đã phân loại tất cả giao dịch</strong>
        </div>
      )}
    </section>
  );
}
