/** Purpose: Handle Pumi U501-U506 draft and assistant endpoints with deterministic calculations and UTC+7 daily quota enforcement. */
import crypto from 'node:crypto';
import { requireAuth } from '../auth.mjs';
import {
  domainError,
  isUuid,
  MockHttpError,
  readJsonBody,
  sendJson,
  sendNoContent,
  toVietnamIso,
  validationError,
} from '../http-helpers.mjs';
import { recordManualOrGoalEntry } from '../mutations.mjs';
import { confirmedWalletBalance } from '../state.mjs';

const DAILY_QUOTA = 15;
const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_AMOUNT_VND = 1_000_000_000_000_000;
const RECEIPT_IMAGE_HEADERS = {
  'image/jpeg': Buffer.from([255, 216, 255]),
  'image/png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
};
const AMOUNT_WITH_UNIT =
  /(?<![\d.,])(?<amount>[0-9]+(?:[.,][0-9]+)*)\s*(?<unit>nghìn|ngàn|triệu|k|tr|vnd|đ)(?!\p{L})/iu;
const GROUPED_VND_DIGITS = /^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)$/;
const PLAIN_VND_AMOUNT =
  /(?<![\d.,/-])(?<amount>\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d{4,16})(?![\d.,/\p{L}-])/u;
const EXPENSE_KEYWORDS =
  /(?<!\p{L})(?:chi|mua|tiêu|trả|thanh\s+toán|chuyển(?:\s+khoản)?)(?!\p{L})/iu;
const INCOME_KEYWORDS =
  /(?<!\p{L})(?:thu|nhận|lương|thưởng|hoàn\s+tiền)(?!\p{L})/iu;
const SOURCE_TYPE_ALIASES = new Map([
  ['cash', ['tiền mặt', 'ví tiền mặt']],
  ['bank', ['ngân hàng', 'ví ngân hàng', 'thẻ ngân hàng']],
  ['ewallet', ['ví điện tử', 'tiền điện tử']],
]);
const INTERNAL_TRANSFER_PHRASE =
  /(?<!\p{L})chuyển(?:\s+(?:khoản|trả))?(?!\p{L}).*(?<!\p{L})từ\s+\S.+?\s+(?:sang|qua|vào)\s+\S/iu;
const INTERNAL_TRANSFER_CLARIFY_MSG =
  'Câu này là chuyển tiền giữa hai ví. Pumi không tạo nháp cho chuyển nội bộ; hãy dùng chức năng Chuyển tiền nội bộ.';
const TRANSACTION_SOURCE_PHRASE =
  /(?<!\p{L})(?:từ\s+ví\s+nguồn|bằng\s+ví\s+nguồn|từ\s+ví|bằng\s+ví|ví\s+nguồn|ví|từ)\s+(?!mục\s+đích|mục\s+tiêu|nào|này|đó)(.+?)(?=\s+(?:vào|cho|mục\s+tiêu|mục\s+đích|hạng\s+mục|ngày|hôm|tháng|tuần|\d{1,2}[/-])|[,.?]|$)/iu;
const MEAL_ALIAS =
  /(?<!\p{L})(?:ăn|phở|cơm|bún|cà\s*phê|trà\s*sữa|ăn\s*sáng|ăn\s*trưa|ăn\s*tối)(?!\p{L})/iu;
const TRANSACTION_TARGET_PHRASE =
  /(?<!\p{L})(?:vào\s+(?:ví\s+)?(?:mục\s+đích|mục\s+tiêu|hạng\s+mục)|cho\s+(?:ví\s+)?(?:mục\s+đích|mục\s+tiêu|hạng\s+mục)|vào|cho)\s+(?!ví\s+nguồn)(.+?)(?=\s+(?:từ|bằng|ngày|hôm|tháng|tuần|\d{1,2}[/-])|[,.?]|$)/iu;

/** Parses Vietnamese transaction amount and direction matching PumiEntities.TransactionTextParser.
 * @param text Trimmed user prompt text.
 * @returns Parsed nullable amountVnd and isExpense values.
 */
export function parsePumiVietnameseText(text) {
  let amountVnd = null;
  const unitMatch = AMOUNT_WITH_UNIT.exec(text);
  if (unitMatch?.groups) {
    let rawAmount = unitMatch.groups.amount;
    const unit = unitMatch.groups.unit.toLowerCase();
    const grouped = GROUPED_VND_DIGITS.test(rawAmount);
    const invalidVnd =
      !grouped && (unit === 'vnd' || unit === 'đ') && /[.,]/.test(rawAmount);
    if (grouped) rawAmount = rawAmount.replace(/[.,]/g, '');
    const parsed = invalidVnd ? NaN : Number(rawAmount.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) {
      const multiplier =
        unit === 'k' || unit === 'nghìn' || unit === 'ngàn'
          ? 1_000
          : unit === 'tr' || unit === 'triệu'
            ? 1_000_000
            : 1;
      const scaled = parsed * multiplier;
      if (
        Number.isSafeInteger(scaled) &&
        scaled > 0 &&
        scaled <= MAX_AMOUNT_VND
      ) {
        amountVnd = scaled;
      }
    }
  } else {
    const plainMatch = PLAIN_VND_AMOUNT.exec(text);
    if (plainMatch?.groups) {
      const digits = plainMatch.groups.amount.replace(/[.,]/g, '');
      const parsed = Number(digits);
      if (
        Number.isSafeInteger(parsed) &&
        parsed >= 1_000 &&
        parsed <= MAX_AMOUNT_VND
      ) {
        amountVnd = parsed;
      }
    }
  }

  const hasExpense = EXPENSE_KEYWORDS.test(text);
  const hasIncome = INCOME_KEYWORDS.test(text);
  const isExpense = hasExpense === hasIncome ? null : hasExpense;
  return { amountVnd, isExpense };
}

const FILLER_NOTE_PREFIX =
  /(?<!\p{L})(?:hôm\s+nay|hôm\s+qua|hôm\s+kia|ngày|chi|mua|tiêu|thu|nhận)(?!\p{L})/giu;
const FULL_DATE_TOKEN = /\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/g;
const SHORT_DATE_TOKEN = /(?<!\d)\d{1,2}[/-]\d{1,2}(?![/\-\d])/g;
const NOTE_MAX_LENGTH = 200;
const UNRECOGNIZED_TRANSACTION_MSG =
  'Pumi chưa nhận ra giao dịch trong câu này. Hãy nêu số tiền hoặc nhập thủ công.';

/** Extracts the occurred date and cleaned note from a text draft, matching TransactionTextParser.ParseDetails.
 * @param text Trimmed user prompt text.
 * @param today Current business date YYYY-MM-DD.
 * @returns `{ occurredDate, note }` where occurredDate is clamped to today and null when the text names no date.
 */
export function parsePumiTextDetails(text, today) {
  const defaultYear = Number(today.slice(0, 4));
  const fullMatch = text.match(new RegExp(FULL_DATE_TOKEN.source));
  const shortMatch = text.match(new RegExp(SHORT_DATE_TOKEN.source));
  const lower = text.toLowerCase();
  let occurredDate =
    (fullMatch && parseDateTokenMock(fullMatch[0], defaultYear)) ||
    (shortMatch && parseDateTokenMock(shortMatch[0], defaultYear)) ||
    null;
  if (!occurredDate) {
    const offsetDays = lower.includes('hôm kia')
      ? -2
      : lower.includes('hôm qua')
        ? -1
        : lower.includes('hôm nay')
          ? 0
          : null;
    if (offsetDays !== null) {
      const base = new Date(`${today}T00:00:00Z`);
      base.setUTCDate(base.getUTCDate() + offsetDays);
      occurredDate = base.toISOString().slice(0, 10);
    }
  }
  if (occurredDate && occurredDate > today) occurredDate = today;

  const trimmed = text.trim();
  const cleaned = trimmed
    .replace(FILLER_NOTE_PREFIX, ' ')
    .replace(new RegExp(AMOUNT_WITH_UNIT.source, 'giu'), ' ')
    .replace(new RegExp(PLAIN_VND_AMOUNT.source, 'gu'), ' ')
    .replace(FULL_DATE_TOKEN, ' ')
    .replace(SHORT_DATE_TOKEN, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[ ,.\-:]+|[ ,.\-:]+$/g, '');
  const note = (cleaned.trim() ? cleaned : trimmed).slice(0, NOTE_MAX_LENGTH);
  return { occurredDate, note };
}

/** Projects an internal Pumi draft record to DraftSummary DTO.
 * @param draft Internal draft object.
 * @returns Public DraftSummary DTO.
 */
function toDraftSummary(draft) {
  return {
    id: draft.id,
    amountVnd: draft.amountVnd,
    isExpense: draft.isExpense,
    receiptDate: draft.receiptDate ?? null,
    merchant: draft.merchant ?? null,
    expiresAt: draft.expiresAt ?? null,
    cancelled: draft.cancelled,
    transactionId: draft.transactionId,
    note: draft.note ?? null,
    occurredDate: draft.occurredDate ?? null,
    sourceWalletId: draft.sourceWalletId ?? null,
    purposeWalletId: draft.purposeWalletId ?? null,
    goalId: draft.goalId ?? null,
    missingFields: draft.missingFields ?? null,
    candidateSourceWallets: draft.candidateSourceWallets ?? null,
    candidatePurposeWallets: draft.candidatePurposeWallets ?? null,
    candidateGoals: draft.candidateGoals ?? null,
  };
}

/** Refreshes a pending draft against the wallets and goals that can still be used.
 * @param user Workspace data of the draft owner.
 * @param draft Stored Pumi draft.
 * @returns Draft DTO with current references and missing fields.
 */
function hydrateDraft(user, draft) {
  const summary = toDraftSummary(draft);
  if (summary.transactionId) {
    const entry = findById(user.entries, summary.transactionId);
    if (!entry || entry.isDeleted) return summary;
    return {
      ...summary,
      amountVnd: entry.amountVnd,
      isExpense: entry.isExpense,
      sourceWalletId: entry.sourceWalletId,
      purposeWalletId: entry.purposeWalletId ?? null,
      goalId: entry.goalId ?? null,
      note: entry.note ?? summary.note,
      occurredDate: entry.occurredAt.slice(0, 10),
    };
  }
  const manualSources = user.sourceWallets.filter(
    /** Keeps writable manual wallets. @param wallet Source wallet. @returns Whether it is available. */
    (wallet) => !wallet.archivedAt && !wallet.deletedAt && !wallet.provider,
  );
  const manualById = new Map(
    manualSources.map(
      /** Indexes source wallets by ID. @param wallet Source wallet. @returns Index entry. */
      (wallet) => [wallet.id, wallet],
    ),
  );
  if (summary.sourceWalletId && !manualById.has(summary.sourceWalletId)) {
    summary.sourceWalletId = null;
    summary.candidateSourceWallets ??= manualSources.map(
      /** Projects manual replacement option. @param wallet Source wallet. @returns Option DTO. */
      (wallet) => ({
        id: wallet.id,
        name: wallet.name,
        kind: 'source',
        balanceOrRemainingVnd: wallet.balanceVnd,
      }),
    );
  }
  summary.candidateSourceWallets =
    summary.candidateSourceWallets?.filter(
      /** Keeps eligible saved source choices. @param choice Draft option. @returns Match flag. */
      (choice) => manualById.has(choice.id),
    ) ?? null;
  if (!findById(user.purposeWallets, summary.purposeWalletId)?.isActive) {
    summary.purposeWalletId = null;
  }
  if (findVisibleGoal(user.goals, summary.goalId)?.status !== 'active') {
    summary.goalId = null;
  }
  summary.candidatePurposeWallets =
    summary.candidatePurposeWallets?.filter(
      /** Keeps active purpose choices. @param choice Draft option. @returns Match flag. */
      (choice) => findById(user.purposeWallets, choice.id)?.isActive,
    ) ?? null;
  summary.candidateGoals =
    summary.candidateGoals?.filter(
      /** Keeps open goal choices. @param choice Draft option. @returns Match flag. */
      (choice) => findVisibleGoal(user.goals, choice.id)?.status === 'active',
    ) ?? null;
  summary.missingFields = [];
  if (summary.isExpense == null) summary.missingFields.push('loại thu/chi');
  if (summary.amountVnd == null) summary.missingFields.push('số tiền');
  if (!summary.sourceWalletId) summary.missingFields.push('ví nguồn');
  return summary;
}

/** Validates a receipt upload and hashes its bytes for idempotency.
 * @param body Receipt request body.
 * @returns SHA-256 hash of the image.
 */
function receiptImageHash({ mimeType, image }) {
  const signature = Object.hasOwn(RECEIPT_IMAGE_HEADERS, mimeType)
    ? RECEIPT_IMAGE_HEADERS[mimeType]
    : undefined;
  const maxBytes = 5 * 1024 * 1024;
  if (
    typeof image !== 'string' ||
    image.length === 0 ||
    image.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(image)
  ) {
    throw new MockHttpError(400, 'Chọn ảnh PNG hoặc JPEG tối đa 5 MB.');
  }
  const bytes = Buffer.from(image, 'base64');
  if (bytes.length === 0) {
    throw new MockHttpError(400, 'Chọn ảnh PNG hoặc JPEG tối đa 5 MB.');
  }
  if (bytes.length > maxBytes) {
    throw new MockHttpError(413, 'Ảnh hóa đơn vượt quá 5 MB.');
  }
  if (!signature || !bytes.subarray(0, signature.length).equals(signature)) {
    throw new MockHttpError(400, 'Chọn ảnh PNG hoặc JPEG tối đa 5 MB.');
  }
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** Counts combined Pumi drafts and assistant interactions for today in UTC+7.
 * @param user User state bucket.
 * @param today Business date string in YYYY-MM-DD format.
 * @returns Combined successful turn count today.
 */
function countUsageToday(user, today) {
  let count = 0;
  for (const draft of user.pumiDrafts) {
    if (draft.businessDate === today) count += 1;
  }
  for (const item of user.pumiInteractions ?? []) {
    if (item.businessDate === today) count += 1;
  }
  return count;
}

/** Formats VND integer using Vietnamese locale grouping.
 * @param value Monetary integer in VND.
 * @returns Formatted VND string.
 */
function formatVnd(value) {
  return `${Number(value).toLocaleString('vi-VN')} ₫`;
}

/** Formats an ISO calendar date as DD/MM/YYYY like the .NET formatter.
 * @param date Calendar date in YYYY-MM-DD.
 * @returns Display date.
 */
function formatDay(date) {
  return date.split('-').reverse().join('/');
}

/** Normalizes Vietnamese text for matching.
 * @param value Raw text.
 * @returns Normalized lowercase text.
 */
function norm(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('vi');
}

/** Finds an item by ID inside an array.
 * @param items Collection of records with id fields.
 * @param id Target ID.
 * @returns Matching item or undefined.
 */
function findById(items, id) {
  for (const item of items) {
    if (item.id === id) return item;
  }
  return undefined;
}

/** Finds a goal that can still be shown by name. @param goals User's savings goals. @param id Target ID. @returns Visible goal, if found. */
function findVisibleGoal(goals, id) {
  const goal = findById(goals, id);
  return goal?.deletedAt == null ? goal : undefined;
}

/** Validates and formats calendar year/month/day into YYYY-MM-DD.
 * @param year Four-digit year.
 * @param month Calendar month (1-12).
 * @param day Calendar day.
 * @returns ISO date string or null when invalid.
 */
function makeIsoDate(year, month, day) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    year > 9998 ||
    month < 1 ||
    month > 12 ||
    day < 1
  ) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parses a Vietnamese d/M or d/M/yyyy token using defaultYear.
 * @param token Raw date token.
 * @param defaultYear Fallback year from business date.
 * @returns ISO date string or null when invalid.
 */
function parseDateTokenMock(token, defaultYear) {
  const parts = String(token ?? '')
    .trim()
    .split(/[/-]/);
  if (parts.length !== 2 && parts.length !== 3) return null;
  const day = Number(parts[0]);
  const month = Number(parts[1]);
  const year = parts.length === 3 ? Number(parts[2]) : defaultYear;
  return makeIsoDate(year, month, day);
}

const COMPACT_DATE_RANGE =
  /(?<!\d)(\d{1,2})\s*[–-]\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?!\d)/;
const PAIRED_DATE_RANGE =
  /(\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?)\s*(?:đến(?:\s+ngày)?|tới(?:\s+ngày)?|[–-])\s*(\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?)/iu;

/** Checks a historical date range, inclusive and bounded by the current business day.
 * @param from Parsed start date or null.
 * @param to Parsed end date or null.
 * @param today Current business date.
 * @returns Valid date range or null.
 */
function historicalDateRange(from, to, today) {
  return from && to && from <= to && to <= today && from >= '1900-01-01'
    ? { from, to }
    : null;
}

/** Parses two days in the same explicit month. @param match Compact range regex match. @param today Current business date. @returns Valid date range or null. */
function readCompactDateRange(match, today) {
  const year = Number(match[4] ?? today.slice(0, 4));
  const month = Number(match[3]);
  return historicalDateRange(
    makeIsoDate(year, month, Number(match[1])),
    makeIsoDate(year, month, Number(match[2])),
    today,
  );
}

/** Parses two date tokens at the ends of one range. @param match Pair range regex match. @param today Current business date. @returns Valid date range or null. */
function readPairedDateRange(match, today) {
  const year = Number(today.slice(0, 4));
  return historicalDateRange(
    parseDateTokenMock(match[1], year),
    parseDateTokenMock(match[2], year),
    today,
  );
}

/** Classifies explicit or relative date scope in a Vietnamese query.
 * @param text User query text.
 * @param today Current business date YYYY-MM-DD.
 * @returns Date scope `{ kind: 'none' | 'valid' | 'invalid', from?: string, to?: string }`.
 */
function parseDateScopeMock(text, today) {
  const todayYear = Number(today.slice(0, 4));
  const compactMatch = COMPACT_DATE_RANGE.exec(text);
  if (compactMatch) {
    const range = readCompactDateRange(compactMatch, today);
    return range ? { kind: 'valid', ...range } : { kind: 'invalid' };
  }

  const pairMatch = PAIRED_DATE_RANGE.exec(text);
  if (pairMatch) {
    const range = readPairedDateRange(pairMatch, today);
    return range ? { kind: 'valid', ...range } : { kind: 'invalid' };
  }

  const fullMatch = /\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/.exec(text);
  if (fullMatch) {
    const parsed = parseDateTokenMock(fullMatch[0], todayYear);
    if (parsed && parsed <= today && parsed >= '1900-01-01') {
      return { kind: 'valid', from: parsed, to: parsed };
    }
    return { kind: 'invalid' };
  }

  const monthMatch =
    /(?<!\p{L})tháng\s+(\d{1,2})(?:\s*[/-]\s*(\d{4}))?(?!\d)/iu.exec(text);
  if (monthMatch) {
    const month = Number(monthMatch[1]);
    const year = monthMatch[2] ? Number(monthMatch[2]) : todayYear;
    const start = makeIsoDate(year, month, 1);
    if (start && start >= '1900-01-01' && start <= today) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const end = makeIsoDate(year, month, lastDay);
      return { kind: 'valid', from: start, to: end > today ? today : end };
    }
    return { kind: 'invalid' };
  }

  const shortMatch = /(?<!\d)\d{1,2}[/-]\d{1,2}(?![/-\d])/.exec(text);
  if (shortMatch) {
    const parsed = parseDateTokenMock(shortMatch[0], todayYear);
    if (parsed && parsed <= today && parsed >= '1900-01-01') {
      return { kind: 'valid', from: parsed, to: parsed };
    }
    return { kind: 'invalid' };
  }

  const lower = norm(text);
  const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  if (lower.includes('tháng này')) {
    return {
      kind: 'valid',
      from: monthStart.toISOString().slice(0, 10),
      to: today,
    };
  }
  if (lower.includes('tháng trước')) {
    const prevEnd = new Date(monthStart.getTime() - 86_400_000);
    const prevStart = new Date(
      Date.UTC(prevEnd.getUTCFullYear(), prevEnd.getUTCMonth(), 1),
    );
    return {
      kind: 'valid',
      from: prevStart.toISOString().slice(0, 10),
      to: prevEnd.toISOString().slice(0, 10),
    };
  }
  if (lower.includes('tuần này')) {
    const cur = new Date(`${today}T00:00:00Z`);
    const diff = (cur.getUTCDay() + 6) % 7;
    const start = new Date(cur.getTime() - diff * 86_400_000);
    return { kind: 'valid', from: start.toISOString().slice(0, 10), to: today };
  }
  if (lower.includes('hôm nay')) {
    return { kind: 'valid', from: today, to: today };
  }
  if (lower.includes('hôm qua')) {
    const prev = new Date(
      new Date(`${today}T00:00:00Z`).getTime() - 86_400_000,
    );
    const iso = prev.toISOString().slice(0, 10);
    return { kind: 'valid', from: iso, to: iso };
  }
  return { kind: 'none' };
}

/** Extracts compact or explicit Vietnamese date ranges from query text.
 * @param text User query text.
 * @param today Current business date YYYY-MM-DD.
 * @returns Array of `{ from, to }` YYYY-MM-DD date pairs.
 */
function extractDateRanges(text, today) {
  const ranges = [];
  for (const match of text.matchAll(new RegExp(COMPACT_DATE_RANGE, 'g'))) {
    const range = readCompactDateRange(match, today);
    if (range) ranges.push(range);
  }
  if (ranges.length > 0) return ranges;

  for (const match of text.matchAll(new RegExp(PAIRED_DATE_RANGE, 'giu'))) {
    const range = readPairedDateRange(match, today);
    if (range) ranges.push(range);
  }
  if (ranges.length > 0) return ranges;

  const lower = norm(text);
  const monthStart = `${today.slice(0, 7)}-01`;
  if (lower.includes('tháng trước') && lower.includes('tháng này')) {
    const prevEnd = new Date(
      new Date(`${monthStart}T00:00:00Z`).getTime() - 86_400_000,
    );
    const prevStart = new Date(
      Date.UTC(prevEnd.getUTCFullYear(), prevEnd.getUTCMonth(), 1),
    );
    return [
      {
        from: prevStart.toISOString().slice(0, 10),
        to: prevEnd.toISOString().slice(0, 10),
      },
      { from: monthStart, to: today },
    ];
  }
  if (lower.includes('tháng này')) return [{ from: monthStart, to: today }];
  if (lower.includes('hôm nay')) return [{ from: today, to: today }];
  return ranges;
}

/** Computes a U504 two-period spending comparison on the user's non-deleted entries excluding internal transfers.
 * @param user User state bucket.
 * @param firstFrom First period start YYYY-MM-DD.
 * @param firstTo First period end YYYY-MM-DD.
 * @param secondFrom Second period start YYYY-MM-DD.
 * @param secondTo Second period end YYYY-MM-DD.
 * @param sourceWalletId Optional source wallet filter.
 * @param purposeWalletId Optional purpose wallet filter.
 * @returns Comparison payload and grounded Vietnamese message.
 */
function buildComparison(
  user,
  firstFrom,
  firstTo,
  secondFrom,
  secondTo,
  sourceWalletId,
  purposeWalletId,
) {
  /** Collects expense entries in an inclusive date range on the selected scope.
   * @param from Start date YYYY-MM-DD.
   * @param to End date YYYY-MM-DD.
   * @returns Matching non-transfer expense entries.
   */
  const sliceExpenses = (from, to) => {
    const result = [];
    for (const entry of user.entries) {
      const day = entry.occurredAt.slice(0, 10);
      if (
        !entry.isDeleted &&
        !entry.transferId &&
        entry.isExpense &&
        day >= from &&
        day <= to &&
        (!sourceWalletId || entry.sourceWalletId === sourceWalletId) &&
        (!purposeWalletId || entry.purposeWalletId === purposeWalletId)
      ) {
        result.push(entry);
      }
    }
    return result;
  };

  const firstRows = sliceExpenses(firstFrom, firstTo);
  const secondRows = sliceExpenses(secondFrom, secondTo);
  let firstExpenseVnd = 0;
  let secondExpenseVnd = 0;
  for (const row of firstRows) firstExpenseVnd += row.amountVnd;
  for (const row of secondRows) secondExpenseVnd += row.amountVnd;

  const differenceVnd = secondExpenseVnd - firstExpenseVnd;
  const baseIsZero = firstExpenseVnd === 0;
  const changePercent = baseIsZero
    ? null
    : Number(((differenceVnd / firstExpenseVnd) * 100).toFixed(1));

  const groups = new Map();
  let unclassifiedExpenseVnd = 0;
  let goalExpenseVnd = 0;

  /** Accumulates group totals for one comparison period.
   * @param rows Entries.
   * @param slot Period slot ('first' | 'second').
   * @returns No value.
   */
  const accumulate = (rows, slot) => {
    for (const row of rows) {
      if (!row.purposeWalletId && !row.goalId) {
        unclassifiedExpenseVnd += row.amountVnd;
      }
      if (row.goalId) {
        goalExpenseVnd += row.amountVnd;
      }
      const key = row.goalId
        ? `goal:${row.goalId}`
        : row.purposeWalletId
          ? `purpose:${row.purposeWalletId}`
          : 'unclassified';
      const goal = row.goalId ? findVisibleGoal(user.goals, row.goalId) : null;
      const name = row.goalId
        ? goal
          ? `Mục tiêu · ${goal.name}`
          : 'Mục tiêu'
        : row.purposeWalletId
          ? (findById(user.purposeWallets, row.purposeWalletId)?.name ??
            'Ví mục đích')
          : 'Chi chưa phân loại';
      const cur = groups.get(key) ?? {
        groupKey: key,
        name,
        firstPeriodVnd: 0,
        secondPeriodVnd: 0,
        deltaVnd: 0,
      };
      if (slot === 'first') cur.firstPeriodVnd += row.amountVnd;
      else cur.secondPeriodVnd += row.amountVnd;
      cur.deltaVnd = cur.secondPeriodVnd - cur.firstPeriodVnd;
      groups.set(key, cur);
    }
  };
  accumulate(firstRows, 'first');
  accumulate(secondRows, 'second');

  const contributions = [...groups.values()].sort(
    /** Sorts by absolute delta descending. @param a First group. @param b Second group. @returns Sort order. */ (
      a,
      b,
    ) => Math.abs(b.deltaVnd) - Math.abs(a.deltaVnd),
  );

  const scopeParts = [];
  if (sourceWalletId) {
    scopeParts.push(
      `Ví nguồn ${findById(user.sourceWallets, sourceWalletId)?.name ?? ''}`,
    );
  }
  if (purposeWalletId) {
    scopeParts.push(
      `Mục đích ${findById(user.purposeWallets, purposeWalletId)?.name ?? ''}`,
    );
  }
  const scopeLabel =
    scopeParts.length > 0 ? scopeParts.join(' · ') : 'Tất cả ví';

  const incompleteWallets = user.sourceWallets.filter(
    /** Checks scoped non-deleted wallets awaiting reconciliation. @param w Source wallet. @returns Match flag. */ (
      w,
    ) =>
      !w.deletedAt &&
      (!sourceWalletId || w.id === sourceWalletId) &&
      Boolean(w.awaitingReconciliation),
  );
  const hasIncompleteData = incompleteWallets.length > 0;
  const incompleteReason = hasIncompleteData
    ? `Ví ${incompleteWallets
        .map(
          /** Extracts wallet name. @param w Wallet. @returns Name. */ (w) =>
            w.name,
        )
        .join(', ')} đang chờ đối soát nên số liệu chi tiêu có thể chưa đầy đủ.`
    : null;

  const compare = {
    firstFrom,
    firstTo,
    secondFrom,
    secondTo,
    scopeLabel,
    sourceWalletId: sourceWalletId ?? null,
    purposeWalletId: purposeWalletId ?? null,
    firstExpenseVnd,
    secondExpenseVnd,
    differenceVnd,
    changePercent,
    baseIsZero,
    unclassifiedExpenseVnd,
    goalExpenseVnd,
    hasIncompleteData,
    incompleteReason,
    contributions,
  };

  const topParts = [];
  for (const c of contributions.slice(0, 3)) {
    topParts.push(
      `${c.name}: ${c.deltaVnd > 0 ? '+' : ''}${formatVnd(c.deltaVnd)}`,
    );
  }
  const topContrib = topParts.join('; ');
  const message =
    `So sánh (${scopeLabel}, đã loại chuyển nội bộ): Kỳ đầu chi ${formatVnd(firstExpenseVnd)}; kỳ sau chi ${formatVnd(secondExpenseVnd)}; chênh lệch ${differenceVnd > 0 ? '+' : ''}${formatVnd(differenceVnd)}. ${baseIsZero ? 'Kỳ gốc bằng 0 nên chỉ nêu chênh lệch bằng tiền.' : `Biến động ${changePercent.toFixed(1)}%.`} ${topContrib ? `Đóng góp: ${topContrib}.` : ''}`.trim();
  return { compare, message };
}

/** Checks whether a normalized entity name contains a requested hint as a whole phrase without matching shorter prefixes inside longer unknown names.
 * @param fullNormalizedName Normalized active wallet/purpose name.
 * @param normalizedHint Normalized requested hint.
 * @returns Whether the hint matches as a whole phrase inside the entity name.
 */
function containsWholePhraseMock(fullNormalizedName, normalizedHint) {
  if (!normalizedHint || normalizedHint.length > fullNormalizedName.length) {
    return false;
  }
  const escaped = normalizedHint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, 'iu').test(
    fullNormalizedName,
  );
}

/** Extracts optional explicit source and purpose wallet hints from Vietnamese filter clauses.
 * @param lower Normalized user prompt.
 * @param activeSources Active source wallets.
 * @param activePurposes Active purpose wallets.
 * @returns Independent match and missing-filter status.
 */
function resolveScopedFiltersMock(lower, activeSources, activePurposes) {
  const allSources = /(?:tất\s*cả|các|toàn\s*bộ)\s+ví|ví\s+nào/iu.test(lower);
  const allPurposes =
    /(?:tất\s*cả|các|toàn\s*bộ)\s+(?:ví\s+)?(?:mục\s*đích|hạng\s*mục)/iu.test(
      lower,
    );
  const explicitSourceKw = /(?:từ\s+)?ví\s+nguồn/iu.test(lower);

  const sourceMatch = !allSources
    ? /(?:từ\s+ví\s+nguồn|ví\s+nguồn|từ\s+ví|theo\s+ví|ví)\s+(?!mục\s+đích|mục\s+tiêu|còn\s+lại|còn\s+bao\s+nhiêu)(.+?)(?=\s+(?:cho\s+(?:ví\s+)?mục\s+đích|ví\s+mục\s+đích|mục\s+đích|hạng\s*mục|hiện\s*tại|hôm\s*nay|năm\s*này|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|ngày\s|từ\s+ngày|vào\s+ngày|trong\s+ngày|từ\s+\d|kỳ\s|tháng\s|tuần\s|hôm\s|\d{1,2}\s*[–\-/])|$|\?)/iu.exec(
        lower,
      )
    : null;
  const purposeMatch = !allPurposes
    ? /(?:cho\s+(?:ví\s+)?mục\s+đích|ví\s+mục\s+đích|mục\s+đích|hạng\s+mục)\s+(.+?)(?=\s+(?:từ\s+ví|ví\s+nguồn|theo\s+ví|hiện\s*tại|hôm\s*nay|năm\s*này|còn\s*bao\s*nhiêu|còn\s*lại|số\s*dư|ngày\s|từ\s+ngày|vào\s+ngày|trong\s+ngày|từ\s+\d|kỳ\s|tháng\s|tuần\s|hôm\s|\d{1,2}\s*[–\-/])|$|\?)/iu.exec(
        lower,
      )
    : null;

  const genericNoun =
    /^(?:nào|của\s*(?:tôi|mình|em)|hiện\s*tại|nguồn|mục\s*đích|này|đó)$/iu;
  let sourceHint = sourceMatch?.[1]?.trim() ?? null;
  if (sourceHint && genericNoun.test(sourceHint)) sourceHint = null;
  let purposeHint = purposeMatch?.[1]?.trim() ?? null;
  if (purposeHint && genericNoun.test(purposeHint)) purposeHint = null;

  const matchedSources = !allSources
    ? activeSources.filter(
        /** Finds matching active source wallets. @param w Source wallet. @returns Match flag. */ (
          w,
        ) =>
          sourceHint
            ? norm(w.name) === sourceHint ||
              containsWholePhraseMock(norm(w.name), sourceHint)
            : lower.includes(norm(w.name)),
      )
    : [];

  let matchedPurposes = !allPurposes
    ? activePurposes.filter(
        /** Finds matching active purpose wallets. @param p Purpose wallet. @returns Match flag. */ (
          p,
        ) =>
          purposeHint
            ? norm(p.name) === purposeHint ||
              containsWholePhraseMock(norm(p.name), purposeHint)
            : lower.includes(norm(p.name)),
      )
    : [];

  if (
    sourceHint &&
    matchedSources.length === 0 &&
    !purposeHint &&
    !explicitSourceKw &&
    matchedPurposes.length === 0
  ) {
    const asPurposes = activePurposes.filter(
      /** Matches generic wallet phrase against active purpose names. @param p Purpose wallet. @returns Match flag. */ (
        p,
      ) =>
        norm(p.name) === sourceHint ||
        containsWholePhraseMock(norm(p.name), sourceHint),
    );
    if (asPurposes.length > 0) {
      matchedPurposes = asPurposes;
      sourceHint = null;
    }
  }

  const ambiguous = matchedSources.length > 1 || matchedPurposes.length > 1;
  const matchedSource = matchedSources.length === 1 ? matchedSources[0] : null;
  const matchedPurpose =
    matchedPurposes.length === 1 ? matchedPurposes[0] : null;
  return {
    matchedSource,
    matchedPurpose,
    matchedSources,
    matchedPurposes,
    ambiguous,
    missingFilter:
      !ambiguous &&
      ((Boolean(sourceHint) && matchedSources.length === 0) ||
        (Boolean(purposeHint) && matchedPurposes.length === 0)),
  };
}

/** Handles U505 budget adjustment suggestion calculation.
 * @param user User state bucket.
 * @param lower Normalized user prompt.
 * @param today Current business date YYYY-MM-DD.
 * @param activeSources Active source wallets.
 * @param activePurposes Active purpose wallets.
 * @param currentCount Usage count before this turn.
 * @returns Structured suggestion assistant response.
 */
function buildBudgetSuggestionResponse(
  user,
  lower,
  today,
  activeSources,
  activePurposes,
  currentCount,
) {
  let period = null;
  for (const p of user.periods) {
    if (p.startOn <= today && today < p.endOnExclusive) {
      period = p;
      break;
    }
  }

  const invalidScope = parseDateScopeMock(lower, today).kind === 'invalid';
  const monthMatch =
    /tháng\s+(\d{1,2})(?:\s*(?:\/|-|năm\s*)\s*(\d{4}))?/iu.exec(lower);
  const ranges = extractDateRanges(lower, today);
  let reqFrom = ranges[0]?.from ?? null;
  let reqTo = ranges[0]?.to ?? null;
  if (!reqFrom && monthMatch) {
    const monthNum = Number(monthMatch[1]);
    if (monthNum >= 1 && monthNum <= 12) {
      const yearNum = monthMatch[2]
        ? Number(monthMatch[2])
        : Number(today.slice(0, 4));
      const mm = String(monthNum).padStart(2, '0');
      const lastDay = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
      reqFrom = `${yearNum}-${mm}-01`;
      reqTo = `${yearNum}-${mm}-${String(lastDay).padStart(2, '0')}`;
    }
  }

  if (
    invalidScope ||
    /k[ỳì]\s*trước|tháng\s*trước/iu.test(lower) ||
    (reqFrom &&
      reqTo &&
      (!period || reqFrom < period.startOn || reqTo >= period.endOnExclusive))
  ) {
    const closedMsg = invalidScope
      ? 'Khoảng ngày hoặc tháng yêu cầu không hợp lệ. Vui lòng chọn lại kỳ ngân sách.'
      : reqFrom
        ? `Khoảng ${formatDay(reqFrom)}–${formatDay(reqTo)} đã đóng hoặc không nằm trọn trong kỳ ngân sách đang mở (chỉ kỳ đang mở mới điều chỉnh được).`
        : 'Kỳ ngân sách trước đã đóng (chỉ xem lịch sử, không thể phân bổ hoặc điều chuyển). Chỉ kỳ đang mở mới điều chỉnh được qua Phân bổ.';
    return {
      kind: 'suggestion',
      message: closedMsg,
      usageToday: currentCount + 1,
      suggestion: {
        periodId: null,
        periodStart: reqFrom,
        periodEnd: reqTo,
        confirmedBalanceVnd: 0,
        availableUnallocatedVnd: 0,
        shortfallVnd: 0,
        canApply: false,
        actionKind: null,
        fromPurposeId: null,
        fromPurposeName: null,
        targetPurposeId: null,
        targetPurposeName: null,
        suggestedAmountVnd: null,
        basis: closedMsg,
        lines: [],
      },
    };
  }

  let matchedPurpose = null;
  for (const p of activePurposes) {
    if (lower.includes(norm(p.name))) {
      matchedPurpose = p;
      break;
    }
  }
  const strippedTarget = lower
    .replace(
      /(?:gợi ý|đề xuất|điều chỉnh|cân đối|ngân sách|phân bổ|cho|vào|ví mục đích|mục đích|tháng\s+\d{1,2}(?:\s*(?:\/|-|năm\s*)\s*\d{4})?|\d{1,2}\s*[–\-/]\s*\d{1,2}(?:[/-]\d{2,4})?|từ|đến|tới)/giu,
      ' ',
    )
    .trim();
  if (!matchedPurpose && (strippedTarget || activePurposes.length > 1)) {
    return {
      kind: 'clarify',
      message:
        'Không tìm thấy ví mục đích phù hợp hoặc chưa rõ mục đích cần gợi ý. Vui lòng chọn một ví mục đích.',
      usageToday: currentCount + 1,
      clarify: {
        reason: 'Thiếu hoặc không khớp ví mục đích',
        missingFields: ['ví mục đích'],
        candidateWallets: [],
        candidatePurposes: activePurposes.map(
          /** Maps purpose option. @param p Purpose wallet. @returns Option DTO. */ (
            p,
          ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
        ),
        candidateGoals: [],
      },
    };
  }
  const target = matchedPurpose ?? activePurposes[0];
  let confirmedBalance = 0;
  for (const w of activeSources) {
    if (!w.excludeBalanceUntil && !w.awaitingReconciliation) {
      confirmedBalance += w.balanceVnd;
    }
  }
  let reserved = 0;
  for (const g of user.goals) {
    if (g.status === 'active' && g.deletedAt == null) reserved += g.savedVnd;
  }
  const allocMap = new Map();
  if (period) {
    for (const a of user.allocations) {
      if (a.periodId === period.id) {
        allocMap.set(
          a.purposeId,
          (allocMap.get(a.purposeId) ?? 0) + a.amountVnd,
        );
      }
    }
  }
  let remainingSum = 0;
  const purposeLines = [];
  for (const p of activePurposes) {
    const allocated = allocMap.get(p.id) ?? 0;
    let spent = 0;
    if (period) {
      for (const e of user.entries) {
        const day = e.occurredAt.slice(0, 10);
        if (
          !e.isDeleted &&
          !e.transferId &&
          e.isExpense &&
          e.purposeWalletId === p.id &&
          day >= period.startOn &&
          day < period.endOnExclusive
        ) {
          spent += e.amountVnd;
        }
      }
    }
    const remaining = allocated - spent;
    purposeLines.push({
      purposeId: p.id,
      name: p.name,
      allocated,
      spent,
      remaining,
    });
    remainingSum += Math.max(0, remaining);
  }
  const unallocated = Math.max(0, confirmedBalance - remainingSum - reserved);
  const shortfall = Math.max(0, remainingSum + reserved - confirmedBalance);
  const periodEndInclusive = period
    ? new Date(
        new Date(`${period.endOnExclusive}T00:00:00Z`).getTime() - 86_400_000,
      )
        .toISOString()
        .slice(0, 10)
    : null;

  let canApply = false;
  let actionKind = null;
  let fromPurposeId = null;
  let fromPurposeName = null;
  let suggestedAmount = null;
  let message;

  if (target && period && shortfall === 0 && unallocated > 0) {
    suggestedAmount = Math.min(200_000, unallocated);
    canApply = suggestedAmount > 0;
    actionKind = 'allocate';
    message = `Gợi ý phân bổ ${formatVnd(suggestedAmount)} từ tiền chưa phân bổ (${formatVnd(unallocated)}) sang ${target.name}. Mở Phân bổ để kiểm tra và xác nhận.`;
  } else if (target && period && shortfall === 0 && unallocated === 0) {
    const donor = purposeLines
      .filter(
        /** Finds donor purposes with positive remaining balance. @param line Purpose line. @returns Match flag. */ (
          line,
        ) => line.purposeId !== target.id && line.remaining > 0,
      )
      .sort(
        /** Sorts donors by highest remaining balance. @param a First line. @param b Second line. @returns Sort order. */ (
          a,
          b,
        ) => b.remaining - a.remaining,
      )[0];
    if (donor) {
      suggestedAmount = Math.min(200_000, donor.remaining);
      canApply = suggestedAmount > 0;
      actionKind = 'transfer';
      fromPurposeId = donor.purposeId;
      fromPurposeName = donor.name;
      message = `Tiền chưa phân bổ bằng 0 ₫. Gợi ý điều chuyển ${formatVnd(suggestedAmount)} từ phần chưa chi của ${donor.name} sang ${target.name}.`;
    } else {
      message =
        'Tiền chưa phân bổ bằng 0 ₫ và các ví mục đích khác không còn phần chưa chi khả dụng để điều chuyển.';
    }
  } else {
    message = `Chưa thể đề xuất cấp thêm (${shortfall > 0 ? `đang thiếu ${formatVnd(shortfall)}` : 'tiền chưa phân bổ bằng 0 ₫'}).`;
  }

  return {
    kind: 'suggestion',
    message,
    usageToday: currentCount + 1,
    suggestion: {
      periodId: period?.id ?? null,
      periodStart: period?.startOn ?? null,
      periodEnd: periodEndInclusive,
      confirmedBalanceVnd: confirmedBalance,
      availableUnallocatedVnd: unallocated,
      shortfallVnd: shortfall,
      canApply,
      actionKind,
      fromPurposeId,
      fromPurposeName,
      targetPurposeId: target?.id ?? null,
      targetPurposeName: target?.name ?? null,
      suggestedAmountVnd: suggestedAmount,
      basis: `Chưa phân bổ ${formatVnd(unallocated)}`,
      lines: purposeLines.map(
        /** Projects budget line amounts and utilization. @param line Computed purpose totals. @returns Suggestion line. */
        (line) => ({
          purposeId: line.purposeId,
          name: line.name,
          allocatedVnd: line.allocated,
          spentVnd: line.spent,
          remainingVnd: line.remaining,
          utilizationPercent:
            line.allocated > 0
              ? Math.round((line.spent / line.allocated) * 1000) / 10
              : null,
          priority:
            user.budgetPlan?.items.find(
              /** Finds an allocation priority by purpose. @param item Allocation item. @returns Match flag. */
              (item) =>
                item.targetType === 'purpose' &&
                item.targetId === line.purposeId,
            )?.priority ?? null,
        }),
      ),
    },
  };
}

/** Routes Pumi bounded-context HTTP endpoints.
 * @param store Mock API store.
 * @param req Incoming HTTP request.
 * @param res Outgoing HTTP response.
 * @param url Parsed request URL.
 * @returns Whether this router handled the request.
 */
export async function handlePumiRoutes(store, req, res, url) {
  const { pathname } = url;
  const method = req.method.toUpperCase();

  if (method === 'GET' && pathname === '/api/v1/pumi/insights') {
    requireAuth(store, req, 'User');
    sendJson(res, 200, { items: [] });
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/pumi/streak') {
    requireAuth(store, req, 'User');
    sendJson(res, 200, { days: 0, bestDays: 0, loggedToday: false });
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/pumi/style') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    sendJson(res, 200, {
      enabled: Boolean(user.pumiStyle),
      style: user.pumiStyle ?? {
        address: 'minh-ban',
        length: 'medium',
        emoji: false,
        nudge: 'gentle',
      },
    });
    return true;
  }

  if (method === 'PUT' && pathname === '/api/v1/pumi/style') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    user.pumiStyle = {
      address: typeof body.address === 'string' ? body.address : 'minh-ban',
      length: typeof body.length === 'string' ? body.length : 'medium',
      emoji: Boolean(body.emoji),
      nudge: typeof body.nudge === 'string' ? body.nudge : 'gentle',
    };
    sendJson(res, 200, { enabled: true, style: user.pumiStyle });
    return true;
  }

  if (
    method === 'DELETE' &&
    pathname.startsWith('/api/v1/pumi/conversations/')
  ) {
    requireAuth(store, req, 'User');
    res.writeHead(204).end();
    return true;
  }

  if (method === 'GET' && pathname === '/api/v1/pumi/usage/today') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const today = store.todayDate();
    sendJson(res, 200, countUsageToday(user, today));
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/pumi/assistant/compare') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    user.pumiInteractions ??= [];
    const body = await readJsonBody(req);
    if (!isUuid(body.requestId)) {
      throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
    }
    const today = store.todayDate();
    if (
      body.firstFrom < '1900-01-01' ||
      body.secondFrom < '1900-01-01' ||
      body.firstFrom > body.firstTo ||
      body.secondFrom > body.secondTo ||
      body.firstTo > today ||
      body.secondTo > today
    ) {
      throw domainError(
        'Khoảng ngày so sánh không hợp lệ hoặc vượt quá ngày hiện tại.',
      );
    }
    const fp = crypto
      .createHash('sha256')
      .update(
        `compare:${body.firstFrom}:${body.firstTo}:${body.secondFrom}:${body.secondTo}:${body.sourceWalletId ?? ''}:${body.purposeWalletId ?? ''}`,
      )
      .digest('hex');

    if (
      user.pumiDrafts.some(
        /** Checks whether another route has already used the request ID. @param draft Stored draft. @returns Match flag. */
        (draft) => draft.requestId === body.requestId,
      )
    ) {
      throw domainError('Mã yêu cầu đã được sử dụng với nội dung khác.');
    }

    const replay = user.pumiInteractions.find(
      /** Finds cached interaction by requestId. @param item Interaction. @returns Match flag. */ (
        item,
      ) => item.requestId === body.requestId,
    );
    if (replay) {
      if (replay.fingerprint !== fp) {
        throw domainError('Mã yêu cầu đã được sử dụng với nội dung khác.');
      }
      sendJson(res, 200, {
        ...replay.response,
        usageToday: countUsageToday(user, today),
      });
      return true;
    }

    if (countUsageToday(user, today) >= DAILY_QUOTA) {
      throw domainError('Bạn đã dùng hết 15 lượt trợ lý Pumi hôm nay.');
    }

    if (body.sourceWalletId) {
      const source = findById(user.sourceWallets, body.sourceWalletId);
      if (!source || source.deletedAt)
        throw domainError('Không tìm thấy ví nguồn được chọn.');
    }
    if (
      body.purposeWalletId &&
      !findById(user.purposeWallets, body.purposeWalletId)
    ) {
      throw domainError('Không tìm thấy ví mục đích được chọn.');
    }

    const { compare, message } = buildComparison(
      user,
      body.firstFrom,
      body.firstTo,
      body.secondFrom,
      body.secondTo,
      body.sourceWalletId,
      body.purposeWalletId,
    );
    const response = {
      kind: 'compare',
      message,
      usageToday: countUsageToday(user, today) + 1,
      compare,
    };
    user.pumiInteractions.push({
      id: crypto.randomUUID(),
      requestId: body.requestId,
      fingerprint: fp,
      businessDate: today,
      response,
    });
    sendJson(res, 200, response);
    return true;
  }

  if (method === 'POST' && pathname === '/api/v1/pumi/assistant/query') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    user.pumiInteractions ??= [];
    const body = await readJsonBody(req);
    if (!isUuid(body.requestId)) {
      throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      throw validationError('text', 'Vui lòng nhập yêu cầu.');
    }
    if (text.length > 500) {
      throw validationError('text', 'Nội dung yêu cầu tối đa 500 ký tự.');
    }

    const today = store.todayDate();
    const fp = crypto
      .createHash('sha256')
      .update(`query:${norm(text)}`)
      .digest('hex');

    const replayDraft = user.pumiDrafts.find(
      /** Finds draft by requestId. @param d Draft item. @returns Match flag. */ (
        d,
      ) => d.requestId === body.requestId,
    );
    if (replayDraft) {
      if (replayDraft.text !== text || replayDraft.imageHash) {
        throw domainError('Mã yêu cầu đã được sử dụng với nội dung khác.');
      }
      const draftDto = hydrateDraft(user, replayDraft);
      const sourceUnavailable =
        !draftDto.sourceWalletId &&
        (replayDraft.sourceWalletId ||
          (replayDraft.candidateSourceWallets?.length &&
            draftDto.candidateSourceWallets?.length === 0));
      const replayMessage = sourceUnavailable
        ? 'Các lựa chọn ví nguồn trước đó không còn khả dụng. Vui lòng chủ động chọn ví nguồn khác trước khi xác nhận ghi sổ.'
        : 'Kiểm tra giao dịch trước khi ghi sổ.';
      sendJson(res, 200, {
        kind: 'draft',
        message: replayMessage,
        usageToday: countUsageToday(user, today),
        draft: draftDto,
      });
      return true;
    }

    const replayInteraction = user.pumiInteractions.find(
      /** Finds interaction by requestId. @param item Interaction item. @returns Match flag. */ (
        item,
      ) => item.requestId === body.requestId,
    );
    if (replayInteraction) {
      if (replayInteraction.fingerprint !== fp) {
        throw domainError('Mã yêu cầu đã được sử dụng với nội dung khác.');
      }
      sendJson(res, 200, {
        ...replayInteraction.response,
        usageToday: countUsageToday(user, today),
      });
      return true;
    }

    const currentCount = countUsageToday(user, today);
    if (currentCount >= DAILY_QUOTA) {
      throw domainError('Bạn đã dùng hết 15 lượt trợ lý Pumi hôm nay.');
    }

    const lower = norm(text);
    const historicalSources = [];
    const activeSources = [];
    const manualSources = [];
    for (const w of user.sourceWallets) {
      if (w.deletedAt) continue;
      historicalSources.push(w);
      if (!w.archivedAt) {
        activeSources.push(w);
        if (!w.provider) manualSources.push(w);
      }
    }
    const activePurposes = [];
    for (const p of user.purposeWallets) {
      if (p.isActive) activePurposes.push(p);
    }

    let response;
    if (INTERNAL_TRANSFER_PHRASE.test(lower)) {
      response = {
        kind: 'clarify',
        message: INTERNAL_TRANSFER_CLARIFY_MSG,
        usageToday: currentCount + 1,
        clarify: {
          reason: INTERNAL_TRANSFER_CLARIFY_MSG,
          missingFields: [],
          candidateWallets: [],
          candidatePurposes: [],
          candidateGoals: [],
        },
      };
    } else if (/gợi ý.*ngân sách|điều chỉnh.*ngân sách/iu.test(lower)) {
      response = buildBudgetSuggestionResponse(
        user,
        lower,
        today,
        activeSources,
        activePurposes,
        currentCount,
      );
    } else if (/so sánh|biến động chi/iu.test(lower)) {
      const ranges = extractDateRanges(text, today);
      if (ranges.length < 2) {
        response = {
          kind: 'clarify',
          message: 'Vui lòng nêu rõ hai khoảng thời gian cần so sánh.',
          usageToday: currentCount + 1,
          clarify: {
            reason: 'Thiếu khoảng thời gian',
            missingFields: ['hai khoảng thời gian'],
            candidateWallets: [],
            candidatePurposes: [],
            candidateGoals: [],
          },
        };
      } else {
        const scopedCompare = resolveScopedFiltersMock(
          lower,
          historicalSources,
          user.purposeWallets,
        );
        if (scopedCompare.ambiguous) {
          response = {
            kind: 'clarify',
            message:
              'Có nhiều ví phù hợp phạm vi so sánh. Vui lòng chọn ví cụ thể.',
            usageToday: currentCount + 1,
            clarify: {
              reason: 'Có nhiều ví phù hợp phạm vi so sánh.',
              missingFields: ['phạm vi ví'],
              candidateWallets: scopedCompare.matchedSources.map(
                /** Maps source option. @param w Source wallet. @returns Option DTO. */ (
                  w,
                ) => ({ id: w.id, name: w.name, kind: 'source' }),
              ),
              candidatePurposes: scopedCompare.matchedPurposes.map(
                /** Maps purpose option. @param p Purpose wallet. @returns Option DTO. */ (
                  p,
                ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
              ),
              candidateGoals: [],
            },
          };
        } else if (scopedCompare.missingFilter) {
          response = {
            kind: 'clarify',
            message:
              'Không tìm thấy ví phù hợp với phạm vi so sánh bạn nêu. Vui lòng chọn ví bên dưới.',
            usageToday: currentCount + 1,
            clarify: {
              reason: 'Không tìm thấy ví trong phạm vi',
              missingFields: ['phạm vi ví'],
              candidateWallets: activeSources.map(
                /** Maps source option. @param w Source wallet. @returns Option DTO. */ (
                  w,
                ) => ({ id: w.id, name: w.name, kind: 'source' }),
              ),
              candidatePurposes: activePurposes.map(
                /** Maps purpose option. @param p Purpose wallet. @returns Option DTO. */ (
                  p,
                ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
              ),
              candidateGoals: [],
            },
          };
        } else {
          const { compare, message } = buildComparison(
            user,
            ranges[0].from,
            ranges[0].to,
            ranges[1].from,
            ranges[1].to,
            scopedCompare.matchedSource?.id ?? null,
            scopedCompare.matchedPurpose?.id ?? null,
          );
          response = {
            kind: 'compare',
            message,
            usageToday: currentCount + 1,
            compare,
          };
        }
      }
    } else if (/tổng\s*(?:thu\s*chi|thu|chi)|thu\s*chi/iu.test(lower)) {
      const dateScope = parseDateScopeMock(text, today);
      if (dateScope.kind === 'invalid') {
        response = {
          kind: 'clarify',
          message:
            'Khoảng thời gian thống kê không hợp lệ hoặc vượt quá ngày hiện tại. Vui lòng chọn lại khoảng ngày.',
          usageToday: currentCount + 1,
          clarify: {
            reason:
              'Khoảng thời gian thống kê không hợp lệ hoặc vượt quá ngày hiện tại. Vui lòng chọn lại khoảng ngày.',
            missingFields: ['khoảng thời gian'],
            candidateWallets: [],
            candidatePurposes: [],
            candidateGoals: [],
          },
        };
      } else {
        const scopedCashflow = resolveScopedFiltersMock(
          lower,
          historicalSources,
          user.purposeWallets,
        );
        if (scopedCashflow.ambiguous) {
          response = {
            kind: 'clarify',
            message:
              'Có nhiều ví phù hợp phạm vi thống kê. Vui lòng chọn ví cụ thể.',
            usageToday: currentCount + 1,
            clarify: {
              reason: 'Có nhiều ví phù hợp phạm vi thống kê.',
              missingFields: ['phạm vi ví'],
              candidateWallets: scopedCashflow.matchedSources.map(
                /** Maps source option. @param w Source wallet. @returns Option DTO. */ (
                  w,
                ) => ({ id: w.id, name: w.name, kind: 'source' }),
              ),
              candidatePurposes: scopedCashflow.matchedPurposes.map(
                /** Maps purpose option. @param p Purpose wallet. @returns Option DTO. */ (
                  p,
                ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
              ),
              candidateGoals: [],
            },
          };
        } else if (scopedCashflow.missingFilter) {
          response = {
            kind: 'clarify',
            message:
              'Không tìm thấy ví phù hợp với câu hỏi thống kê. Vui lòng chọn ví bên dưới.',
            usageToday: currentCount + 1,
            clarify: {
              reason: 'Không tìm thấy ví thống kê',
              missingFields: ['phạm vi ví'],
              candidateWallets: activeSources.map(
                /** Maps source option. @param w Source wallet. @returns Option DTO. */ (
                  w,
                ) => ({ id: w.id, name: w.name, kind: 'source' }),
              ),
              candidatePurposes: activePurposes.map(
                /** Maps purpose option. @param p Purpose wallet. @returns Option DTO. */ (
                  p,
                ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
              ),
              candidateGoals: [],
            },
          };
        } else {
          const matchedSource = scopedCashflow.matchedSource;
          const matchedPurpose = scopedCashflow.matchedPurpose;
          const from = dateScope.from ?? `${today.slice(0, 7)}-01`;
          const to = dateScope.to ?? today;
          let inc = 0;
          let exp = 0;
          let unclassifiedExpenseVnd = 0;
          let goalExpenseVnd = 0;
          for (const e of user.entries) {
            const day = e.occurredAt.slice(0, 10);
            if (
              !e.isDeleted &&
              !e.transferId &&
              day >= from &&
              day <= to &&
              (!matchedSource || e.sourceWalletId === matchedSource.id) &&
              (!matchedPurpose || e.purposeWalletId === matchedPurpose.id)
            ) {
              if (e.isExpense) {
                exp += e.amountVnd;
                if (!e.purposeWalletId && !e.goalId) {
                  unclassifiedExpenseVnd += e.amountVnd;
                }
                if (e.goalId) {
                  goalExpenseVnd += e.amountVnd;
                }
              } else {
                inc += e.amountVnd;
              }
            }
          }
          const uncertainWallets = historicalSources.filter(
            /** Checks scoped non-deleted wallets awaiting reconciliation. @param w Wallet. @returns Match flag. */ (
              w,
            ) =>
              (!matchedSource || w.id === matchedSource.id) &&
              Boolean(w.awaitingReconciliation),
          );
          const hasUnknownData = uncertainWallets.length > 0;
          const unknownReason = hasUnknownData
            ? `Ví ${uncertainWallets
                .map(
                  /** Extracts wallet name. @param w Wallet. @returns Name. */ (
                    w,
                  ) => w.name,
                )
                .join(
                  ', ',
                )} đang chờ đối soát nên dữ liệu đồng bộ có thể chưa đầy đủ.`
            : null;
          const scopeParts = [];
          if (matchedSource) scopeParts.push(`Ví nguồn ${matchedSource.name}`);
          if (matchedPurpose)
            scopeParts.push(`Mục đích ${matchedPurpose.name}`);
          const scopeLabel =
            scopeParts.length > 0 ? scopeParts.join(' · ') : 'Tất cả ví';
          response = {
            kind: 'answer',
            message: `${scopeLabel} (${formatDay(from)}–${formatDay(to)}): Tổng thu ${formatVnd(inc)}, tổng chi ${formatVnd(exp)} (đã loại chuyển nội bộ).`,
            usageToday: currentCount + 1,
            answer: {
              scopeLabel,
              asOf: new Date(store.nowMs()).toISOString(),
              startOn: from,
              endOnInclusive: to,
              totalIncomeVnd: inc,
              totalExpenseVnd: exp,
              unclassifiedExpenseVnd,
              goalExpenseVnd,
              hasUnknownData,
              unknownReason,
              wallets: [],
            },
          };
        }
      }
    } else if (/còn bao nhiêu|số dư|còn lại/iu.test(lower)) {
      const allPurposesRequested =
        /(?:tất\s*cả|các|toàn\s*bộ|mọi|từng)\s+(?:ví\s+)?(?:mục\s*đích|hạng\s*mục)/iu.test(
          lower,
        );
      const matched = [];
      for (const w of activeSources) {
        if (
          lower.includes(norm(w.name)) ||
          (lower.includes('tiền mặt') && w.sourceType === 'cash')
        ) {
          matched.push(w);
        }
      }
      const explicitBalanceWallet =
        !allPurposesRequested &&
        !/(?:tất cả|các)\s+ví|ví nào/iu.test(lower) &&
        /(?:ví nguồn|ví mục đích|ví)\s+\S+/iu.test(lower);
      const { matchedPurpose } = resolveScopedFiltersMock(
        lower,
        activeSources,
        activePurposes,
      );
      const selectedPurpose =
        matched.length === 0 || /(?:mục\s+đích|hạng\s+mục)/iu.test(lower)
          ? matchedPurpose
          : null;
      if (allPurposesRequested || selectedPurpose) {
        const purposes = selectedPurpose ? [selectedPurpose] : activePurposes;
        const scopeLabel = selectedPurpose?.name ?? 'Tất cả ví mục đích';
        const openPeriod = user.periods.find(
          /** Checks whether a period covers today.
           * @param p Budget period.
           * @returns Open flag.
           */
          (p) => p.startOn <= today && today < p.endOnExclusive,
        );
        const nowIso = new Date(store.nowMs()).toISOString();
        if (!openPeriod) {
          const reason =
            'Chưa có kỳ ngân sách đang mở để xác định phần còn lại của các ví mục đích.';
          response = {
            kind: 'answer',
            message: reason,
            usageToday: currentCount + 1,
            answer: {
              scopeLabel,
              asOf: nowIso,
              startOn: null,
              endOnInclusive: null,
              totalIncomeVnd: null,
              totalExpenseVnd: null,
              unclassifiedExpenseVnd: 0,
              goalExpenseVnd: 0,
              hasUnknownData: true,
              unknownReason: reason,
              wallets: selectedPurpose
                ? [
                    {
                      walletId: selectedPurpose.id,
                      name: selectedPurpose.name,
                      walletKind: 'purpose',
                      balanceVnd: null,
                      remainingVnd: null,
                      allocatedVnd: null,
                      spentVnd: null,
                      asOf: nowIso,
                      isUnknown: true,
                      statusNote: reason,
                    },
                  ]
                : [],
            },
          };
        } else {
          const allocMap = new Map();
          for (const a of user.allocations) {
            if (a.periodId === openPeriod.id) {
              allocMap.set(
                a.purposeId,
                (allocMap.get(a.purposeId) ?? 0) + a.amountVnd,
              );
            }
          }
          const spentMap = new Map();
          for (const e of user.entries) {
            const day = e.occurredAt.slice(0, 10);
            if (
              !e.isDeleted &&
              !e.transferId &&
              e.isExpense &&
              e.purposeWalletId &&
              day >= openPeriod.startOn &&
              day < openPeriod.endOnExclusive
            ) {
              spentMap.set(
                e.purposeWalletId,
                (spentMap.get(e.purposeWalletId) ?? 0) + e.amountVnd,
              );
            }
          }
          const endInclusive = new Date(
            new Date(`${openPeriod.endOnExclusive}T00:00:00Z`).getTime() -
              86_400_000,
          )
            .toISOString()
            .slice(0, 10);
          const wallets = [];
          const msgParts = [];
          for (const p of purposes) {
            const allocated = allocMap.get(p.id) ?? 0;
            const spent = spentMap.get(p.id) ?? 0;
            const remaining = allocated - spent;
            msgParts.push(`${p.name}: còn ${formatVnd(remaining)}.`);
            wallets.push({
              walletId: p.id,
              name: p.name,
              walletKind: 'purpose',
              balanceVnd: null,
              remainingVnd: remaining,
              allocatedVnd: allocated,
              spentVnd: spent,
              asOf: nowIso,
              isUnknown: false,
              statusNote: `Kỳ ${formatDay(openPeriod.startOn).slice(0, 5)}–${formatDay(endInclusive).slice(0, 5)}`,
            });
          }
          response = {
            kind: 'answer',
            message:
              msgParts.join(' ') ||
              'Tài khoản chưa có ví mục đích nào đang hoạt động.',
            usageToday: currentCount + 1,
            answer: {
              scopeLabel,
              asOf: nowIso,
              startOn: openPeriod.startOn,
              endOnInclusive: endInclusive,
              totalIncomeVnd: null,
              totalExpenseVnd: null,
              unclassifiedExpenseVnd: 0,
              goalExpenseVnd: 0,
              hasUnknownData: purposes.length === 0,
              unknownReason:
                purposes.length === 0
                  ? 'Tài khoản chưa có ví mục đích nào đang hoạt động.'
                  : null,
              wallets,
            },
          };
        }
      } else if (matched.length === 0 && explicitBalanceWallet) {
        response = {
          kind: 'clarify',
          message:
            'Không tìm thấy ví phù hợp trong tài khoản của bạn. Hãy chọn một ví bên dưới.',
          usageToday: currentCount + 1,
          clarify: {
            reason: 'Không tìm thấy ví cần tra cứu',
            missingFields: ['ví cần tra cứu'],
            candidateWallets: activeSources.map(
              /** Maps source option. @param w Source wallet. @returns Option DTO. */ (
                w,
              ) => ({ id: w.id, name: w.name, kind: 'source' }),
            ),
            candidatePurposes: [],
            candidateGoals: [],
          },
        };
      } else if (matched.length > 1) {
        const candidateWallets = [];
        for (const w of matched) {
          candidateWallets.push({
            id: w.id,
            name: w.name,
            kind: 'source',
            balanceOrRemainingVnd: confirmedWalletBalance(w),
            isUncertain: w.awaitingReconciliation,
          });
        }
        response = {
          kind: 'clarify',
          message:
            'Có nhiều ví phù hợp với câu hỏi. Vui lòng chọn chính xác ví cần tra cứu.',
          usageToday: currentCount + 1,
          clarify: {
            reason: 'Nhiều ví phù hợp',
            missingFields: ['ví'],
            candidateWallets,
            candidatePurposes: [],
            candidateGoals: [],
          },
        };
      } else {
        const list = matched.length === 1 ? matched : activeSources;
        let unknown = false;
        const msgParts = [];
        const wallets = [];
        for (const w of list) {
          if (w.awaitingReconciliation) unknown = true;
          msgParts.push(
            w.awaitingReconciliation
              ? `${w.name}: chưa xác nhận số dư (chờ đối soát).`
              : `${w.name}: ${formatVnd(w.balanceVnd)}.`,
          );
          wallets.push({
            walletId: w.id,
            name: w.name,
            walletKind: 'source',
            balanceVnd: w.awaitingReconciliation ? null : w.balanceVnd,
            remainingVnd: null,
            allocatedVnd: null,
            spentVnd: null,
            asOf: w.balanceConfirmedAt ?? new Date(store.nowMs()).toISOString(),
            isUnknown: Boolean(w.awaitingReconciliation),
            statusNote: w.awaitingReconciliation ? 'Chờ đối soát' : null,
          });
        }
        response = {
          kind: 'answer',
          message: msgParts.join(' ') || 'Chưa có ví nào đang hoạt động.',
          usageToday: currentCount + 1,
          answer: {
            scopeLabel: list.length === 1 ? list[0].name : 'Tất cả ví',
            asOf: new Date(store.nowMs()).toISOString(),
            startOn: null,
            endOnInclusive: null,
            totalIncomeVnd: null,
            totalExpenseVnd: null,
            unclassifiedExpenseVnd: 0,
            goalExpenseVnd: 0,
            hasUnknownData: unknown,
            unknownReason: unknown ? 'Ví đang chờ đối soát.' : null,
            wallets,
          },
        };
      }
    } else {
      const parsed = parsePumiVietnameseText(text);
      if (parsed.amountVnd === null) {
        const missing = [];
        if (parsed.isExpense === null) missing.push('loại thu/chi');
        missing.push('số tiền');
        response = {
          kind: 'clarify',
          message: `Pumi chưa rõ ${missing.join(' và ')} trong câu này. Bạn hãy bổ sung hoặc nhập thủ công.`,
          usageToday: currentCount + 1,
          clarify: {
            reason: 'Thiếu thông tin giao dịch',
            missingFields: missing,
            candidateWallets: [],
            candidatePurposes: [],
            candidateGoals: [],
          },
        };
      } else {
        if (manualSources.length === 0) {
          throw domainError(
            'Cần ít nhất một ví nguồn thủ công đang hoạt động trước khi tạo nháp với Pumi.',
          );
        }
        const explicitSourceMatch = TRANSACTION_SOURCE_PHRASE.exec(lower);
        const explicitSourceHint = explicitSourceMatch
          ? explicitSourceMatch[1].trim().replace(/[,.?:]+$/, '')
          : null;
        let matchedSources = [];
        if (explicitSourceHint) {
          const exact = manualSources.filter(
            /** Exact normalized wallet name match. @param w Wallet. @returns Match flag. */ (
              w,
            ) => norm(w.name) === explicitSourceHint,
          );
          if (exact.length > 0) {
            matchedSources = exact;
          } else {
            for (const [type, names] of SOURCE_TYPE_ALIASES) {
              if (names.includes(explicitSourceHint)) {
                matchedSources = manualSources.filter(
                  /** Keeps wallets of the matched type. @param wallet Source wallet. @returns Match flag. */
                  (wallet) => wallet.sourceType === type,
                );
                break;
              }
            }
          }
        } else {
          for (const w of manualSources) {
            if (
              lower.includes(norm(w.name)) ||
              (lower.includes('tiền mặt') && w.sourceType === 'cash')
            ) {
              matchedSources.push(w);
            }
          }
        }
        const sourceWalletId =
          matchedSources.length === 1
            ? matchedSources[0].id
            : !explicitSourceHint &&
                matchedSources.length === 0 &&
                manualSources.length === 1
              ? manualSources[0].id
              : null;
        let candidateSourceWallets = null;
        if (!sourceWalletId) {
          const pool =
            matchedSources.length > 1 ? matchedSources : manualSources;
          candidateSourceWallets = pool.map(
            /** Maps manual source candidate. @param w Wallet. @returns Candidate DTO. */ (
              w,
            ) => ({
              id: w.id,
              name: w.name,
              kind: 'source',
              balanceOrRemainingVnd: w.balanceVnd,
            }),
          );
        }
        const activeGoals = user.goals.filter(
          /** Active goal filter. @param g Goal. @returns Active flag. */ (g) =>
            g.status === 'active' && g.deletedAt == null,
        );
        let purposeWalletId = null;
        let goalId = null;
        let candidatePurposeWallets = null;
        let candidateGoals = null;
        if (parsed.isExpense !== false) {
          const explicitTargetMatch = TRANSACTION_TARGET_PHRASE.exec(lower);
          const explicitTarget = explicitTargetMatch
            ? explicitTargetMatch[1].trim().replace(/[,.?:]+$/, '')
            : null;
          const prefersGoal = lower.includes('mục tiêu');
          if (explicitTarget) {
            const exactGoals = activeGoals.filter(
              /** Exact goal match. @param g Goal. @returns Match flag. */ (
                g,
              ) => norm(g.name) === explicitTarget,
            );
            let exactPurposes =
              prefersGoal && exactGoals.length > 0
                ? []
                : activePurposes.filter(
                    /** Exact purpose match. @param p Purpose. @returns Match flag. */ (
                      p,
                    ) => norm(p.name) === explicitTarget,
                  );
            if (
              !prefersGoal &&
              exactPurposes.length === 0 &&
              exactGoals.length === 0 &&
              !containsWholePhraseMock(explicitTarget, 'ăn uống') &&
              MEAL_ALIAS.test(explicitTarget)
            ) {
              exactPurposes = activePurposes.filter(
                /** Matches the default food purpose. @param purpose Purpose wallet. @returns Match flag. */
                (purpose) => norm(purpose.name) === 'ăn uống',
              );
            }
            if (exactGoals.length === 1 && exactPurposes.length === 0) {
              goalId = exactGoals[0].id;
            } else if (exactPurposes.length === 1 && exactGoals.length === 0) {
              purposeWalletId = exactPurposes[0].id;
            } else {
              if (activePurposes.length > 0) {
                candidatePurposeWallets = activePurposes.map(
                  /** Maps purpose option. @param p Purpose. @returns Candidate DTO. */ (
                    p,
                  ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
                );
              }
              if (activeGoals.length > 0) {
                candidateGoals = activeGoals.map(
                  /** Maps goal option. @param g Goal. @returns Candidate DTO. */ (
                    g,
                  ) => ({ id: g.id, name: g.name, kind: 'goal' }),
                );
              }
            }
          } else {
            const matchedGoals = activeGoals.filter(
              /** Goal name match. @param g Goal. @returns Match flag. */ (g) =>
                lower.includes(norm(g.name)),
            );
            let matchedPurposes =
              prefersGoal && matchedGoals.length > 0
                ? []
                : activePurposes.filter(
                    /** Purpose name match. @param p Purpose. @returns Match flag. */ (
                      p,
                    ) => lower.includes(norm(p.name)),
                  );
            if (
              matchedGoals.length === 0 &&
              matchedPurposes.length === 0 &&
              MEAL_ALIAS.test(lower)
            ) {
              matchedPurposes = activePurposes.filter(
                /** Matches the default food purpose. @param purpose Purpose wallet. @returns Match flag. */
                (purpose) => norm(purpose.name) === 'ăn uống',
              );
            }
            const maxLen = Math.max(
              0,
              ...matchedGoals.map(
                /** Normalized goal name length. @param g Goal. @returns Length. */ (
                  g,
                ) => norm(g.name).length,
              ),
              ...matchedPurposes.map(
                /** Normalized purpose name length. @param p Purpose. @returns Length. */ (
                  p,
                ) => norm(p.name).length,
              ),
            );
            const bestGoals = matchedGoals.filter(
              /** Longest goal match. @param g Goal. @returns Match flag. */ (
                g,
              ) => norm(g.name).length === maxLen,
            );
            const bestPurposes = matchedPurposes.filter(
              /** Longest purpose match. @param p Purpose. @returns Match flag. */ (
                p,
              ) => norm(p.name).length === maxLen,
            );
            if (bestGoals.length === 1 && bestPurposes.length === 0) {
              goalId = bestGoals[0].id;
            } else if (bestPurposes.length === 1 && bestGoals.length === 0) {
              purposeWalletId = bestPurposes[0].id;
            } else if (bestGoals.length + bestPurposes.length > 1) {
              candidatePurposeWallets = activePurposes.map(
                /** Maps purpose option. @param p Purpose. @returns Candidate DTO. */ (
                  p,
                ) => ({ id: p.id, name: p.name, kind: 'purpose' }),
              );
              candidateGoals = activeGoals.map(
                /** Maps goal option. @param g Goal. @returns Candidate DTO. */ (
                  g,
                ) => ({ id: g.id, name: g.name, kind: 'goal' }),
              );
            }
          }
        }
        const missingFields = [];
        if (parsed.isExpense === null) missingFields.push('loại thu/chi');
        if (parsed.amountVnd === null) missingFields.push('số tiền');
        if (!sourceWalletId) missingFields.push('ví nguồn');
        const draft = {
          id: crypto.randomUUID(),
          requestId: body.requestId,
          text,
          ...parsed,
          ...parsePumiTextDetails(text, today),

          sourceWalletId,
          purposeWalletId,
          goalId,
          candidateSourceWallets,
          candidatePurposeWallets,
          candidateGoals,
          missingFields,
          businessDate: today,
          cancelled: false,
          transactionId: null,
        };
        user.pumiDrafts.push(draft);
        sendJson(res, 200, {
          kind: 'draft',
          message:
            candidateSourceWallets && candidateSourceWallets.length > 1
              ? 'Có nhiều ví nguồn phù hợp. Hãy chọn ví nguồn trước khi xác nhận.'
              : 'Kiểm tra thông tin giao dịch nháp trước khi xác nhận.',
          usageToday: countUsageToday(user, today),
          draft: toDraftSummary(draft),
        });
        return true;
      }
    }

    user.pumiInteractions.push({
      id: crypto.randomUUID(),
      requestId: body.requestId,
      fingerprint: fp,
      businessDate: today,
      response,
    });
    sendJson(res, 200, response);
    return true;
  }

  const isReceipt = pathname === '/api/v1/pumi/drafts/receipt';
  if (
    method === 'POST' &&
    (isReceipt || pathname === '/api/v1/pumi/drafts/text')
  ) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const body = await readJsonBody(req);
    if (!isUuid(body.requestId)) {
      throw validationError('requestId', 'Mã yêu cầu không hợp lệ.');
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const imageHash = isReceipt ? receiptImageHash(body) : undefined;
    if (!isReceipt) {
      if (!text) {
        throw validationError('text', 'Vui lòng nhập mô tả giao dịch.');
      }
      if (text.length > 500) {
        throw validationError('text', 'Nội dung yêu cầu tối đa 500 ký tự.');
      }
    }

    const existing = user.pumiDrafts.find(
      /** Finds an existing draft matching the client requestId.
       * @param item Pumi draft record.
       * @returns Match flag.
       */
      (item) => item.requestId === body.requestId,
    );
    if (existing) {
      if (
        existing.imageHash !== imageHash ||
        (!isReceipt && existing.text !== text)
      ) {
        throw domainError('Mã yêu cầu đã được sử dụng với nội dung khác.');
      }
      sendJson(res, 200, toDraftSummary(existing));
      return true;
    }

    if (
      user.pumiInteractions?.some(
        /** Checks the shared Pumi request ID history. @param interaction Stored interaction. @returns Match flag. */
        (interaction) => interaction.requestId === body.requestId,
      )
    ) {
      throw domainError('Mã yêu cầu đã được sử dụng với nội dung khác.');
    }

    const hasManualSource = user.sourceWallets.some(
      /** Checks whether the user has at least one active manual source wallet.
       * @param wallet Source wallet.
       * @returns Availability flag.
       */
      (wallet) => !wallet.archivedAt && !wallet.deletedAt && !wallet.provider,
    );
    if (!hasManualSource) {
      throw domainError(
        'Cần ít nhất một ví nguồn thủ công đang hoạt động trước khi tạo nháp với Pumi.',
      );
    }

    const today = store.todayDate();
    if (countUsageToday(user, today) >= DAILY_QUOTA) {
      throw domainError('Bạn đã dùng hết 15 lượt trợ lý Pumi hôm nay.');
    }

    let recognized;
    if (isReceipt) {
      recognized = {
        imageHash,
        amountVnd: 45_000,
        isExpense: null,
        receiptDate: today,
        merchant: 'Hóa đơn mẫu',
        expiresAt: new Date(store.nowMs() + RECEIPT_TTL_MS).toISOString(),
      };
    } else {
      if (INTERNAL_TRANSFER_PHRASE.test(norm(text))) {
        throw domainError(INTERNAL_TRANSFER_CLARIFY_MSG);
      }
      const parsed = parsePumiVietnameseText(text);
      if (parsed.amountVnd === null && parsed.isExpense === null) {
        throw domainError(UNRECOGNIZED_TRANSACTION_MSG);
      }
      recognized = {
        text,
        ...parsed,
        ...parsePumiTextDetails(text, today),
      };
    }
    const draft = {
      id: crypto.randomUUID(),
      requestId: body.requestId,
      ...recognized,
      businessDate: today,
      cancelled: false,
      transactionId: null,
    };
    user.pumiDrafts.push(draft);
    sendJson(res, 200, toDraftSummary(draft));
    return true;
  }

  const draftMatch = pathname.match(
    /^\/api\/v1\/pumi\/drafts\/([^/]+)(?:\/(confirmation|cancel))?$/,
  );
  if (draftMatch) {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const draftId = draftMatch[1];
    const action = draftMatch[2] ?? '';
    if (!isUuid(draftId)) {
      throw validationError('id', 'Mã bản nháp không hợp lệ.');
    }
    const draft = user.pumiDrafts.find(
      /** Finds draft by ID.
       * @param item Pumi draft record.
       * @returns Match flag.
       */
      (item) => item.id === draftId,
    );
    if (!draft) {
      throw domainError('Không tìm thấy bản nháp Pumi.');
    }

    if (method === 'GET' && !action) {
      sendJson(res, 200, hydrateDraft(user, draft));
      return true;
    }

    if (method === 'POST' && action === 'cancel') {
      if (draft.transactionId) {
        throw domainError('Bản nháp đã được xác nhận.');
      }
      draft.cancelled = true;
      sendNoContent(res);
      return true;
    }

    if (method === 'PUT' && action === 'confirmation') {
      if (draft.cancelled) {
        throw domainError('Bản nháp đã hủy hoặc đã được xác nhận.');
      }
      const body = await readJsonBody(req);
      if (draft.transactionId) {
        const entry = findById(user.entries, draft.transactionId);
        const recorded = entry && !entry.isDeleted ? entry : draft;
        const occurredMs = Date.parse(body.occurredAt);
        const matchesDate =
          Number.isFinite(occurredMs) &&
          (recorded === draft
            ? toVietnamIso(occurredMs).slice(0, 10) === draft.occurredDate
            : Date.parse(entry.occurredAt) === occurredMs);
        const incomingNote =
          typeof body.note === 'string' && body.note.trim()
            ? body.note.trim()
            : null;
        const recordedNote =
          typeof recorded.note === 'string' && recorded.note.trim()
            ? recorded.note.trim()
            : null;
        const matches =
          recorded.sourceWalletId === body.sourceWalletId &&
          (recorded.purposeWalletId ?? null) ===
            (body.purposeWalletId ?? null) &&
          (recorded.goalId ?? null) === (body.goalId ?? null) &&
          recorded.isExpense === Boolean(body.isExpense) &&
          recorded.amountVnd === Number(body.amountVnd) &&
          incomingNote === recordedNote &&
          matchesDate;
        if (!matches) {
          throw domainError(
            'Bản nháp đã được xác nhận với giao dịch khác; không thể ghi đè số liệu đã lưu.',
          );
        }
        sendJson(res, 200, hydrateDraft(user, draft));
        return true;
      }
      if (draft.expiresAt && Date.parse(draft.expiresAt) <= store.nowMs()) {
        throw domainError('Bản nháp hóa đơn đã hết hạn.');
      }
      const { entry } = recordManualOrGoalEntry(store, auth.userId, body);
      draft.transactionId = entry.id;
      draft.sourceWalletId = entry.sourceWalletId;
      draft.purposeWalletId = entry.purposeWalletId ?? null;
      draft.goalId = entry.goalId ?? null;
      draft.isExpense = entry.isExpense;
      draft.amountVnd = entry.amountVnd;
      draft.note = entry.note ?? null;
      draft.occurredDate = entry.occurredAt.slice(0, 10);
      sendJson(res, 200, toDraftSummary(draft));
      return true;
    }
  }

  if (
    (pathname === '/api/v1/pumi/zalo-bot/status' && method === 'GET') ||
    (pathname === '/api/v1/pumi/zalo-bot/alerts' && method === 'PUT')
  ) {
    const auth = requireAuth(store, req, 'User');
    if (!store.zaloBotEnabled) {
      sendJson(res, method === 'PUT' ? 503 : 200, {
        enabled: false,
        linked: false,
      });
      return true;
    }
    const link = store.zaloBotLinks.get(auth.userId);
    if (method === 'PUT') {
      if (!link) {
        sendJson(res, 404, { detail: 'Bạn chưa kết nối tài khoản Zalo.' });
        return true;
      }
      const body = await readJsonBody(req);
      if (typeof body?.enabled !== 'boolean') {
        sendJson(res, 400, { detail: 'Tùy chọn cảnh báo không hợp lệ.' });
        return true;
      }
      link.alertsEnabled = body.enabled;
    }
    sendJson(
      res,
      200,
      link
        ? {
            enabled: true,
            linked: true,
            botUsername: '@PumiBot',
            alertsEnabled: link.alertsEnabled ?? false,
            displayName: link.displayName ?? null,
            linkedAt: link.linkedAt,
            lastInteractionAt: null,
          }
        : { enabled: true, linked: false, botUsername: '@PumiBot' },
    );
    return true;
  }

  if (pathname === '/api/v1/pumi/zalo-bot/link-code' && method === 'POST') {
    const auth = requireAuth(store, req, 'User');
    if (!store.zaloBotEnabled) {
      sendJson(res, 503, {
        title: 'Chưa cấu hình',
        status: 503,
        detail: 'Trợ lý Pumi trên Zalo chưa được cấu hình.',
      });
      return true;
    }
    const code = crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = new Date(store.nowMs() + 10 * 60 * 1000).toISOString();
    store.zaloBotLinkCodes.set(auth.userId, { code, expiresAt });
    sendJson(res, 200, {
      code,
      expiresAt,
      botUsername: '@PumiBot',
      command: `/ketnoi ${code}`,
    });
    return true;
  }

  if (pathname === '/api/v1/pumi/zalo-bot/link' && method === 'DELETE') {
    const auth = requireAuth(store, req, 'User');
    store.zaloBotLinks.delete(auth.userId);
    store.zaloBotLinkCodes.delete(auth.userId);
    sendNoContent(res);
    return true;
  }

  if (
    (pathname === '/api/v1/pumi/telegram-bot/status' && method === 'GET') ||
    (pathname === '/api/v1/pumi/telegram-bot/alerts' && method === 'PUT')
  ) {
    const auth = requireAuth(store, req, 'User');
    if (!store.telegramBotEnabled) {
      sendJson(res, method === 'PUT' ? 503 : 200, {
        enabled: false,
        linked: false,
      });
      return true;
    }
    const link = store.telegramBotLinks.get(auth.userId);
    if (method === 'PUT') {
      if (!link) {
        sendJson(res, 404, { detail: 'Bạn chưa kết nối tài khoản Telegram.' });
        return true;
      }
      const body = await readJsonBody(req);
      if (typeof body?.enabled !== 'boolean') {
        sendJson(res, 400, { detail: 'Tùy chọn cảnh báo không hợp lệ.' });
        return true;
      }
      link.alertsEnabled = body.enabled;
    }
    sendJson(
      res,
      200,
      link
        ? {
            enabled: true,
            linked: true,
            botUsername: 'PumiBot',
            alertsEnabled: link.alertsEnabled ?? false,
            displayName: link.displayName ?? null,
            linkedAt: link.linkedAt,
            lastInteractionAt: null,
          }
        : { enabled: true, linked: false, botUsername: 'PumiBot' },
    );
    return true;
  }

  if (pathname === '/api/v1/pumi/telegram-bot/link-code' && method === 'POST') {
    const auth = requireAuth(store, req, 'User');
    if (!store.telegramBotEnabled) {
      sendJson(res, 503, {
        title: 'Chưa cấu hình',
        status: 503,
        detail: 'Trợ lý Pumi trên Telegram chưa được cấu hình.',
      });
      return true;
    }
    const code = crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = new Date(store.nowMs() + 10 * 60 * 1000).toISOString();
    store.telegramBotLinkCodes.set(auth.userId, { code, expiresAt });
    sendJson(res, 200, {
      code,
      expiresAt,
      botUsername: 'PumiBot',
      command: `/start ${code}`,
      deepLink: `https://t.me/PumiBot?start=${code}`,
    });
    return true;
  }

  if (pathname === '/api/v1/pumi/telegram-bot/link' && method === 'DELETE') {
    const auth = requireAuth(store, req, 'User');
    store.telegramBotLinks.delete(auth.userId);
    store.telegramBotLinkCodes.delete(auth.userId);
    sendNoContent(res);
    return true;
  }

  return false;
}
