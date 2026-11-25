/** Purpose: Handle Identity and Moderation HTTP endpoints for the local mock API server. */
import crypto from 'node:crypto';
import {
  createSessionForAccount,
  requireAuth,
  revokeSessions,
} from '../auth.mjs';
import {
  domainError,
  isUuid,
  MockHttpError,
  readJsonBody,
  requireTrimmedText,
  requireValidEmail,
  requireValidPassword,
  sendJson,
  sendNoContent,
  validationError,
} from '../http-helpers.mjs';
import { toAccountSummary } from '../state.mjs';

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RATE_WINDOW_MS = 15 * 60 * 1000;
const OTP_MAX_REQUESTS = 3;
const OTP_MAX_ATTEMPTS = 3;

/** Finds an account by normalized email address.
 * @param store Mock API store.
 * @param email Lowercase email string.
 * @returns Matching account or null.
 */
function findAccountByEmail(store, email) {
  for (const account of store.accounts.values()) {
    if (account.email.toLowerCase() === email) {
      return account;
    }
  }
  return null;
}

/** Enforces the 3-requests-per-15-minutes OTP rate limit for an email and purpose.
 * @param store Mock API store.
 * @param email Lowercase email string.
 * @param purpose Challenge purpose ('register' or 'reset').
 * @returns Nothing.
 */
function enforceOtpRateLimit(store, email, purpose) {
  const cutoff = store.nowMs() - OTP_RATE_WINDOW_MS;
  let recentCount = 0;
  for (const challenge of store.otpChallenges) {
    if (
      challenge.email === email &&
      challenge.purpose === purpose &&
      challenge.createdMs >= cutoff
    ) {
      recentCount += 1;
    }
  }
  if (recentCount >= OTP_MAX_REQUESTS) {
    throw domainError(
      'Bạn đã yêu cầu mã quá 3 lần trong 15 phút. Vui lòng thử lại sau.',
    );
  }
}

/** Finds and validates an active OTP challenge for confirmation.
 * @param store Mock API store.
 * @param email Lowercase email string.
 * @param purpose Challenge purpose ('register' or 'reset').
 * @param code Submitted 6-digit OTP code.
 * @returns Validated challenge object.
 */
function verifyOtpChallenge(store, email, purpose, code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
    throw validationError('code', 'Mã xác thực phải gồm đúng 6 chữ số.');
  }
  const normalizedCode = code.trim();
  let latest = null;
  for (let i = store.otpChallenges.length - 1; i >= 0; i -= 1) {
    const candidate = store.otpChallenges[i];
    if (
      candidate.email === email &&
      candidate.purpose === purpose &&
      !candidate.used
    ) {
      latest = candidate;
      break;
    }
  }
  if (!latest || latest.expiresMs <= store.nowMs()) {
    throw domainError('Mã xác thực không tồn tại hoặc đã hết hạn.');
  }
  if (latest.attempts >= OTP_MAX_ATTEMPTS) {
    throw domainError(
      'Mã xác thực đã vượt quá số lần nhập sai. Vui lòng yêu cầu mã mới.',
    );
  }
  if (latest.code !== normalizedCode) {
    latest.attempts += 1;
    throw domainError('Mã xác thực không đúng.');
  }
  latest.used = true;
  return latest;
}

/** Routes Identity and Moderation API requests.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @returns Whether this router handled the request.
 */
export async function handleIdentityAndModRoutes(store, req, res, url) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (method === 'GET' && pathname === '/api/v1/identity/google/config') {
    sendJson(res, 200, { clientId: null });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/google') {
    throw new MockHttpError(503, 'Mock HTTP chưa cấu hình đăng nhập Google.');
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/identity/registration/request'
  ) {
    const body = await readJsonBody(req);
    const email = requireValidEmail(body.email);
    const password = requireValidPassword(body.password, 'password');
    const name = requireTrimmedText(
      body.name ?? email.split('@')[0],
      'name',
      80,
      'Họ tên',
    );
    if (findAccountByEmail(store, email)) {
      throw domainError('Email này đã được đăng ký.');
    }
    enforceOtpRateLimit(store, email, 'register');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const nowMs = store.nowMs();
    store.otpChallenges.push({
      email,
      purpose: 'register',
      code,
      name,
      password,
      createdMs: nowMs,
      expiresMs: nowMs + OTP_TTL_MS,
      attempts: 0,
      used: false,
    });
    sendNoContent(res);
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/identity/registration/confirm'
  ) {
    const body = await readJsonBody(req);
    const email = requireValidEmail(body.email);
    const challenge = verifyOtpChallenge(store, email, 'register', body.code);
    if (findAccountByEmail(store, email)) {
      throw domainError('Email này đã được đăng ký.');
    }
    const account = {
      id: crypto.randomUUID(),
      email,
      name: challenge.name,
      password: challenge.password,
      role: 'User',
      locked: false,
    };
    store.accounts.set(account.id, account);
    store.bucket(account.id);
    sendJson(res, 200, toAccountSummary(account));
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/identity/password/reset/request'
  ) {
    const body = await readJsonBody(req);
    const email = requireValidEmail(body.email);
    enforceOtpRateLimit(store, email, 'reset');
    const account = findAccountByEmail(store, email);
    if (!account) {
      sendNoContent(res);
      return true;
    }
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const nowMs = store.nowMs();
    store.otpChallenges.push({
      email,
      purpose: 'reset',
      code,
      createdMs: nowMs,
      expiresMs: nowMs + OTP_TTL_MS,
      attempts: 0,
      used: false,
    });
    sendNoContent(res);
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/identity/password/reset/confirm'
  ) {
    const body = await readJsonBody(req);
    const email = requireValidEmail(body.email);
    const newPassword = requireValidPassword(body.newPassword, 'newPassword');
    verifyOtpChallenge(store, email, 'reset', body.code);
    const account = findAccountByEmail(store, email);
    if (!account) {
      throw domainError('Không tìm thấy tài khoản tương ứng.');
    }
    account.password = newPassword;
    revokeSessions(store, account.id, null);
    if (account.role === 'User') {
      store.publishNotification(account.id, {
        kind: 'password-changed',
        deduplicationKey: `password-changed:${store.nowMs()}`,
        title: 'Mật khẩu đã được đặt lại',
        message:
          'Tất cả phiên đăng nhập cũ đã được thu hồi sau khi đặt lại mật khẩu.',
        targetType: 'account',
        targetId: account.id,
        conditionActive: true,
      });
    }
    sendJson(res, 200, toAccountSummary(account));
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/login') {
    const body = await readJsonBody(req);
    const email = requireValidEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const moderator = Boolean(body.moderator);
    if (!password) {
      throw validationError('password', 'Vui lòng nhập mật khẩu.');
    }
    const account = findAccountByEmail(store, email);
    const expectedRole = moderator ? 'Mod' : 'User';
    if (
      !account ||
      account.password !== password ||
      account.role !== expectedRole
    ) {
      throw new MockHttpError(401, 'Email hoặc mật khẩu không đúng.');
    }
    if (account.locked) {
      throw new MockHttpError(401, 'Tài khoản hiện đang bị khóa.');
    }
    const session = createSessionForAccount(
      store,
      account,
      req,
      body.deviceLabel,
    );
    sendJson(
      res,
      200,
      { accessToken: session.accessToken, expiresAt: session.expiresAt },
      { 'Set-Cookie': session.cookieHeader },
    );
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/logout') {
    const auth = requireAuth(store, req);
    const body = await readJsonBody(req, true);
    revokeSessions(store, auth.userId, body.allDevices ? null : auth.sessionId);
    sendNoContent(res);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/identity/sessions') {
    const auth = requireAuth(store, req);
    const nowMs = store.nowMs();
    const activeSessions = [...store.sessions.values()]
      .filter(
        /** Filters non-revoked, unexpired sessions owned by the caller. @param item Session record. @returns Keep flag. */ (
          item,
        ) =>
          item.accountId === auth.userId &&
          item.revokedAt === null &&
          item.expiresMs > nowMs,
      )
      .sort(
        /** Orders newest sessions first. @param a First session. @param b Second session. @returns Sort order. */ (
          a,
          b,
        ) => (b.createdMs ?? b.expiresMs) - (a.createdMs ?? a.expiresMs),
      )
      .map(
        /** Projects an ActiveSessionSummary DTO. @param item Session record. @returns DTO payload. */ (
          item,
        ) => ({
          id: item.id,
          deviceLabel: item.deviceLabel ?? 'Trình duyệt Web',
          createdAt: item.createdAt ?? item.expiresAt,
          expiresAt: item.expiresAt,
          isCurrent: item.id === auth.sessionId,
        }),
      );
    sendJson(res, 200, activeSessions);
    return true;
  }

  if (
    method === 'DELETE' &&
    pathname.startsWith('/api/v1/identity/sessions/')
  ) {
    const auth = requireAuth(store, req);
    const targetId = pathname.slice('/api/v1/identity/sessions/'.length).trim();
    const count = revokeSessions(store, auth.userId, targetId);
    if (count === 0) {
      throw new MockHttpError(404, '');
    }
    sendNoContent(res);
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/v1/identity/sessions') {
    const auth = requireAuth(store, req);
    const keepCurrent = url.searchParams.get('keepCurrent') === 'true';
    if (keepCurrent) {
      const revokedAt = store.nowIso();
      for (const session of store.sessions.values()) {
        if (
          session.accountId === auth.userId &&
          session.revokedAt === null &&
          session.id !== auth.sessionId
        ) {
          session.revokedAt = revokedAt;
        }
      }
    } else {
      revokeSessions(store, auth.userId, null);
    }
    sendNoContent(res);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/identity/profile') {
    const auth = requireAuth(store, req);
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/identity/profile') {
    const auth = requireAuth(store, req);
    const body = await readJsonBody(req);
    auth.account.name = requireTrimmedText(body.name, 'name', 80, 'Họ tên');
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/identity/password') {
    const auth = requireAuth(store, req);
    const body = await readJsonBody(req);
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (currentPassword !== auth.account.password) {
      throw domainError('Mật khẩu hiện tại không đúng.');
    }
    const newPassword = requireValidPassword(body.newPassword, 'newPassword');
    if (newPassword === currentPassword) {
      throw domainError('Mật khẩu mới phải khác mật khẩu hiện tại.');
    }
    auth.account.password = newPassword;
    revokeSessions(store, auth.userId, null);
    if (auth.account.role === 'User') {
      store.publishNotification(auth.userId, {
        kind: 'password-changed',
        deduplicationKey: `password-changed:${store.nowMs()}`,
        title: 'Mật khẩu đã được thay đổi',
        message: 'Mọi phiên đăng nhập khác đã bị thu hồi để bảo vệ tài khoản.',
        targetType: 'account',
        targetId: auth.userId,
        conditionActive: true,
      });
    }
    sendNoContent(res);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/mod/accounts') {
    requireAuth(store, req, 'Mod');
    const query = (url.searchParams.get('query') ?? '').trim().toLowerCase();
    const accounts = [];
    for (const account of store.accounts.values()) {
      if (account.role !== 'User') {
        continue;
      }
      if (
        query &&
        !account.email.toLowerCase().includes(query) &&
        !account.name.toLowerCase().includes(query)
      ) {
        continue;
      }
      accounts.push(toAccountSummary(account));
    }
    sendJson(res, 200, accounts);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/mod/history') {
    requireAuth(store, req, 'Mod');
    const ordered = [...store.modHistory].sort(
      /** Sorts moderation actions newest-first.
       * @param a First moderation entry.
       * @param b Second moderation entry.
       * @returns Sort comparator result.
       */
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    sendJson(res, 200, ordered);
    return true;
  }

  const lockMatch = pathname.match(/^\/api\/v1\/mod\/accounts\/([^/]+)\/lock$/);
  if (method === 'PUT' && lockMatch) {
    const auth = requireAuth(store, req, 'Mod');
    const targetId = lockMatch[1];
    if (!isUuid(targetId)) {
      throw validationError('id', 'Mã tài khoản không hợp lệ.');
    }
    const body = await readJsonBody(req);
    if (typeof body.locked !== 'boolean') {
      throw validationError('locked', 'Trạng thái khóa không hợp lệ.');
    }
    const reason = requireTrimmedText(body.reason, 'reason', 300, 'Lý do');
    const target = store.accounts.get(targetId);
    if (!target || target.role !== 'User') {
      throw domainError('Chỉ có thể khóa hoặc mở khóa tài khoản người dùng.');
    }
    target.locked = body.locked;
    if (body.locked) {
      revokeSessions(store, target.id, null);
    }
    store.modHistory.unshift({
      modId: auth.userId,
      userId: target.id,
      locked: body.locked,
      reason,
      createdAt: store.nowIso(),
    });
    sendJson(res, 200, toAccountSummary(target));
    return true;
  }

  return false;
}
