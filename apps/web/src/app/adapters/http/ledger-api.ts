/** Purpose: Encapsulate Ledger & XePay bounded-context HTTP API calls. */
import { api, businessNow } from '../../data/api-client';
import type { FinanceCommand } from '../../domain/phase2-finance';
import { getLedgerSourceBalance } from '../../domain/phase2-selectors';
import type { LedgerState } from '../../models/index';

const LEDGER_BASE = '/api/v1/ledger';
const XEPAY_BASE = '/api/v1/xepay';
const SEPAY_BASE = '/api/v1/sepay';

export interface ApiSourceWalletDto {
  id: string;
  name: string;
  balanceVnd: number;
  confirmedBalanceVnd?: number | null;
  awaitingReconciliation: boolean;
  balanceConfirmedAt: string | null;
  archivedAt?: string | null;
  deletedAt?: string | null;
  excludeBalanceUntil?: string | null;
  provider: string | null;
  providerAccountId: string | null;
  sourceType: LedgerState['sources'][number]['sourceType'];
  color: string;
  icon: string;
}

export interface ApiPurposeWalletDto {
  id: string;
  name: string;
  isActive: boolean;
  color: string;
  icon: string;
}

export interface ApiLedgerEntryDto {
  id: string;
  sourceWalletId: string;
  purposeWalletId: string | null;
  amountVnd: number;
  isExpense: boolean;
  occurredAt: string;
  note: string | null;
  providerEventId: string | null;
  isClassified: boolean;
  transferId: string | null;
  goalId: string | null;
}

export interface ApiXePayAccountDto {
  id: string;
  name: string;
  balanceVnd: number;
  asOf?: string;
  hasAuthoritativeBalance?: boolean;
}

export interface ApiSePayStatusDto {
  oAuthEnabled: boolean;
  xePayEnabled: boolean;
  connected: boolean;
  connectedAt: string | null;
  webhookRegistered: boolean;
}

export interface ApiClassificationRuleDto {
  id: string;
  pattern: string;
  isExpense: boolean;
  purposeWalletId: string;
  createdAt: string;
}

export interface ApiSpendingGroupDto {
  purposeWalletId: string | null;
  goalId: string | null;
  isExpense: boolean;
  totalVnd: number;
}

export const LEDGER_RECENT_ENTRIES_CAP = 5000;

/** Fetches available unlinked XePay accounts visible to the authenticated user.
 * @param token Session token for the authenticated request.
 * @returns List of linkable XePay accounts.
 */
export function fetchXePayAccounts(
  token: string,
): Promise<ApiXePayAccountDto[]> {
  return api<ApiXePayAccountDto[]>(`${XEPAY_BASE}/accounts`, token);
}

/** Fetches the current user's SePay OAuth 2.0 connection status and provider capability flags.
 * @param token Session token for the authenticated request.
 * @returns Current SePay connection status snapshot.
 */
export function fetchSePayStatus(token: string): Promise<ApiSePayStatusDto> {
  return api<ApiSePayStatusDto>(`${SEPAY_BASE}/status`, token);
}

/** Re-registers a missing SePay webhook and backfills recent movements for the current user (U209 step 7).
 * @param token Session token for the authenticated request.
 * @returns SePay connection status after healing.
 */
export function healSePayConnection(token: string): Promise<ApiSePayStatusDto> {
  return api<ApiSePayStatusDto>(`${SEPAY_BASE}/heal`, token, 'POST');
}

/** Rotates the webhook key while retaining the user's SePay connection.
 * @param token Active bearer JWT token.
 * @returns Connection status after rotation.
 */
export function rotateSePayWebhookSecret(
  token: string,
): Promise<ApiSePayStatusDto> {
  return api<ApiSePayStatusDto>(
    `${SEPAY_BASE}/webhook-secret/rotate`,
    token,
    'POST',
  );
}

const SEPAY_PKCE_STORAGE_PREFIX = 'pumo.sepay.pkce.';

/** Remembers the one-time PKCE verifier for a SePay OAuth state across redirects and deep links.
 * @param state Signed OAuth state returned by the API.
 * @param codeVerifier PKCE verifier returned together with the state.
 * @returns No value.
 */
function rememberSePayCodeVerifier(state: string, codeVerifier: string): void {
  try {
    window.localStorage.setItem(
      `${SEPAY_PKCE_STORAGE_PREFIX}${state}`,
      codeVerifier,
    );
  } catch {
    // Storage may be unavailable; completion then fails closed on the server.
  }
}

/** Reads and removes the PKCE verifier remembered for a SePay OAuth state.
 * @param state Signed OAuth state echoed back by SePay.
 * @returns Stored verifier, or undefined when none was found.
 */
function takeSePayCodeVerifier(state: string): string | undefined {
  try {
    const key = `${SEPAY_PKCE_STORAGE_PREFIX}${state}`;
    const verifier = window.localStorage.getItem(key) ?? undefined;
    window.localStorage.removeItem(key);
    return verifier;
  } catch {
    return undefined;
  }
}

/** Starts a per-user SePay OAuth 2.0 authorization flow and remembers its PKCE verifier.
 * @param token Session token for the authenticated request.
 * @param redirectUri Registered OAuth callback URL.
 * @returns Authorize URL and signed state token.
 */
export async function startSePayOAuth(
  token: string,
  redirectUri: string,
): Promise<{ authorizeUrl: string; state: string }> {
  const started = await api<{
    authorizeUrl: string;
    state: string;
    codeVerifier?: string;
  }>(`${SEPAY_BASE}/oauth/start`, token, 'POST', { redirectUri });
  if (started.codeVerifier) {
    rememberSePayCodeVerifier(started.state, started.codeVerifier);
  }
  return { authorizeUrl: started.authorizeUrl, state: started.state };
}

/** Completes a SePay OAuth 2.0 authorization code exchange for the current user, attaching the stored PKCE verifier.
 * @param token Session token for the authenticated request.
 * @param payload Code, signed state and registered redirect URI.
 * @returns Updated SePay connection status snapshot.
 */
export function completeSePayOAuth(
  token: string,
  payload: { code: string; state: string; redirectUri: string },
): Promise<ApiSePayStatusDto> {
  return api<ApiSePayStatusDto>(`${SEPAY_BASE}/oauth/complete`, token, 'POST', {
    ...payload,
    codeVerifier: takeSePayCodeVerifier(payload.state),
  });
}

/** Disconnects the current user's SePay OAuth 2.0 connection.
 * @param token Session token for the authenticated request.
 * @returns Promise settling once disconnected.
 */
export function disconnectSePayConnection(token: string): Promise<void> {
  return api<void>(`${SEPAY_BASE}/connection`, token, 'DELETE');
}

/** Fetches available unlinked bank accounts for the selected provider (`sepay` or `xepay`).
 * @param token Session token for the authenticated request.
 * @param provider Provider identifier.
 * @returns List of linkable provider accounts.
 */
export function fetchProviderBankAccounts(
  token: string,
  provider: 'sepay' | 'xepay',
): Promise<ApiXePayAccountDto[]> {
  return api<ApiXePayAccountDto[]>(
    `${provider === 'sepay' ? SEPAY_BASE : XEPAY_BASE}/accounts`,
    token,
  );
}

/** Creates a simulated XePay account ready to link with a source wallet.
 * @param token Session token for the authenticated request.
 * @param payload New XePay account fields.
 * @returns Created XePay account snapshot.
 */
export function createXePayAccount(
  token: string,
  payload: {
    institution: string;
    name: string;
    openingBalanceVnd: number;
  },
): Promise<ApiXePayAccountDto> {
  return api<ApiXePayAccountDto>(
    `${XEPAY_BASE}/accounts`,
    token,
    'POST',
    payload,
  );
}

/** Resolves a transaction timestamp without defaulting today's entries into the future before noon.
 * @param date Business date in YYYY-MM-DD format.
 * @param time Local time of day.
 * @returns Computed text.
 */
export function resolveOccurredAt(date: string, time?: string): string {
  if (time) {
    return `${date}T${time}:00+07:00`;
  }
  const now = businessNow();
  const resolvedTime = date === now.slice(0, 10) ? now.slice(11, 16) : '12:00';
  return `${date}T${resolvedTime}:00+07:00`;
}

/** Converts an expense or income command into the backend transaction payload.
 * @param command Requested operation.
 * @returns Result of the operation.
 */
export function buildTransactionPayload(
  command: Extract<FinanceCommand, { type: 'recordExpense' | 'recordIncome' }>,
) {
  return {
    requestId: command.operationId ?? crypto.randomUUID(),
    sourceWalletId: command.sourceId,
    purposeWalletId: command.purposeId || null,
    goalId: command.goalId || null,
    isExpense: command.type === 'recordExpense',
    amountVnd: command.amount,
    occurredAt: resolveOccurredAt(command.date, command.time),
    note: command.note,
  };
}

/** Fetches owned source wallets.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiSourceWalletDto[]>`.
 */
export function fetchSourceWallets(
  token: string,
): Promise<ApiSourceWalletDto[]> {
  return api<ApiSourceWalletDto[]>(`${LEDGER_BASE}/source-wallets`, token);
}

/** Fetches owned purpose wallets.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<ApiPurposeWalletDto[]>`.
 */
export function fetchPurposeWallets(
  token: string,
): Promise<ApiPurposeWalletDto[]> {
  return api<ApiPurposeWalletDto[]>(`${LEDGER_BASE}/purpose-wallets`, token);
}

/** Fetches the user's suggest-only keyword classification rules.
 * @param token Session token for the authenticated request.
 * @returns Saved classification rules for the owner.
 */
export function fetchClassificationRules(
  token: string,
): Promise<ApiClassificationRuleDto[]> {
  return api<ApiClassificationRuleDto[]>(
    `${LEDGER_BASE}/classification-rules`,
    token,
  );
}

/** Fetches the newest slice of ledger entries for lightweight live change detection.
 * @param token Session token for the authenticated request.
 * @param limit Maximum number of newest entries to read.
 * @returns Newest ledger entries ordered by descending occurrence time.
 */
export function fetchRecentLedgerEntries(
  token: string,
  limit = 10,
): Promise<ApiLedgerEntryDto[]> {
  return api<ApiLedgerEntryDto[]>(
    `${LEDGER_BASE}/transactions?limit=${limit}&offset=0`,
    token,
  );
}

/** Fetches recent entries with a safety cap, or the complete filtered classification queue.
 * @param token Session token for the authenticated request.
 * @param isClassified Optional classification filter; filtered queues are fully paginated.
 * @returns Result of type `Promise<ApiLedgerEntryDto[]>`.
 */
export async function fetchAllLedgerEntries(
  token: string,
  isClassified?: boolean,
): Promise<ApiLedgerEntryDto[]> {
  const entries: ApiLedgerEntryDto[] = [];
  const seenIds = new Set<string>();
  const pageSize = 200;
  // R2-WEB-02 (#136): old pending movements must survive the recent-entry cap.
  const maxPages =
    isClassified === undefined
      ? LEDGER_RECENT_ENTRIES_CAP / pageSize
      : Infinity;
  const filter =
    isClassified === undefined ? '' : `&isClassified=${isClassified}`;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const page = await api<ApiLedgerEntryDto[]>(
      `${LEDGER_BASE}/transactions?limit=${pageSize}&offset=${pageIndex * pageSize}${filter}`,
      token,
    );
    for (const item of page) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        entries.push(item);
      }
    }
    if (page.length < pageSize) {
      break;
    }
  }

  return entries;
}

/** Fetches server-aggregated cashflow groups for `[startOn, endOnExclusive)` with optional wallet filters.
 * @param token Session token for the authenticated request.
 * @param startOn Inclusive start date (`YYYY-MM-DD`).
 * @param endOnExclusive Exclusive end date (`YYYY-MM-DD`).
 * @param sourceWalletId Optional source wallet filter.
 * @param purposeWalletId Optional purpose wallet filter.
 * @returns Server-aggregated income and expense groups.
 */
export function fetchLedgerReport(
  token: string,
  startOn: string,
  endOnExclusive: string,
  sourceWalletId?: string,
  purposeWalletId?: string,
): Promise<ApiSpendingGroupDto[]> {
  const params = new URLSearchParams({ startOn, endOnExclusive });
  if (sourceWalletId) {
    params.set('sourceWalletId', sourceWalletId);
  }
  if (purposeWalletId) {
    params.set('purposeWalletId', purposeWalletId);
  }
  return api<ApiSpendingGroupDto[]>(
    `${LEDGER_BASE}/report?${params.toString()}`,
    token,
  );
}

/** Deletes a fully manual internal transfer pair. @param token Authenticated session token. @param transferId Transfer pair identifier. @returns Promise settling when both legs are deleted. */
export function deleteManualTransfer(
  token: string,
  transferId: string,
): Promise<void> {
  return api<void>(
    `${LEDGER_BASE}/internal-transfers/${transferId}`,
    token,
    'DELETE',
  );
}

/** Dispatches Ledger-owned commands (wallets, manual entries, classifications, transfers, bank sync).
 * @param token Session token for the authenticated request.
 * @param state State used by this operation.
 * @param command Requested operation.
 * @returns Result of type `Promise<boolean>`.
 */
export async function sendLedgerCommand(
  token: string,
  state: LedgerState,
  command: FinanceCommand,
): Promise<boolean> {
  const requestId = command.operationId ?? crypto.randomUUID();
  /** Handles send for the current view.
   * @param path Route or API path.
   * @param body Request payload to serialize as JSON.
   * @param method HTTP method for the request.
   * @returns Promise that settles when the operation finishes.
   */
  const send = (path: string, body: unknown, method = 'POST') =>
    api(path, token, method, body);

  switch (command.type) {
    case 'archiveWallet':
    case 'restoreWallet': {
      if (
        !state.sources.some(
          /** Checks whether this entry meets the condition. @param source Source wallet. @returns Whether the entry matches. */ (
            source,
          ) => source.id === command.walletId,
        )
      )
        return false;
      const restore = command.type === 'restoreWallet';
      await send(
        `${LEDGER_BASE}/source-wallets/${command.walletId}/${restore ? 'restore' : 'archive'}`,
        restore ? { name: command.name } : undefined,
      );
      return true;
    }
    case 'unlinkSource':
      await send(`${LEDGER_BASE}/source-wallets/${command.walletId}/unlink`, {
        accountId: command.accountId,
        balanceVnd: command.balance,
      });
      return true;
    case 'createSource':
      await send(`${LEDGER_BASE}/source-wallets`, {
        name: command.name,
        openingBalanceVnd: command.openingBalance,
        sourceType: command.sourceType,
        color: command.color,
        icon: command.icon,
      });
      return true;
    case 'updateSource':
      await send(
        `${LEDGER_BASE}/source-wallets/${command.sourceId}`,
        {
          name: command.name,
          sourceType: command.sourceType,
          ...(command.confirmedBalanceVnd !== undefined
            ? { confirmedBalanceVnd: command.confirmedBalanceVnd }
            : {}),
        },
        'PUT',
      );
      return true;
    case 'createPurpose':
      if (command.kind !== 'expense') {
        throw new Error('Ví mục đích dùng cho khoản chi.');
      }
      await send(`${LEDGER_BASE}/purpose-wallets`, {
        name: command.name,
        color: command.color,
        icon: command.icon,
      });
      return true;
    case 'updatePurpose':
      await send(
        `${LEDGER_BASE}/purpose-wallets/${command.purposeId}`,
        { name: command.name, isActive: command.active },
        'PUT',
      );
      return true;
    case 'deleteArchivedWallet':
      await send(
        `${LEDGER_BASE}/source-wallets/${command.walletId}`,
        undefined,
        'DELETE',
      );
      return true;
    case 'deleteUnusedPurpose':
      await send(
        `${LEDGER_BASE}/purpose-wallets/${command.purposeId}`,
        undefined,
        'DELETE',
      );
      return true;
    case 'batchClassifyTransactions':
      await send(`${LEDGER_BASE}/transactions/classify-batch`, {
        items: command.items.map(
          /** Maps UI batch item to API DTO. @param item Batch classification item. @returns API payload item. */ (
            item,
          ) => ({
            entryId: item.transactionId,
            purposeWalletId: item.purposeId || null,
            skip: Boolean(item.skip),
          }),
        ),
      });
      return true;
    case 'upsertClassificationRule':
      await send(`${LEDGER_BASE}/classification-rules`, {
        pattern: command.pattern,
        isExpense: true,
        purposeWalletId: command.purposeId,
      });
      return true;
    case 'deleteClassificationRule':
      await send(
        `${LEDGER_BASE}/classification-rules/${command.ruleId}`,
        undefined,
        'DELETE',
      );
      return true;
    case 'customizeWallet': {
      const group = state.sources.some(
        /** Checks whether this entry meets the condition. @param item Current item in the collection. @returns Whether the entry matches. */ (
          item,
        ) => item.id === command.walletId,
      )
        ? 'source-wallets'
        : 'purpose-wallets';
      await send(
        `${LEDGER_BASE}/${group}/${command.walletId}`,
        { color: command.color, icon: command.icon },
        'PUT',
      );
      return true;
    }
    case 'recordExpense':
    case 'recordIncome':
      if (command.goalId) {
        return false;
      }
      await send(
        `${LEDGER_BASE}/transactions`,
        buildTransactionPayload(command),
      );
      return true;
    case 'deleteTransaction': {
      const item = state.transactions.find(
        /** Matches the record being looked up.
         * @param entry Ledger entry.
         * @returns Whether the record matches.
         */
        (entry) => entry.id === command.transactionId,
      );
      if (item?.goalId || item?.internal) {
        return false;
      }
      await send(
        `${LEDGER_BASE}/transactions/${command.transactionId}`,
        undefined,
        'DELETE',
      );
      return true;
    }
    case 'updateTransaction': {
      const item = state.transactions.find(
        /** Matches the record being looked up.
         * @param entry Ledger entry.
         * @returns Whether the record matches.
         */
        (entry) => entry.id === command.transactionId,
      );
      if (
        !item ||
        item.goalId ||
        item.internal ||
        (command.transactionType && item.type !== command.transactionType) ||
        Boolean(command.goalId)
      ) {
        return false;
      }
      const nextPurposeId =
        command.purposeId !== undefined ? command.purposeId : item.purposeId;
      await send(
        `${LEDGER_BASE}/transactions/${item.id}`,
        {
          amountVnd: command.amount ?? item.amount,
          sourceWalletId: command.sourceId ?? item.sourceId,
          purposeWalletId: nextPurposeId || null,
          occurredAt: `${command.date ?? item.occurredAt.slice(0, 10)}T${command.time ?? item.occurredAt.slice(11, 16)}:00+07:00`,
          note: command.note ?? item.note,
        },
        'PUT',
      );
      return true;
    }
    case 'transferSources':
      await send(`${LEDGER_BASE}/internal-transfers/manual`, {
        requestId,
        fromWalletId: command.fromSourceId,
        toWalletId: command.toSourceId,
        amountVnd: command.amount,
        occurredAt: resolveOccurredAt(command.date, command.time),
        note: command.note,
      });
      return true;
    case 'deleteTransferSources':
      await deleteManualTransfer(token, command.transferId);
      return true;
    case 'linkSource': {
      const source = state.sources.find(
        /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
          item,
        ) => item.id === command.id,
      );
      const base = command.provider === 'sepay' ? SEPAY_BASE : XEPAY_BASE;
      await send(`${base}/links`, {
        accountId: command.linkedAccountId,
        name: command.name,
        existingWalletId: source?.id,
        expectedManualBalanceVnd: source
          ? getLedgerSourceBalance(state, source.id)
          : undefined,
        expectedProviderBalanceVnd:
          command.provider === 'sepay' || command.initialBalance !== undefined
            ? undefined
            : command.balance,
        initialBalanceVnd: command.initialBalance,
      });
      return true;
    }
    case 'receiveSyncBatch': {
      const source = state.sources.find(
        /** Matches the record being looked up. @param item Current item in the collection. @returns Whether the record matches. */ (
          item,
        ) => item.id === command.sourceId,
      );
      const isSePay = source?.provider === 'sepay';
      const base = isSePay ? SEPAY_BASE : XEPAY_BASE;
      const syncQuery =
        isSePay && command.confirmedBalanceVnd !== undefined
          ? `?confirmedBalanceVnd=${encodeURIComponent(String(command.confirmedBalanceVnd))}`
          : '';
      await send(
        `${base}/links/${command.sourceId}/sync${syncQuery}`,
        undefined,
      );
      return true;
    }
    case 'classifyTransaction':
      if (command.goalId) {
        return false;
      }
      await send(
        `${LEDGER_BASE}/transactions/${command.transactionId}/classification`,
        {
          purposeWalletId: command.purposeId || null,
          skip: Boolean(command.skip),
          ...(command.rememberPattern?.trim()
            ? { rememberPattern: command.rememberPattern.trim() }
            : {}),
        },
        'PUT',
      );
      return true;
    case 'pairLinkedManual':
      await send(`${LEDGER_BASE}/internal-transfers/manual-counterpart`, {
        linkedEntryId: command.transactionId,
        manualWalletId: command.manualSourceId,
      });
      return true;
    case 'pairLinkedTransactions': {
      const entry = state.transactions.find(
        /** Matches the record being looked up.
         * @param item Current item in the collection.
         * @returns Whether the record matches.
         */
        (item) => item.id === command.transactionId,
      );
      await send(`${LEDGER_BASE}/internal-transfers/pair`, {
        outgoingId:
          entry?.type === 'expense'
            ? command.transactionId
            : command.counterpartId,
        incomingId:
          entry?.type === 'expense'
            ? command.counterpartId
            : command.transactionId,
      });
      return true;
    }
    default:
      return false;
  }
}
