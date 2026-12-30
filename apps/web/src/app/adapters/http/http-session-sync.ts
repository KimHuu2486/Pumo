/** Purpose: Build API workspace envelopes, detect server head changes and synchronize cross-tab sessions. */
import { businessTimestamp } from '../../data/api-client';
import type { AccountResult } from '../../domain/phase2-accounts';
import { getLedgerSourceBalance } from '../../domain/phase2-selectors';
import type {
  LedgerState,
  LocalAccount,
  Phase2State,
} from '../../models/index';
import type { WorkspaceSnapshot } from '../../ports/workspace-gateway';
import { markerExpiry } from '../../platform/browser-session';
import {
  API_SESSION_KEY,
  readSharedSessionToken,
  syncTabSessionToken,
} from '../../platform/session-storage';
import type { fetchModerationDirectory } from './identity-api';
import type { ApiLedgerEntryDto, ApiSourceWalletDto } from './ledger-api';

export const POST_WRITE_REFRESH_MESSAGE =
  'Thao tác đã được máy chủ ghi nhận, nhưng chưa tải lại được dữ liệu mới. Bấm "Tải lại dữ liệu" để đồng bộ.';

/** Extracts the ISO expiration timestamp from a JWT access token when available.
 * @param token Raw bearer JWT string.
 * @returns ISO expiration string or undefined if not decodable.
 */
export function readJwtExpiresAt(token: string): string | undefined {
  if (token.startsWith('cookie:')) return markerExpiry(token);
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return undefined;
  }
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const mod = padded.length % 4;
    const normalized = mod ? padded + '='.repeat(4 - mod) : padded;
    const decoded = atob(normalized);
    const claims = JSON.parse(decoded) as { exp?: unknown };
    if (typeof claims.exp === 'number' && Number.isFinite(claims.exp)) {
      return new Date(claims.exp * 1000).toISOString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Builds phase2 envelope.
 * @param account Account returned by Identity.
 * @param ledger Current ledger snapshot.
 * @param directory Moderator directory and action history.
 * @param token Active session token.
 * @param expiresAt Optional ISO session expiration timestamp.
 * @returns Result of the operation.
 */
export function buildPhase2Envelope(
  account: LocalAccount | null,
  ledger: LedgerState | null,
  directory: Awaited<ReturnType<typeof fetchModerationDirectory>>,
  token = '',
  expiresAt?: string,
): Phase2State {
  const resolvedExpiresAt =
    expiresAt ?? (token ? readJwtExpiresAt(token) : undefined);
  const sessions =
    account && token && resolvedExpiresAt
      ? [
          {
            id: account.id,
            token,
            accountId: account.id,
            generation: 0,
            createdAt: new Date().toISOString(),
            expiresAt: resolvedExpiresAt,
          },
        ]
      : [];

  const identities: AccountResult['identities'] = {
    accounts:
      account?.role === 'mod'
        ? [account, ...directory.accounts]
        : account
          ? [account]
          : [],
    sessions,
    challenges: [],
    activity: directory.activity,
    modActions: directory.actions,
    alerts: directory.alerts,
  };

  return {
    version: 2,
    revision: 0,
    identities,
    ledgers: account && ledger ? { [account.id]: ledger } : {},
  };
}

/** Builds a clean unauthenticated WorkspaceSnapshot.
 * @returns Signed-out WorkspaceSnapshot.
 */
export function emptySignedOutSnapshot(): WorkspaceSnapshot {
  return {
    state: buildPhase2Envelope(null, null, {
      accounts: [],
      actions: [],
      activity: [],
      alerts: [],
    }),
    account: null,
    ledger: null,
    token: '',
    migrationRaw: null,
  };
}

/** Checks whether source wallets or recent ledger entries diverged from the in-memory LedgerState.
 * @param current Current client-side LedgerState.
 * @param sources Latest source wallet DTOs from API.
 * @param recentEntries Newest ledger entry DTOs from API.
 * @param headLimit Requested head page size.
 * @returns True when wallets or transactions changed on the server.
 */
export function hasFinancialHeadChanged(
  current: LedgerState,
  sources: ApiSourceWalletDto[],
  recentEntries: ApiLedgerEntryDto[],
  headLimit: number,
): boolean {
  if (sources.length !== current.sources.length) {
    return true;
  }
  for (const dto of sources) {
    const existing = current.sources.find(
      /** Matches a source wallet by ID. @param item In-memory wallet. @returns Whether IDs match. */ (
        item,
      ) => item.id === dto.id,
    );
    if (!existing) {
      return true;
    }
    const expectedStatus = dto.deletedAt
      ? 'deleted'
      : dto.archivedAt
        ? 'archived'
        : 'active';
    const expectedBalance = dto.provider
      ? (dto.confirmedBalanceVnd ?? dto.balanceVnd)
      : dto.balanceVnd;
    if (
      existing.status !== expectedStatus ||
      Boolean(existing.awaitingReconciliation) !== dto.awaitingReconciliation ||
      existing.name !== dto.name ||
      existing.color !== dto.color ||
      existing.icon !== dto.icon ||
      existing.sourceType !== dto.sourceType ||
      existing.excludeBalanceUntil !== (dto.excludeBalanceUntil ?? undefined) ||
      (existing.provider ?? null) !== dto.provider ||
      getLedgerSourceBalance(current, existing.id) !== expectedBalance
    ) {
      return true;
    }
  }

  if (
    recentEntries.length < headLimit &&
    current.transactions.length !== recentEntries.length
  ) {
    return true;
  }
  if (recentEntries.length > current.transactions.length) {
    return true;
  }
  for (let index = 0; index < recentEntries.length; index++) {
    const dto = recentEntries[index]!;
    const local = current.transactions[index];
    if (!local) {
      return true;
    }
    if (
      dto.id !== local.id ||
      dto.amountVnd !== local.amount ||
      dto.sourceWalletId !== local.sourceId ||
      (dto.isExpense ? 'expense' : 'income') !== local.type ||
      businessTimestamp(Date.parse(dto.occurredAt)) !== local.occurredAt ||
      dto.isClassified !== (local.classification === 'confirmed') ||
      (dto.purposeWalletId ?? '') !== local.purposeId ||
      (dto.goalId ?? undefined) !== local.goalId ||
      (dto.transferId ?? undefined) !== local.transferId ||
      (dto.note ?? '') !== local.note
    ) {
      return true;
    }
  }

  return false;
}

/** Checks whether the server notification list differs from the in-memory notification list.
 * @param current Existing notifications in memory.
 * @param incoming Fresh notifications fetched from API.
 * @returns True when notifications changed.
 */
export function haveNotificationsChanged(
  current: LedgerState['notifications'],
  incoming: LedgerState['notifications'],
): boolean {
  if (current.length !== incoming.length) {
    return true;
  }
  for (let index = 0; index < incoming.length; index++) {
    const next = incoming[index]!;
    const prev = current[index];
    if (
      !prev ||
      prev.id !== next.id ||
      prev.read !== next.read ||
      prev.conditionActive !== next.conditionActive ||
      prev.title !== next.title ||
      prev.message !== next.message
    ) {
      return true;
    }
  }
  return false;
}

/** Subscribes to cross-tab session storage updates and notifies listeners when another tab changes the token.
 * @param getCurrentToken Reads the currently active token for this tab.
 * @param setCurrentToken Updates the currently active token for this tab.
 * @param hydrateSession Fetches profile and workspace projections for a token.
 * @param onExternalChange Callback invoked with the synchronized workspace snapshot.
 * @param onError Callback invoked if hydrating a cross-tab token fails.
 * @returns Unsubscribe function removing the storage listener.
 */
export function subscribeCrossTabSession(
  getCurrentToken: () => string,
  setCurrentToken: (token: string) => void,
  hydrateSession: (token: string) => Promise<WorkspaceSnapshot>,
  onExternalChange: (
    state: Phase2State | null,
    sessionSnapshot?: WorkspaceSnapshot,
  ) => void,
  onError: (message: string) => void,
): () => void {
  let externalSyncEpoch = 0;
  let pendingExternalToken: string | null = null;

  const target: Pick<
    Window,
    'addEventListener' | 'removeEventListener'
  > | null =
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
      ? window
      : typeof globalThis.addEventListener === 'function'
        ? (globalThis as unknown as Pick<
            Window,
            'addEventListener' | 'removeEventListener'
          >)
        : null;

  if (!target) {
    return /** Returns a no-op unsubscribe handler when DOM events are unavailable. @returns No value. */ () =>
      undefined;
  }

  /** Synchronizes active session state when another browser tab updates or clears `pumo.api.token`.
   * @param event Cross-tab Web Storage mutation event.
   * @returns No value.
   */
  function handleStorage(event: StorageEvent): void {
    if (event.key !== null && event.key !== API_SESSION_KEY) {
      return;
    }
    const explicitToken =
      event.key === API_SESSION_KEY ? (event.newValue ?? '') : undefined;

    void (
      /** Resolves and hydrates the cross-tab session token when it differs from this tab's active token. @returns Promise settling after callback delivery. */ async () => {
        const nextToken =
          explicitToken !== undefined
            ? explicitToken
            : await readSharedSessionToken();
        const effectiveToken = pendingExternalToken ?? getCurrentToken();
        if (nextToken === effectiveToken) {
          return;
        }
        const epoch = ++externalSyncEpoch;
        if (!nextToken) {
          pendingExternalToken = null;
          setCurrentToken('');
          syncTabSessionToken('');
          if (epoch === externalSyncEpoch) {
            onExternalChange(null, emptySignedOutSnapshot());
          }
          return;
        }
        pendingExternalToken = nextToken;
        syncTabSessionToken(nextToken);
        try {
          const hydrated = await hydrateSession(nextToken);
          if (epoch === externalSyncEpoch) {
            pendingExternalToken = null;
            setCurrentToken(hydrated.token);
            onExternalChange(null, hydrated);
          }
        } catch (failure) {
          if (epoch !== externalSyncEpoch) {
            return;
          }
          pendingExternalToken = null;
          const pendingSnapshot: WorkspaceSnapshot = {
            ...emptySignedOutSnapshot(),
            token: nextToken,
          };
          onExternalChange(null, pendingSnapshot);
          onError(
            failure instanceof Error && failure.message
              ? failure.message
              : 'Chưa đồng bộ được phiên đăng nhập từ tab khác.',
          );
        }
      }
    )();
  }

  target.addEventListener('storage', handleStorage);
  return /** Removes the cross-tab storage listener. @returns No value. */ () => {
    externalSyncEpoch += 1;
    pendingExternalToken = null;
    target.removeEventListener('storage', handleStorage);
  };
}
