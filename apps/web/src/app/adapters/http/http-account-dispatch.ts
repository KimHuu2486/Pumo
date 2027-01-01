/** Purpose: Dispatch Identity and moderation account commands against the HTTP API gateway. */
import {
  ApiError,
  PostLoginHydrateError,
  PostWriteRefreshError,
} from '../../data/api-client';
import type {
  AccountCommand,
  AccountResult,
} from '../../domain/phase2-accounts';
import type { WorkspaceSnapshot } from '../../ports/workspace-gateway';
import {
  browserSessionEnabled,
  markerExpiry,
} from '../../platform/browser-session';
import {
  clearSessionTokenIfMatches,
  readSharedSessionToken,
  syncTabSessionToken,
  writeSessionToken,
} from '../../platform/session-storage';
import {
  confirmOtpChallenge,
  linkIdentity,
  linkZaloAccount,
  loginWithEmail,
  loginWithGoogle,
  completeZaloLogin,
  completeTelegramLogin,
  linkTelegramAccount,
  unlinkTelegramAccount,
  logoutSession,
  requestOtpChallenge,
  resolveModerationAlert,
  revokeActiveSession,
  revokeOtherActiveSessions,
  setModerationAccountLock,
  unlinkZaloAccount,
  updatePassword,
  updateProfileName,
} from './identity-api';
import {
  buildPhase2Envelope,
  emptySignedOutSnapshot,
} from './http-session-sync';

export interface PendingOtpChallenge {
  email: string;
  password?: string;
}

export interface AccountDispatchContext {
  getPendingChallenge: () => PendingOtpChallenge | undefined;
  setPendingChallenge: (challenge: PendingOtpChallenge | undefined) => void;
  getCurrentToken: () => string;
  setCurrentToken: (token: string) => void;
  hydrateSession: (
    token: string,
    expiresAt?: string,
  ) => Promise<WorkspaceSnapshot>;
}

/** Dispatches an account or moderation command via Identity HTTP endpoints.
 * @param command Requested account operation.
 * @param current Workspace snapshot before the operation.
 * @param context Mutable session callbacks owned by the gateway.
 * @returns Updated result and workspace snapshot.
 */
export async function dispatchAccountCommand(
  command: AccountCommand,
  current: WorkspaceSnapshot,
  context: AccountDispatchContext,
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
      case 'account.zalo':
      case 'account.telegram':
      case 'account.login': {
        if (command.type === 'account.google' && !command.credential) {
          throw new Error('Thiếu thông tin xác thực Google.');
        }
        if (
          command.type === 'account.zalo' &&
          (!command.code || !command.state || !command.redirectUri)
        ) {
          throw new Error('Thiếu thông tin xác thực Zalo.');
        }
        if (
          command.type === 'account.telegram' &&
          (!command.id || !command.authDate || !command.hash)
        ) {
          throw new Error('Thiếu thông tin xác thực Telegram.');
        }
        const login =
          command.type === 'account.google'
            ? await loginWithGoogle(command.credential!)
            : command.type === 'account.zalo'
              ? await completeZaloLogin(
                  command.code!,
                  command.state!,
                  command.redirectUri!,
                  command.codeVerifier,
                )
              : command.type === 'account.telegram'
                ? await completeTelegramLogin({
                    id: command.id!,
                    firstName: command.firstName,
                    lastName: command.lastName,
                    username: command.username,
                    photoUrl: command.photoUrl,
                    authDate: command.authDate!,
                    hash: command.hash!,
                  })
                : await loginWithEmail(
                    command.email,
                    command.password,
                    command.portal === 'mod',
                  );
        if (browserSessionEnabled() && !markerExpiry(login.accessToken)) {
          throw new Error('Máy chủ chưa hỗ trợ phiên đăng nhập bảo mật.');
        }
        await writeSessionToken(login.accessToken);
        context.setCurrentToken(login.accessToken);
        let snapshot: WorkspaceSnapshot;
        try {
          snapshot = await context.hydrateSession(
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
          command.type === 'account.resendOtp'
            ? context.getPendingChallenge()
            : command;
        if (!target) {
          throw new Error('Yêu cầu mã xác thực mới.');
        }
        const password = 'password' in target ? target.password : undefined;
        await requestOtpChallenge(target.email, password);
        context.setPendingChallenge({ email: target.email, password });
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
        context.setPendingChallenge(undefined);
        if (command.type === 'account.resetPassword' && current.token) {
          // The API revokes every session of the account on reset, so keep no signed-in state.
          await clearSessionTokenIfMatches(current.token);
          if (context.getCurrentToken() === current.token) {
            context.setCurrentToken('');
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
        context.setPendingChallenge(undefined);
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
        context.setCurrentToken('');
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
        context.setCurrentToken('');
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
        const updated = await updateProfileName(current.token, command.name);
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
      case 'account.linkEmail':
      case 'account.linkGoogle': {
        const updated = await linkIdentity(
          current.token,
          command.type === 'account.linkEmail'
            ? {
                email: command.email,
                code: command.code,
                newPassword: command.newPassword,
              }
            : { credential: command.credential },
        );
        const nextLedger = current.ledger
          ? {
              ...current.ledger,
              profile: { ...current.ledger.profile, email: updated.email },
            }
          : null;
        const nextState = buildPhase2Envelope(
          updated,
          nextLedger,
          { accounts: [], actions: [], activity: [], alerts: [] },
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
            message:
              command.type === 'account.linkEmail'
                ? 'Đã xác minh email.'
                : 'Đã liên kết Google.',
          },
        };
      }
      case 'account.linkZalo': {
        if (!command.code || !command.state || !command.redirectUri) {
          throw new Error('Thiếu thông tin liên kết Zalo.');
        }
        const updated = await linkZaloAccount(
          current.token,
          command.code,
          command.state,
          command.redirectUri,
          command.codeVerifier,
        );
        const nextState = buildPhase2Envelope(
          updated,
          current.ledger,
          { accounts: [], actions: [], activity: [], alerts: [] },
          current.token,
        );
        return {
          snapshot: { ...current, account: updated, state: nextState },
          result: {
            identities: nextState.identities,
            account: updated,
            message: 'Đã liên kết tài khoản Zalo.',
          },
        };
      }
      case 'account.unlinkZalo': {
        const updated = await unlinkZaloAccount(current.token);
        const nextState = buildPhase2Envelope(
          updated,
          current.ledger,
          { accounts: [], actions: [], activity: [], alerts: [] },
          current.token,
        );
        return {
          snapshot: { ...current, account: updated, state: nextState },
          result: {
            identities: nextState.identities,
            account: updated,
            message: 'Đã hủy liên kết tài khoản Zalo.',
          },
        };
      }
      case 'account.linkTelegram': {
        if (!command.id || !command.authDate || !command.hash) {
          throw new Error('Thiếu thông tin liên kết Telegram.');
        }
        const updated = await linkTelegramAccount(current.token, {
          id: command.id,
          firstName: command.firstName,
          lastName: command.lastName,
          username: command.username,
          photoUrl: command.photoUrl,
          authDate: command.authDate,
          hash: command.hash,
        });
        const nextState = buildPhase2Envelope(
          updated,
          current.ledger,
          { accounts: [], actions: [], activity: [], alerts: [] },
          current.token,
        );
        return {
          snapshot: { ...current, account: updated, state: nextState },
          result: {
            identities: nextState.identities,
            account: updated,
            message: 'Đã liên kết tài khoản Telegram.',
          },
        };
      }
      case 'account.unlinkTelegram': {
        const updated = await unlinkTelegramAccount(current.token);
        const nextState = buildPhase2Envelope(
          updated,
          current.ledger,
          { accounts: [], actions: [], activity: [], alerts: [] },
          current.token,
        );
        return {
          snapshot: { ...current, account: updated, state: nextState },
          result: {
            identities: nextState.identities,
            account: updated,
            message: 'Đã hủy liên kết tài khoản Telegram.',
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
          const refreshed = await context.hydrateSession(current.token);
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
          const refreshed = await context.hydrateSession(current.token);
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
      command.type !== 'account.google' &&
      command.type !== 'account.zalo' &&
      command.type !== 'account.telegram'
    ) {
      const sharedToken = await readSharedSessionToken();
      if (sharedToken && current.token && sharedToken !== current.token) {
        syncTabSessionToken(sharedToken);
        try {
          const reloaded = await context.hydrateSession(sharedToken);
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
        if (!current.token || context.getCurrentToken() === current.token) {
          context.setCurrentToken('');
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
}
