/** Purpose: Apply finite local account commands and expose financial-data-free moderation projections. */
import type {
  AccountActivity,
  IdentityState,
  LocalAccount,
  LocalSession,
  ModDirectoryEntry,
  ModWorkspaceData,
  OtpChallenge,
} from '../models/index';
import {
  createPasswordVerifier,
  digestOtp,
  passwordPolicyError,
  verifyPassword,
} from '../data/account-credentials';
import { detectDeviceLabelSync } from '../platform/device-label';
export type AccountCommand =
  | { type: 'account.register'; email: string; password: string }
  | { type: 'account.verifyRegistration'; challengeId: string; code: string }
  | { type: 'account.resendOtp'; challengeId: string }
  | { type: 'account.cancelOtp'; challengeId: string }
  | {
      type: 'account.login';
      email: string;
      password: string;
      portal: 'user' | 'mod';
    }
  | {
      type: 'account.google';
      credential?: string;
      email: string;
      outcome: 'confirm' | 'cancel' | 'fail';
    }
  | {
      type: 'account.zalo';
      code?: string;
      state?: string;
      redirectUri?: string;
      codeVerifier?: string;
      name?: string;
      subject?: string;
      outcome?: 'confirm' | 'cancel' | 'fail';
    }
  | {
      type: 'account.linkEmail';
      email: string;
      code: string;
      newPassword?: string;
    }
  | { type: 'account.linkGoogle'; credential: string }
  | {
      type: 'account.linkZalo';
      code?: string;
      state?: string;
      redirectUri?: string;
      codeVerifier?: string;
    }
  | { type: 'account.unlinkZalo' }
  | {
      type: 'account.telegram';
      id?: number;
      firstName?: string;
      lastName?: string;
      username?: string;
      photoUrl?: string;
      authDate?: number;
      hash?: string;
      outcome?: 'confirm' | 'cancel' | 'fail';
    }
  | {
      type: 'account.linkTelegram';
      id?: number;
      firstName?: string;
      lastName?: string;
      username?: string;
      photoUrl?: string;
      authDate?: number;
      hash?: string;
    }
  | { type: 'account.unlinkTelegram' }
  | { type: 'account.requestRecovery'; email: string }
  | {
      type: 'account.resetPassword';
      challengeId: string;
      code: string;
      password: string;
    }
  | {
      type: 'account.changePassword';
      currentPassword: string;
      password: string;
    }
  | {
      type: 'account.updateProfile';
      name: string;
      phone?: string;
      avatar?: string;
    }
  | { type: 'account.logout'; scope: 'current' | 'all' }
  | {
      type: 'account.revokeSession';
      scope: 'single' | 'others';
      sessionId?: string;
    }
  | {
      type: 'account.setStatus';
      targetId: string;
      status: 'active' | 'locked';
      reason: string;
    }
  | {
      type: 'account.resolveAlert';
      alertId: string;
      decision: 'lock' | 'dismiss';
      reason: string;
    };
export interface AccountEnvironment {
  now: string;
  sessionToken?: string;
}
export interface AccountResult {
  identities: IdentityState;
  account?: LocalAccount;
  session?: LocalSession;
  challengeId?: string;
  message?: string;
  error?: string;
}
export type AccountDispatch = (
  command: AccountCommand,
) => Promise<AccountResult>;
const RECOVERY_MESSAGE =
  'Nếu email đã được đăng ký, mã xác minh sẽ được gửi để khôi phục mật khẩu.';
/** Make an opaque ID. @param prefix Entity kind. @returns Random ID. */
function id(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
/** Normalize an address. @param email Submitted address. @returns Trimmed lowercase address. */
function normalize(email: string): string {
  return email.trim().toLowerCase();
}
/** Validate mock MX delivery. @param email Address. @returns Error or null. */
function emailError(email: string): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return 'Email không đúng định dạng.';
  if (email.endsWith('@no-mx.invalid'))
    return 'Tên miền email không có bản ghi MX.';
  if (email.endsWith('@temporary.invalid'))
    return 'Dịch vụ email tạm thời không gửi được mã. Vui lòng thử lại.';
  return null;
}
/** Add only allowlisted metadata. @param state Identity candidate. @param accountId Event owner. @param event Event kind. @param category Business category. @param now Current timestamp. @returns No value. */
function activity(
  state: IdentityState,
  accountId: string,
  event: AccountActivity['event'],
  category: AccountActivity['category'],
  now: string,
): void {
  state.activity.push({
    id: id('event'),
    accountId,
    event,
    category,
    at: now,
    device: 'Trình duyệt mô phỏng',
    address: '192.0.2.10',
  });
}
/** Append a sanitized business fact to an atomic candidate. @param state Current registry. @param accountId Owner ID. @param category Allowlisted business category. @param now Event timestamp. @returns Registry copy containing no command payload. */
export function appendBusinessActivity(
  state: IdentityState,
  accountId: string,
  category: AccountActivity['category'],
  now: string,
): IdentityState {
  const candidate = structuredClone(state);
  activity(candidate, accountId, 'business', category, now);
  return candidate;
}
/** Resolve an unexpired, active, current-generation local session. @param state Registry. @param token Current tab token. @param now Current timestamp. @returns Account or null. */
export function resolveAccountSession(
  state: IdentityState,
  token: string | null | undefined,
  now: string,
): LocalAccount | null {
  const session = state.sessions.find(
    /** Match a live token. @param entry Session row. @returns Match flag. */ (
      entry,
    ) => entry.token === token && Date.parse(entry.expiresAt) > Date.parse(now),
  );
  if (!session) return null;
  return (
    state.accounts.find(
      /** Match active owner and generation. @param account Registry account. @returns Match flag. */ (
        account,
      ) =>
        account.id === session.accountId &&
        account.status === 'active' &&
        account.sessionGeneration === session.generation,
    ) ?? null
  );
}
/** Project a safe Mod directory. @param state Registry. @returns User-only public account metadata. */
export function selectModDirectory(state: IdentityState): ModDirectoryEntry[] {
  return state.accounts
    .filter(
      /** Keep Users. @param account Registry row. @returns Role flag. */ (
        account,
      ) => account.role === 'user',
    )
    .map(
      /** Pick allowlisted fields. @param account User account. @returns Directory row. */ ({
        id,
        email,
        name,
        status,
      }) => ({ id, email, name, status }),
    );
}
/** Authorize and project Mod-only views. @param state Registry. @param token Current session. @param now Current timestamp. @returns DTO without credentials, sessions or financial fields. */
export function selectModWorkspace(
  state: IdentityState,
  token: string,
  now: string,
): ModWorkspaceData | null {
  if (resolveAccountSession(state, token, now)?.role !== 'mod') return null;
  return projectModWorkspace(state);
}

/** Projects directory data after the caller has verified the moderator session.
 * @param state State used by this operation.
 * @returns Result of type `ModWorkspaceData`.
 */
export function projectModWorkspace(state: IdentityState): ModWorkspaceData {
  return structuredClone({
    users: selectModDirectory(state),
    activity: state.activity,
    actions: state.modActions,
    alerts: state.alerts,
  });
}
/** Revoke every session for an account. @param state Candidate. @param account Target account. @returns No value. */
function revoke(state: IdentityState, account: LocalAccount): void {
  account.sessionGeneration += 1;
  state.sessions = state.sessions.filter(
    /** Keep other accounts. @param session Registry session. @returns Keep flag. */ (
      session,
    ) => session.accountId !== account.id,
  );
}
/** Mint a role-specific session. @param state Candidate. @param account Authenticated account. @param now Current timestamp. @returns New local session. */
function startSession(
  state: IdentityState,
  account: LocalAccount,
  now: string,
): LocalSession {
  const session: LocalSession = {
    id: id('session'),
    token: crypto.randomUUID(),
    accountId: account.id,
    generation: account.sessionGeneration,
    deviceLabel: detectDeviceLabelSync(),
    createdAt: now,
    expiresAt: new Date(
      Date.parse(now) + (account.role === 'mod' ? 1 : 30) * 86400000,
    ).toISOString(),
  };
  state.sessions.push(session);
  activity(state, account.id, 'login-success', 'authentication', now);
  return session;
}
/** Construct a new User. @param email Canonical address. @param password Salted verifier or null. @param google Google capability. @returns Unpersisted account. */
function newUser(
  email: string,
  password: LocalAccount['password'],
  google = false,
): LocalAccount {
  return {
    id: id('user'),
    email,
    name: email.split('@')[0]!,
    role: 'user',
    status: 'active',
    password,
    google,
    sessionGeneration: 0,
    currency: 'VND',
    locale: 'vi',
  };
}
/** Build the local identity fixture. @param now Canonical seed timestamp. @returns Three accounts and a deterministic unprocessed alert. */
export async function createIdentitySeed(
  now = '2026-11-11T11:00:00.000Z',
): Promise<IdentityState> {
  const accounts = await Promise.all(
    [
      {
        id: 'demo-kim-huu',
        email: 'kimhuu@example.com',
        name: 'Kim Hữu',
        role: 'user' as const,
        secret: 'PumoDemo!2026',
      },
      {
        id: 'mod-demo',
        email: 'mod@example.com',
        name: 'Điều hành viên',
        role: 'mod' as const,
        secret: 'PumoMod!2026',
      },
      {
        id: 'user-review',
        email: 'review@example.com',
        name: 'Người dùng kiểm tra',
        role: 'user' as const,
        secret: 'PumoReview!2026',
      },
    ].map(
      /** Hash a fixture credential. @param seed Account fixture. @returns Safe account. */ async ({
        secret,
        ...seed
      }): Promise<LocalAccount> => ({
        ...seed,
        status: 'active',
        password: await createPasswordVerifier(secret),
        google: false,
        sessionGeneration: 0,
        currency: 'VND',
        locale: 'vi',
      }),
    ),
  );
  const state: IdentityState = {
    accounts,
    sessions: [],
    challenges: [],
    activity: [],
    modActions: [],
    alerts: [
      {
        id: 'alert-review',
        accountId: 'user-review',
        type: 'repeated-login-failure',
        at: now,
        status: 'pending',
      },
    ],
  };
  for (let count = 0; count < 3; count += 1)
    activity(state, 'user-review', 'login-failure', 'authentication', now);
  return state;
}
/** Validate an OTP and count wrong attempts. @param challenge Candidate challenge. @param code Submitted code. @param now Current timestamp. @returns Error or null. */
async function otpError(
  challenge: OtpChallenge | undefined,
  code: string,
  now: string,
): Promise<string | null> {
  if (
    !challenge ||
    challenge.used ||
    challenge.attempts >= 3 ||
    Date.parse(challenge.expiresAt) <= Date.parse(now)
  )
    return 'Mã đã hết hạn hoặc không còn hiệu lực. Vui lòng gửi lại mã.';
  if ((await digestOtp(challenge.id, code)) !== challenge.codeVerifier) {
    challenge.attempts += 1;
    return 'Mã xác minh không đúng.';
  }
  return null;
}
/** Create a challenge after enforcing the shared sending window. @param state Candidate. @param kind Challenge kind. @param email Canonical address. @param password Optional credential. @param now Current timestamp. @returns Challenge or limit error. */
async function challengeFor(
  state: IdentityState,
  kind: OtpChallenge['kind'],
  email: string,
  password: LocalAccount['password'],
  now: string,
): Promise<OtpChallenge | string> {
  const recent = state.challenges.filter(
    /** Select the email sending window. @param challenge Existing challenge. @returns In-window flag. */ (
      challenge,
    ) =>
      challenge.email === email &&
      Date.parse(now) - Date.parse(challenge.windowStart) < 900000,
  );
  const sends = recent.reduce(
    /** Count sends. @param sum Accumulator. @param challenge Challenge row. @returns Send total. */ (
      sum,
      challenge,
    ) => sum + challenge.sends,
    0,
  );
  if (sends >= 3) return 'Bạn đã gửi 3 mã trong 15 phút. Vui lòng thử lại sau.';
  for (const previous of state.challenges)
    if (previous.email === email && previous.kind === kind)
      previous.used = true;
  const challengeId = id('otp');
  const challenge: OtpChallenge = {
    id: challengeId,
    email,
    kind,
    password,
    codeVerifier: await digestOtp(challengeId, `24681${sends}`),
    expiresAt: new Date(Date.parse(now) + 300000).toISOString(),
    windowStart: now,
    sends: 1,
    attempts: 0,
    used: false,
  };
  state.challenges.push(challenge);
  return challenge;
}
/** Apply one account command without mutating the source registry. Persist returned identities even when an error consumes an OTP attempt or logs a failed login. @param source Current registry. @param command Finite account operation. @param environment Session token and current timestamp. @returns Candidate and public outcome; no storage side effects. */
export async function applyAccount(
  source: IdentityState,
  command: AccountCommand,
  environment: AccountEnvironment,
): Promise<AccountResult> {
  const identities = structuredClone(source);
  const now = environment.now;
  const actor = resolveAccountSession(
    identities,
    environment.sessionToken,
    now,
  );
  /** Return a rejected candidate. @param error User-facing error. @returns Result with counted security events. */
  function fail(error: string): AccountResult {
    return { identities, error };
  }
  if (
    command.type === 'account.register' ||
    command.type === 'account.requestRecovery'
  ) {
    const email = normalize(command.email);
    const error = emailError(email);
    if (error) return fail(error);
    if (command.type === 'account.register') {
      if (
        identities.accounts.some(
          /** Match registered address. @param account Account row. @returns Match flag. */ (
            account,
          ) => account.email === email,
        )
      )
        return fail('Email đã được đăng ký.');
      const policy = passwordPolicyError(command.password);
      if (policy) return fail(policy);
    }
    const password =
      command.type === 'account.register'
        ? await createPasswordVerifier(command.password)
        : null;
    const challenge = await challengeFor(
      identities,
      command.type === 'account.register' ? 'registration' : 'recovery',
      email,
      password,
      now,
    );
    if (typeof challenge === 'string') return fail(challenge);
    return {
      identities,
      challengeId: challenge.id,
      message:
        command.type === 'account.requestRecovery'
          ? RECOVERY_MESSAGE
          : 'Mã xác minh đã được gửi.',
    };
  }
  if (
    command.type === 'account.cancelOtp' ||
    command.type === 'account.resendOtp'
  ) {
    const challenge = identities.challenges.find(
      /** Locate challenge. @param item Challenge row. @returns Match flag. */ (
        item,
      ) => item.id === command.challengeId,
    );
    if (!challenge) return fail('Không tìm thấy yêu cầu xác minh.');
    if (command.type === 'account.cancelOtp') {
      challenge.used = true;
      return { identities };
    }
    const recent = identities.challenges
      .filter(
        /** Restrict send window. @param item Challenge row. @returns In-window flag. */ (
          item,
        ) =>
          item.email === challenge.email &&
          Date.parse(now) - Date.parse(item.windowStart) < 900000,
      )
      .reduce(
        /** Count sends. @param sum Accumulator. @param item Challenge row. @returns Total. */ (
          sum,
          item,
        ) => sum + item.sends,
        0,
      );
    if (recent >= 3)
      return fail('Bạn đã gửi 3 mã trong 15 phút. Vui lòng thử lại sau.');
    challenge.sends =
      Date.parse(now) - Date.parse(challenge.windowStart) >= 900000
        ? 1
        : challenge.sends + 1;
    if (challenge.sends === 1) challenge.windowStart = now;
    challenge.codeVerifier = await digestOtp(
      challenge.id,
      `24681${recent >= 3 ? 0 : recent}`,
    );
    challenge.expiresAt = new Date(Date.parse(now) + 300000).toISOString();
    challenge.attempts = 0;
    challenge.used = false;
    return {
      identities,
      challengeId: challenge.id,
      message: 'Mã mới đã được gửi.',
    };
  }
  if (
    command.type === 'account.verifyRegistration' ||
    command.type === 'account.resetPassword'
  ) {
    const challenge = identities.challenges.find(
      /** Locate challenge. @param item Challenge row. @returns Match flag. */ (
        item,
      ) => item.id === command.challengeId,
    );
    const kind =
      command.type === 'account.verifyRegistration'
        ? 'registration'
        : 'recovery';
    if (challenge?.kind !== kind) return fail('Yêu cầu xác minh không hợp lệ.');
    if (command.type === 'account.resetPassword') {
      const policy = passwordPolicyError(command.password);
      if (policy) return fail(policy);
    }
    const error = await otpError(challenge, command.code, now);
    if (error) return fail(error);
    if (command.type === 'account.verifyRegistration') {
      if (
        identities.accounts.some(
          /** Guard duplicate creation. @param account Account row. @returns Match flag. */ (
            account,
          ) => account.email === challenge.email,
        )
      )
        return fail('Email đã được đăng ký.');
      const account = newUser(challenge.email, challenge.password);
      identities.accounts.push(account);
      challenge.password = null;
      challenge.used = true;
      return {
        identities,
        account,
        message: 'Đăng ký thành công. Vui lòng đăng nhập.',
      };
    }
    const account = identities.accounts.find(
      /** Match recovery owner. @param item Account row. @returns Match flag. */ (
        item,
      ) => item.email === challenge.email,
    );
    if (!account) return fail('Mã xác minh không đúng hoặc đã hết hạn.');
    account.password = await createPasswordVerifier(command.password);
    revoke(identities, account);
    activity(identities, account.id, 'password-reset', 'authentication', now);
    challenge.used = true;
    return {
      identities,
      message: 'Đã đặt lại mật khẩu. Vui lòng đăng nhập lại.',
    };
  }
  if (command.type === 'account.login' || command.type === 'account.google') {
    if (command.type === 'account.google' && command.outcome !== 'confirm')
      return command.outcome === 'cancel'
        ? { identities, message: 'Đã hủy đăng nhập Google.' }
        : fail('Google mô phỏng tạm thời không phản hồi. Vui lòng thử lại.');
    const email = normalize(command.email);
    const error = emailError(email);
    if (error) return fail(error);
    let account = identities.accounts.find(
      /** Match sign-in address. @param item Account row. @returns Match flag. */ (
        item,
      ) => item.email === email,
    );
    if (command.type === 'account.google' && !account) {
      account = newUser(email, null, true);
      identities.accounts.push(account);
    }
    const valid =
      command.type === 'account.google' ||
      (!!account && (await verifyPassword(command.password, account.password)));
    if (
      !account ||
      !valid ||
      account.status === 'locked' ||
      (command.type === 'account.login' && account.role !== command.portal) ||
      (command.type === 'account.google' && account.role !== 'user')
    ) {
      if (account) {
        activity(
          identities,
          account.id,
          'login-failure',
          'authentication',
          now,
        );
        const failures = identities.activity.filter(
          /** Count recent failed authentication. @param item Event row. @returns Match flag. */ (
            item,
          ) =>
            item.accountId === account!.id &&
            item.event === 'login-failure' &&
            Date.parse(now) - Date.parse(item.at) < 900000,
        ).length;
        if (
          account.role === 'user' &&
          failures >= 3 &&
          !identities.alerts.some(
            /** Avoid duplicate pending alert. @param alert Alert row. @returns Match flag. */ (
              alert,
            ) => alert.accountId === account!.id && alert.status === 'pending',
          )
        )
          identities.alerts.push({
            id: id('alert'),
            accountId: account.id,
            type: 'repeated-login-failure',
            at: now,
            status: 'pending',
          });
      }
      return fail(
        account?.status === 'locked'
          ? 'Tài khoản đang bị khóa. Vui lòng liên hệ quản trị viên.'
          : 'Email hoặc mật khẩu không đúng, hoặc tài khoản không có quyền truy cập.',
      );
    }
    if (command.type === 'account.google') account.google = true;
    const session = startSession(identities, account, now);
    return { identities, account, session };
  }
  if (command.type === 'account.zalo') {
    if (command.outcome === 'cancel') return fail('Đã hủy đăng nhập Zalo.');
    if (command.outcome === 'fail')
      return fail('Không thể đăng nhập bằng Zalo.');
    const syntheticEmail = 'zalo-sandbox@zalo.pumo.invalid';
    let account = identities.accounts.find(
      /** Locate an existing Sandbox Zalo account. @param item Account row. @returns Match flag. */ (
        item,
      ) => item.zalo === true && item.role === 'user',
    );
    if (!account) {
      account = {
        ...newUser(syntheticEmail, null, false),
        name: command.name?.trim() || 'Người dùng Zalo',
        zalo: true,
      };
      identities.accounts.push(account);
    }
    if (account.status === 'locked') {
      return fail('Tài khoản đang bị khóa. Vui lòng liên hệ quản trị viên.');
    }
    const session = startSession(identities, account, now);
    return { identities, account, session };
  }
  if (command.type === 'account.telegram') {
    if (command.outcome === 'cancel') return fail('Đã hủy đăng nhập Telegram.');
    if (command.outcome === 'fail')
      return fail('Không thể đăng nhập bằng Telegram.');
    const syntheticEmail = 'tg-sandbox@telegram.pumo.invalid';
    let account = identities.accounts.find(
      /** Locate an existing Sandbox Telegram account. @param item Account row. @returns Match flag. */ (
        item,
      ) => item.telegram === true && item.role === 'user',
    );
    if (!account) {
      account = {
        ...newUser(syntheticEmail, null, false),
        name:
          [command.firstName, command.lastName]
            .filter(Boolean)
            .join(' ')
            .trim() ||
          command.username?.trim() ||
          'Người dùng Telegram',
        telegram: true,
      };
      identities.accounts.push(account);
    }
    if (account.status === 'locked') {
      return fail('Tài khoản đang bị khóa. Vui lòng liên hệ quản trị viên.');
    }
    const session = startSession(identities, account, now);
    return { identities, account, session };
  }
  if (!actor)
    return fail('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  if (
    command.type === 'account.linkEmail' ||
    command.type === 'account.linkGoogle'
  )
    return fail('Liên kết này cần kết nối máy chủ.');
  if (command.type === 'account.linkZalo') {
    if (actor.role !== 'user' || actor.status === 'locked') {
      return fail('Chỉ áp dụng với tài khoản người dùng đang hoạt động.');
    }
    actor.zalo = true;
    return {
      identities,
      account: actor,
      message: 'Đã liên kết tài khoản Zalo.',
    };
  }
  if (command.type === 'account.unlinkZalo') {
    if (actor.role !== 'user' || actor.status === 'locked') {
      return fail('Chỉ áp dụng với tài khoản người dùng đang hoạt động.');
    }
    if (!actor.password && !actor.google && !actor.telegram) {
      return fail(
        'Cần thiết lập mật khẩu hoặc liên kết Google/Telegram trước khi hủy liên kết Zalo.',
      );
    }
    actor.zalo = false;
    return {
      identities,
      account: actor,
      message: 'Đã hủy liên kết tài khoản Zalo.',
    };
  }
  if (command.type === 'account.linkTelegram') {
    if (actor.role !== 'user' || actor.status === 'locked') {
      return fail('Chỉ áp dụng với tài khoản người dùng đang hoạt động.');
    }
    actor.telegram = true;
    return {
      identities,
      account: actor,
      message: 'Đã liên kết tài khoản Telegram.',
    };
  }
  if (command.type === 'account.unlinkTelegram') {
    if (actor.role !== 'user' || actor.status === 'locked') {
      return fail('Chỉ áp dụng với tài khoản người dùng đang hoạt động.');
    }
    if (!actor.password && !actor.google && !actor.zalo) {
      return fail(
        'Cần thiết lập mật khẩu hoặc liên kết Google/Zalo trước khi hủy liên kết Telegram.',
      );
    }
    actor.telegram = false;
    return {
      identities,
      account: actor,
      message: 'Đã hủy liên kết tài khoản Telegram.',
    };
  }
  if (command.type === 'account.logout') {
    activity(identities, actor.id, 'logout', 'authentication', now);
    if (command.scope === 'all') revoke(identities, actor);
    else
      identities.sessions = identities.sessions.filter(
        /** Remove current tab session. @param session Session row. @returns Keep flag. */ (
          session,
        ) => session.token !== environment.sessionToken,
      );
    return { identities };
  }
  if (command.type === 'account.revokeSession') {
    if (command.scope === 'others') {
      identities.sessions = identities.sessions.filter(
        /** Keep other accounts and the caller's active session. @param session Session row. @returns Keep flag. */ (
          session,
        ) =>
          session.accountId !== actor.id ||
          session.token === environment.sessionToken,
      );
      return {
        identities,
        message: 'Đã đăng xuất khỏi tất cả các thiết bị khác.',
      };
    }
    if (!command.sessionId) {
      return fail('Không tìm thấy phiên đăng nhập cần thu hồi.');
    }
    const target = identities.sessions.find(
      /** Matches owned session by ID. @param session Session row. @returns Match flag. */ (
        session,
      ) => session.accountId === actor.id && session.id === command.sessionId,
    );
    if (!target) {
      return fail('Phiên đăng nhập không còn hiệu lực.');
    }
    identities.sessions = identities.sessions.filter(
      /** Removes the selected session. @param session Session row. @returns Keep flag. */ (
        session,
      ) => session.id !== command.sessionId,
    );
    return { identities, message: 'Đã đăng xuất thiết bị đã chọn.' };
  }
  if (command.type === 'account.changePassword') {
    if (!(await verifyPassword(command.currentPassword, actor.password)))
      return fail(
        actor.password
          ? 'Mật khẩu hiện tại không đúng.'
          : 'Tài khoản Google cần đặt mật khẩu qua khôi phục bằng OTP.',
      );
    const policy = passwordPolicyError(command.password);
    if (policy) return fail(policy);
    actor.password = await createPasswordVerifier(command.password);
    revoke(identities, actor);
    activity(identities, actor.id, 'password-change', 'authentication', now);
    return { identities, message: 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.' };
  }
  if (command.type === 'account.updateProfile') {
    const name = command.name.trim();
    if (!name || name.length > 100) return fail('Tên cần từ 1 đến 100 ký tự.');
    if ((command.phone?.length ?? 0) > 20)
      return fail('Điện thoại tối đa 20 ký tự.');
    if (command.avatar) {
      const image =
        /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]*={0,2})$/.exec(
          command.avatar,
        );
      if (
        !image ||
        (image[2]!.length * 3) / 4 - (image[2]!.match(/=/g)?.length ?? 0) >
          131072
      )
        return fail('Ảnh phải là JPG, PNG hoặc WebP, tối đa 128 KiB.');
    }
    actor.name = name;
    actor.phone = command.phone?.trim();
    actor.avatar = command.avatar;
    activity(identities, actor.id, 'profile-update', 'profile', now);
    return { identities, account: actor, message: 'Đã cập nhật hồ sơ.' };
  }
  if (actor.role !== 'mod') return fail('Chỉ Mod được thực hiện thao tác này.');
  const alert =
    command.type === 'account.resolveAlert'
      ? identities.alerts.find(
          /** Locate pending alert. @param item Alert row. @returns Match flag. */ (
            item,
          ) => item.id === command.alertId,
        )
      : undefined;
  if (
    command.type === 'account.resolveAlert' &&
    (!alert || alert.status !== 'pending')
  )
    return fail('Cảnh báo đã được xử lý hoặc không tồn tại.');
  const targetId =
    command.type === 'account.setStatus' ? command.targetId : alert!.accountId;
  const target = identities.accounts.find(
    /** Locate User target. @param account Account row. @returns Match flag. */ (
      account,
    ) => account.id === targetId && account.role === 'user',
  );
  if (!target) return fail('Không tìm thấy tài khoản User.');
  const reason = command.reason.trim();
  if (!reason || reason.length > 500)
    return fail('Lý do cần từ 1 đến 500 ký tự.');
  const action =
    command.type === 'account.setStatus'
      ? command.status === 'locked'
        ? 'lock'
        : 'unlock'
      : command.decision;
  if (action !== 'dismiss') {
    const status = action === 'lock' ? 'locked' : 'active';
    if (target.status === status)
      return fail('Trạng thái tài khoản đã thay đổi. Vui lòng kiểm tra lại.');
    target.status = status;
    if (status === 'locked') revoke(identities, target);
  }
  identities.modActions.push({
    id: id('action'),
    actorId: actor.id,
    targetId: target.id,
    actorName: actor.name,
    actorEmail: actor.email,
    targetName: target.name,
    targetEmail: target.email,
    type: action,
    reason,
    at: now,
  });
  if (alert) {
    alert.status = action === 'lock' ? 'locked' : 'dismissed';
    alert.reason = reason;
    alert.resolvedBy = actor.id;
    alert.resolvedAt = now;
  }
  return {
    identities,
    message:
      action === 'dismiss'
        ? 'Đã bỏ qua cảnh báo.'
        : 'Đã cập nhật trạng thái tài khoản.',
  };
}
