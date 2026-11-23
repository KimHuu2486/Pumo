/** Purpose: Handle Pumi text and receipt draft endpoints with deterministic fixtures and UTC+7 daily quota enforcement. */
import crypto from 'node:crypto';
import { requireAuth } from '../auth.mjs';
import {
  domainError,
  isUuid,
  MockHttpError,
  readJsonBody,
  sendJson,
  sendNoContent,
  validationError,
} from '../http-helpers.mjs';
import { recordManualOrGoalEntry } from '../mutations.mjs';

const DAILY_QUOTA = 15;
const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
const RECEIPT_IMAGE_HEADERS = {
  'image/jpeg': Buffer.from([255, 216, 255]),
  'image/png': Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
};
const AMOUNT_WITH_UNIT =
  /(?<![\d.,])(?<amount>[0-9]+(?:[.,][0-9]+)*)\s*(?<unit>nghìn|ngàn|triệu|k|tr|vnd|đ)(?!\p{L})/iu;
const GROUPED_VND_DIGITS = /^\d{1,3}(?:\.\d{3})+$/;
const PLAIN_VND_AMOUNT =
  /(?<![\d.,/-])(?<amount>\d{1,3}(?:\.\d{3})+|\d{4,12})(?![\d.,/\p{L}-])/u;
const EXPENSE_KEYWORDS = /(?<!\p{L})(?:chi|mua|tiêu)(?!\p{L})/iu;
const INCOME_KEYWORDS = /(?<!\p{L})(?:thu|nhận|lương)(?!\p{L})/iu;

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
    if (
      (unit === 'vnd' || unit === 'đ') &&
      GROUPED_VND_DIGITS.test(rawAmount)
    ) {
      rawAmount = rawAmount.replaceAll('.', '');
    }
    const parsed = Number(rawAmount.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) {
      const multiplier =
        unit === 'k' || unit === 'nghìn' || unit === 'ngàn'
          ? 1_000
          : unit === 'tr' || unit === 'triệu'
            ? 1_000_000
            : 1;
      const scaled = parsed * multiplier;
      if (Number.isSafeInteger(scaled)) {
        amountVnd = scaled;
      }
    }
  } else {
    const plainMatch = PLAIN_VND_AMOUNT.exec(text);
    if (plainMatch?.groups) {
      const digits = plainMatch.groups.amount.replaceAll('.', '');
      const parsed = Number(digits);
      if (Number.isSafeInteger(parsed) && parsed >= 1_000) {
        amountVnd = parsed;
      }
    }
  }

  const hasExpense = EXPENSE_KEYWORDS.test(text);
  const hasIncome = INCOME_KEYWORDS.test(text);
  const isExpense = hasExpense === hasIncome ? null : hasExpense;
  return { amountVnd, isExpense };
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
  };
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
  const bytes =
    typeof image === 'string' &&
    image.length <= Math.ceil(maxBytes / 3) * 4 &&
    image.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(image)
      ? Buffer.from(image, 'base64')
      : Buffer.alloc(0);
  if (
    !signature ||
    bytes.length > maxBytes ||
    !bytes.subarray(0, signature.length).equals(signature)
  ) {
    throw new MockHttpError(400, 'Chọn ảnh PNG hoặc JPEG tối đa 5 MB.');
  }
  return crypto.createHash('sha256').update(bytes).digest('hex');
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

  if (method === 'GET' && pathname === '/api/v1/pumi/usage/today') {
    const auth = requireAuth(store, req, 'User');
    const user = store.bucket(auth.userId);
    const today = store.todayDate();
    const count = user.pumiDrafts.filter(
      /** Counts drafts created today in UTC+7.
       * @param draft Pumi draft record.
       * @returns Date match flag.
       */
      (draft) => draft.businessDate === today,
    ).length;
    sendJson(res, 200, count);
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
    const todayCount = user.pumiDrafts.filter(
      /** Counts drafts already created today in UTC+7.
       * @param item Pumi draft record.
       * @returns Date match flag.
       */
      (item) => item.businessDate === today,
    ).length;
    if (todayCount >= DAILY_QUOTA) {
      throw domainError('Bạn đã dùng hết 15 lượt trợ lý Pumi hôm nay.');
    }

    const recognized = isReceipt
      ? {
          imageHash,
          amountVnd: 45_000,
          isExpense: null,
          receiptDate: today,
          merchant: 'Hóa đơn mẫu',
          expiresAt: new Date(store.nowMs() + RECEIPT_TTL_MS).toISOString(),
        }
      : { text, ...parsePumiVietnameseText(text) };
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
      sendJson(res, 200, toDraftSummary(draft));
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
      if (draft.transactionId) {
        sendJson(res, 200, toDraftSummary(draft));
        return true;
      }
      if (draft.expiresAt && Date.parse(draft.expiresAt) <= store.nowMs()) {
        throw domainError('Bản nháp hóa đơn đã hết hạn.');
      }
      const body = await readJsonBody(req);
      const { entry } = recordManualOrGoalEntry(store, auth.userId, body);
      draft.transactionId = entry.id;
      sendJson(res, 200, toDraftSummary(draft));
      return true;
    }
  }

  return false;
}
