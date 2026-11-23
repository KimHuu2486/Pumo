/** Purpose: Prepare editable Pumi drafts and answer supported samples from shared finance selectors. */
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
    }
  | {
      kind: 'compare';
      message: string;
      first: { from: string; to: string };
      second: { from: string; to: string };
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
    return {
      kind: 'answer',
      message: `Ví Tiền mặt hiện có ${money(getLedgerSourceBalance(ledger, sources[0]!.id))}.`,
    };
  }
  if (input === 'tổng thu chi từ 01/11 đến 11/11') {
    const report = getLedgerReport(ledger, {
      from: '2026-11-01',
      to: '2026-11-11',
    });
    return {
      kind: 'answer',
      message: `01/11–11/11: Tổng thu ${money(report.income)}, tổng chi ${money(report.expense)}. Chuyển nội bộ đã loại trừ; chi chưa phân loại và chi mục tiêu được tính.`,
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
    const budget = getLedgerBudget(ledger, purposes[0]!.id),
      summary = getLedgerSummary(ledger);
    const canAllocate =
      summary.unallocated >= 200000 && summary.shortfall === 0;
    return {
      kind: 'answer',
      canAllocate,
      ...(canAllocate
        ? { allocation: { purposeId: purposes[0]!.id, amount: 200000 } }
        : {}),
      message: `Ăn uống: thực cấp ${money(budget.limit)}, đã chi ${money(budget.spent)}, còn ${money(budget.remaining)}. Chưa phân bổ ${money(summary.unallocated)}.${budget.limit === 0 ? ' Chưa được cấp ngân sách.' : ''} ${canAllocate ? 'Có thể xem xét bổ sung 200.000 ₫ từ tiền chưa phân bổ; kiểm tra lại tại Phân bổ trước khi lưu.' : 'Nguồn chưa đủ để đề xuất bổ sung 200.000 ₫; không tự cấp tiền.'}`,
    };
  }
  return {
    kind: 'clarify',
    message:
      'Câu này chưa nằm trong mẫu hỗ trợ. Hãy chọn câu mẫu hoặc nhập giao dịch thủ công; Pumi chưa xác định được yêu cầu.',
  };
}
/** Compare two editable inclusive ranges using the same report selectors. @param ledger Current ledger. @param first First range. @param second Second range. @param purposeId Optional expense category. @returns Monetary difference; no percentage when base is zero. */
export function comparePumi(
  ledger: LedgerState,
  first: { from: string; to: string },
  second: { from: string; to: string },
  purposeId?: string,
): string {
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
  if (
    purposeId &&
    !ledger.purposes.some(
      /** Validate the selected expense category. @param item Owner purpose. @returns Match flag. */ (
        item,
      ) => item.id === purposeId && item.kind === 'expense',
    )
  )
    throw new Error('Mục đích không tồn tại trong sổ hiện tại');
  const previous = getLedgerReport(ledger, { ...first, purposeId });
  const current = getLedgerReport(ledger, { ...second, purposeId });
  const a = previous.expense,
    b = current.expense,
    difference = b - a;
  const groups = new Map<string, { name: string; delta: number }>();
  for (const group of previous.breakdown)
    groups.set(group.goalId ?? group.purposeId, {
      name: group.name,
      delta: -group.amount,
    });
  for (const group of current.breakdown) {
    const key = group.goalId ?? group.purposeId;
    const entry = groups.get(key) ?? { name: group.name, delta: 0 };
    entry.delta += group.amount;
    groups.set(key, entry);
  }
  const contributions = [...groups.values()]
    .sort(
      /** Rank actual contributions by absolute change. @param left First group. @param right Second group. @returns Sort order. */ (
        left,
        right,
      ) => Math.abs(right.delta) - Math.abs(left.delta),
    )
    .slice(0, 3)
    .map(
      /** Explain one original group delta. @param group Group contribution. @returns Readable difference. */ (
        group,
      ) => `${group.name}: ${group.delta > 0 ? '+' : ''}${money(group.delta)}`,
    )
    .join('; ');
  return `Kỳ đầu ${money(a)}; kỳ sau ${money(b)}; chênh lệch ${money(difference)}.${a === 0 ? ' Kỳ gốc bằng 0, không tính tỷ lệ.' : ` Biến động ${((difference / a) * 100).toFixed(1)}%.`} ${contributions ? `Đóng góp theo nhóm: ${contributions}.` : 'Chưa có khoản chi trong hai khoảng, chưa đủ dữ liệu nhận định xu hướng.'} Cùng phạm vi ${purposeId ? 'mục đích đã chọn' : 'toàn bộ ví'}; đã loại chuyển nội bộ.`;
}
