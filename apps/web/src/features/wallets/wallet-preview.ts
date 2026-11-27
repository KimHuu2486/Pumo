/** Purpose: Compute lightweight O(1)/O(W) wallet and transaction impact previews without cloning or Zod-validating the ledger. */
import { apiMode, businessNow } from '../../app/data/api-client';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import {
  getLedgerBudget,
  getLedgerSourceBalance,
  getLedgerSummary,
  getManualUsage,
} from '../../app/domain/phase2-selectors';
import type {
  LedgerGoal,
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';

export type WalletLedgerSummary = ReturnType<typeof getLedgerSummary>;

export interface WalletDeltaRow {
  id: string;
  name: string;
  before: number;
  after: number;
}

export interface WalletImpactPreview {
  summary: WalletLedgerSummary;
  sourceDeltas: WalletDeltaRow[];
  purposeDeltas: WalletDeltaRow[];
  goalDeltas: WalletDeltaRow[];
}

export interface WalletPreviewResult {
  preview: WalletImpactPreview | null;
  error: string;
}

const MAX_API_AMOUNT_VND = 999_999_999_999;
const MAX_SANDBOX_AMOUNT_VND = 999_999_999;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Returns the authoritative Vietnam business timestamp for the active execution mode.
 * @param ledger Current ledger snapshot.
 * @param isApi Whether API mode is active.
 * @returns ISO timestamp with +07:00 offset.
 */
function currentNow(ledger: LedgerState, isApi: boolean): string {
  return isApi ? ledger.demoNow : businessNow();
}

/** Checks whether a source wallet currently contributes to total assets.
 * @param source Source wallet record.
 * @param nowIso Authoritative current timestamp.
 * @returns True when active and not temporarily excluded from assets.
 */
function countsTowardAssets(source: LedgerSource, nowIso: string): boolean {
  return (
    source.active &&
    source.status === 'active' &&
    (!source.excludeBalanceUntil ||
      Date.parse(source.excludeBalanceUntil) <= Date.parse(nowIso))
  );
}

/** Checks whether a date string is a valid calendar date (`YYYY-MM-DD`).
 * @param value Candidate date string.
 * @returns True when valid.
 */
function isValidDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Validates a positive whole-VND monetary amount.
 * @param value Candidate amount.
 * @param isApi Whether API mode limits apply.
 * @returns Error message or null when valid.
 */
function checkAmount(value: number, isApi: boolean): string | null {
  const max = isApi ? MAX_API_AMOUNT_VND : MAX_SANDBOX_AMOUNT_VND;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    return isApi
      ? 'Số tiền phải là số nguyên từ 1 đến 999.999.999.999'
      : 'Số tiền phải là số nguyên từ 1 đến 999.999.999';
  }
  return null;
}

/** Validates an entity name against active mode length bounds.
 * @param value Raw entity name.
 * @param isApi Whether API mode limits apply.
 * @returns Error message or null when valid.
 */
function checkName(value: string, isApi: boolean): string | null {
  const maxLen = isApi ? 100 : 80;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > maxLen) {
    return `Tên phải có 1–${maxLen} ký tự`;
  }
  return null;
}

/** Validates a note length against active mode bounds.
 * @param value Raw note text.
 * @param isApi Whether API mode limits apply.
 * @returns Error message or null when valid.
 */
function checkNote(value: string, isApi: boolean): string | null {
  const maxLen = isApi ? 500 : 200;
  if (value.length > maxLen) {
    return `Ghi chú tối đa ${maxLen} ký tự`;
  }
  return null;
}

/** Validates a transaction date and optional local `HH:mm` time.
 * @param ledger Current ledger snapshot.
 * @param date Transaction date (`YYYY-MM-DD`).
 * @param time Optional transaction time (`HH:mm`).
 * @param isApi Whether API mode is active.
 * @returns Error message or null when valid.
 */
function checkTimestamp(
  ledger: LedgerState,
  date: string,
  time: string | undefined,
  isApi: boolean,
): string | null {
  const now = currentNow(ledger, isApi);
  const today = now.slice(0, 10);
  if (!isValidDate(date) || date > today) {
    return 'Ngày giao dịch không hợp lệ';
  }
  if (!isApi) {
    const hasPeriod =
      ledger.periods.some(
        /** Checks whether a period covers the date. @param period Budget period. @returns Coverage flag. */ (
          period,
        ) => period.start <= date && period.end >= date,
      ) || date > ledger.period.end;
    if (!hasPeriod) {
      return 'Ngày chưa có kỳ ngân sách';
    }
  }
  const resolvedTime = time ?? (date === today ? now.slice(11, 16) : '18:00');
  if (!LOCAL_TIME_RE.test(resolvedTime)) {
    return 'Giờ giao dịch không hợp lệ';
  }
  const timestamp = `${date}T${resolvedTime}:00+07:00`;
  if (Date.parse(timestamp) > Date.parse(now)) {
    return 'Giờ giao dịch không được sau hiện tại';
  }
  return null;
}

/** Checks whether the daily manual transaction quota has remaining capacity in sandbox mode.
 * @param ledger Current ledger snapshot.
 * @param isApi Whether API mode is active.
 * @returns Error message or null when quota allows another write.
 */
function checkManualQuota(ledger: LedgerState, isApi: boolean): string | null {
  const day = currentNow(ledger, isApi).slice(0, 10);
  if (getManualUsage(ledger, day) >= 200) {
    return 'Đã đạt 200 giao dịch thủ công trong ngày';
  }
  return null;
}

/** Checks whether a transaction date falls inside the ledger's active budget period.
 * @param ledger Current ledger snapshot.
 * @param date Calendar date (`YYYY-MM-DD`).
 * @returns True when inside `[period.start, period.end]`.
 */
function isInCurrentPeriod(ledger: LedgerState, date: string): boolean {
  return date >= ledger.period.start && date <= ledger.period.end;
}

/** Builds a recomputed WalletLedgerSummary from updated totals.
 * @param assets Projected total active assets.
 * @param budgetRemaining Projected remaining budget total.
 * @param goalHeld Projected reserved goal total.
 * @returns Derived summary snapshot.
 */
function deriveSummary(
  assets: number,
  budgetRemaining: number,
  goalHeld: number,
): WalletLedgerSummary {
  const reserved = budgetRemaining + goalHeld;
  return {
    assets,
    budgetRemaining,
    goalHeld,
    reserved,
    unallocated: Math.max(assets - reserved, 0),
    shortfall: Math.max(reserved - assets, 0),
  };
}

/** Checks whether a wallet name collides with an existing non-deleted purpose of the same kind.
 * @param ledger Current ledger snapshot.
 * @param rawName Candidate purpose name.
 * @param kind Purpose kind (`income` or `expense`).
 * @param exceptId Optional purpose ID excluded during rename.
 * @returns Error message or null when unique.
 */
function checkUniquePurposeName(
  ledger: LedgerState,
  rawName: string,
  kind: 'income' | 'expense',
  exceptId?: string,
): string | null {
  const normalized = rawName.trim().normalize('NFC').toLocaleLowerCase('vi');
  for (const purpose of ledger.purposes) {
    if (
      purpose.id !== exceptId &&
      purpose.status !== 'deleted' &&
      purpose.kind === kind &&
      purpose.name.normalize('NFC').toLocaleLowerCase('vi') === normalized
    ) {
      return 'Tên mục đích cùng loại đã tồn tại';
    }
  }
  return null;
}

/** Resolves a target's rebalance priority matching `phase2-finance.ts`.
 * @param ledger Current ledger snapshot.
 * @param id Target purpose or goal identifier.
 * @param isApi Whether API mode is active.
 * @returns Numeric priority (lower is higher priority).
 */
function targetPriority(
  ledger: LedgerState,
  id: string,
  isApi: boolean,
): number {
  if (ledger.budgetPlan) {
    for (const item of ledger.budgetPlan.items) {
      if (item.targetId === id) return item.priority;
    }
  }
  if (isApi) return Number.MAX_SAFE_INTEGER;
  for (const goal of ledger.goals) {
    if (goal.id === id) return goal.priority;
  }
  for (let i = 0; i < ledger.purposes.length; i++) {
    if (ledger.purposes[i]!.id === id) return i;
  }
  return 100000;
}

/** Builds a clean no-delta preview from the current summary.
 * @param summary Current ledger summary.
 * @returns Unchanged preview payload.
 */
function unchangedPreview(summary: WalletLedgerSummary): WalletPreviewResult {
  return {
    preview: {
      summary,
      sourceDeltas: [],
      purposeDeltas: [],
      goalDeltas: [],
    },
    error: '',
  };
}

/** Finds a source wallet by ID.
 * @param ledger Ledger snapshot.
 * @param id Source wallet identifier.
 * @returns Matching source wallet or undefined.
 */
function findSource(ledger: LedgerState, id: string): LedgerSource | undefined {
  return ledger.sources.find(
    /** Matches source ID. @param s Source wallet. @returns Match flag. */ (
      s,
    ) => s.id === id,
  );
}

/** Finds a purpose wallet by ID.
 * @param ledger Ledger snapshot.
 * @param id Purpose wallet identifier.
 * @returns Matching purpose wallet or undefined.
 */
function findPurpose(
  ledger: LedgerState,
  id: string,
): LedgerPurpose | undefined {
  return ledger.purposes.find(
    /** Matches purpose ID. @param p Purpose wallet. @returns Match flag. */ (
      p,
    ) => p.id === id,
  );
}

/** Finds a savings goal by ID.
 * @param ledger Ledger snapshot.
 * @param id Savings goal identifier.
 * @returns Matching goal or undefined.
 */
function findGoal(ledger: LedgerState, id: string): LedgerGoal | undefined {
  return ledger.goals.find(
    /** Matches goal ID. @param g Savings goal. @returns Match flag. */ (g) =>
      g.id === id,
  );
}

/** Finds a transaction by ID.
 * @param ledger Ledger snapshot.
 * @param id Transaction identifier.
 * @returns Matching transaction or undefined.
 */
function findTx(
  ledger: LedgerState,
  id: string,
): LedgerTransaction | undefined {
  return ledger.transactions.find(
    /** Matches transaction ID. @param t Transaction row. @returns Match flag. */ (
      t,
    ) => t.id === id,
  );
}

/** Finds both legs of an internal transfer.
 * @param ledger Ledger snapshot.
 * @param tx One leg of the transfer.
 * @returns Both transfer legs, or null when incomplete.
 */
function findTransferPair(
  ledger: LedgerState,
  tx: LedgerTransaction,
): LedgerTransaction[] | null {
  if (!tx.transferId) return null;
  const pair = ledger.transactions.filter(
    /** Matches transfer group ID. @param row Transaction row. @returns Match flag. */ (
      row,
    ) => row.transferId === tx.transferId,
  );
  return pair.length === 2 ? pair : null;
}

/** Checks whether a transaction belongs to an active manual source and is not sync-imported.
 * @param ledger Ledger snapshot.
 * @param tx Transaction row.
 * @returns Error message or null when editable.
 */
function checkEditable(
  ledger: LedgerState,
  tx: LedgerTransaction,
): string | null {
  const source = findSource(ledger, tx.sourceId);
  if (
    !source ||
    !source.active ||
    source.status !== 'active' ||
    source.mode !== 'manual'
  ) {
    return 'Chỉ ghi vào ví thủ công đang hoạt động';
  }
  if (tx.origin === 'sync') {
    return 'Giao dịch đồng bộ chỉ được phân loại';
  }
  return null;
}

/** Computes a lightweight O(1)/O(W) impact preview and validation result for a wallet or transaction command.
 * @param ledger Current committed owner ledger.
 * @param command Finance command to validate and preview.
 * @param precomputedSummary Optional precomputed `getLedgerSummary(ledger)`.
 * @param isApiMode Optional override for API mode (defaults to runtime `apiMode`).
 * @returns Projected summary, changed wallet/budget/goal rows and any validation error.
 */
export function previewWalletCommand(
  ledger: LedgerState,
  command: FinanceCommand,
  precomputedSummary?: WalletLedgerSummary,
  isApiMode = apiMode,
): WalletPreviewResult {
  const summary = precomputedSummary ?? getLedgerSummary(ledger);
  const nowIso = currentNow(ledger, isApiMode);

  /** Builds a failed preview payload.
   * @param message Localized validation error message.
   * @returns Failed preview result.
   */
  const fail = (message: string): WalletPreviewResult => ({
    preview: null,
    error: message,
  });

  switch (command.type) {
    case 'createSource': {
      const nonDeletedWallets =
        ledger.sources.filter(
          /** Counts non-deleted sources. @param w Source wallet. @returns Keep flag. */ (
            w,
          ) => w.status !== 'deleted',
        ).length +
        ledger.purposes.filter(
          /** Counts non-deleted purposes. @param w Purpose wallet. @returns Keep flag. */ (
            w,
          ) => w.status !== 'deleted',
        ).length;
      if (nonDeletedWallets >= 100) return fail('Đã đạt giới hạn 100 ví');
      const sourceCount = ledger.sources.filter(
        /** Counts non-deleted sources. @param s Source wallet. @returns Keep flag. */ (
          s,
        ) => s.status !== 'deleted',
      ).length;
      if (sourceCount >= 20) return fail('Đã đạt giới hạn 20 ví nguồn.');
      const nameErr = checkName(command.name, isApiMode);
      if (nameErr) return fail(nameErr);
      const maxOpening = isApiMode
        ? MAX_API_AMOUNT_VND
        : MAX_SANDBOX_AMOUNT_VND;
      if (
        !Number.isInteger(command.openingBalance) ||
        command.openingBalance < 0 ||
        command.openingBalance > maxOpening
      ) {
        return fail('Số dư ban đầu không hợp lệ');
      }
      return {
        preview: {
          summary: deriveSummary(
            summary.assets + command.openingBalance,
            summary.budgetRemaining,
            summary.goalHeld,
          ),
          sourceDeltas: [],
          purposeDeltas: [],
          goalDeltas: [],
        },
        error: '',
      };
    }

    case 'updateSource': {
      const source = findSource(ledger, command.sourceId);
      if (!source) return fail('Không tìm thấy ví nguồn');
      if (source.status !== 'active') return fail('Ví không hoạt động');
      if (command.name !== undefined) {
        const nameErr = checkName(command.name, isApiMode);
        if (nameErr) return fail(nameErr);
      }
      if (command.sourceType !== undefined && source.mode === 'linked') {
        return fail('Ví liên kết chỉ được đổi tên');
      }
      return unchangedPreview(summary);
    }

    case 'createPurpose': {
      const nonDeletedWallets =
        ledger.sources.filter(
          /** Counts non-deleted sources. @param w Source wallet. @returns Keep flag. */ (
            w,
          ) => w.status !== 'deleted',
        ).length +
        ledger.purposes.filter(
          /** Counts non-deleted purposes. @param w Purpose wallet. @returns Keep flag. */ (
            w,
          ) => w.status !== 'deleted',
        ).length;
      if (nonDeletedWallets >= 100) return fail('Đã đạt giới hạn 100 ví');
      const nameErr = checkName(command.name, isApiMode);
      if (nameErr) return fail(nameErr);
      const dupErr = checkUniquePurposeName(ledger, command.name, command.kind);
      if (dupErr) return fail(dupErr);
      return unchangedPreview(summary);
    }

    case 'updatePurpose': {
      const purpose = findPurpose(ledger, command.purposeId);
      if (!purpose) return fail('Không tìm thấy ví mục đích');
      if (purpose.status !== 'active') return fail('Ví không hoạt động');
      const nextKind = command.kind ?? purpose.kind;
      if (nextKind !== purpose.kind) {
        if (
          ledger.transactions.some(
            /** Checks whether any transaction references this purpose. @param tx Transaction. @returns Match flag. */ (
              tx,
            ) => tx.purposeId === purpose.id,
          )
        ) {
          return fail('Mục đích đã có giao dịch không thể đổi loại');
        }
        if (
          ledger.allocations.some(
            /** Checks whether any allocation references this purpose. @param row Allocation. @returns Match flag. */ (
              row,
            ) => row.purposeId === purpose.id,
          )
        ) {
          return fail('Mục đích đã được cấp ngân sách không thể đổi loại');
        }
      }
      const targetName = command.name ?? purpose.name;
      const nameErr = checkName(targetName, isApiMode);
      if (nameErr) return fail(nameErr);
      const dupErr = checkUniquePurposeName(
        ledger,
        targetName,
        nextKind,
        purpose.id,
      );
      if (dupErr) return fail(dupErr);

      if (
        command.active === false &&
        purpose.active &&
        !ledger.period.closed &&
        nextKind === 'expense'
      ) {
        const remaining = getLedgerBudget(ledger, purpose.id).remaining;
        if (remaining > 0) {
          return {
            preview: {
              summary: deriveSummary(
                summary.assets,
                summary.budgetRemaining - remaining,
                summary.goalHeld,
              ),
              sourceDeltas: [],
              purposeDeltas: [
                {
                  id: purpose.id,
                  name: purpose.name,
                  before: remaining,
                  after: 0,
                },
              ],
              goalDeltas: [],
            },
            error: '',
          };
        }
      }
      return unchangedPreview(summary);
    }

    case 'customizeWallet': {
      const wallet =
        findSource(ledger, command.walletId) ??
        findPurpose(ledger, command.walletId);
      if (!wallet) return fail('Không tìm thấy ví');
      if (wallet.status !== 'active') return fail('Ví không hoạt động');
      if (!command.color.trim() || !command.icon.trim()) {
        return fail('Chọn biểu tượng và màu');
      }
      return unchangedPreview(summary);
    }

    case 'archiveWallet': {
      const source = findSource(ledger, command.walletId);
      const purpose = source
        ? undefined
        : findPurpose(ledger, command.walletId);
      const wallet = source ?? purpose;
      if (!wallet) return fail('Không tìm thấy ví');
      if (wallet.status !== 'active') return fail('Ví đã ngừng sử dụng');

      if (purpose) {
        if (purpose.kind === 'expense') {
          const remaining = getLedgerBudget(ledger, purpose.id).remaining;
          if (remaining > 0) {
            return {
              preview: {
                summary: deriveSummary(
                  summary.assets,
                  summary.budgetRemaining - remaining,
                  summary.goalHeld,
                ),
                sourceDeltas: [],
                purposeDeltas: [
                  {
                    id: purpose.id,
                    name: purpose.name,
                    before: remaining,
                    after: 0,
                  },
                ],
                goalDeltas: [],
              },
              error: '',
            };
          }
        }
        return unchangedPreview(summary);
      }

      const sourceBalance = getLedgerSourceBalance(ledger, source!.id);
      const includedInAssets = countsTowardAssets(source!, nowIso);
      const nextAssets = includedInAssets
        ? summary.assets - sourceBalance
        : summary.assets;
      const hasTransactions = ledger.transactions.some(
        /** Checks whether source has any historical transaction. @param tx Transaction. @returns Match flag. */ (
          tx,
        ) => tx.sourceId === source!.id,
      );
      const immediate = !hasTransactions && sourceBalance === 0;

      if (immediate || sourceBalance === 0) {
        return {
          preview: {
            summary: deriveSummary(
              nextAssets,
              summary.budgetRemaining,
              summary.goalHeld,
            ),
            sourceDeltas: [],
            purposeDeltas: [],
            goalDeltas: [],
          },
          error: '',
        };
      }

      // Mirror archiveWallet -> rebalance(state, true) in O(P + G) without cloning ledger.
      const entries: {
        id: string;
        name: string;
        kind: 'purpose' | 'goal';
        reserved: number;
        priority: number;
      }[] = [];
      for (const p of ledger.purposes) {
        if (p.kind === 'expense') {
          const rem = getLedgerBudget(ledger, p.id).remaining;
          if (rem > 0) {
            entries.push({
              id: p.id,
              name: p.name,
              kind: 'purpose',
              reserved: rem,
              priority: targetPriority(ledger, p.id, isApiMode),
            });
          }
        }
      }
      for (const g of ledger.goals) {
        if (g.held > 0) {
          entries.push({
            id: g.id,
            name: g.name,
            kind: 'goal',
            reserved: g.held,
            priority: targetPriority(ledger, g.id, isApiMode),
          });
        }
      }
      entries.sort(
        /** Orders entries by priority then ID. @param a First entry. @param b Second entry. @returns Sort order. */ (
          a,
          b,
        ) => a.priority - b.priority || a.id.localeCompare(b.id),
      );

      let available = Math.max(nextAssets - ledger.legacyReservedGoalAmount, 0);
      let nextBudgetRemaining = summary.budgetRemaining;
      let nextGoalHeld = summary.goalHeld;
      const purposeDeltas: WalletDeltaRow[] = [];
      const goalDeltas: WalletDeltaRow[] = [];

      for (const entry of entries) {
        const keep = Math.min(entry.reserved, available);
        available -= keep;
        if (keep !== entry.reserved) {
          if (entry.kind === 'purpose') {
            nextBudgetRemaining += keep - entry.reserved;
            purposeDeltas.push({
              id: entry.id,
              name: entry.name,
              before: entry.reserved,
              after: keep,
            });
          } else {
            nextGoalHeld += keep - entry.reserved;
            goalDeltas.push({
              id: entry.id,
              name: entry.name,
              before: entry.reserved,
              after: keep,
            });
          }
        }
      }

      return {
        preview: {
          summary: deriveSummary(nextAssets, nextBudgetRemaining, nextGoalHeld),
          sourceDeltas: [],
          purposeDeltas,
          goalDeltas,
        },
        error: '',
      };
    }

    case 'restoreWallet': {
      const source = findSource(ledger, command.walletId);
      const purpose = source
        ? undefined
        : findPurpose(ledger, command.walletId);
      const wallet = source ?? purpose;
      if (!wallet) return fail('Không tìm thấy ví');
      if (
        wallet.status !== 'archived' ||
        !wallet.expiresAt ||
        Date.parse(wallet.expiresAt) <= Date.parse(nowIso)
      ) {
        return fail('Ví không còn trong hạn khôi phục');
      }
      if (source) {
        const restoredName = (command.name ?? source.name).trim();
        const duplicate = ledger.sources.some(
          /** Checks for active source wallet name collision. @param s Source wallet. @returns Match flag. */ (
            s,
          ) =>
            s.id !== source.id &&
            s.status === 'active' &&
            s.name.trim().toLocaleLowerCase('vi') ===
              restoredName.toLocaleLowerCase('vi'),
        );
        if (!restoredName || restoredName.length > 80 || duplicate) {
          return fail('Hãy chọn tên ví hợp lệ và chưa được sử dụng.');
        }
        const excludedAfterRestore =
          source.mode === 'linked' && Boolean(source.awaitingReconciliation);
        const restoredBalance = excludedAfterRestore
          ? 0
          : getLedgerSourceBalance(ledger, source.id);
        return {
          preview: {
            summary: deriveSummary(
              summary.assets + restoredBalance,
              summary.budgetRemaining,
              summary.goalHeld,
            ),
            sourceDeltas: [],
            purposeDeltas: [],
            goalDeltas: [],
          },
          error: '',
        };
      }
      return unchangedPreview(summary);
    }

    case 'unlinkSource': {
      const source = findSource(ledger, command.walletId);
      if (!source) return fail('Không tìm thấy ví nguồn');
      if (
        source.status !== 'active' ||
        source.mode !== 'linked' ||
        source.awaitingReconciliation ||
        source.linkedAccountId !== command.accountId ||
        source.linkedBalance !== command.balance
      ) {
        return fail('Đồng bộ và kiểm tra lại số dư trước khi ngắt liên kết.');
      }
      return unchangedPreview(summary);
    }

    case 'recordExpense':
    case 'recordIncome': {
      const isExpense = command.type === 'recordExpense';
      const amountErr = checkAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      const source = findSource(ledger, command.sourceId);
      if (!source) return fail('Không tìm thấy ví nguồn');
      if (
        !source.active ||
        source.status !== 'active' ||
        source.mode !== 'manual'
      ) {
        return fail('Chỉ ghi vào ví thủ công đang hoạt động');
      }
      const tsErr = checkTimestamp(
        ledger,
        command.date,
        command.time,
        isApiMode,
      );
      if (tsErr) return fail(tsErr);
      const noteErr = checkNote(command.note.trim(), isApiMode);
      if (noteErr) return fail(noteErr);
      if (command.goalId && command.purposeId) {
        return fail('Chọn một mục đích hoặc mục tiêu');
      }
      if (command.goalId && !isExpense) {
        return fail('Mục tiêu chỉ dùng cho chi');
      }
      let targetGoal: LedgerGoal | undefined;
      let targetPurpose: LedgerPurpose | undefined;
      if (command.goalId) {
        targetGoal = findGoal(ledger, command.goalId);
        if (!targetGoal) return fail('Không tìm thấy mục tiêu');
        if (targetGoal.status !== 'active') return fail('Mục tiêu đã đóng');
      } else if (command.purposeId) {
        targetPurpose = findPurpose(ledger, command.purposeId);
        if (
          !targetPurpose ||
          !targetPurpose.active ||
          targetPurpose.status !== 'active' ||
          targetPurpose.kind !== (isExpense ? 'expense' : 'income')
        ) {
          return fail('Mục đích không phù hợp');
        }
      } else if (isExpense) {
        return fail('Chọn mục đích hoặc mục tiêu');
      }
      const currentBalance = getLedgerSourceBalance(ledger, source.id);
      if (isExpense && currentBalance < command.amount) {
        return fail('Số dư nguồn tiền không đủ');
      }
      const quotaErr = checkManualQuota(ledger, isApiMode);
      if (quotaErr) return fail(quotaErr);

      const deltaBalance = isExpense ? -command.amount : command.amount;
      const nextBalance = currentBalance + deltaBalance;
      const nextAssets = countsTowardAssets(source, nowIso)
        ? summary.assets + deltaBalance
        : summary.assets;
      let nextBudgetRemaining = summary.budgetRemaining;
      let nextGoalHeld = summary.goalHeld;
      const purposeDeltas: WalletDeltaRow[] = [];
      const goalDeltas: WalletDeltaRow[] = [];

      if (
        isExpense &&
        targetPurpose &&
        isInCurrentPeriod(ledger, command.date)
      ) {
        const b = getLedgerBudget(ledger, targetPurpose.id);
        const nextRem = Math.max(b.limit - (b.spent + command.amount), 0);
        if (nextRem !== b.remaining) {
          nextBudgetRemaining += nextRem - b.remaining;
          purposeDeltas.push({
            id: targetPurpose.id,
            name: targetPurpose.name,
            before: b.remaining,
            after: nextRem,
          });
        }
      }

      if (isExpense && targetGoal) {
        const reservedUsed = Math.min(targetGoal.held, command.amount);
        if (reservedUsed > 0) {
          nextGoalHeld -= reservedUsed;
          goalDeltas.push({
            id: targetGoal.id,
            name: targetGoal.name,
            before: targetGoal.held,
            after: targetGoal.held - reservedUsed,
          });
        }
      }

      return {
        preview: {
          summary: deriveSummary(nextAssets, nextBudgetRemaining, nextGoalHeld),
          sourceDeltas: [
            {
              id: source.id,
              name: source.name,
              before: currentBalance,
              after: nextBalance,
            },
          ],
          purposeDeltas,
          goalDeltas,
        },
        error: '',
      };
    }

    case 'transferSources': {
      const amountErr = checkAmount(command.amount, isApiMode);
      if (amountErr) return fail(amountErr);
      const tsErr = checkTimestamp(
        ledger,
        command.date,
        command.time,
        isApiMode,
      );
      if (tsErr) return fail(tsErr);
      const fromSource = findSource(ledger, command.fromSourceId);
      const toSource = findSource(ledger, command.toSourceId);
      if (!fromSource || !toSource) return fail('Không tìm thấy ví nguồn');
      if (
        !fromSource.active ||
        fromSource.status !== 'active' ||
        fromSource.mode !== 'manual' ||
        !toSource.active ||
        toSource.status !== 'active' ||
        toSource.mode !== 'manual'
      ) {
        return fail('Chỉ ghi vào ví thủ công đang hoạt động');
      }
      if (command.fromSourceId === command.toSourceId) {
        return fail('Chọn hai ví nguồn khác nhau');
      }
      const noteErr = checkNote(command.note, isApiMode);
      if (noteErr) return fail(noteErr);
      const fromBal = getLedgerSourceBalance(ledger, fromSource.id);
      if (fromBal < command.amount) {
        return fail('Số dư nguồn tiền không đủ');
      }
      const quotaErr = checkManualQuota(ledger, isApiMode);
      if (quotaErr) return fail(quotaErr);

      const toBal = getLedgerSourceBalance(ledger, toSource.id);
      const fromCounted = countsTowardAssets(fromSource, nowIso);
      const toCounted = countsTowardAssets(toSource, nowIso);
      const assetsDelta =
        (toCounted ? command.amount : 0) - (fromCounted ? command.amount : 0);

      return {
        preview: {
          summary: deriveSummary(
            summary.assets + assetsDelta,
            summary.budgetRemaining,
            summary.goalHeld,
          ),
          sourceDeltas: [
            {
              id: fromSource.id,
              name: fromSource.name,
              before: fromBal,
              after: fromBal - command.amount,
            },
            {
              id: toSource.id,
              name: toSource.name,
              before: toBal,
              after: toBal + command.amount,
            },
          ],
          purposeDeltas: [],
          goalDeltas: [],
        },
        error: '',
      };
    }

    case 'updateTransaction': {
      const tx = findTx(ledger, command.transactionId);
      if (!tx) return fail('Không tìm thấy giao dịch');
      const editErr = checkEditable(ledger, tx);
      if (editErr) return fail(editErr);

      if (tx.internal) {
        const pair = findTransferPair(ledger, tx);
        if (!pair) return fail('Cặp chuyển tiền không đầy đủ');
        for (const leg of pair) {
          const legErr = checkEditable(ledger, leg);
          if (legErr) return fail(legErr);
        }
        if (
          command.goalId !== undefined ||
          command.purposeId !== undefined ||
          command.transactionType !== undefined
        ) {
          return fail('Không đổi loại hoặc đích của chuyển nội bộ');
        }
        const nextAmount = command.amount ?? tx.amount;
        if (command.amount !== undefined) {
          const amountErr = checkAmount(command.amount, isApiMode);
          if (amountErr) return fail(amountErr);
        }
        if (command.date !== undefined || command.time !== undefined) {
          const tsErr = checkTimestamp(
            ledger,
            command.date ?? tx.occurredAt.slice(0, 10),
            command.time ?? tx.occurredAt.slice(11, 16),
            isApiMode,
          );
          if (tsErr) return fail(tsErr);
        }
        if (command.note !== undefined) {
          const noteErr = checkNote(command.note, isApiMode);
          if (noteErr) return fail(noteErr);
        }
        if (command.sourceId !== undefined) {
          const nextSource = findSource(ledger, command.sourceId);
          if (
            !nextSource ||
            !nextSource.active ||
            nextSource.status !== 'active' ||
            nextSource.mode !== 'manual'
          ) {
            return fail('Chỉ ghi vào ví thủ công đang hoạt động');
          }
          for (const leg of pair) {
            if (leg.id !== tx.id && leg.sourceId === command.sourceId) {
              return fail('Hai phía chuyển phải khác ví');
            }
          }
        }

        const balanceDiff = new Map<string, number>();
        for (const leg of pair) {
          const oldSigned = leg.type === 'income' ? leg.amount : -leg.amount;
          const nextLegSource =
            leg.id === tx.id
              ? (command.sourceId ?? leg.sourceId)
              : leg.sourceId;
          const newSigned = leg.type === 'income' ? nextAmount : -nextAmount;
          balanceDiff.set(
            leg.sourceId,
            (balanceDiff.get(leg.sourceId) ?? 0) - oldSigned,
          );
          balanceDiff.set(
            nextLegSource,
            (balanceDiff.get(nextLegSource) ?? 0) + newSigned,
          );
        }

        const sourceDeltas: WalletDeltaRow[] = [];
        let assetsDelta = 0;
        for (const [sourceId, diff] of balanceDiff.entries()) {
          if (diff === 0) continue;
          const s = findSource(ledger, sourceId);
          if (!s) continue;
          const before = getLedgerSourceBalance(ledger, sourceId);
          const after = before + diff;
          if (!Number.isSafeInteger(after) || after < 0) {
            return fail('Số dư nguồn tiền không đủ sau thay đổi');
          }
          sourceDeltas.push({ id: s.id, name: s.name, before, after });
          if (countsTowardAssets(s, nowIso)) assetsDelta += diff;
        }

        return {
          preview: {
            summary: deriveSummary(
              summary.assets + assetsDelta,
              summary.budgetRemaining,
              summary.goalHeld,
            ),
            sourceDeltas,
            purposeDeltas: [],
            goalDeltas: [],
          },
          error: '',
        };
      }

      const existingGoal = tx.goalId ? findGoal(ledger, tx.goalId) : undefined;
      const closed = Boolean(existingGoal && existingGoal.status !== 'active');
      const targetChange =
        (command.amount !== undefined && command.amount !== tx.amount) ||
        (command.transactionType !== undefined &&
          command.transactionType !== tx.type) ||
        (command.goalId !== undefined && command.goalId !== tx.goalId) ||
        (command.purposeId !== undefined && command.purposeId !== tx.purposeId);
      if (closed && targetChange) {
        return fail(
          'Không đổi số tiền, loại hoặc đích của chi thuộc mục tiêu đã đóng',
        );
      }

      const nextAmount = command.amount ?? tx.amount;
      if (command.amount !== undefined) {
        const amountErr = checkAmount(command.amount, isApiMode);
        if (amountErr) return fail(amountErr);
      }
      const nextSourceId = command.sourceId ?? tx.sourceId;
      if (command.sourceId !== undefined) {
        const nextSource = findSource(ledger, command.sourceId);
        if (
          !nextSource ||
          !nextSource.active ||
          nextSource.status !== 'active' ||
          nextSource.mode !== 'manual'
        ) {
          return fail('Chỉ ghi vào ví thủ công đang hoạt động');
        }
      }
      const nextDate = command.date ?? tx.occurredAt.slice(0, 10);
      if (command.date !== undefined || command.time !== undefined) {
        const tsErr = checkTimestamp(
          ledger,
          nextDate,
          command.time ?? tx.occurredAt.slice(11, 16),
          isApiMode,
        );
        if (tsErr) return fail(tsErr);
      }
      if (command.note !== undefined) {
        const noteErr = checkNote(command.note.trim(), isApiMode);
        if (noteErr) return fail(noteErr);
      }

      const nextType = command.transactionType ?? tx.type;
      let nextGoalId = tx.goalId;
      let nextPurposeId = tx.purposeId;
      if (command.goalId !== undefined) {
        if (command.goalId) {
          nextGoalId = command.goalId;
          nextPurposeId = '';
        } else {
          nextGoalId = undefined;
        }
      }
      if (command.purposeId !== undefined) {
        nextPurposeId = command.purposeId;
        if (command.purposeId) nextGoalId = undefined;
      }

      if (nextGoalId && nextType !== 'expense') {
        return fail('Mục tiêu chỉ dùng cho chi');
      }
      if (
        nextPurposeId &&
        (nextPurposeId !== tx.purposeId || nextType !== tx.type)
      ) {
        const p = findPurpose(ledger, nextPurposeId);
        if (!p || !p.active || p.status !== 'active' || p.kind !== nextType) {
          return fail('Mục đích không phù hợp');
        }
      } else if (nextPurposeId) {
        if (!findPurpose(ledger, nextPurposeId)) {
          return fail('Không tìm thấy ví mục đích');
        }
      } else if (!nextGoalId && nextType === 'expense') {
        return fail('Chọn mục đích hoặc mục tiêu');
      }
      if (!closed && targetChange && nextGoalId) {
        const g = findGoal(ledger, nextGoalId);
        if (!g) return fail('Không tìm thấy mục tiêu');
        if (g.status !== 'active') return fail('Mục tiêu đã đóng');
      }

      // Compute manual source balance deltas.
      const balanceDiff = new Map<string, number>();
      const oldSigned = tx.type === 'income' ? tx.amount : -tx.amount;
      const newSigned = nextType === 'income' ? nextAmount : -nextAmount;
      balanceDiff.set(
        tx.sourceId,
        (balanceDiff.get(tx.sourceId) ?? 0) - oldSigned,
      );
      balanceDiff.set(
        nextSourceId,
        (balanceDiff.get(nextSourceId) ?? 0) + newSigned,
      );

      const sourceDeltas: WalletDeltaRow[] = [];
      let assetsDelta = 0;
      for (const [sourceId, diff] of balanceDiff.entries()) {
        if (diff === 0) continue;
        const s = findSource(ledger, sourceId);
        if (!s) continue;
        const before = getLedgerSourceBalance(ledger, sourceId);
        const after = before + diff;
        if (!Number.isSafeInteger(after) || after < 0) {
          return fail('Số dư nguồn tiền không đủ sau thay đổi');
        }
        sourceDeltas.push({ id: s.id, name: s.name, before, after });
        if (countsTowardAssets(s, nowIso)) assetsDelta += diff;
      }

      // Compute current-period purpose budget remaining deltas.
      const spentDiff = new Map<string, number>();
      if (
        tx.type === 'expense' &&
        tx.purposeId &&
        isInCurrentPeriod(ledger, tx.occurredAt.slice(0, 10))
      ) {
        spentDiff.set(
          tx.purposeId,
          (spentDiff.get(tx.purposeId) ?? 0) - tx.amount,
        );
      }
      if (
        nextType === 'expense' &&
        nextPurposeId &&
        isInCurrentPeriod(ledger, nextDate)
      ) {
        spentDiff.set(
          nextPurposeId,
          (spentDiff.get(nextPurposeId) ?? 0) + nextAmount,
        );
      }

      const purposeDeltas: WalletDeltaRow[] = [];
      let budgetRemainingDelta = 0;
      for (const [pId, diff] of spentDiff.entries()) {
        if (diff === 0) continue;
        const p = findPurpose(ledger, pId);
        if (!p || p.kind !== 'expense') continue;
        const b = getLedgerBudget(ledger, pId);
        const afterRem = Math.max(b.limit - (b.spent + diff), 0);
        if (afterRem !== b.remaining) {
          budgetRemainingDelta += afterRem - b.remaining;
          purposeDeltas.push({
            id: p.id,
            name: p.name,
            before: b.remaining,
            after: afterRem,
          });
        }
      }

      // Compute goal held deltas.
      const goalHeldMap = new Map<string, number>();
      if (!closed && targetChange) {
        if (tx.goalId && existingGoal && existingGoal.status === 'active') {
          const restored = tx.reservedPortion ?? 0;
          goalHeldMap.set(existingGoal.id, existingGoal.held + restored);
        }
        if (nextGoalId) {
          const nextGoal = findGoal(ledger, nextGoalId);
          if (nextGoal) {
            const currentHeld = goalHeldMap.get(nextGoal.id) ?? nextGoal.held;
            const usedPortion = Math.min(currentHeld, nextAmount);
            goalHeldMap.set(nextGoal.id, currentHeld - usedPortion);
          }
        }
      }

      const goalDeltas: WalletDeltaRow[] = [];
      let goalHeldDelta = 0;
      for (const [gId, afterHeld] of goalHeldMap.entries()) {
        const g = findGoal(ledger, gId);
        if (!g || afterHeld === g.held) continue;
        goalHeldDelta += afterHeld - g.held;
        goalDeltas.push({
          id: g.id,
          name: g.name,
          before: g.held,
          after: afterHeld,
        });
      }

      return {
        preview: {
          summary: deriveSummary(
            summary.assets + assetsDelta,
            summary.budgetRemaining + budgetRemainingDelta,
            summary.goalHeld + goalHeldDelta,
          ),
          sourceDeltas,
          purposeDeltas,
          goalDeltas,
        },
        error: '',
      };
    }

    case 'deleteTransaction': {
      const tx = findTx(ledger, command.transactionId);
      if (!tx) return fail('Không tìm thấy giao dịch');
      const editErr = checkEditable(ledger, tx);
      if (editErr) return fail(editErr);
      const deleting = tx.internal ? findTransferPair(ledger, tx) : [tx];
      if (!deleting) return fail('Cặp chuyển tiền không đầy đủ');
      for (const row of deleting) {
        const rowErr = checkEditable(ledger, row);
        if (rowErr) return fail(rowErr);
      }

      const balanceDiff = new Map<string, number>();
      const spentDiff = new Map<string, number>();
      const goalDiff = new Map<string, number>();

      for (const row of deleting) {
        const signed = row.type === 'income' ? row.amount : -row.amount;
        balanceDiff.set(
          row.sourceId,
          (balanceDiff.get(row.sourceId) ?? 0) - signed,
        );
        if (
          !row.internal &&
          row.type === 'expense' &&
          row.purposeId &&
          isInCurrentPeriod(ledger, row.occurredAt.slice(0, 10))
        ) {
          spentDiff.set(
            row.purposeId,
            (spentDiff.get(row.purposeId) ?? 0) - row.amount,
          );
        }
        if (row.goalId) {
          const g = findGoal(ledger, row.goalId);
          if (g && g.status === 'active') {
            goalDiff.set(
              g.id,
              (goalDiff.get(g.id) ?? 0) + (row.reservedPortion ?? 0),
            );
          }
        }
      }

      const sourceDeltas: WalletDeltaRow[] = [];
      let assetsDelta = 0;
      for (const [sourceId, diff] of balanceDiff.entries()) {
        if (diff === 0) continue;
        const s = findSource(ledger, sourceId);
        if (!s) continue;
        const before = getLedgerSourceBalance(ledger, sourceId);
        const after = before + diff;
        if (!Number.isSafeInteger(after) || after < 0) {
          return fail('Số dư nguồn tiền không đủ sau thay đổi');
        }
        sourceDeltas.push({ id: s.id, name: s.name, before, after });
        if (countsTowardAssets(s, nowIso)) assetsDelta += diff;
      }

      const purposeDeltas: WalletDeltaRow[] = [];
      let budgetRemainingDelta = 0;
      for (const [pId, diff] of spentDiff.entries()) {
        if (diff === 0) continue;
        const p = findPurpose(ledger, pId);
        if (!p || p.kind !== 'expense') continue;
        const b = getLedgerBudget(ledger, pId);
        const afterRem = Math.max(b.limit - (b.spent + diff), 0);
        if (afterRem !== b.remaining) {
          budgetRemainingDelta += afterRem - b.remaining;
          purposeDeltas.push({
            id: p.id,
            name: p.name,
            before: b.remaining,
            after: afterRem,
          });
        }
      }

      const goalDeltas: WalletDeltaRow[] = [];
      let goalHeldDelta = 0;
      for (const [gId, diff] of goalDiff.entries()) {
        if (diff === 0) continue;
        const g = findGoal(ledger, gId);
        if (!g) continue;
        goalHeldDelta += diff;
        goalDeltas.push({
          id: g.id,
          name: g.name,
          before: g.held,
          after: g.held + diff,
        });
      }

      return {
        preview: {
          summary: deriveSummary(
            summary.assets + assetsDelta,
            summary.budgetRemaining + budgetRemainingDelta,
            summary.goalHeld + goalHeldDelta,
          ),
          sourceDeltas,
          purposeDeltas,
          goalDeltas,
        },
        error: '',
      };
    }

    case 'linkSource': {
      if (
        !Number.isSafeInteger(command.balance) ||
        command.balance < 0 ||
        (!isApiMode && command.balance > MAX_SANDBOX_AMOUNT_VND)
      ) {
        return fail('Số dư liên kết không hợp lệ');
      }
      if (!command.linkedAccountId.trim()) {
        return fail('Chọn tài khoản liên kết');
      }
      for (const item of ledger.sources) {
        if (
          item.id !== command.id &&
          item.status !== 'deleted' &&
          item.linkedAccountId === command.linkedAccountId
        ) {
          return fail('Tài khoản đã liên kết');
        }
      }
      const existing = findSource(ledger, command.id);
      if (existing) {
        if (existing.status !== 'active' || existing.mode === 'linked') {
          return fail('Ví đã liên kết hoặc không hoạt động');
        }
        const before = getLedgerSourceBalance(ledger, existing.id);
        const delta = command.balance - before;
        const assetsDelta = countsTowardAssets(existing, nowIso) ? delta : 0;
        return {
          preview: {
            summary: deriveSummary(
              summary.assets + assetsDelta,
              summary.budgetRemaining,
              summary.goalHeld,
            ),
            sourceDeltas:
              before !== command.balance
                ? [
                    {
                      id: existing.id,
                      name: existing.name,
                      before,
                      after: command.balance,
                    },
                  ]
                : [],
            purposeDeltas: [],
            goalDeltas: [],
          },
          error: '',
        };
      }
      const nameErr = checkName(command.name, isApiMode);
      if (nameErr) return fail(nameErr);
      return {
        preview: {
          summary: deriveSummary(
            summary.assets + command.balance,
            summary.budgetRemaining,
            summary.goalHeld,
          ),
          sourceDeltas: [],
          purposeDeltas: [],
          goalDeltas: [],
        },
        error: '',
      };
    }

    case 'receiveSyncBatch': {
      const source = findSource(ledger, command.sourceId);
      if (!source) return fail('Không tìm thấy ví nguồn');
      if (source.status !== 'active' || source.mode !== 'linked') {
        return fail('Ví liên kết không hoạt động');
      }
      if (source.syncBatchIds.includes(command.batchId)) {
        const beforeCounted = countsTowardAssets(source, nowIso);
        const restored =
          !beforeCounted &&
          source.awaitingReconciliation &&
          command.balance === source.linkedBalance
            ? command.balance
            : 0;
        return {
          preview: {
            summary: deriveSummary(
              summary.assets + restored,
              summary.budgetRemaining,
              summary.goalHeld,
            ),
            sourceDeltas: [],
            purposeDeltas: [],
            goalDeltas: [],
          },
          error: '',
        };
      }
      if (
        !command.batchId ||
        !Number.isSafeInteger(command.balance) ||
        command.balance < 0 ||
        command.balance > Number.MAX_SAFE_INTEGER ||
        !Number.isInteger(command.version) ||
        command.version <= (source.syncVersion ?? 0)
      ) {
        return fail('Lô đồng bộ cũ hoặc không hợp lệ');
      }
      const before = getLedgerSourceBalance(ledger, source.id);
      const beforeCounted = countsTowardAssets(source, nowIso);
      const assetsDelta = command.balance - (beforeCounted ? before : 0);
      return {
        preview: {
          summary: deriveSummary(
            summary.assets + assetsDelta,
            summary.budgetRemaining,
            summary.goalHeld,
          ),
          sourceDeltas:
            before !== command.balance
              ? [
                  {
                    id: source.id,
                    name: source.name,
                    before,
                    after: command.balance,
                  },
                ]
              : [],
          purposeDeltas: [],
          goalDeltas: [],
        },
        error: '',
      };
    }

    case 'classifyTransaction': {
      const tx = findTx(ledger, command.transactionId);
      if (!tx) return fail('Không tìm thấy giao dịch');
      const source = findSource(ledger, tx.sourceId);
      if (
        !source ||
        source.status !== 'active' ||
        tx.origin !== 'sync' ||
        tx.internal
      ) {
        return fail('Giao dịch không thể phân loại');
      }
      if (tx.classification === 'confirmed') {
        if (
          tx.purposeId === (command.purposeId ?? '') &&
          tx.goalId === command.goalId
        ) {
          return unchangedPreview(summary);
        }
        return fail('Giao dịch đã được xác nhận phân loại');
      }
      if (
        isApiMode &&
        tx.type === 'income' &&
        !command.goalId &&
        !command.purposeId
      ) {
        return unchangedPreview(summary);
      }
      if (Boolean(command.goalId) === Boolean(command.purposeId)) {
        return fail('Chọn một mục đích hoặc mục tiêu');
      }
      if (command.goalId) {
        if (tx.type !== 'expense') return fail('Mục tiêu chỉ dùng cho chi');
        const goal = findGoal(ledger, command.goalId);
        if (!goal) return fail('Không tìm thấy mục tiêu');
        if (goal.status !== 'active') return fail('Mục tiêu đã đóng');
        const reservedUsed = Math.min(goal.held, tx.amount);
        return {
          preview: {
            summary: deriveSummary(
              summary.assets,
              summary.budgetRemaining,
              summary.goalHeld - reservedUsed,
            ),
            sourceDeltas: [],
            purposeDeltas: [],
            goalDeltas:
              reservedUsed > 0
                ? [
                    {
                      id: goal.id,
                      name: goal.name,
                      before: goal.held,
                      after: goal.held - reservedUsed,
                    },
                  ]
                : [],
          },
          error: '',
        };
      }
      const purpose = findPurpose(ledger, command.purposeId!);
      if (
        !purpose ||
        !purpose.active ||
        purpose.status !== 'active' ||
        purpose.kind !== tx.type
      ) {
        return fail('Mục đích không phù hợp');
      }
      if (
        tx.type === 'expense' &&
        isInCurrentPeriod(ledger, tx.occurredAt.slice(0, 10))
      ) {
        const b = getLedgerBudget(ledger, purpose.id);
        const afterRem = Math.max(b.limit - (b.spent + tx.amount), 0);
        if (afterRem !== b.remaining) {
          return {
            preview: {
              summary: deriveSummary(
                summary.assets,
                summary.budgetRemaining + (afterRem - b.remaining),
                summary.goalHeld,
              ),
              sourceDeltas: [],
              purposeDeltas: [
                {
                  id: purpose.id,
                  name: purpose.name,
                  before: b.remaining,
                  after: afterRem,
                },
              ],
              goalDeltas: [],
            },
            error: '',
          };
        }
      }
      return unchangedPreview(summary);
    }

    case 'pairLinkedManual': {
      const existing = findTx(ledger, command.transactionId);
      if (!existing) return fail('Không tìm thấy giao dịch');
      if (existing.internal) {
        const pair = findTransferPair(ledger, existing);
        if (
          pair?.some(
            /** Checks whether already paired with the requested manual source. @param row Transfer leg. @returns Match flag. */ (
              row,
            ) => row.sourceId === command.manualSourceId,
          )
        ) {
          return unchangedPreview(summary);
        }
        return fail('Biến động đã được ghép với ví khác');
      }
      const linkedSource = findSource(ledger, existing.sourceId);
      if (
        !linkedSource ||
        linkedSource.status !== 'active' ||
        existing.origin !== 'sync' ||
        existing.classification !== 'pending'
      ) {
        return fail('Chọn biến động liên kết chưa phân loại');
      }
      const manual = findSource(ledger, command.manualSourceId);
      if (
        !manual ||
        !manual.active ||
        manual.status !== 'active' ||
        manual.mode !== 'manual'
      ) {
        return fail('Chỉ ghi vào ví thủ công đang hoạt động');
      }
      if (existing.sourceId === command.manualSourceId) {
        return fail('Chọn hai ví khác nhau');
      }
      const before = getLedgerSourceBalance(ledger, manual.id);
      if (existing.type === 'income' && before < existing.amount) {
        return fail('Ví đối ứng không đủ tiền');
      }
      const quotaErr = checkManualQuota(ledger, isApiMode);
      if (quotaErr) return fail(quotaErr);

      const delta =
        existing.type === 'income' ? -existing.amount : existing.amount;
      const assetsDelta = countsTowardAssets(manual, nowIso) ? delta : 0;
      return {
        preview: {
          summary: deriveSummary(
            summary.assets + assetsDelta,
            summary.budgetRemaining,
            summary.goalHeld,
          ),
          sourceDeltas: [
            {
              id: manual.id,
              name: manual.name,
              before,
              after: before + delta,
            },
          ],
          purposeDeltas: [],
          goalDeltas: [],
        },
        error: '',
      };
    }

    case 'pairLinkedTransactions': {
      const left = findTx(ledger, command.transactionId);
      const right = findTx(ledger, command.counterpartId);
      if (!left || !right) return fail('Không tìm thấy giao dịch');
      if (
        left.internal &&
        right.internal &&
        left.transferId === right.transferId &&
        left.id !== right.id
      ) {
        return unchangedPreview(summary);
      }
      const leftSource = findSource(ledger, left.sourceId);
      if (
        !leftSource ||
        leftSource.status !== 'active' ||
        left.origin !== 'sync' ||
        left.classification !== 'pending' ||
        left.internal
      ) {
        return fail('Chọn biến động liên kết chưa phân loại');
      }
      const rightSource = findSource(ledger, right.sourceId);
      const isExistingManual =
        isApiMode &&
        Boolean(rightSource) &&
        rightSource!.mode === 'manual' &&
        rightSource!.active &&
        right.origin !== 'sync' &&
        !right.internal &&
        !right.goalId &&
        !right.occurrenceId;
      if (
        !isExistingManual &&
        (!rightSource ||
          rightSource.status !== 'active' ||
          right.origin !== 'sync' ||
          right.classification !== 'pending' ||
          right.internal)
      ) {
        return fail('Chọn biến động liên kết chưa phân loại');
      }
      if (
        left.sourceId === right.sourceId ||
        left.type === right.type ||
        left.amount !== right.amount
      ) {
        return fail('Chọn hai biến động khác ví, ngược chiều và cùng số tiền');
      }
      if (
        isExistingManual &&
        right.type === 'expense' &&
        right.purposeId &&
        isInCurrentPeriod(ledger, right.occurredAt.slice(0, 10))
      ) {
        const p = findPurpose(ledger, right.purposeId);
        if (p && p.kind === 'expense') {
          const b = getLedgerBudget(ledger, p.id);
          const afterRem = Math.max(b.limit - (b.spent - right.amount), 0);
          if (afterRem !== b.remaining) {
            return {
              preview: {
                summary: deriveSummary(
                  summary.assets,
                  summary.budgetRemaining + (afterRem - b.remaining),
                  summary.goalHeld,
                ),
                sourceDeltas: [],
                purposeDeltas: [
                  {
                    id: p.id,
                    name: p.name,
                    before: b.remaining,
                    after: afterRem,
                  },
                ],
                goalDeltas: [],
              },
              error: '',
            };
          }
        }
      }
      return unchangedPreview(summary);
    }

    default:
      return unchangedPreview(summary);
  }
}
