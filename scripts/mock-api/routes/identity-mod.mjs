/** Purpose: Handle Identity and Moderation HTTP endpoints for the local mock API server. */
import crypto from 'node:crypto';
import {
  createSessionForAccount,
  requireAuth,
  resolveDevice,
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
const RESET_MAX_REQUESTS = 3;
const REGISTER_MAX_DAILY = 10;
const REGISTER_DAY_MS = 24 * 60 * 60 * 1000;
const REGISTER_LIMIT_MESSAGE =
  'Bạn vừa yêu cầu gửi email cho địa chỉ này. Hãy kiểm tra hộp thư hoặc thử lại sau 15 phút.';
const INVALID_OTP = 'Mã xác thực sai hoặc hết hạn.';
const OTP_MAX_ATTEMPTS = 3;
const MAX_FAILED_LOGINS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_AVATAR_BYTES = 131_072;

const ANOMALY_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_FAILURE_THRESHOLD = 5;

/** Appends one sanitized activity log entry strictly for User accounts.
 * @param store Mock store.
 * @param account Candidate account record.
 * @param event Allowed UserActivityEvents code.
 * @param category Allowed UserActivityCategories code.
 * @param req Incoming HTTP request.
 * @param deviceLabel Optional client device label.
 * @returns Recorded entry timestamp or null when skipped.
 */
function recordUserActivity(store, account, event, category, req, deviceLabel) {
  if (!account || account.role !== 'User') {
    return null;
  }
  const nowIso = store.nowIso();
  const rawIp = req.socket?.remoteAddress;
  store.userActivities.unshift({
    id: crypto.randomUUID(),
    accountId: account.id,
    event,
    category,
    occurredAt: nowIso,
    device:
      typeof deviceLabel === 'string' && deviceLabel.trim()
        ? deviceLabel.trim().slice(0, 120)
        : 'Trình duyệt Web',
    ipAddress:
      typeof rawIp === 'string' && rawIp.trim()
        ? rawIp.trim().slice(0, 45)
        : 'unknown',
  });
  return nowIso;
}

/** Records one sanitized login outcome for a User and coalesces repeated-failure alerts.
 * @param store Mock store.
 * @param account Matched User account.
 * @param success Whether the login succeeded.
 * @param req Incoming request.
 * @param deviceLabel Client device label.
 * @returns Nothing.
 */
function recordLoginActivity(store, account, success, req, deviceLabel) {
  if (!account || account.role !== 'User') {
    return;
  }
  const nowMs = store.nowMs();
  const nowIso = recordUserActivity(
    store,
    account,
    success ? 'login-success' : 'login-failure',
    'authentication',
    req,
    deviceLabel,
  );
  if (success || !nowIso) {
    return;
  }
  const resolvedMs = store.modAlerts.reduce(
    /** Finds the latest resolution time for this User and alert kind. @param latest Latest time so far. @param a Candidate alert. @returns Latest time in milliseconds. */
    (latest, a) =>
      a.accountId === account.id &&
      a.kind === 'repeated-login-failure' &&
      a.resolvedAt
        ? Math.max(latest, Date.parse(a.resolvedAt))
        : latest,
    0,
  );
  const recent = store.userActivities.filter(
    /** Selects recent login-failure events for the target User within the 10-minute rolling window.
     * @param row Activity log row.
     * @returns Match flag.
     */
    (row) =>
      row.accountId === account.id &&
      row.event === 'login-failure' &&
      nowMs - Date.parse(row.occurredAt) <= ANOMALY_WINDOW_MS &&
      Date.parse(row.occurredAt) > resolvedMs,
  ).length;
  if (recent < LOGIN_FAILURE_THRESHOLD) {
    return;
  }
  const open = store.modAlerts.find(
    /** Finds an existing pending repeated-login-failure alert for the same User.
     * @param a Candidate security alert.
     * @returns Match flag.
     */
    (a) =>
      a.accountId === account.id &&
      a.kind === 'repeated-login-failure' &&
      a.status === 'pending',
  );
  if (open) {
    open.count = recent;
    open.lastSeenAt = nowIso;
    return;
  }
  store.modAlerts.unshift({
    id: crypto.randomUUID(),
    accountId: account.id,
    kind: 'repeated-login-failure',
    count: recent,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    status: 'pending',
    resolvedByModId: null,
    resolutionReason: null,
    resolvedAt: null,
  });
}

/** Detects supported image MIME type from raw binary magic bytes.
 * @param bytes Buffer containing image bytes.
 * @returns Detected MIME type or null.
 */
function detectAvatarContentType(bytes) {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/** Reads a 24-bit unsigned little-endian integer.
 * @param bytes Buffer containing image bytes.
 * @param offset Start offset.
 * @returns Unsigned 24-bit integer.
 */
function readUInt24LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

/** Reads dimensions from a WebP VP8 lossy chunk header at chunkOffset.
 * @param bytes Image buffer slice up to chunk payload end.
 * @param chunkOffset Offset of FourCC "VP8 ".
 * @returns Dimensions or null.
 */
function readVp8At(bytes, chunkOffset) {
  if (
    chunkOffset + 18 > bytes.length ||
    (bytes[chunkOffset + 8] & 0x01) !== 0 ||
    bytes[chunkOffset + 11] !== 0x9d ||
    bytes[chunkOffset + 12] !== 0x01 ||
    bytes[chunkOffset + 13] !== 0x2a
  ) {
    return null;
  }
  return {
    width: bytes.readUInt16LE(chunkOffset + 14) & 0x3fff,
    height: bytes.readUInt16LE(chunkOffset + 16) & 0x3fff,
  };
}

/** Reads dimensions from a WebP VP8L lossless chunk header at chunkOffset.
 * @param bytes Image buffer slice up to chunk payload end.
 * @param chunkOffset Offset of FourCC "VP8L".
 * @returns Dimensions or null.
 */
function readVp8LAt(bytes, chunkOffset) {
  if (chunkOffset + 13 > bytes.length || bytes[chunkOffset + 8] !== 0x2f) {
    return null;
  }
  const packed = bytes.readUInt32LE(chunkOffset + 9);
  return {
    width: (packed & 0x3fff) + 1,
    height: ((packed >>> 14) & 0x3fff) + 1,
  };
}

/** Reads declared frame dimensions for PNG, JPEG or WebP avatar images (matching AvatarImageInspector.cs).
 * @param bytes Raw image bytes.
 * @param contentType Detected MIME type.
 * @returns `{ width, height }` or null when unreadable or animated WebP.
 */
function readAvatarDimensions(bytes, contentType) {
  if (contentType === 'image/png') {
    if (
      bytes.length < 24 ||
      bytes.subarray(12, 16).toString('ascii') !== 'IHDR'
    ) {
      return null;
    }
    return {
      width: bytes.readInt32BE(16),
      height: bytes.readInt32BE(20),
    };
  }

  if (contentType === 'image/jpeg') {
    let offset = 2;
    while (offset + 1 < bytes.length && bytes[offset] === 0xff) {
      const marker = bytes[offset + 1];
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      offset += 2;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }
      if (marker === 0xd9 || marker === 0xda || offset + 2 > bytes.length) {
        return null;
      }
      const length = bytes.readUInt16BE(offset);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        if (length < 7 || offset + 7 > bytes.length) return null;
        return {
          width: bytes.readUInt16BE(offset + 5),
          height: bytes.readUInt16BE(offset + 3),
        };
      }
      if (length < 2) return null;
      offset += length;
    }
    return null;
  }

  if (contentType === 'image/webp') {
    if (bytes.length < 25) return null;
    const chunk = bytes.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8L') return readVp8LAt(bytes, 12);
    if (bytes.length < 30) return null;
    if (chunk === 'VP8 ') return readVp8At(bytes, 12);
    if (chunk !== 'VP8X') return null;
    if (bytes.readUInt32LE(16) !== 10 || (bytes[20] & 0x02) !== 0) {
      return null;
    }
    const canvasW = readUInt24LE(bytes, 24) + 1;
    const canvasH = readUInt24LE(bytes, 27) + 1;
    let offset = 30;
    while (offset + 8 <= bytes.length) {
      const subChunk = bytes.subarray(offset, offset + 4).toString('ascii');
      const subSize = bytes.readUInt32LE(offset + 4);
      const payloadEnd = offset + 8 + subSize;
      if (payloadEnd > bytes.length) return null;
      const slice = bytes.subarray(0, payloadEnd);
      if (subChunk === 'VP8 ') {
        const frame = readVp8At(slice, offset);
        return frame && frame.width > 0 && frame.height > 0
          ? {
              width: Math.max(canvasW, frame.width),
              height: Math.max(canvasH, frame.height),
            }
          : null;
      }
      if (subChunk === 'VP8L') {
        const frame = readVp8LAt(slice, offset);
        return frame && frame.width > 0 && frame.height > 0
          ? {
              width: Math.max(canvasW, frame.width),
              height: Math.max(canvasH, frame.height),
            }
          : null;
      }
      offset = payloadEnd + (subSize & 1);
    }
    return null;
  }

  return null;
}

/** Reads the multipart 'file' part bytes from an incoming Node HTTP request.
 * @param req Incoming HTTP request.
 * @returns Raw Buffer of the uploaded file part.
 */
async function readMultipartFile(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 262_144) {
      throw new MockHttpError(413, 'Ảnh vượt quá 128 KiB sau khi nén.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks);
  const contentType = String(req.headers['content-type'] ?? '');
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!boundaryMatch) {
    return raw;
  }
  const boundary = Buffer.from(`--${boundaryMatch[1] ?? boundaryMatch[2]}`);
  const headerSep = Buffer.from('\r\n\r\n');
  let cursor = raw.indexOf(boundary);
  while (cursor !== -1) {
    const partStart = cursor + boundary.length;
    if (raw[partStart] === 0x2d && raw[partStart + 1] === 0x2d) {
      break;
    }
    const nextBoundary = raw.indexOf(boundary, partStart);
    if (nextBoundary === -1) break;
    const headerEnd = raw.indexOf(headerSep, partStart);
    if (headerEnd !== -1 && headerEnd < nextBoundary) {
      const headersText = raw.subarray(partStart, headerEnd).toString('utf8');
      if (/name="file"/i.test(headersText)) {
        // Trim trailing CRLF immediately before boundary
        let bodyEnd = nextBoundary;
        if (
          bodyEnd >= 2 &&
          raw[bodyEnd - 2] === 0x0d &&
          raw[bodyEnd - 1] === 0x0a
        ) {
          bodyEnd -= 2;
        }
        return raw.subarray(headerEnd + 4, bodyEnd);
      }
    }
    cursor = nextBoundary;
  }
  return Buffer.alloc(0);
}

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

/** Resets failed login counters and temporary lockout window.
 * @param failures Target account or known device.
 * @returns Nothing.
 */
function clearLoginFailures(failures) {
  failures.failedLoginAttempts = 0;
  failures.lockoutUntilMs = null;
}

/** Hashes a registration key without retaining the raw IP or browser identifier.
 * @param domain Client or device scope.
 * @param email Normalized email address.
 * @param value Optional identifier.
 * @returns Scoped hash or null for an absent identifier.
 */
function registrationHash(domain, email, value) {
  return value
    ? crypto
        .createHash('sha256')
        .update(`pumo.register.${domain}.v1:${email}:${value}`)
        .digest('hex')
    : null;
}

/** Groups socket addresses by IPv4 address or the first 48 bits of IPv6.
 * @param address Remote socket address.
 * @returns Normalized client partition.
 */
function clientPartition(address) {
  if (!address) return 'unknown';
  if (address.startsWith('::ffff:') && address.includes('.'))
    return address.slice(7);
  if (!address.includes(':')) return address;
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const parts = [
    ...left,
    ...Array(8 - left.length - right.length).fill('0'),
    ...right,
  ];
  return `v6:${parts[0].padStart(4, '0')}${parts[1].padStart(4, '0')}${parts[2].padStart(4, '0')}`;
}

/** Checks stored challenges for the purpose-specific rolling limits.
 * @param store Mock API store.
 * @param email Normalized email address.
 * @param purpose Registration or recovery.
 * @param clientKeyHash Nullable registration client partition hash.
 * @returns Whether another delivery is allowed.
 */
function canRequestOtp(store, email, purpose, clientKeyHash = null) {
  const now = store.nowMs();
  let count = 0;
  for (const challenge of store.otpChallenges) {
    if (challenge.email !== email || challenge.purpose !== purpose) continue;
    const age = now - challenge.createdMs;
    if (purpose === 'reset') {
      if (age < OTP_RATE_WINDOW_MS && ++count >= RESET_MAX_REQUESTS)
        return false;
    } else {
      if (age < OTP_RATE_WINDOW_MS && challenge.clientKeyHash === clientKeyHash)
        return false;
      if (age < REGISTER_DAY_MS && ++count >= REGISTER_MAX_DAILY) return false;
    }
  }
  return true;
}

/** Consumes an OTP and clears any pending registration credentials.
 * @param challenge Stored challenge.
 * @returns Nothing.
 */
function consumeOtp(challenge) {
  challenge.used = true;
  delete challenge.name;
  delete challenge.password;
}

/** Validates and normalizes a 6-digit ASCII OTP code.
 * @param code Submitted 6-digit OTP code.
 * @returns Trimmed 6-digit ASCII OTP code.
 */
function requireValidOtpCode(code) {
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code.trim())) {
    throw validationError('code', 'Mã xác thực phải gồm đúng 6 chữ số.');
  }
  return code.trim();
}

/** Finds and validates an active OTP challenge for confirmation.
 * @param store Mock API store.
 * @param email Lowercase email string.
 * @param purpose Challenge purpose ('register' or 'reset').
 * @param code Submitted 6-digit OTP code.
 * @param deviceHash Registration browser binding or null.
 * @returns Validated challenge object.
 */
function verifyOtpChallenge(store, email, purpose, code, deviceHash = null) {
  const normalizedCode = requireValidOtpCode(code);
  let latest = null;
  for (let i = store.otpChallenges.length - 1; i >= 0; i -= 1) {
    const candidate = store.otpChallenges[i];
    if (
      candidate.email === email &&
      candidate.purpose === purpose &&
      candidate.deviceHash === deviceHash &&
      !candidate.used
    ) {
      latest = candidate;
      break;
    }
  }
  if (!latest || latest.expiresMs <= store.nowMs()) {
    throw domainError(INVALID_OTP);
  }
  if (latest.code !== normalizedCode) {
    latest.attempts += 1;
    if (latest.attempts >= OTP_MAX_ATTEMPTS) consumeOtp(latest);
    throw domainError(INVALID_OTP);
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
    sendJson(res, 200, { clientId: store.googleClientId ?? null });
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/identity/zalo/config') {
    sendJson(res, 200, { enabled: Boolean(store.zaloEnabled) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/zalo/start') {
    if (!store.zaloEnabled) {
      throw new MockHttpError(503, 'Đăng nhập Zalo chưa được cấu hình.');
    }
    const body = await readJsonBody(req);
    const mode =
      typeof body.mode === 'string' && body.mode.toLowerCase() === 'link'
        ? 'link'
        : 'login';
    const redirectUri =
      typeof body.redirectUri === 'string' ? body.redirectUri.trim() : '';
    if (!redirectUri) {
      throw domainError('Redirect URI Zalo không hợp lệ.');
    }
    let ownerId = null;
    if (mode === 'link') {
      const auth = requireAuth(store, req, 'User');
      ownerId = auth.account.id;
    }
    const state = `zalo-state-${crypto.randomBytes(8).toString('hex')}`;
    const codeVerifier = crypto
      .randomBytes(32)
      .toString('base64url')
      .slice(0, 43);
    store.zaloStates.set(state, { mode, ownerId, redirectUri, codeVerifier });
    res.setHeader(
      'Set-Cookie',
      `pumo-zalo-pkce=${encodeURIComponent(codeVerifier)}; Path=/api/v1/identity/zalo; HttpOnly; SameSite=Lax; Max-Age=600`,
    );
    sendJson(res, 200, {
      authorizeUrl: `https://oauth.zaloapp.com/v4/permission?redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`,
      state,
      codeVerifier,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/zalo/complete') {
    if (!store.zaloEnabled) {
      throw new MockHttpError(503, 'Đăng nhập Zalo chưa được cấu hình.');
    }
    const body = await readJsonBody(req);
    const cookieHeader = String(req.headers.cookie ?? '');
    const pkceMatch = cookieHeader.match(/(?:^|;\s*)pumo-zalo-pkce=([^;]+)/);
    const verifier =
      (typeof body.codeVerifier === 'string' && body.codeVerifier.trim()) ||
      (pkceMatch ? decodeURIComponent(pkceMatch[1]) : '');
    const pending = store.zaloStates.get(body.state);
    if (
      !pending ||
      pending.mode !== 'login' ||
      pending.redirectUri !== body.redirectUri ||
      pending.codeVerifier !== verifier
    ) {
      throw domainError(
        'Phiên xác thực Zalo đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.',
      );
    }
    store.zaloStates.delete(body.state);
    const verified = store.zaloCodes.get(body.code);
    if (!verified || !verified.subject) {
      throw new MockHttpError(401, '');
    }
    let account = null;
    for (const candidate of store.accounts.values()) {
      if (candidate.zaloSubject === verified.subject) {
        account = candidate;
        break;
      }
    }
    if (!account) {
      const digest = crypto
        .createHash('sha256')
        .update(`pumo.zalo.email.v1:${verified.subject}`)
        .digest('hex')
        .slice(0, 16);
      account = {
        id: crypto.randomUUID(),
        email: `zalo-${digest}@zalo.pumo.invalid`,
        name:
          typeof verified.name === 'string' && verified.name.trim()
            ? verified.name.trim().slice(0, 100)
            : 'Người dùng Zalo',
        password: '',
        role: 'User',
        locked: false,
        zaloSubject: verified.subject,
      };
      store.accounts.set(account.id, account);
      store.bucket(account.id);
    }
    if (account.role !== 'User' || account.locked) {
      throw new MockHttpError(401, '');
    }
    const session = createSessionForAccount(
      store,
      account,
      resolveDevice(store, account, req),
      body.deviceLabel,
    );
    recordLoginActivity(store, account, true, req, body.deviceLabel);
    sendJson(res, 200, {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/zalo/link') {
    if (!store.zaloEnabled) {
      throw new MockHttpError(503, 'Đăng nhập Zalo chưa được cấu hình.');
    }
    const auth = requireAuth(store, req, 'User');
    const body = await readJsonBody(req);
    const cookieHeader = String(req.headers.cookie ?? '');
    const pkceMatch = cookieHeader.match(/(?:^|;\s*)pumo-zalo-pkce=([^;]+)/);
    const verifier =
      (typeof body.codeVerifier === 'string' && body.codeVerifier.trim()) ||
      (pkceMatch ? decodeURIComponent(pkceMatch[1]) : '');
    const pending = store.zaloStates.get(body.state);
    if (
      !pending ||
      pending.mode !== 'link' ||
      pending.ownerId !== auth.account.id ||
      pending.redirectUri !== body.redirectUri ||
      pending.codeVerifier !== verifier
    ) {
      throw domainError(
        'Phiên xác thực Zalo đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.',
      );
    }
    store.zaloStates.delete(body.state);
    const verified = store.zaloCodes.get(body.code);
    if (!verified || !verified.subject) {
      throw domainError('Không thể xác thực tài khoản Zalo.');
    }
    for (const candidate of store.accounts.values()) {
      if (
        candidate.id !== auth.account.id &&
        candidate.zaloSubject === verified.subject
      ) {
        throw domainError(
          'Tài khoản Zalo này đã được liên kết với một tài khoản Pumo khác.',
        );
      }
    }
    auth.account.zaloSubject = verified.subject;
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/v1/identity/zalo/link') {
    const auth = requireAuth(store, req, 'User');
    if (
      auth.account.zaloSubject &&
      !auth.account.password &&
      !auth.account.googleSubject &&
      !auth.account.telegramSubject
    ) {
      throw domainError(
        'Cần thiết lập mật khẩu hoặc liên kết Google/Telegram trước khi hủy liên kết Zalo.',
      );
    }
    auth.account.zaloSubject = null;
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/identity/telegram/config') {
    if (!store.telegramBotEnabled) {
      sendJson(res, 200, { enabled: false });
      return true;
    }
    sendJson(res, 200, {
      enabled: true,
      botId: '123456789',
      botUsername: 'PumiBot',
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/telegram/complete') {
    if (!store.telegramBotEnabled) {
      throw new MockHttpError(503, 'Đăng nhập Telegram chưa được cấu hình.');
    }
    const body = await readJsonBody(req);
    const tgId = String(body.id ?? '').trim();
    if (!tgId || !body.hash) {
      throw new MockHttpError(401, '');
    }
    let account = null;
    for (const candidate of store.accounts.values()) {
      if (candidate.telegramSubject === tgId) {
        account = candidate;
        break;
      }
    }
    if (!account) {
      const id = crypto.randomUUID();
      account = {
        id,
        email: `tg-${id.replace(/-/g, '')}@telegram.pumo.invalid`,
        name:
          [body.firstName, body.lastName].filter(Boolean).join(' ').trim() ||
          'Người dùng Telegram',
        password: '',
        role: 'User',
        locked: false,
        telegramSubject: tgId,
      };
      store.accounts.set(account.id, account);
      store.bucket(account.id);
    }
    if (account.role !== 'User' || account.locked) {
      throw new MockHttpError(401, '');
    }
    const session = createSessionForAccount(
      store,
      account,
      resolveDevice(store, account, req),
      body.deviceLabel,
    );
    recordLoginActivity(store, account, true, req, body.deviceLabel);
    sendJson(res, 200, {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/telegram/link') {
    if (!store.telegramBotEnabled) {
      throw new MockHttpError(503, 'Đăng nhập Telegram chưa được cấu hình.');
    }
    const auth = requireAuth(store, req, 'User');
    const body = await readJsonBody(req);
    const tgId = String(body.id ?? '').trim();
    if (!tgId || !body.hash) {
      throw domainError('Không thể xác thực tài khoản Telegram.');
    }
    for (const candidate of store.accounts.values()) {
      if (
        candidate.id !== auth.account.id &&
        candidate.telegramSubject === tgId
      ) {
        throw domainError(
          'Tài khoản Telegram này đã được liên kết với một tài khoản Pumo khác.',
        );
      }
    }
    auth.account.telegramSubject = tgId;
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/v1/identity/telegram/link') {
    const auth = requireAuth(store, req, 'User');
    if (
      auth.account.telegramSubject &&
      !auth.account.password &&
      !auth.account.googleSubject &&
      !auth.account.zaloSubject
    ) {
      throw domainError(
        'Cần thiết lập mật khẩu hoặc liên kết Google/Zalo trước khi hủy liên kết Telegram.',
      );
    }
    auth.account.telegramSubject = null;
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/google') {
    if (!store.googleClientId) {
      throw new MockHttpError(503, 'Mock HTTP chưa cấu hình đăng nhập Google.');
    }
    const body = await readJsonBody(req);
    const credential =
      typeof body.credential === 'string' ? body.credential.trim() : '';
    if (!credential || credential.length > 16384) {
      throw new MockHttpError(401, '');
    }
    const verified = store.googleTokens.get(credential);
    if (
      !verified ||
      verified.emailVerified === false ||
      !verified.subject ||
      !verified.email
    ) {
      throw new MockHttpError(401, '');
    }
    const normalizedEmail = verified.email.trim().toLowerCase();
    const authoritative =
      verified.authoritative ??
      (normalizedEmail.endsWith('@gmail.com') ||
        normalizedEmail.endsWith('@googlemail.com'));
    let account = null;
    for (const candidate of store.accounts.values()) {
      if (candidate.googleSubject === verified.subject) {
        account = candidate;
        break;
      }
    }
    if (!account) {
      if (!authoritative) {
        throw domainError(
          'Đăng nhập bằng Google chỉ hỗ trợ tài khoản Gmail hoặc Google Workspace.',
        );
      }
      account = findAccountByEmail(store, normalizedEmail);
      if (!account) {
        account = {
          id: crypto.randomUUID(),
          email: normalizedEmail,
          name:
            typeof verified.name === 'string' && verified.name.trim()
              ? verified.name.trim().slice(0, 100)
              : normalizedEmail.split('@')[0],
          password: '',
          role: 'User',
          locked: false,
          googleSubject: verified.subject,
        };
        store.accounts.set(account.id, account);
        store.bucket(account.id);
      } else if (
        account.role !== 'User' ||
        account.locked ||
        account.googleSubject
      ) {
        if (account.role === 'User') {
          recordLoginActivity(store, account, false, req, body.deviceLabel);
        }
        throw new MockHttpError(401, '');
      } else {
        account.googleSubject = verified.subject;
      }
    }
    if (account.role !== 'User' || account.locked) {
      if (account.role === 'User') {
        recordLoginActivity(store, account, false, req, body.deviceLabel);
      }
      throw new MockHttpError(401, '');
    }
    const session = createSessionForAccount(
      store,
      account,
      resolveDevice(store, account, req),
      body.deviceLabel,
    );
    recordLoginActivity(store, account, true, req, body.deviceLabel);
    sendJson(
      res,
      200,
      { accessToken: session.accessToken, expiresAt: session.expiresAt },
      { 'Set-Cookie': session.cookieHeader, 'X-Pumo-Device': session.deviceId },
    );
    return true;
  }

  if (
    method === 'POST' &&
    pathname === '/api/v1/identity/registration/request'
  ) {
    const body = await readJsonBody(req);
    const email = requireValidEmail(body.email);
    const password = requireValidPassword(body.password, 'password');
    const name = requireTrimmedText(body.name ?? '', 'name', 100, 'Họ tên');
    const clientKeyHash = registrationHash(
      'client',
      email,
      clientPartition(req.socket.remoteAddress),
    );
    const deviceHash = registrationHash(
      'device',
      email,
      req.headers['x-pumo-device'],
    );
    if (!canRequestOtp(store, email, 'register', clientKeyHash)) {
      throw domainError(REGISTER_LIMIT_MESSAGE);
    }
    const warning = Boolean(findAccountByEmail(store, email));
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const nowMs = store.nowMs();
    for (const challenge of store.otpChallenges) {
      if (
        challenge.email === email &&
        challenge.purpose === 'register' &&
        challenge.deviceHash === deviceHash
      ) {
        consumeOtp(challenge);
      }
    }
    store.otpChallenges.push({
      email,
      purpose: 'register',
      clientKeyHash,
      deviceHash,
      ...(warning ? { warning: true } : { code, name, password }),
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
    const deviceHash = registrationHash(
      'device',
      email,
      req.headers['x-pumo-device'],
    );
    const challenge = verifyOtpChallenge(
      store,
      email,
      'register',
      body.code,
      deviceHash,
    );
    if (findAccountByEmail(store, email)) {
      consumeOtp(challenge);
      throw domainError(INVALID_OTP);
    }
    const account = {
      id: crypto.randomUUID(),
      email,
      name: challenge.name,
      password: challenge.password,
      role: 'User',
      locked: false,
    };
    for (const other of store.otpChallenges) {
      if (other.email === email && other.purpose === 'register')
        consumeOtp(other);
    }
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
    if (!canRequestOtp(store, email, 'reset')) {
      sendNoContent(res);
      return true;
    }
    const account = findAccountByEmail(store, email);
    if (!account || account.role !== 'User' || account.locked) {
      sendNoContent(res);
      return true;
    }
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const nowMs = store.nowMs();
    for (const challenge of store.otpChallenges) {
      if (challenge.email === email && challenge.purpose === 'reset') {
        consumeOtp(challenge);
      }
    }
    store.otpChallenges.push({
      email,
      purpose: 'reset',
      deviceHash: null,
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
    const code = requireValidOtpCode(body.code);
    const newPassword = requireValidPassword(body.newPassword, 'newPassword');
    const account = findAccountByEmail(store, email);
    if (!account || account.role !== 'User' || account.locked) {
      throw domainError(INVALID_OTP);
    }
    verifyOtpChallenge(store, email, 'reset', code);
    account.password = newPassword;
    clearLoginFailures(account);
    for (const device of store.knownDevices.get(account.id)?.values() ?? []) {
      clearLoginFailures(device);
    }
    revokeSessions(store, account.id, null);
    recordUserActivity(
      store,
      account,
      'password-reset',
      'authentication',
      req,
      body.deviceLabel,
    );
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
    if (!password || password.length > 256) {
      throw new MockHttpError(401, '');
    }
    const account = findAccountByEmail(store, email);
    const expectedRole = moderator ? 'Mod' : 'User';
    if (!account || account.role !== expectedRole) {
      throw new MockHttpError(401, '');
    }
    if (account.locked) {
      if (account.role === 'User' && !moderator) {
        recordLoginActivity(store, account, false, req, body.deviceLabel);
      }
      throw new MockHttpError(401, '');
    }

    const nowMs = store.nowMs();
    const device = resolveDevice(store, account, req);
    const failures = device.failures ?? account;

    if (account.role === 'User') {
      if ((failures.lockoutUntilMs ?? 0) > nowMs) {
        if (!account.password || account.password !== password) {
          recordLoginActivity(store, account, false, req, body.deviceLabel);
          throw new MockHttpError(401, '');
        }
        throw domainError(
          'Tài khoản tạm thời bị khóa 15 phút do nhập sai mật khẩu quá nhiều lần.',
        );
      }

      if (failures.lockoutUntilMs != null) {
        clearLoginFailures(failures);
      }
    }

    if (!account.password || account.password !== password) {
      if (account.role === 'User') {
        failures.failedLoginAttempts = (failures.failedLoginAttempts ?? 0) + 1;

        if (failures.failedLoginAttempts >= MAX_FAILED_LOGINS) {
          failures.lockoutUntilMs = nowMs + LOGIN_LOCKOUT_MS;
        }
        recordLoginActivity(store, account, false, req, body.deviceLabel);
      }

      throw new MockHttpError(401, '');
    }

    clearLoginFailures(failures);
    const session = createSessionForAccount(
      store,
      account,
      device,
      body.deviceLabel,
    );
    if (account.role === 'User') {
      recordLoginActivity(store, account, true, req, body.deviceLabel);
    }
    sendJson(
      res,
      200,
      { accessToken: session.accessToken, expiresAt: session.expiresAt },
      { 'Set-Cookie': session.cookieHeader, 'X-Pumo-Device': session.deviceId },
    );
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/identity/logout') {
    const auth = requireAuth(store, req);
    const body = await readJsonBody(req, true);
    revokeSessions(store, auth.userId, body.allDevices ? null : auth.sessionId);
    recordUserActivity(
      store,
      auth.account,
      'logout',
      'authentication',
      req,
      auth.session?.deviceLabel,
    );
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
    recordUserActivity(
      store,
      auth.account,
      'logout',
      'authentication',
      req,
      auth.session?.deviceLabel,
    );
    sendNoContent(res);
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/v1/identity/sessions') {
    const auth = requireAuth(store, req);
    const keepCurrent = url.searchParams.get('keepCurrent') === 'true';
    let revoked = 0;
    if (keepCurrent) {
      const revokedAt = store.nowIso();
      for (const session of store.sessions.values()) {
        if (
          session.accountId === auth.userId &&
          session.revokedAt === null &&
          session.id !== auth.sessionId
        ) {
          session.revokedAt = revokedAt;
          revoked++;
        }
      }
    } else {
      revoked = revokeSessions(store, auth.userId, null);
    }
    if (revoked > 0)
      recordUserActivity(
        store,
        auth.account,
        'logout',
        'authentication',
        req,
        auth.session?.deviceLabel,
      );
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
    auth.account.name = requireTrimmedText(body.name, 'name', 100, 'Họ tên');
    recordUserActivity(
      store,
      auth.account,
      'profile-update',
      'profile',
      req,
      auth.session?.deviceLabel,
    );
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/identity/profile/avatar') {
    const auth = requireAuth(store, req);
    const bytes = await readMultipartFile(req);
    if (bytes.length > MAX_AVATAR_BYTES) {
      throw new MockHttpError(413, 'Ảnh vượt quá 128 KiB sau khi nén.');
    }
    const contentType = detectAvatarContentType(bytes);
    if (!contentType) {
      throw new MockHttpError(415, 'Chọn ảnh JPG, PNG hoặc WebP.');
    }
    const dims = readAvatarDimensions(bytes, contentType);
    if (!dims || dims.width <= 0 || dims.height <= 0) {
      throw new MockHttpError(
        415,
        'Không đọc được kích thước ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP khác.',
      );
    }
    if (dims.width > 1024 || dims.height > 1024) {
      throw new MockHttpError(413, 'Ảnh vượt quá 1024×1024 điểm ảnh.');
    }
    const updatedAt = store.nowIso();
    store.avatars.set(auth.userId, { contentType, bytes, updatedAt });
    auth.account.avatarUpdatedAt = updatedAt;
    recordUserActivity(
      store,
      auth.account,
      'profile-update',
      'profile',
      req,
      auth.session?.deviceLabel,
    );
    sendJson(res, 200, toAccountSummary(auth.account));
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/identity/profile/avatar') {
    const auth = requireAuth(store, req);
    const avatar = store.avatars.get(auth.userId);
    if (!avatar) {
      throw new MockHttpError(404, '');
    }
    const hashPrefix = crypto
      .createHash('sha256')
      .update(avatar.bytes)
      .digest('hex')
      .slice(0, 16);
    const etag = `"${Date.parse(avatar.updatedAt)}-${hashPrefix}"`;
    const ifNoneMatch = String(req.headers['if-none-match'] ?? '');
    if (
      ifNoneMatch &&
      ifNoneMatch
        .split(',')
        .map(
          /** Normalizes one If-None-Match tag. @param tag Raw tag. @returns Normalized tag. */ (
            tag,
          ) => tag.trim().replace(/^W\//, ''),
        )
        .some(
          /** Checks ETag match. @param tag Candidate tag. @returns Match flag. */ (
            tag,
          ) => tag === '*' || tag === etag,
        )
    ) {
      res.writeHead(304, {
        ETag: etag,
        'Cache-Control': 'private, max-age=0, must-revalidate',
      });
      res.end();
      return true;
    }
    res.writeHead(200, {
      'Content-Type': avatar.contentType,
      'Content-Length': String(avatar.bytes.length),
      ETag: etag,
      'Cache-Control': 'private, max-age=0, must-revalidate',
    });
    res.end(avatar.bytes);
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/v1/identity/profile/avatar') {
    const auth = requireAuth(store, req);
    store.avatars.delete(auth.userId);
    auth.account.avatarUpdatedAt = null;
    recordUserActivity(
      store,
      auth.account,
      'profile-update',
      'profile',
      req,
      auth.session?.deviceLabel,
    );
    sendNoContent(res);
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/identity/password') {
    const auth = requireAuth(store, req);
    const body = await readJsonBody(req);
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!auth.account.password) {
      throw domainError(
        'Tài khoản chưa có mật khẩu. Vui lòng sử dụng chức năng Quên mật khẩu để thiết lập mật khẩu qua OTP.',
      );
    }
    if (currentPassword !== auth.account.password) {
      throw domainError('Mật khẩu hiện tại không đúng.');
    }
    const newPassword = requireValidPassword(body.newPassword, 'newPassword');
    auth.account.password = newPassword;
    clearLoginFailures(auth.account);
    revokeSessions(store, auth.userId, null);
    recordUserActivity(
      store,
      auth.account,
      'password-change',
      'authentication',
      req,
      auth.session?.deviceLabel,
    );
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
    accounts.sort(
      /** Sorts moderator directory accounts alphabetically by email.
       * @param a First account summary.
       * @param b Second account summary.
       * @returns Sort comparator result.
       */
      (a, b) => a.email.localeCompare(b.email),
    );
    sendJson(res, 200, accounts.slice(0, 100));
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
    sendJson(
      res,
      200,
      ordered.slice(0, 100).map(
        /** Enriches a moderation history entry with current actor and target display fields.
         * @param entry Raw moderation history entry.
         * @returns Enriched moderation history DTO.
         */
        (entry) => ({
          ...entry,
          modName: store.accounts.get(entry.modId)?.name ?? null,
          modEmail: store.accounts.get(entry.modId)?.email ?? null,
          userName: store.accounts.get(entry.userId)?.name ?? null,
          userEmail: store.accounts.get(entry.userId)?.email ?? null,
        }),
      ),
    );
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/mod/activity') {
    requireAuth(store, req, 'Mod');
    const userId = url.searchParams.get('userId');
    const eventKind = url.searchParams.get('eventKind');
    const rawLimit = Number(url.searchParams.get('limit') ?? 100);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, Math.trunc(rawLimit)))
      : 100;
    const rows = store.userActivities
      .filter(
        /** Filters user activity records by optional target userId and eventKind.
         * @param row Stored user activity record.
         * @returns Match flag.
         */
        (row) =>
          (!userId || row.accountId === userId) &&
          (!eventKind || row.event === eventKind),
      )
      .slice(0, limit)
      .map(
        /** Adds account identity to a Mod list row. @param row Stored record. @returns Row with account fields. */ (
          row,
        ) => ({
          ...row,
          accountName: store.accounts.get(row.accountId)?.name ?? null,
          accountEmail: store.accounts.get(row.accountId)?.email ?? null,
        }),
      );
    sendJson(res, 200, rows);
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/mod/alerts') {
    requireAuth(store, req, 'Mod');
    const status = url.searchParams.get('status');
    const rows = store.modAlerts
      .filter(
        /** Filters moderator alerts by optional status query parameter.
         * @param a Stored security alert record.
         * @returns Match flag.
         */
        (a) => !status || a.status === status,
      )
      .sort(
        /** Orders alerts newest first. @param a First alert. @param b Second alert. @returns Sort order. */
        (a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt),
      )
      .slice(0, 200)
      .map(
        /** Adds account identity to a Mod list row. @param row Stored record. @returns Row with account fields. */ (
          row,
        ) => ({
          ...row,
          accountName: store.accounts.get(row.accountId)?.name ?? null,
          accountEmail: store.accounts.get(row.accountId)?.email ?? null,
          accountLocked: Boolean(store.accounts.get(row.accountId)?.locked),
        }),
      );
    sendJson(res, 200, rows);
    return true;
  }

  const alertMatch = pathname.match(
    /^\/api\/v1\/mod\/alerts\/([^/]+)\/resolution$/,
  );
  if (method === 'PUT' && alertMatch) {
    const auth = requireAuth(store, req, 'Mod');
    const alertId = alertMatch[1];
    if (!isUuid(alertId)) {
      throw validationError('id', 'Mã cảnh báo không hợp lệ.');
    }
    const body = await readJsonBody(req);
    if (body.decision !== 'lock' && body.decision !== 'dismiss') {
      throw validationError('decision', 'Quyết định xử lý không hợp lệ.');
    }
    const reason = requireTrimmedText(body.reason, 'reason', 500, 'Lý do');
    const alert = store.modAlerts.find(
      /** Finds the target moderator alert by ID.
       * @param a Stored security alert record.
       * @returns Match flag.
       */
      (a) => a.id === alertId,
    );
    if (!alert) {
      throw domainError('Không tìm thấy cảnh báo.');
    }
    if (alert.status !== 'pending') {
      throw domainError('Cảnh báo này đã được xử lý.');
    }
    if (body.decision === 'lock') {
      const target = store.accounts.get(alert.accountId);
      if (!target || target.role !== 'User') {
        throw domainError('Không tìm thấy tài khoản người dùng.');
      }
      if (!target.locked) {
        target.locked = true;
        revokeSessions(store, target.id, null);
        store.modHistory.unshift({
          modId: auth.userId,
          userId: target.id,
          locked: true,
          reason,
          createdAt: store.nowIso(),
        });
      }
    }
    alert.status = body.decision === 'lock' ? 'locked' : 'dismissed';
    alert.resolvedByModId = auth.userId;
    alert.resolutionReason = reason;
    alert.resolvedAt = store.nowIso();
    sendJson(res, 200, alert);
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
    const reason = requireTrimmedText(body.reason, 'reason', 500, 'Lý do');
    const target = store.accounts.get(targetId);
    if (!target || target.role !== 'User') {
      throw domainError('Chỉ có thể khóa hoặc mở khóa tài khoản người dùng.');
    }
    if (target.locked === body.locked) {
      sendJson(res, 200, toAccountSummary(target));
      return true;
    }

    target.locked = body.locked;
    if (body.locked) {
      revokeSessions(store, target.id, null);
    } else {
      clearLoginFailures(target);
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
