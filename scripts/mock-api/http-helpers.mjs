/** Purpose: Provide HTTP parsing, validation, RFC 9457 ProblemDetails responses and fault injection for the local mock API server. */
import crypto from 'node:crypto';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_ICONS = new Set([
  'wallet',
  'cash',
  'bank',
  'ewallet',
  'food',
  'shopping',
  'home',
  'travel',
  'target',
]);
const ALLOWED_SOURCE_TYPES = new Set(['cash', 'bank', 'ewallet']);

/** Represents an HTTP error to translate into an API error response. */
export class MockHttpError extends Error {
  /** Constructs a structured HTTP error for the mock API server.
   * @param status HTTP status code.
   * @param detail Vietnamese user-facing detail message.
   * @param errors Optional field-level validation map.
   * @param title Optional RFC 9457 problem title.
   * @returns New error instance.
   */
  constructor(status, detail, errors = undefined, title = undefined) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.errors = errors;
    this.title = title;
  }
}

/** Checks whether a string is a valid canonical UUID.
 * @param value Candidate string.
 * @returns Whether the value matches UUID format.
 */
export function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** Checks whether a string is a valid calendar YYYY-MM-DD date.
 * @param value Candidate string.
 * @returns Whether the value is a valid calendar date.
 */
export function isDateOnly(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Checks whether a string parses as a valid ISO-8601 timestamp.
 * @param value Candidate string.
 * @returns Whether the timestamp is parseable.
 */
export function isValidTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/** Validates an email address according to Pumo rules.
 * @param value Candidate email string.
 * @returns Trimmed lowercase email.
 */
export function requireValidEmail(value) {
  const normalized =
    typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (
    !normalized ||
    normalized.length > 254 ||
    !EMAIL_PATTERN.test(normalized)
  ) {
    throw validationError('email', 'Email không hợp lệ.');
  }
  return normalized;
}

/** Validates a password against the shared Pumo password policy.
 * @param value Candidate password string.
 * @param field Property name for validation errors.
 * @returns Original validated password string.
 */
export function requireValidPassword(value, field = 'password') {
  if (typeof value !== 'string' || value.length < 8 || value.length > 256) {
    throw validationError(
      field,
      'Mật khẩu phải từ 8 ký tự trở lên, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.',
    );
  }
  if (value.includes('\0')) {
    throw validationError(field, 'Mật khẩu chứa ký tự không hợp lệ.');
  }
  const hasUpper = /\p{Lu}/u.test(value);
  const hasLower = /\p{Ll}/u.test(value);
  const hasDigit = /\p{Nd}/u.test(value);
  const hasSymbol = /[\p{P}\p{S}]/u.test(value);
  if (!hasUpper || !hasLower || !hasDigit || !hasSymbol) {
    throw validationError(
      field,
      'Mật khẩu cần chữ hoa, chữ thường, số và ký tự đặc biệt.',
    );
  }
  return value;
}

/** Validates a required trimmed text field within a maximum length.
 * @param value Candidate text.
 * @param field Property name for error reporting.
 * @param maxLength Maximum trimmed length.
 * @param label Vietnamese field label.
 * @returns Trimmed text string.
 */
export function requireTrimmedText(value, field, maxLength, label) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    throw validationError(field, `${label} không được để trống.`);
  }
  if (trimmed.length > maxLength) {
    throw validationError(field, `${label} tối đa ${maxLength} ký tự.`);
  }
  return trimmed;
}

/** Validates an optional hex color string.
 * @param value Candidate hex color.
 * @returns Validated color or undefined when omitted.
 */
export function validateOptionalColor(value) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) {
    throw validationError('color', 'Màu phải có dạng #RRGGBB.');
  }
  return value;
}

/** Validates an optional wallet/goal icon key.
 * @param value Candidate icon identifier.
 * @returns Validated icon key or undefined when omitted.
 */
export function validateOptionalIcon(value) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || !ALLOWED_ICONS.has(value)) {
    throw validationError('icon', 'Biểu tượng không hợp lệ.');
  }
  return value;
}

/** Validates an optional source wallet type.
 * @param value Candidate source type.
 * @returns Validated source type or undefined when omitted.
 */
export function validateOptionalSourceType(value) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || !ALLOWED_SOURCE_TYPES.has(value)) {
    throw validationError('sourceType', 'Loại ví nguồn không hợp lệ.');
  }
  return value;
}

/** Validates a positive safe integer VND amount.
 * @param value Candidate numeric amount.
 * @param field Property name for validation errors.
 * @returns Validated positive integer amount.
 */
export function requirePositiveVnd(value, field = 'amountVnd') {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > 1_000_000_000_000_000
  ) {
    throw validationError(field, 'Số tiền phải là số nguyên dương.');
  }
  return value;
}

/** Validates a non-negative safe integer VND amount.
 * @param value Candidate numeric amount.
 * @param field Property name for validation errors.
 * @returns Validated non-negative integer amount.
 */
export function requireNonNegativeVnd(value, field = 'openingBalanceVnd') {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 1_000_000_000_000_000
  ) {
    throw validationError(field, 'Số dư ban đầu không được âm.');
  }
  return value;
}

/** Builds a 422 validation error matching ASP.NET ValidationProblemDetails.
 * @param field Field name.
 * @param message Vietnamese validation message.
 * @returns MockHttpError instance with status 422.
 */
export function validationError(field, message) {
  return new MockHttpError(
    422,
    message,
    { [field]: [message] },
    'One or more validation errors occurred.',
  );
}

/** Builds a 422 domain rule error matching ASP.NET ProblemDetails.
 * @param message Vietnamese business rule violation message.
 * @returns MockHttpError instance with status 422.
 */
export function domainError(message) {
  return new MockHttpError(422, message, undefined, 'Unprocessable Entity');
}

/** Reads the raw UTF-8 body from an incoming HTTP request.
 * @param req Node IncomingMessage.
 * @param maxBytes Maximum allowed payload bytes.
 * @returns Raw UTF-8 string body.
 */
export function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise(
    /** Collects request stream chunks safely.
     * @param resolve Promise resolve callback.
     * @param reject Promise reject callback.
     * @returns Nothing.
     */
    (resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on(
        'data',
        /** Appends one incoming buffer chunk while enforcing size limits.
         * @param chunk Buffer chunk.
         * @returns Nothing.
         */
        (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            reject(new MockHttpError(400, 'Nội dung yêu cầu vượt giới hạn.'));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        },
      );
      req.on(
        'end',
        /** Finalizes the collected UTF-8 body string.
         * @returns Nothing.
         */
        () => {
          resolve(Buffer.concat(chunks).toString('utf8'));
        },
      );
      req.on(
        'error',
        /** Rejects on stream read failure.
         * @param err Stream error.
         * @returns Nothing.
         */
        (err) => {
          reject(err);
        },
      );
    },
  );
}

/** Parses a JSON object body from an incoming HTTP request.
 * @param req Node IncomingMessage.
 * @param allowEmpty Whether an empty body resolves to an empty object.
 * @returns Parsed JSON value.
 */
export async function readJsonBody(req, allowEmpty = false) {
  const raw = await readRawBody(req);
  if (!raw.trim()) {
    if (allowEmpty) {
      return {};
    }
    throw new MockHttpError(400, 'Thiếu dữ liệu JSON trong yêu cầu.');
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') {
      throw new MockHttpError(400, 'Dữ liệu JSON không hợp lệ.');
    }
    return parsed;
  } catch (failure) {
    if (failure instanceof MockHttpError) {
      throw failure;
    }
    throw new MockHttpError(400, 'JSON không đúng định dạng.');
  }
}

/** Parses cookies from a Cookie header into a key-value record.
 * @param cookieHeader Raw Cookie header value.
 * @returns Parsed cookie map.
 */
export function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) {
    return result;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

/** Sends a JSON HTTP response with UTF-8 content type.
 * @param res Node ServerResponse.
 * @param status HTTP status code.
 * @param payload Serializable JSON payload.
 * @param extraHeaders Optional additional headers.
 * @returns Nothing.
 */
export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/** Sends a 204 No Content response.
 * @param res Node ServerResponse.
 * @param extraHeaders Optional additional headers.
 * @returns Nothing.
 */
export function sendNoContent(res, extraHeaders = {}) {
  res.writeHead(204, {
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end();
}

/** Sends an RFC 9457 ProblemDetails or status response for an error.
 * @param res Node ServerResponse.
 * @param error Caught error object.
 * @returns Nothing.
 */
export function sendError(res, error) {
  if (error instanceof MockHttpError) {
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      if (!error.detail) {
        res.writeHead(error.status);
        res.end();
        return;
      }
      sendJson(res, error.status, {
        title: error.title ?? 'Request Failed',
        status: error.status,
        detail: error.detail,
      });
      return;
    }
    const problem = {
      title: error.title ?? 'Request Failed',
      status: error.status,
      detail: error.detail,
      ...(error.errors ? { errors: error.errors } : {}),
    };
    sendJson(res, error.status, problem);
    return;
  }
  sendJson(res, 500, { error: 'Internal server error' });
}

/** Computes a deterministic SHA-256 hex digest of a canonical JSON payload.
 * @param value Value to hash.
 * @returns Lowercase hex SHA-256 digest.
 */
export function hashPayload(value) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalizeValue(value)))
    .digest('hex');
}

/** Recursively sorts object keys for deterministic serialization.
 * @param value Any JSON-compatible value.
 * @returns Canonicalized value.
 */
function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    const mapped = [];
    for (const item of value) {
      mapped.push(canonicalizeValue(item));
    }
    return mapped;
  }
  if (value !== null && typeof value === 'object') {
    const sorted = {};
    const keys = Object.keys(value).sort();
    for (const key of keys) {
      if (value[key] !== undefined) {
        sorted[key] = canonicalizeValue(value[key]);
      }
    }
    return sorted;
  }
  return value;
}

/** Checks whether a fault rule matches the incoming request method and pathname.
 * @param fault Configured fault entry.
 * @param method HTTP method.
 * @param pathname Request URL pathname.
 * @returns Whether the fault rule should trigger.
 */
export function matchesFault(fault, method, pathname) {
  if (fault.remaining !== undefined && fault.remaining <= 0) {
    return false;
  }
  if (fault.method && fault.method.toUpperCase() !== method.toUpperCase()) {
    return false;
  }
  if (!fault.path) {
    return true;
  }
  if (fault.path.includes('*')) {
    const escaped = fault.path
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]+');
    return new RegExp(`^${escaped}$`).test(pathname);
  }
  return fault.path === pathname;
}

/** Converts a Unix millisecond timestamp to a UTC+7 ISO-8601 string.
 * @param ms Unix timestamp in milliseconds.
 * @returns ISO timestamp with +07:00 offset.
 */
export function toVietnamIso(ms) {
  return new Date(ms + 7 * 3600000).toISOString().replace('Z', '+07:00');
}

/** Formats a DateOnly string shifted by whole calendar days.
 * @param dateOnly Base YYYY-MM-DD date.
 * @param days Signed calendar day offset.
 * @returns Shifted YYYY-MM-DD date.
 */
export function shiftDateOnly(dateOnly, days) {
  const base = new Date(`${dateOnly}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** Adds whole months to a DateOnly anchor, clamping short month ends.
 * @param anchorDate Base YYYY-MM-DD date.
 * @param months Whole months to add.
 * @returns Clamped YYYY-MM-DD date.
 */
export function addMonthsDateOnly(anchorDate, months) {
  const year = Number(anchorDate.slice(0, 4));
  const month = Number(anchorDate.slice(5, 7)) - 1;
  const day = Number(anchorDate.slice(8, 10));
  const target = new Date(Date.UTC(year, month + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}
