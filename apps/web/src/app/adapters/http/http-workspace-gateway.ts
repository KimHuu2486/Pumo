/** Purpose: Implement IWorkspaceGateway against the authenticated Pumo .NET Modular Monolith REST API. */
import {
  api,
  ApiError,
  businessDate,
  businessTimestamp,
  PostLoginHydrateError,
  type PostWriteRecoveryAction,
  PostWriteRefreshError,
} from '../../data/api-client';
import type {
  AccountCommand,
  AccountResult,
} from '../../domain/phase2-accounts';
import type { FinanceCommand } from '../../domain/phase2-finance';
import { getLedgerSourceBalance } from '../../domain/phase2-selectors';
import type { RecurringCommand } from '../../domain/phase2-recurring';
import type {
  LedgerState,
  LocalAccount,
  Phase2State,
} from '../../models/index';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from '../../ports/workspace-gateway';
import {
  confirmOtpChallenge,
  fetchModerationActivity,
  fetchModerationDirectory,
  searchModerationAccounts,
  fetchProfile,
  loginWithEmail,
  loginWithGoogle,
  logoutSession,
  requestOtpChallenge,
  resolveModerationAlert,
  revokeActiveSession,
  revokeOtherActiveSessions,
  setModerationAccountLock,
  updatePassword,
  updateProfileName,
} from './identity-api';
import {
  type ApiLedgerEntryDto,
  type ApiSourceWalletDto,
  fetchRecentLedgerEntries,
  healSePayConnection,
  fetchSourceWallets,
  sendLedgerCommand,
} from './ledger-api';
import { fetchNotifications, markNotificationsRead } from './notifications-api';
import { sendPlanningCommand } from './planning-api';
import {
  generateRecurringOccurrences,
  sendRecurringCommand,
} from './recurring-api';
import { loadAssembledLedger } from './workspace-assembler';
import {
  API_SESSION_KEY,
  clearSessionTokenIfMatches,
  readSessionToken,
  readSharedSessionToken,
  syncTabSessionToken,
  writeSessionToken,
} from '../../platform/session-storage';

import {
  browserSessionEnabled,
  markerExpiry,
} from '../../platform/browser-session';

interface PendingOtpChallenge {
  email: string;
  password?: string;
}

const POST_WRITE_REFRESH_MESSAGE =
  'Thao tác đã được máy chủ ghi nhận, nhưng chưa tải lại được dữ liệu mới. Bấm "Tải lại dữ liệu" để đồng bộ.';

/** Extracts the ISO expiration timestamp from a JWT access token when available.
 * @param token Raw bearer JWT string.
 * @returns ISO expiration string or undefined if not decodable.
 */
function readJwtExpiresAt(token: string): string | undefined {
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
function buildPhase2Envelope(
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
function emptySignedOutSnapshot(): WorkspaceSnapshot {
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
function hasFinancialHeadChanged(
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
function haveNotificationsChanged(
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

/** Creates an HTTP-backed IWorkspaceGateway instance.
 * @returns Result of type `IWorkspaceGateway`.
 */
export function createHttpWorkspaceGateway(): IWorkspaceGateway {
  let pendingChallenge: PendingOtpChallenge | undefined;
  let currentToken = '';
  let externalSyncEpoch = 0;
  let pendingExternalToken: string | null = null;

  /** Hydrates session.
   * @param token Session token for the authenticated request.
   * @param expiresAt Optional explicit expiration timestamp from login.
   * @returns Result of type `Promise<WorkspaceSnapshot>`.
   */
  async function hydrateSession(
    token: string,
    expiresAt?: string,
  ): Promise<WorkspaceSnapshot> {
    if (!token) {
      currentToken = '';
      return emptySignedOutSnapshot();
    }

    try {
      const account = await fetchProfile(token);
      const ledger =
        account.role === 'user'
          ? await loadAssembledLedger(token, account)
          : null;
      const directory =
        account.role === 'mod'
          ? await fetchModerationDirectory(token)
          : { accounts: [], actions: [], activity: [], alerts: [] };

      currentToken = token;
      return {
        state: buildPhase2Envelope(
          account,
          ledger,
          directory,
          token,
          expiresAt,
        ),
        account,
        ledger,
        token,
        migrationRaw: null,
      };
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        await clearSessionTokenIfMatches(token);
        if (currentToken === token) {
          currentToken = '';
        }
        return emptySignedOutSnapshot();
      }
      throw failure;
    }
  }

  return {
    supportsNotificationsPolling: true,
    searchModerationAccounts,
    searchModerationActivity: fetchModerationActivity,

    /** Handles load for the current view.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async load(): Promise<WorkspaceSnapshot> {
      const token = await readSessionToken();
      if (!token || !browserSessionEnabled() || markerExpiry(token))
        return hydrateSession(token);
      try {
        const session = await api<{ accessToken: string }>(
          '/api/v1/identity/session-cookie',
          token,
          'POST',
        );
        if (!markerExpiry(session.accessToken))
          throw new Error('Không thể chuyển phiên đăng nhập.');
        if ((await readSharedSessionToken()) !== token)
          return hydrateSession(await readSharedSessionToken());
        await writeSessionToken(session.accessToken);
        return hydrateSession(session.accessToken);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        await clearSessionTokenIfMatches(token);
        return emptySignedOutSnapshot();
      }
    },

    /** Clears the persisted session token only if it matches the rejected token; reloads when another tab signed in with a newer token.
     * @param rejectedToken Optional token that received a 401 or expired in this tab.
     * @returns Signed-out workspace snapshot, or a rehydrated snapshot for a newer shared token.
     */
    async clearSession(rejectedToken?: string): Promise<WorkspaceSnapshot> {
      const staleToken = rejectedToken || currentToken;
      const sharedToken = await readSharedSessionToken();
      if (sharedToken && staleToken && sharedToken !== staleToken) {
        syncTabSessionToken(sharedToken);
        try {
          return await hydrateSession(sharedToken);
        } catch {
          return { ...emptySignedOutSnapshot(), token: sharedToken };
        }
      }
      await clearSessionTokenIfMatches(staleToken || undefined);
      currentToken = '';
      return emptySignedOutSnapshot();
    },

    /** Retries a failed post-write follow-up step before reloading workspace projections.
     * @param action Pending follow-up recovery action.
     * @param token Active session token, falling back to persisted storage.
     * @returns Freshly hydrated workspace snapshot.
     */
    async retryPendingRecovery(
      action: PostWriteRecoveryAction,
      token: string,
    ): Promise<WorkspaceSnapshot> {
      const activeToken = token || (await readSessionToken());
      if (!activeToken) {
        return emptySignedOutSnapshot();
      }
      if (action === 'generate-occurrences') {
        try {
          await generateRecurringOccurrences(activeToken);
        } catch (failure) {
          if (failure instanceof ApiError && failure.status === 401) {
            await clearSessionTokenIfMatches(activeToken);
            throw failure;
          }
          throw new PostWriteRefreshError(
            'Lịch định kỳ đã được lưu, nhưng thử sinh lại kỳ phát sinh vẫn chưa thành công. Bấm "Sinh lại kỳ và tải lại dữ liệu" để thử lại.',
            failure,
            'generate-occurrences',
          );
        }
      }
      try {
        return await hydrateSession(activeToken);
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(activeToken);
          throw failure;
        }
        throw new PostWriteRefreshError(
          'Đã sinh kỳ phát sinh mới, nhưng chưa tải lại được dữ liệu. Bấm "Tải lại dữ liệu" để đồng bộ.',
          failure,
        );
      }
    },

    /** Polls notifications.
     * @param token Session token for the authenticated request.
     * @returns Result of the operation.
     */
    pollNotifications(token: string): Promise<LedgerState['notifications']> {
      return fetchNotifications(token);
    },

    /** Polls the ledger head unless a full refresh is requested or a new business day has begun.
     * @param token Session token for the authenticated request.
     * @param current Current workspace snapshot in memory.
     * @param forceReload Skip the lightweight checks and reload the full ledger.
     * @returns Updated LedgerState when server state changed, or null when unchanged.
     */
    async pollLiveLedger(
      token: string,
      current: WorkspaceSnapshot,
      forceReload = false,
    ): Promise<LedgerState | null> {
      if (
        !current.account ||
        current.account.role !== 'user' ||
        !current.ledger
      ) {
        return null;
      }
      if (forceReload || current.ledger.demoNow.slice(0, 10) < businessDate()) {
        return loadAssembledLedger(token, current.account);
      }
      const headLimit = 10;
      const [sources, recentEntries, notifications] = await Promise.all([
        fetchSourceWallets(token),
        fetchRecentLedgerEntries(token, headLimit),
        fetchNotifications(token),
      ]);
      if (
        hasFinancialHeadChanged(
          current.ledger,
          sources,
          recentEntries,
          headLimit,
        )
      ) {
        return loadAssembledLedger(token, current.account);
      }
      if (
        haveNotificationsChanged(current.ledger.notifications, notifications)
      ) {
        return { ...current.ledger, notifications };
      }
      return null;
    },

    /** Ensures SePay webhook registration and initial backfill are healthy when active SePay wallets exist.
     * @param token Session token for the authenticated request.
     * @returns Promise settling after the heal request completes.
     */
    async ensureBankWebhookHealth(token: string): Promise<void> {
      // BUG-08 (#118): /status is read-only; /heal re-registers the webhook and backfills movements.
      await healSePayConnection(token);
    },

    /** Dispatches account.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of the operation.
     */
    async dispatchAccount(
      command: AccountCommand,
      current: WorkspaceSnapshot,
    ): Promise<{ result: AccountResult; snapshot: WorkspaceSnapshot }> {
      const currentIdentities =
        current.state?.identities ??
        buildPhase2Envelope(null, null, {
          accounts: [],
          actions: [],
          activity: [],
          alerts: [],
        }).identities;

      try {
        switch (command.type) {
          case 'account.google':
          case 'account.login': {
            if (command.type === 'account.google' && !command.credential) {
              throw new Error('Thiếu thông tin xác thực Google.');
            }
            const login =
              command.type === 'account.google'
                ? await loginWithGoogle(command.credential!)
                : await loginWithEmail(
                    command.email,
                    command.password,
                    command.portal === 'mod',
                  );
            if (browserSessionEnabled() && !markerExpiry(login.accessToken)) {
              throw new Error('Máy chủ chưa hỗ trợ phiên đăng nhập bảo mật.');
            }
            await writeSessionToken(login.accessToken);
            currentToken = login.accessToken;
            let snapshot: WorkspaceSnapshot;
            try {
              snapshot = await hydrateSession(
                login.accessToken,
                login.expiresAt,
              );
            } catch (failure) {
              const detail =
                failure instanceof Error && failure.message
                  ? failure.message
                  : 'Máy chủ chưa trả về đủ dữ liệu làm việc.';
              throw new PostLoginHydrateError(
                login.accessToken,
                `Đăng nhập thành công nhưng chưa tải được dữ liệu: ${detail}`,
                failure,
              );
            }
            const account = snapshot.account;
            if (!account) {
              return {
                snapshot,
                result: {
                  identities: snapshot.state!.identities,
                  error:
                    'Phiên đăng nhập không hợp lệ hoặc đã bị thu hồi ngay sau khi đăng nhập.',
                },
              };
            }
            return {
              snapshot,
              result: {
                identities: snapshot.state!.identities,
                account,
                session: {
                  id: account.id,
                  token: login.accessToken,
                  accountId: account.id,
                  generation: 0,
                  createdAt: new Date().toISOString(),
                  expiresAt: login.expiresAt,
                },
              },
            };
          }
          case 'account.register':
          case 'account.requestRecovery':
          case 'account.resendOtp': {
            const target =
              command.type === 'account.resendOtp' ? pendingChallenge : command;
            if (!target) {
              throw new Error('Yêu cầu mã xác thực mới.');
            }
            const password = 'password' in target ? target.password : undefined;
            await requestOtpChallenge(target.email, password);
            pendingChallenge = { email: target.email, password };
            return {
              snapshot: current,
              result: {
                identities: currentIdentities,
                challengeId: target.email,
                message: password
                  ? 'Kiểm tra email để tiếp tục. Nếu email này đã có tài khoản, bạn sẽ nhận được hướng dẫn đăng nhập thay cho mã.'
                  : 'Nếu tài khoản tồn tại, bạn sẽ nhận được mã đặt lại mật khẩu qua email.',
              },
            };
          }
          case 'account.verifyRegistration':
          case 'account.resetPassword': {
            await confirmOtpChallenge(
              command.challengeId,
              command.code,
              'password' in command ? command.password : undefined,
            );
            pendingChallenge = undefined;
            if (command.type === 'account.resetPassword' && current.token) {
              // The API revokes every session of the account on reset, so keep no signed-in state.
              await clearSessionTokenIfMatches(current.token);
              if (currentToken === current.token) {
                currentToken = '';
              }
              const cleared = emptySignedOutSnapshot();
              return {
                snapshot: cleared,
                result: {
                  identities: cleared.state!.identities,
                  message: 'Đã đặt mật khẩu. Vui lòng đăng nhập lại.',
                },
              };
            }
            return {
              snapshot: current,
              result: {
                identities: currentIdentities,
                message: 'Đã xác nhận. Bạn có thể đăng nhập.',
              },
            };
          }
          case 'account.cancelOtp':
            pendingChallenge = undefined;
            return {
              snapshot: current,
              result: { identities: currentIdentities },
            };
          case 'account.logout': {
            try {
              if (current.token) {
                await logoutSession(current.token, command.scope === 'all');
              }
            } catch (failure) {
              if (!(failure instanceof ApiError && failure.status === 401)) {
                throw failure;
              }
            }
            await writeSessionToken('');
            currentToken = '';
            const cleared = emptySignedOutSnapshot();
            return {
              snapshot: cleared,
              result: { identities: cleared.state!.identities },
            };
          }
          case 'account.revokeSession': {
            if (command.scope === 'others') {
              await revokeOtherActiveSessions(current.token);
              return {
                snapshot: current,
                result: {
                  identities: currentIdentities,
                  message: 'Đã đăng xuất khỏi tất cả các thiết bị khác.',
                },
              };
            }
            if (!command.sessionId) {
              return {
                snapshot: current,
                result: {
                  identities: currentIdentities,
                  error: 'Không tìm thấy phiên đăng nhập cần thu hồi.',
                },
              };
            }
            await revokeActiveSession(current.token, command.sessionId);
            return {
              snapshot: current,
              result: {
                identities: currentIdentities,
                message: 'Đã đăng xuất thiết bị đã chọn.',
              },
            };
          }
          case 'account.changePassword': {
            await updatePassword(
              current.token,
              command.currentPassword,
              command.password,
            );
            await writeSessionToken('');
            currentToken = '';
            const cleared = emptySignedOutSnapshot();
            return {
              snapshot: cleared,
              result: {
                identities: cleared.state!.identities,
                message: 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.',
              },
            };
          }
          case 'account.updateProfile': {
            const updated = await updateProfileName(
              current.token,
              command.name,
            );
            const nextLedger = current.ledger
              ? {
                  ...current.ledger,
                  profile: {
                    ...current.ledger.profile,
                    name: updated.name,
                    email: updated.email,
                  },
                }
              : null;
            const nextState = buildPhase2Envelope(
              updated,
              nextLedger,
              {
                accounts: [],
                actions: [],
                activity: [],
                alerts: [],
              },
              current.token,
            );
            return {
              snapshot: {
                ...current,
                account: updated,
                ledger: nextLedger,
                state: nextState,
              },
              result: {
                identities: nextState.identities,
                account: updated,
                message: 'Đã cập nhật họ tên.',
              },
            };
          }
          case 'account.setStatus': {
            await setModerationAccountLock(
              current.token,
              command.targetId,
              command.status === 'locked',
              command.reason,
            );
            try {
              const refreshed = await hydrateSession(current.token);
              return {
                snapshot: refreshed,
                result: { identities: refreshed.state!.identities },
              };
            } catch (failure) {
              if (failure instanceof ApiError && failure.status === 401) {
                await clearSessionTokenIfMatches(current.token);
                throw failure;
              }
              throw new PostWriteRefreshError(
                'Thao tác kiểm duyệt đã được máy chủ ghi nhận, nhưng chưa tải lại được danh sách mới. Bấm "Tải lại dữ liệu" để đồng bộ.',
                failure,
              );
            }
          }
          case 'account.resolveAlert': {
            await resolveModerationAlert(
              current.token,
              command.alertId,
              command.decision,
              command.reason,
            );
            try {
              const refreshed = await hydrateSession(current.token);
              return {
                snapshot: refreshed,
                result: {
                  identities: refreshed.state?.identities ?? currentIdentities,
                  message:
                    command.decision === 'lock'
                      ? 'Đã khóa tài khoản từ cảnh báo.'
                      : 'Đã bỏ qua cảnh báo.',
                },
              };
            } catch (failure) {
              if (failure instanceof ApiError && failure.status === 401) {
                await clearSessionTokenIfMatches(current.token);
                throw failure;
              }
              throw new PostWriteRefreshError(
                'Thao tác xử lý cảnh báo đã được máy chủ ghi nhận, nhưng chưa tải lại được danh sách mới. Bấm "Tải lại dữ liệu" để đồng bộ.',
                failure,
              );
            }
          }
        }
      } catch (failure) {
        if (
          failure instanceof PostLoginHydrateError ||
          failure instanceof PostWriteRefreshError
        ) {
          throw failure;
        }
        if (
          failure instanceof ApiError &&
          failure.status === 401 &&
          command.type !== 'account.login' &&
          command.type !== 'account.google'
        ) {
          const sharedToken = await readSharedSessionToken();
          if (sharedToken && current.token && sharedToken !== current.token) {
            syncTabSessionToken(sharedToken);
            try {
              const reloaded = await hydrateSession(sharedToken);
              return {
                snapshot: reloaded,
                result: {
                  identities: reloaded.state!.identities,
                  error:
                    'Tài khoản đã thay đổi ở tab khác. Dữ liệu đã được đồng bộ lại.',
                },
              };
            } catch {
              // Fall through to signed-out snapshot without removing sharedToken.
            }
          } else {
            await clearSessionTokenIfMatches(current.token || undefined);
            if (!current.token || currentToken === current.token) {
              currentToken = '';
            }
          }
          const cleared = emptySignedOutSnapshot();
          return {
            snapshot: cleared,
            result: {
              identities: cleared.state!.identities,
              error:
                'Phiên đăng nhập đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.',
            },
          };
        }
        return {
          snapshot: current,
          result: {
            identities: currentIdentities,
            error:
              failure instanceof Error
                ? failure.message
                : 'Chưa xử lý được yêu cầu.',
          },
        };
      }
    },

    /** Dispatches finance.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async dispatchFinance(
      command: FinanceCommand,
      current: WorkspaceSnapshot,
    ): Promise<WorkspaceSnapshot> {
      if (!current.account || !current.ledger || !current.token) {
        throw new Error('Vui lòng đăng nhập.');
      }

      try {
        const handledByLedger = await sendLedgerCommand(
          current.token,
          current.ledger,
          command,
        );
        if (!handledByLedger) {
          const handledByPlanning = await sendPlanningCommand(
            current.token,
            current.ledger,
            command,
          );
          if (!handledByPlanning) {
            throw new Error(
              'Thao tác này chưa được hỗ trợ khi kết nối máy chủ.',
            );
          }
        }
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
        }
        throw failure;
      }

      try {
        const nextLedger = await loadAssembledLedger(
          current.token,
          current.account,
        );
        return {
          ...current,
          ledger: nextLedger,
          state: buildPhase2Envelope(
            current.account,
            nextLedger,
            {
              accounts: [],
              actions: [],
              activity: [],
              alerts: [],
            },
            current.token,
          ),
        };
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
          throw failure;
        }
        throw new PostWriteRefreshError(POST_WRITE_REFRESH_MESSAGE, failure);
      }
    },

    /** Dispatches recurring.
     * @param command Requested operation.
     * @param current Workspace snapshot before the operation.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async dispatchRecurring(
      command: RecurringCommand,
      current: WorkspaceSnapshot,
    ): Promise<WorkspaceSnapshot> {
      if (!current.account || !current.ledger || !current.token) {
        throw new Error('Vui lòng đăng nhập.');
      }

      const isNotificationReadOnly =
        command.type === 'markNotificationRead' ||
        command.type === 'markAllNotificationsRead';

      try {
        if (isNotificationReadOnly) {
          await markNotificationsRead(
            current.token,
            command.type === 'markNotificationRead'
              ? command.notificationId
              : null,
          );
        } else {
          const handled = await sendRecurringCommand(
            current.token,
            current.ledger,
            command,
          );
          if (!handled) {
            throw new Error(
              'Thao tác này chưa được hỗ trợ khi kết nối máy chủ.',
            );
          }
        }
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
        }
        throw failure;
      }

      try {
        const nextLedger = isNotificationReadOnly
          ? {
              ...current.ledger,
              notifications: await fetchNotifications(current.token),
            }
          : await loadAssembledLedger(current.token, current.account);
        return {
          ...current,
          ledger: nextLedger,
          state: buildPhase2Envelope(
            current.account,
            nextLedger,
            {
              accounts: [],
              actions: [],
              activity: [],
              alerts: [],
            },
            current.token,
          ),
        };
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          await clearSessionTokenIfMatches(current.token);
          throw failure;
        }
        throw new PostWriteRefreshError(POST_WRITE_REFRESH_MESSAGE, failure);
      }
    },

    /** Subscribes to cross-tab `pumo.api.token` storage mutations so sign-out or account switches synchronize immediately across all roles.
     * @param onExternalChange Callback receiving null state and the synchronized session snapshot.
     * @param onError Callback receiving cross-tab hydration errors.
     * @returns Unsubscribe function removing the storage listener.
     */
    subscribeExternalChanges(
      onExternalChange: (
        state: Phase2State | null,
        sessionSnapshot?: WorkspaceSnapshot,
      ) => void,
      onError: (message: string) => void,
    ): () => void {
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
            const effectiveToken = pendingExternalToken ?? currentToken;
            if (nextToken === effectiveToken) {
              return;
            }
            const epoch = ++externalSyncEpoch;
            if (!nextToken) {
              pendingExternalToken = null;
              currentToken = '';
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
                currentToken = hydrated.token;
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
    },
  };
}
