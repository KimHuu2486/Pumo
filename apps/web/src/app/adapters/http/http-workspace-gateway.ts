/** Purpose: Implement IWorkspaceGateway against the authenticated Pumo .NET Modular Monolith REST API. */
import { ApiError } from '../../data/api-client';
import type {
  AccountCommand,
  AccountResult,
} from '../../domain/phase2-accounts';
import type { FinanceCommand } from '../../domain/phase2-finance';
import type { RecurringCommand } from '../../domain/phase2-recurring';
import type {
  LedgerState,
  LocalAccount,
  ModAction,
  Phase2State,
} from '../../models/index';
import type {
  IWorkspaceGateway,
  WorkspaceSnapshot,
} from '../../ports/workspace-gateway';
import {
  confirmOtpChallenge,
  fetchModerationDirectory,
  fetchProfile,
  loginWithEmail,
  loginWithGoogle,
  logoutSession,
  requestOtpChallenge,
  setModerationAccountLock,
  updatePassword,
  updateProfileName,
} from './identity-api';
import { sendLedgerCommand } from './ledger-api';
import { fetchNotifications, markNotificationsRead } from './notifications-api';
import { sendPlanningCommand } from './planning-api';
import { sendRecurringCommand } from './recurring-api';
import { loadAssembledLedger } from './workspace-assembler';
import {
  readSessionToken,
  writeSessionToken,
} from '../../platform/session-storage';

interface PendingOtpChallenge {
  email: string;
  password?: string;
}

/** Builds phase2 envelope.
 * @param account Account returned by Identity.
 * @param ledger Current ledger snapshot.
 * @param directory Moderator directory and action history.
 * @returns Result of the operation.
 */
function buildPhase2Envelope(
  account: LocalAccount | null,
  ledger: LedgerState | null,
  directory: { accounts: LocalAccount[]; actions: ModAction[] },
): Phase2State {
  const identities: AccountResult['identities'] = {
    accounts:
      account?.role === 'mod'
        ? [account, ...directory.accounts]
        : account
          ? [account]
          : [],
    sessions: [],
    challenges: [],
    activity: [],
    modActions: directory.actions,
    alerts: [],
  };

  return {
    version: 2,
    revision: 0,
    identities,
    ledgers: account && ledger ? { [account.id]: ledger } : {},
  };
}

/** Creates an HTTP-backed IWorkspaceGateway instance.
 * @returns Result of type `IWorkspaceGateway`.
 */
export function createHttpWorkspaceGateway(): IWorkspaceGateway {
  let pendingChallenge: PendingOtpChallenge | undefined;

  /** Hydrates session.
   * @param token Session token for the authenticated request.
   * @returns Result of type `Promise<WorkspaceSnapshot>`.
   */
  async function hydrateSession(token: string): Promise<WorkspaceSnapshot> {
    if (!token) {
      return {
        state: buildPhase2Envelope(null, null, { accounts: [], actions: [] }),
        account: null,
        ledger: null,
        token: '',
        migrationRaw: null,
      };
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
          : { accounts: [], actions: [] };

      return {
        state: buildPhase2Envelope(account, ledger, directory),
        account,
        ledger,
        token,
        migrationRaw: null,
      };
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        await writeSessionToken('');
        return {
          state: buildPhase2Envelope(null, null, { accounts: [], actions: [] }),
          account: null,
          ledger: null,
          token: '',
          migrationRaw: null,
        };
      }
      throw failure;
    }
  }

  return {
    supportsNotificationsPolling: true,

    /** Handles load for the current view.
     * @returns Result of type `Promise<WorkspaceSnapshot>`.
     */
    async load(): Promise<WorkspaceSnapshot> {
      return hydrateSession(await readSessionToken());
    },

    /** Polls notifications.
     * @param token Session token for the authenticated request.
     * @returns Result of the operation.
     */
    pollNotifications(token: string): Promise<LedgerState['notifications']> {
      return fetchNotifications(token);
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
        buildPhase2Envelope(null, null, { accounts: [], actions: [] })
          .identities;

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
            await writeSessionToken(login.accessToken);
            const snapshot = await hydrateSession(login.accessToken);
            const account = snapshot.account;
            if (!account) {
              throw new Error(
                'Phiên đăng nhập không hợp lệ hoặc tài khoản đã bị khóa.',
              );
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
                  ? 'Kiểm tra email để lấy mã xác minh đăng ký.'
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
            await logoutSession(current.token, command.scope === 'all');
            await writeSessionToken('');
            const cleared = await hydrateSession('');
            return {
              snapshot: cleared,
              result: { identities: cleared.state!.identities },
            };
          }
          case 'account.changePassword': {
            await updatePassword(
              current.token,
              command.currentPassword,
              command.password,
            );
            await writeSessionToken('');
            const cleared = await hydrateSession('');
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
            const nextState = buildPhase2Envelope(updated, nextLedger, {
              accounts: [],
              actions: [],
            });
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
            const refreshed = await hydrateSession(current.token);
            return {
              snapshot: refreshed,
              result: { identities: refreshed.state!.identities },
            };
          }
          case 'account.resolveAlert':
            return {
              snapshot: current,
              result: {
                identities: currentIdentities,
                error: 'Xử lý cảnh báo chưa có trên máy chủ.',
              },
            };
        }
      } catch (failure) {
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
          throw new Error('Thao tác này chưa được hỗ trợ khi kết nối máy chủ.');
        }
      }

      const nextLedger = await loadAssembledLedger(
        current.token,
        current.account,
      );
      return {
        ...current,
        ledger: nextLedger,
        state: buildPhase2Envelope(current.account, nextLedger, {
          accounts: [],
          actions: [],
        }),
      };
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

      if (
        command.type === 'markNotificationRead' ||
        command.type === 'markAllNotificationsRead'
      ) {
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
          throw new Error('Thao tác này chưa được hỗ trợ khi kết nối máy chủ.');
        }
      }

      const nextLedger = await loadAssembledLedger(
        current.token,
        current.account,
      );
      return {
        ...current,
        ledger: nextLedger,
        state: buildPhase2Envelope(current.account, nextLedger, {
          accounts: [],
          actions: [],
        }),
      };
    },
  };
}
