/** Purpose: Provide pure keyword classification rule helpers (suggest-only, never auto-commit) and unused purpose checks. */
import type { ClassificationRule, LedgerState } from '../models/index';

export const MIN_RULE_PATTERN_LENGTH = 3;
export const MAX_RULE_PATTERN_LENGTH = 100;
export const MAX_RULES_PER_USER = 100;

const BLOCKED_PATTERNS = new Set([
  'QR',
  'CK',
  'MB',
  'VCB',
  'TCB',
  'ACB',
  'BIDV',
  'TPB',
  'VIB',
  'MSB',
  'VPB',
  'OCB',
  'GD',
  'FT',
  'IBFT',
  'NAPAS',
  'VIETQR',
  'MOMO',
  'ZALOPAY',
  'CHUYEN TIEN',
  'CHUYEN KHOAN',
  'THANH TOAN',
  'CHUYỂN TIỀN',
  'CHUYỂN KHOẢN',
  'THANH TOÁN',
]);

/** Trims, collapses whitespace and upper-cases a rule pattern for case-insensitive matching.
 * @param raw Raw pattern input.
 * @returns Normalized pattern string.
 */
export function normalizeRulePattern(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').normalize('NFC').toUpperCase();
}

/** Validates a user-entered keyword rule pattern and rejects overly generic banking tokens.
 * @param raw Raw pattern input.
 * @returns Clean and normalized pattern pair.
 */
export function validateRulePattern(raw: string): {
  clean: string;
  normalized: string;
} {
  if (!raw || /[\p{Cc}\0]/u.test(raw)) {
    throw new Error('Từ khóa gợi ý không hợp lệ.');
  }
  const clean = raw.trim().replace(/\s+/g, ' ').normalize('NFC');
  if (
    clean.length < MIN_RULE_PATTERN_LENGTH ||
    clean.length > MAX_RULE_PATTERN_LENGTH
  ) {
    throw new Error(
      `Từ khóa gợi ý cần từ ${MIN_RULE_PATTERN_LENGTH} đến ${MAX_RULE_PATTERN_LENGTH} ký tự.`,
    );
  }
  const normalized = clean.toUpperCase();
  if (BLOCKED_PATTERNS.has(normalized)) {
    throw new Error(
      'Từ khóa quá chung chung. Hãy nhập tên cửa hàng hoặc nội dung cụ thể hơn.',
    );
  }
  return { clean, normalized };
}

/** Extracts a concise editable keyword suggestion from a Vietnamese bank transfer note.
 * @param note Raw bank transaction note.
 * @returns Suggested keyword trimmed of bank reference codes, or empty string.
 */
export function suggestRulePattern(note: string | undefined): string {
  if (!note) return '';
  let cleaned = note
    .replace(
      /\b(?:MBVCB|VCB|FT|GD|IBFT|NAPAS|VIETQR|QR|CK)[.\-_\s]*\d+\b/gi,
      ' ',
    )
    .replace(/\b\d{6,}\b/g, ' ')
    .replace(/[._|/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = cleaned
    .split(' ')
    .filter(
      /** Keeps meaningful non-noise tokens. @param token Candidate token. @returns Whether to keep the token. */ (
        token,
      ) =>
        token.length >= 2 &&
        !BLOCKED_PATTERNS.has(token.normalize('NFC').toUpperCase()),
    );
  cleaned = tokens.slice(0, 3).join(' ').slice(0, MAX_RULE_PATTERN_LENGTH);
  return cleaned.length >= MIN_RULE_PATTERN_LENGTH ? cleaned : '';
}

/** Finds the best matching suggest-only rule for a pending expense transaction (never mutates state).
 * @param rules Saved classification rules for the current owner.
 * @param tx Pending transaction candidate.
 * @param activePurposeIds Set of currently active expense purpose wallet IDs.
 * @returns Best matching rule (longest normalized pattern, newest tie-break) or undefined.
 */
export function matchClassificationRule(
  rules: readonly ClassificationRule[] | undefined,
  tx: { type: 'income' | 'expense'; note?: string },
  activePurposeIds: ReadonlySet<string>,
): ClassificationRule | undefined {
  if (!rules?.length || tx.type !== 'expense' || !tx.note) return undefined;
  const noteNorm = normalizeRulePattern(tx.note);
  let best: ClassificationRule | undefined;
  let bestLen = -1;
  for (const rule of rules) {
    if (!rule.isExpense || !activePurposeIds.has(rule.purposeId)) continue;
    const patNorm = normalizeRulePattern(rule.pattern);
    if (
      patNorm.length < MIN_RULE_PATTERN_LENGTH ||
      !noteNorm.includes(patNorm)
    ) {
      continue;
    }
    if (
      patNorm.length > bestLen ||
      (patNorm.length === bestLen &&
        best !== undefined &&
        rule.createdAt > best.createdAt)
    ) {
      best = rule;
      bestLen = patNorm.length;
    }
  }
  return best;
}

/** Checks whether a purpose wallet has zero references across transactions, budgets and schedules.
 * @param state Owner ledger snapshot.
 * @param purposeId Purpose wallet ID to inspect.
 * @returns True only when the purpose wallet can be safely hard-deleted.
 */
export function isUnusedPurposeWallet(
  state: LedgerState,
  purposeId: string,
): boolean {
  if (
    state.transactions.some(
      /** Checks transaction reference. @param tx Transaction row. @returns Whether it references the purpose. */ (
        tx,
      ) => tx.purposeId === purposeId,
    )
  ) {
    return false;
  }
  if (
    state.allocations.some(
      /** Checks allocation reference. @param allocation Allocation row. @returns Whether it references the purpose. */ (
        allocation,
      ) => allocation.purposeId === purposeId,
    )
  ) {
    return false;
  }
  if (
    state.budgetPlan?.items.some(
      /** Checks budget plan reference. @param item Plan item. @returns Whether it references the purpose. */ (
        item,
      ) => item.targetType === 'purpose' && item.targetId === purposeId,
    )
  ) {
    return false;
  }
  if (
    state.schedules.some(
      /** Checks recurring schedule reference. @param schedule Schedule row. @returns Whether it references the purpose. */ (
        schedule,
      ) => schedule.targetType === 'purpose' && schedule.targetId === purposeId,
    )
  ) {
    return false;
  }
  return true;
}
