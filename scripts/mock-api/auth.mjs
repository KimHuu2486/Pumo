/** Purpose: Issue and validate HS256 JWT tokens, track revocable sessions and detect unrecognized browser devices. */
import crypto from 'node:crypto';
import { MockHttpError, parseCookies, toVietnamIso } from './http-helpers.mjs';

const SIGNING_SECRET = 'pumo-local-mock-signing-key-32-bytes-minimum';

/** Encodes a Buffer or string to URL-safe base64 without padding.
 * @param input String or Buffer to encode.
 * @returns Base64url string.
 */
function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Decodes a URL-safe base64 string into a UTF-8 string.
 * @param input Base64url string.
 * @returns Decoded UTF-8 string.
 */
function base64UrlDecode(input) {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const normalized = mod ? padded + '='.repeat(4 - mod) : padded;
  return Buffer.from(normalized, 'base64').toString('utf8');
}

/** Signs a compact HS256 JWT matching Pumo ASP.NET claim names (sub, sid, role, exp).
 * @param payload Claims object.
 * @returns Signed JWT string.
 */
export function signJwt(payload) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', SIGNING_SECRET).update(data).digest(),
  );
  return `${data}.${signature}`;
}

/** Verifies an HS256 JWT signature and decodes its claims.
 * @param token Raw bearer token.
 * @returns Decoded payload or null when malformed/invalid.
 */
export function verifyJwt(token) {
  if (typeof token !== 'string') {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [header, body, sig] = parts;
  const expected = base64UrlEncode(
    crypto
      .createHmac('sha256', SIGNING_SECRET)
      .update(`${header}.${body}`)
      .digest(),
  );
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (
    actualBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(actualBuf, expectedBuf)
  ) {
    return null;
  }
  try {
    return JSON.parse(base64UrlDecode(body));
  } catch {
    return null;
  }
}

/** Resolves a device within one account without registering failed sign-ins.
 * @param store Mock API state store.
 * @param account Account record.
 * @param req Incoming HTTP request with an optional device header or cookie.
 * @returns Device identifier, scoped hash and any existing failure counter.
 */
export function resolveDevice(store, account, req) {
  const rawHeaderDevice = String(req.headers['x-pumo-device'] ?? '')
    .trim()
    .replace(/-/g, '')
    .toLowerCase();
  const cookies = parseCookies(req.headers.cookie);
  const rawCookieDevice = String(cookies['pumo-device'] ?? '')
    .trim()
    .replace(/-/g, '')
    .toLowerCase();
  const emptyGuidHex = '0'.repeat(32);
  const deviceId =
    /^[0-9a-f]{32}$/.test(rawHeaderDevice) && rawHeaderDevice !== emptyGuidHex
      ? rawHeaderDevice
      : /^[0-9a-f]{32}$/.test(rawCookieDevice) &&
          rawCookieDevice !== emptyGuidHex
        ? rawCookieDevice
        : crypto.randomBytes(16).toString('hex');
  const deviceHash = crypto
    .createHash('sha256')
    .update(`pumo.device.v1:${account.id.replace(/-/g, '')}:${deviceId}`)
    .digest('hex');
  const known = store.knownDevices.get(account.id) ?? new Map();
  return { deviceId, deviceHash, known, failures: known.get(deviceHash) };
}

/** Creates an active session and signed access token for an authenticated account.
 * @param store Mock API state store.
 * @param account Account record.
 * @param device Device resolved for this account and request.
 * @param deviceLabel Optional client-provided device label.
 * @returns Session token metadata and Set-Cookie header value.
 */
export function createSessionForAccount(
  store,
  account,
  device,
  deviceLabel = null,
) {
  const nowMs = store.nowMs();
  const lifetimeDays = account.role === 'Mod' ? 1 : 30;
  const expiresMs = nowMs + lifetimeDays * 86400000;
  const sessionId = crypto.randomUUID();
  const createdAt = toVietnamIso(nowMs);
  const expiresAt = toVietnamIso(expiresMs);
  const resolvedLabel =
    typeof deviceLabel === 'string' && deviceLabel.trim().length > 0
      ? deviceLabel.trim().slice(0, 120)
      : 'Trình duyệt Web';

  const session = {
    id: sessionId,
    accountId: account.id,
    role: account.role,
    deviceLabel: resolvedLabel,
    createdAt,
    createdMs: nowMs,
    expiresAt,
    expiresMs,
    revokedAt: null,
  };
  store.sessions.set(sessionId, session);

  const { deviceId, deviceHash, known } = device;
  if (known.size > 0 && !known.has(deviceHash) && account.role === 'User') {
    store.publishNotification(account.id, {
      kind: 'new-device',
      deduplicationKey: `new-device:${deviceHash}:${store.todayDate()}`,
      title: 'Đăng nhập từ thiết bị mới',
      message:
        'Tài khoản vừa đăng nhập từ một trình duyệt mới. Kiểm tra bảo mật nếu không phải bạn.',
      targetType: 'account',
      targetId: account.id,
      conditionActive: true,
    });
  }
  if (!known.has(deviceHash)) {
    known.set(deviceHash, { failedLoginAttempts: 0, lockoutUntilMs: null });
  }
  store.knownDevices.set(account.id, known);

  const accessToken = signJwt({
    iss: 'Pumo',
    aud: 'Pumo',
    sub: account.id,
    sid: sessionId,
    role: account.role,
    exp: Math.floor(expiresMs / 1000),
  });

  const cookieHeader = `pumo-device=${deviceId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
  return { accessToken, expiresAt, sessionId, cookieHeader, deviceId };
}

/** Revokes one session or all sessions owned by an account.
 * @param store Mock API state store.
 * @param accountId Owner account UUID.
 * @param sessionId Optional specific session UUID (null revokes all).
 * @returns Number of revoked sessions.
 */
export function revokeSessions(store, accountId, sessionId = null) {
  const revokedAt = store.nowIso();
  let count = 0;
  for (const session of store.sessions.values()) {
    if (session.accountId !== accountId || session.revokedAt) {
      continue;
    }
    if (sessionId === null || session.id === sessionId) {
      session.revokedAt = revokedAt;
      count += 1;
    }
  }
  return count;
}

/** Authenticates an incoming request bearer token and enforces an optional role.
 * @param store Mock API state store.
 * @param req Incoming HTTP request.
 * @param requiredRole Optional required role ('User' or 'Mod').
 * @returns Authenticated principal metadata.
 */
export function requireAuth(store, req, requiredRole = null) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new MockHttpError(401, '');
  }
  const token = header.slice('Bearer '.length).trim();
  const claims = verifyJwt(token);
  if (!claims || !claims.sub || !claims.sid || !claims.role) {
    throw new MockHttpError(401, '');
  }
  const session = store.sessions.get(claims.sid);
  const account = store.accounts.get(claims.sub);
  if (
    !session ||
    !account ||
    session.accountId !== account.id ||
    session.revokedAt !== null ||
    session.expiresMs <= store.nowMs() ||
    account.locked ||
    account.role !== claims.role
  ) {
    throw new MockHttpError(401, '');
  }
  if (requiredRole && account.role !== requiredRole) {
    throw new MockHttpError(403, '');
  }
  return {
    account,
    session,
    token,
    userId: account.id,
    sessionId: session.id,
    role: account.role,
  };
}
