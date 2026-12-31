/** Purpose: Prepare editable Pumi drafts and answer supported samples from shared finance selectors. */
import type {
  ApiPumiAnswerDto,
  ApiPumiCompareDto,
  ApiPumiStreakDto,
  ApiPumiSuggestionDto,
  ApiPumiPlanDto,
  ApiPumiVisualDto,
} from '../adapters/http/pumi-api';
import { dateSchema, type LedgerState } from '../models/index';
import { addCalendarDays, getScenarioDate, MIN_REPORT_DATE } from './dates';
import {
  getLedgerBudget,
  getLedgerReport,
  getLedgerSourceBalance,
  getLedgerSummary,
} from './phase2-selectors';
export interface PumiNamedChoice {
  id: string;
  name: string;
  kind: string;
  balanceOrRemainingVnd?: number | null;
  isUncertain?: boolean | null;
}
export interface PumiDraftInput {
  type?: 'recordExpense' | 'recordIncome';
  amount: number;
  sourceId: string;
  purposeId?: string;
  goalId?: string;
  date: string;
  note: string;
  origin: 'pumi';
  expiresAt?: string | null;
  missingFields?: string[];
  candidateSources?: PumiNamedChoice[];
  candidatePurposes?: PumiNamedChoice[];
  candidateGoals?: PumiNamedChoice[];
}
export type PumiResult =
  | { kind: 'draft'; draft: PumiDraftInput; message: string }
  | {
      kind: 'clarify';
      message: string;
      candidateWallets?: PumiNamedChoice[];
      candidatePurposes?: PumiNamedChoice[];
      candidateGoals?: PumiNamedChoice[];
      missingFields?: string[];
    }
  | {
      kind: 'answer';
      message: string;
      canAllocate?: boolean;
      allocation?: {
        purposeId: string;
        amount: number;
        actionKind?: 'allocate' | 'transfer';
        fromPurposeId?: string;
      };
      answerFacts?: ApiPumiAnswerDto;
      suggestionFacts?: ApiPumiSuggestionDto;
      visual?: ApiPumiVisualDto;
      plan?: ApiPumiPlanDto;
    }
  | {
      kind: 'compare';
      message: string;
      first: { from: string; to: string };
      second: { from: string; to: string };
      sourceId?: string;
      purposeId?: string;
      scopeLabel?: string;
      compareFacts?: ApiPumiCompareDto;
      visual?: ApiPumiVisualDto;
    };
/** Normalize only documented sample variations. @param input User text. @returns Case and whitespace normalized text. */
function normalize(input: string): string {
  return input.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}
/** Format a derived monetary result. @param value Amount. @returns VND label. */
function money(value: number): string {
  return `${value.toLocaleString('vi-VN')} ₫`;
}
/** Resolve a unique named active entity without guessing among duplicate wallets. @param ledger Current ledger. @param name Exact source name. @returns Source ID or undefined. */
function sourceNamed(ledger: LedgerState, name: string): string | undefined {
  const matches = ledger.sources.filter(
    /** Find matching manual source. @param item Source. @returns Match flag. */ (
      item,
    ) =>
      normalize(item.name) === normalize(name) &&
      item.status === 'active' &&
      item.mode === 'manual',
  );
  return matches.length === 1 ? matches[0]!.id : undefined;
}
/** Prepare text input using an exact local catalog; never writes money. @param ledger Current owner ledger. @param text Actual entered text. @returns Editable draft, current query or explicit clarification. */
export function prepareTextDraft(
  ledger: LedgerState,
  text: string,
): PumiResult {
  const normalized = normalize(text);
  const sourceId = sourceNamed(ledger, 'Tiền mặt');
  const expense = normalized === 'hôm nay chi 50.000 tiền mặt ăn trưa';
  const income = normalized === 'hôm nay thu 300.000 tiền mặt';
  const goal = normalized === 'chi 80.000 cho mục tiêu bằng tiền mặt';
  if (expense || income || goal) {
    if (!sourceId)
      return {
        kind: 'clarify',
        message:
          'Chọn một ví Tiền mặt thủ công đang hoạt động; tên nguồn chưa xác định duy nhất.',
      };
    const purposes = ledger.purposes.filter(
      /** Match lunch purpose. @param item Purpose. @returns Match flag. */ (
        item,
      ) =>
        normalize(item.name) === 'ăn uống' &&
        item.kind === 'expense' &&
        item.active,
    );
    if (expense && purposes.length !== 1)
      return {
        kind: 'clarify',
        message:
          'Chưa xác định duy nhất mục đích Ăn uống. Vui lòng nhập giao dịch thủ công.',
      };
    return {
      kind: 'draft',
      draft: {
        type: income ? 'recordIncome' : 'recordExpense',
        amount: income ? 300000 : goal ? 80000 : 50000,
        sourceId,
        purposeId: expense ? purposes[0]!.id : undefined,
        goalId: undefined,
        date: getScenarioDate(),
        note: expense ? 'Ăn trưa' : goal ? 'Chi mục tiêu' : 'Thu nhập',
        origin: 'pumi',
      },
      message: goal
        ? 'Chọn mục tiêu đang hoạt động và kiểm tra tiền dành trước khi xác nhận.'
        : 'Kiểm tra và sửa nháp trước khi xác nhận.',
    };
  }
  return queryPumi(ledger, text);
}
/** Prepare one recognized content sample or explain manual fallback. @param ledger Owner ledger. @param sample Content-identified catalog key, never a filename. @returns Editable draft or clarification. */
export function prepareReceiptDraft(
  ledger: LedgerState,
  sample: string,
): PumiResult {
  if (sample !== 'meal' && sample !== 'book')
    return {
      kind: 'clarify',
      message:
        'Chưa nhận diện được nội dung ảnh này. Bạn có thể nhập giao dịch thủ công.',
    };
  const sourceId =
    sourceNamed(ledger, 'Tiền mặt') ??
    ledger.sources.find(
      /** Find available manual source. @param item Source. @returns Match flag. */ (
        item,
      ) => item.mode === 'manual' && item.status === 'active',
    )?.id;
  if (!sourceId)
    return {
      kind: 'clarify',
      message: 'Cần một ví nguồn thủ công đang hoạt động để tạo nháp.',
    };
  const purpose = ledger.purposes.find(
    /** Resolve known expense purpose if available. @param item Purpose. @returns Match flag. */ (
      item,
    ) =>
      item.kind === 'expense' &&
      item.active &&
      (sample === 'meal'
        ? normalize(item.name) === 'ăn uống'
        : /giáo dục|học tập|sách/.test(normalize(item.name))),
  );
  return {
    kind: 'draft',
    message:
      'Nhận diện mẫu. Kiểm tra ngày, số tiền, nguồn và mục đích trước khi xác nhận.',
    draft: {
      type: 'recordExpense',
      amount: sample === 'meal' ? 50000 : 120000,
      date:
        sample === 'meal'
          ? getScenarioDate()
          : addCalendarDays(getScenarioDate(), -1),
      sourceId,
      purposeId: purpose?.id,
      note: sample === 'meal' ? 'Quán cơm' : 'Sách',
      origin: 'pumi',
    },
  };
}
/** Compute the sandbox logging streak matching PumiStreakService (excludes internal transfers; today never breaks yesterday's run).
 * @param ledger Current owner ledger snapshot.
 * @param today Business date in YYYY-MM-DD format.
 * @returns Streak summary covering the last 366 days and a 7-day strip ending on today.
 */
export function getLedgerPumiStreak(
  ledger: LedgerState,
  today: string = getScenarioDate(),
): ApiPumiStreakDto {
  const earliest = addCalendarDays(today, -365);
  const logged = new Set<string>();
  for (const tx of ledger.transactions) {
    if (tx.internal) continue;
    const day = tx.occurredAt.slice(0, 10);
    if (day >= earliest && day <= today) logged.add(day);
  }
  /** Counts consecutive logged days walking forward or backward from a starting date.
   * @param day Starting calendar date in YYYY-MM-DD format.
   * @param step Direction in whole days (+1 or -1).
   * @returns Number of consecutive logged days.
   */
  const runFrom = (day: string, step: 1 | -1): number => {
    let count = 0;
    while (logged.has(addCalendarDays(day, count * step))) count += 1;
    return count;
  };
  let bestDays = 0;
  for (const start of logged) {
    if (!logged.has(addCalendarDays(start, -1))) {
      bestDays = Math.max(bestDays, runFrom(start, 1));
    }
  }
  const loggedToday = logged.has(today);
  const days = runFrom(loggedToday ? today : addCalendarDays(today, -1), -1);
  const week = Array.from(
    { length: 7 },
    /** Builds one day entry for the trailing 7-day strip.
     * @param _unused Unused array element.
     * @param index Zero-based index from oldest day to today.
     * @returns Date and logged flag.
     */
    (_unused, index) => {
      const date = addCalendarDays(today, index - 6);
      return { date, logged: logged.has(date) };
    },
  );
  return { enabled: true, days, bestDays, loggedToday, week };
}
/** Answer a supported current-state question without storing totals. @param ledger Current owner ledger. @param text Exact sample question. @returns Query result or clarification. */
export function queryPumi(ledger: LedgerState, text: string): PumiResult {
  const input = normalize(text).replace(/\?$/, '');
  if (input === 'ví tiền mặt còn bao nhiêu') {
    const sources = ledger.sources.filter(
      /** Match active named wallet. @param item Source. @returns Match flag. */ (
        item,
      ) => normalize(item.name) === 'tiền mặt' && item.status === 'active',
    );
    if (sources.length !== 1)
      return {
        kind: 'clarify',
        message:
          'Ví Tiền mặt chưa xác định duy nhất. Vui lòng chọn ví cần tra cứu.',
      };
    const source = sources[0]!;
    const balanceVnd = getLedgerSourceBalance(ledger, source.id);
    return {
      kind: 'answer',
      message: 'Số dư hiện tại của ví Tiền mặt.',
      answerFacts: {
        scopeLabel: 'Ví Tiền mặt',
        asOf: null,
        startOn: null,
        endOnInclusive: null,
        totalIncomeVnd: null,
        totalExpenseVnd: null,
        unclassifiedExpenseVnd: 0,
        goalExpenseVnd: 0,
        hasUnknownData: false,
        unknownReason: null,
        wallets: [
          {
            walletId: source.id,
            name: source.name,
            walletKind: 'source',
            balanceVnd,
            remainingVnd: null,
            allocatedVnd: null,
            spentVnd: null,
            asOf: null,
            isUnknown: false,
            statusNote: null,
          },
        ],
      },
    };
  }
  if (input === 'tổng thu chi từ 01/11 đến 11/11') {
    const report = getLedgerReport(ledger, {
      from: '2026-11-01',
      to: '2026-11-11',
    });
    const unclassifiedExpenseVnd = report.breakdown
      .filter(
        /** Match unclassified expense group. @param item Breakdown row. @returns Match flag. */ (
          item,
        ) => !item.goalId && item.purposeId === 'pending',
      )
      .reduce(
        /** Sum unclassified amounts. @param sum Running sum. @param item Breakdown row. @returns Updated sum. */ (
          sum,
          item,
        ) => sum + item.amount,
        0,
      );
    const goalExpenseVnd = report.breakdown
      .filter(
        /** Match goal expense group. @param item Breakdown row. @returns Match flag. */ (
          item,
        ) => Boolean(item.goalId),
      )
      .reduce(
        /** Sum goal expense amounts. @param sum Running sum. @param item Breakdown row. @returns Updated sum. */ (
          sum,
          item,
        ) => sum + item.amount,
        0,
      );
    return {
      kind: 'answer',
      message:
        'Tổng hợp thu chi từ 01/11 đến 11/11. Đã loại chuyển nội bộ; gồm chi chưa phân loại và chi mục tiêu.',
      answerFacts: {
        scopeLabel: 'Tất cả ví',
        asOf: null,
        startOn: '2026-11-01',
        endOnInclusive: '2026-11-11',
        totalIncomeVnd: report.income,
        totalExpenseVnd: report.expense,
        unclassifiedExpenseVnd,
        goalExpenseVnd,
        hasUnknownData: false,
        unknownReason: null,
        wallets: [],
      },
    };
  }
  if (
    input === 'so sánh chi 01–05/11 và 06–11/11' ||
    input === 'so sánh chi 01-05/11 và 06-11/11'
  )
    return {
      kind: 'compare',
      message: 'Kiểm tra hai khoảng ngày rồi chọn So sánh.',
      first: { from: '2026-11-01', to: '2026-11-05' },
      second: { from: '2026-11-06', to: '2026-11-11' },
    };
  if (input === 'gợi ý ngân sách ăn uống') {
    const purposes = ledger.purposes.filter(
      /** Find a unique eligible purpose. @param item Purpose. @returns Match flag. */ (
        item,
      ) =>
        normalize(item.name) === 'ăn uống' &&
        item.kind === 'expense' &&
        item.active,
    );
    if (purposes.length !== 1)
      return {
        kind: 'clarify',
        message: 'Chưa có mục đích Ăn uống phù hợp để gợi ý.',
      };
    const purpose = purposes[0]!;
    const budget = getLedgerBudget(ledger, purpose.id),
      summary = getLedgerSummary(ledger);
    const canAllocate =
      summary.unallocated >= 200000 && summary.shortfall === 0;
    const basis =
      budget.limit === 0
        ? 'Chưa được cấp ngân sách kỳ này.'
        : canAllocate
          ? 'Dựa trên hạn mức thực cấp, mức đã chi kỳ hiện tại và phần tiền chưa phân bổ.'
          : 'Tiền chưa phân bổ hiện không đủ để bổ sung 200.000 ₫.';
    return {
      kind: 'answer',
      canAllocate,
      ...(canAllocate
        ? { allocation: { purposeId: purpose.id, amount: 200000 } }
        : {}),
      message: canAllocate
        ? 'Có thể xem xét bổ sung 200.000 ₫ cho Ăn uống từ tiền chưa phân bổ. Kiểm tra lại tại Phân bổ trước khi lưu.'
        : 'Nguồn chưa phân bổ chưa đủ để đề xuất bổ sung 200.000 ₫ cho Ăn uống; không tự cấp tiền.',
      suggestionFacts: {
        periodId: ledger.period.id,
        periodStart: ledger.period.start,
        periodEnd: ledger.period.end,
        confirmedBalanceVnd: summary.assets,
        availableUnallocatedVnd: summary.unallocated,
        shortfallVnd: summary.shortfall,
        canApply: canAllocate,
        actionKind: canAllocate ? 'allocate' : null,
        fromPurposeId: null,
        fromPurposeName: null,
        targetPurposeId: purpose.id,
        targetPurposeName: purpose.name,
        suggestedAmountVnd: canAllocate ? 200000 : null,
        basis,
        lines: [
          {
            purposeId: purpose.id,
            name: purpose.name,
            allocatedVnd: budget.limit,
            spentVnd: budget.spent,
            remainingVnd: budget.remaining,
            utilizationPercent:
              budget.limit > 0
                ? Math.round((budget.spent / budget.limit) * 100)
                : null,
            priority: null,
          },
        ],
      },
    };
  }
  return {
    kind: 'clarify',
    message:
      'Câu này chưa nằm trong mẫu hỗ trợ. Hãy chọn câu mẫu hoặc nhập giao dịch thủ công; Pumi chưa xác định được yêu cầu.',
  };
}
/** Validate comparison inputs and return structured comparison facts from local selectors.
 * @param ledger Current owner ledger.
 * @param first First inclusive date range.
 * @param second Second inclusive date range.
 * @param purposeId Optional expense category filter.
 * @param sourceId Optional source wallet filter.
 * @returns Structured comparison DTO matching backend compare shape.
 */
export function buildLocalCompareFacts(
  ledger: LedgerState,
  first: { from: string; to: string },
  second: { from: string; to: string },
  purposeId?: string,
  sourceId?: string,
): ApiPumiCompareDto {
  const maxDate = getScenarioDate();
  for (const range of [first, second])
    if (
      !dateSchema.safeParse(range.from).success ||
      !dateSchema.safeParse(range.to).success ||
      range.from > range.to ||
      range.to > maxDate ||
      range.from < MIN_REPORT_DATE
    )
      throw new Error('Khoảng ngày không hợp lệ hoặc vượt ngày kịch bản');
  const source = sourceId
    ? ledger.sources.find(
        /** Validate the selected source wallet. @param item Owner source wallet. @returns Match flag. */ (
          item,
        ) => item.id === sourceId && item.status !== 'deleted',
      )
    : undefined;
  if (sourceId && !source)
    throw new Error('Ví nguồn không tồn tại trong sổ hiện tại');
  const purpose = purposeId
    ? ledger.purposes.find(
        /** Validate the selected expense category. @param item Owner purpose. @returns Match flag. */ (
          item,
        ) => item.id === purposeId && item.kind === 'expense',
      )
    : undefined;
  if (purposeId && !purpose)
    throw new Error('Mục đích không tồn tại trong sổ hiện tại');
  const previous = getLedgerReport(ledger, { ...first, purposeId, sourceId });
  const current = getLedgerReport(ledger, { ...second, purposeId, sourceId });
  const firstExpenseVnd = previous.expense;
  const secondExpenseVnd = current.expense;
  const differenceVnd = secondExpenseVnd - firstExpenseVnd;
  const baseIsZero = firstExpenseVnd === 0;
  const groups = new Map<
    string,
    {
      groupKey: string;
      name: string;
      firstPeriodVnd: number;
      secondPeriodVnd: number;
      deltaVnd: number;
    }
  >();
  for (const group of previous.breakdown) {
    const key = group.goalId ?? group.purposeId;
    groups.set(key, {
      groupKey: key,
      name: group.name,
      firstPeriodVnd: group.amount,
      secondPeriodVnd: 0,
      deltaVnd: -group.amount,
    });
  }
  for (const group of current.breakdown) {
    const key = group.goalId ?? group.purposeId;
    const entry = groups.get(key) ?? {
      groupKey: key,
      name: group.name,
      firstPeriodVnd: 0,
      secondPeriodVnd: 0,
      deltaVnd: 0,
    };
    entry.secondPeriodVnd += group.amount;
    entry.deltaVnd += group.amount;
    groups.set(key, entry);
  }
  const contributions = [...groups.values()].sort(
    /** Rank actual contributions by absolute change. @param left First group. @param right Second group. @returns Sort order. */ (
      left,
      right,
    ) => Math.abs(right.deltaVnd) - Math.abs(left.deltaVnd),
  );
  /** Sum breakdown amounts matching a predicate across both ranges.
   * @param predicate Row matcher.
   * @returns Combined amount.
   */
  const sumGroups = (
    predicate: (item: (typeof previous.breakdown)[number]) => boolean,
  ): number =>
    [...previous.breakdown, ...current.breakdown]
      .filter(predicate)
      .reduce(
        /** Accumulate amounts. @param sum Running sum. @param item Breakdown row. @returns Updated sum. */ (
          sum,
          item,
        ) => sum + item.amount,
        0,
      );
  const scopeLabel =
    source && purpose
      ? `${source.name} · ${purpose.status === 'deleted' ? 'Ví đã xóa' : purpose.name}`
      : source
        ? source.name
        : purpose
          ? purpose.status === 'deleted'
            ? 'Ví đã xóa'
            : purpose.name
          : 'Tất cả ví';
  return {
    firstFrom: first.from,
    firstTo: first.to,
    secondFrom: second.from,
    secondTo: second.to,
    scopeLabel,
    sourceWalletId: sourceId ?? null,
    purposeWalletId: purposeId ?? null,
    firstExpenseVnd,
    secondExpenseVnd,
    differenceVnd,
    changePercent: baseIsZero ? null : (differenceVnd / firstExpenseVnd) * 100,
    baseIsZero,
    unclassifiedExpenseVnd: sumGroups(
      /** Match unclassified expense group. @param item Breakdown row. @returns Match flag. */ (
        item,
      ) => !item.goalId && item.purposeId === 'pending',
    ),
    goalExpenseVnd: sumGroups(
      /** Match goal expense group. @param item Breakdown row. @returns Match flag. */ (
        item,
      ) => Boolean(item.goalId),
    ),
    hasIncompleteData: false,
    incompleteReason: null,
    contributions,
  };
}
/** Compare two editable inclusive ranges using the same report selectors. @param ledger Current ledger. @param first First range. @param second Second range. @param purposeId Optional expense category. @param sourceId Optional source wallet filter. @returns Monetary difference; no percentage when base is zero. */
export function comparePumi(
  ledger: LedgerState,
  first: { from: string; to: string },
  second: { from: string; to: string },
  purposeId?: string,
  sourceId?: string,
): string {
  const facts = buildLocalCompareFacts(
    ledger,
    first,
    second,
    purposeId,
    sourceId,
  );
  const contributions = facts.contributions
    .slice(0, 3)
    .map(
      /** Explain one original group delta. @param group Group contribution. @returns Readable difference. */ (
        group,
      ) =>
        `${group.name}: ${group.deltaVnd > 0 ? '+' : ''}${money(group.deltaVnd)}`,
    )
    .join('; ');
  const scopeDesc =
    purposeId && sourceId
      ? 'ví nguồn và mục đích đã chọn'
      : sourceId
        ? 'ví nguồn đã chọn'
        : purposeId
          ? 'mục đích đã chọn'
          : 'toàn bộ ví';
  return `• Kỳ đầu ${money(facts.firstExpenseVnd)}\n• Kỳ sau ${money(facts.secondExpenseVnd)}\n\nChênh lệch ${money(facts.differenceVnd)}.${facts.baseIsZero ? ' Kỳ gốc bằng 0, không tính tỷ lệ.' : ` Biến động ${(facts.changePercent ?? 0).toFixed(1)}%.`} ${contributions ? `Đóng góp theo nhóm: ${contributions}.` : 'Chưa có khoản chi trong hai khoảng, chưa đủ dữ liệu nhận định xu hướng.'} Cùng phạm vi ${scopeDesc}; đã loại chuyển nội bộ.`;
}

/** Formats YYYY-MM-DD into Vietnamese dd/MM/yyyy date notation.
 * @param isoDate Calendar date string YYYY-MM-DD.
 * @returns Formatted dd/MM/yyyy string.
 */
function formatIsoDateVi(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : isoDate;
}

/** Formats an ISO timestamp into Vietnam UTC+7 dd/MM/yyyy HH:mm notation.
 * @param iso ISO-8601 timestamp string.
 * @returns Formatted UTC+7 timestamp label.
 */
function formatVietnamTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const shifted = new Date(ms + 7 * 60 * 60 * 1000);
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = shifted.getUTCFullYear();
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const min = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

/** Formats an authoritative U503 balance or cashflow answer directly from typed backend fields.
 * @param answer Typed backend answer payload.
 * @returns Authoritative Vietnamese display text.
 */
export function formatAnswerFromPayload(answer: ApiPumiAnswerDto): string {
  const isCashflow =
    answer.totalIncomeVnd !== null || answer.totalExpenseVnd !== null;
  if (isCashflow) {
    const start = answer.startOn ? formatIsoDateVi(answer.startOn) : '';
    const end = answer.endOnInclusive
      ? formatIsoDateVi(answer.endOnInclusive)
      : '';
    const rangeLabel = start && end ? `${start}–${end}` : '';
    const inc = answer.totalIncomeVnd ?? 0;
    const exp = answer.totalExpenseVnd ?? 0;
    const hasEntries =
      inc > 0 ||
      exp > 0 ||
      answer.unclassifiedExpenseVnd > 0 ||
      answer.goalExpenseVnd > 0;
    if (!hasEntries && !answer.hasUnknownData) {
      return `${answer.scopeLabel} (${rangeLabel}): Không phát sinh giao dịch trong phạm vi đã chọn.`;
    }
    const parts = [
      `${answer.scopeLabel} (${rangeLabel})\n• Tổng thu ${money(inc)}\n• Tổng chi ${money(exp)}\n\nĐã loại chuyển nội bộ.`,
    ];
    if (answer.unclassifiedExpenseVnd > 0 || answer.goalExpenseVnd > 0) {
      parts.push(
        `Trong đó chi chưa phân loại ${money(answer.unclassifiedExpenseVnd)}, chi bằng tiền mục tiêu ${money(answer.goalExpenseVnd)}.`,
      );
    }
    if (answer.hasUnknownData && answer.unknownReason) {
      parts.push(answer.unknownReason);
    }
    return parts.join('\n');
  }

  if (answer.wallets.length === 0) {
    return answer.unknownReason ?? 'Chưa có dữ liệu ví để hiển thị.';
  }

  const walletParts = answer.wallets.map(
    /** Renders one wallet balance or purpose remaining summary from typed fields. @param w Typed wallet fact DTO. @returns Vietnamese summary string. */ (
      w,
    ) => {
      if (w.walletKind === 'purpose') {
        return w.isUnknown
          ? `${w.name}: ${w.statusNote ?? 'chưa xác nhận'}`
          : `${w.name} (${w.statusNote ?? ''}): thực cấp ${money(w.allocatedVnd ?? 0)}, đã chi ${money(w.spentVnd ?? 0)}, còn lại ${money(w.remainingVnd ?? 0)}.`;
      }
      if (w.isUnknown) {
        return `${w.name}: chưa xác nhận số dư (${w.statusNote ?? 'chờ đối soát'}).`;
      }
      const timeNote = w.asOf
        ? ` (cập nhật lúc ${formatVietnamTimestamp(w.asOf)})`
        : '';
      return `${w.name}: ${money(w.balanceVnd ?? 0)}${timeNote}.`;
    },
  );
  let text =
    walletParts.length > 1 ? '• ' + walletParts.join('\n• ') : walletParts[0]!;
  if (
    answer.hasUnknownData &&
    answer.unknownReason &&
    !text.includes(answer.unknownReason)
  ) {
    text = `${text}\n\n${answer.unknownReason}`;
  }
  return text;
}

/** Formats an authoritative U504 comparison summary strictly from typed backend fields.
 * @param compare Typed backend comparison payload.
 * @returns Authoritative Vietnamese comparison summary.
 */
export function formatCompareFromPayload(compare: ApiPumiCompareDto): string {
  const firstRange = `${formatIsoDateVi(compare.firstFrom)}–${formatIsoDateVi(compare.firstTo)}`;
  const secondRange = `${formatIsoDateVi(compare.secondFrom)}–${formatIsoDateVi(compare.secondTo)}`;
  const diffSign = compare.differenceVnd > 0 ? '+' : '';
  const parts = [
    `Phạm vi: ${compare.scopeLabel}, đã loại chuyển nội bộ.\n• Kỳ đầu (${firstRange}) chi ${money(compare.firstExpenseVnd)}\n• Kỳ sau (${secondRange}) chi ${money(compare.secondExpenseVnd)}\n\nChênh lệch ${diffSign}${money(compare.differenceVnd)}.`,
    compare.baseIsZero
      ? 'Kỳ gốc bằng 0 nên chỉ nêu chênh lệch bằng tiền, không tính tỷ lệ phần trăm.'
      : `Biến động ${compare.changePercent !== null ? compare.changePercent.toFixed(1) : '0.0'}%.`,
  ];
  if (compare.contributions.length > 0) {
    const top = compare.contributions
      .slice(0, 3)
      .map(
        /** Formats one contribution delta item. @param c Typed contribution fact DTO. @returns Formatted contribution text. */ (
          c,
        ) => `${c.name}: ${c.deltaVnd > 0 ? '+' : ''}${money(c.deltaVnd)}`,
      )
      .join('\n• ');
    parts.push(`Các khoản đóng góp chính\n• ${top}`);
  }
  if (compare.unclassifiedExpenseVnd > 0 || compare.goalExpenseVnd > 0) {
    parts.push(
      `Lưu ý gồm chi chưa phân loại (${money(compare.unclassifiedExpenseVnd)}) và chi bằng tiền mục tiêu (${money(compare.goalExpenseVnd)}).`,
    );
  }
  if (compare.hasIncompleteData && compare.incompleteReason) {
    parts.push(compare.incompleteReason);
  }
  return parts.join('\n').trim();
}

/** Formats an authoritative U505 budget suggestion strictly from typed backend fields.
 * @param suggestion Typed backend budget suggestion payload.
 * @returns Authoritative Vietnamese suggestion message.
 */
export function formatSuggestionFromPayload(
  suggestion: ApiPumiSuggestionDto,
): string {
  if (!suggestion.canApply) {
    return suggestion.basis;
  }
  const source = suggestion.fromPurposeId
    ? `từ phần chưa chi của ${suggestion.fromPurposeName ?? ''}`
    : 'từ tiền chưa phân bổ';
  return `Gợi ý điều chỉnh ${money(suggestion.suggestedAmountVnd ?? 0)} ${source} sang ${suggestion.targetPurposeName ?? ''}.\n\nCăn cứ: ${suggestion.basis}\n\nMở Phân bổ để kiểm tra và xác nhận.`;
}
