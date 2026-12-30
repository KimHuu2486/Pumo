/** Purpose: Route API Reference requests exclusively to the Lab workspace and project committed sandbox data. */
import { runResource } from './sandbox-resources';
import { z } from 'zod';
import {
  apiMode,
  businessNow,
  businessTimestamp,
} from '../app/data/api-client';
import { addCalendarDays } from '../app/domain/dates';
import {
  prepareTextDraft,
  type PumiDraftInput,
} from '../app/domain/phase2-pumi';
import {
  getLedgerBudget,
  getLedgerSummary,
} from '../app/domain/phase2-selectors';
import type { LedgerState, LedgerTransaction } from '../app/models';
import type { WorkspaceContextValue } from '../app/workspace-context';
import type { Endpoint } from './api-catalog';

type Workspace = Pick<
  WorkspaceContextValue,
  'ledger' | 'account' | 'dispatchFinance' | 'dispatchRecurring'
>;
type Draft = {
  requestId: string;
  id: string;
  text: string;
  owner: string;
  input: PumiDraftInput;
  transactionId: string | null;
  cancelled?: boolean;
};
export type SandboxStage =
  | 'access'
  | 'session'
  | 'path'
  | 'json'
  | 'operation'
  | 'dispatch'
  | 'recognize'
  | 'draft'
  | 'receipt';
export type SandboxProgress = (stage: SandboxStage) => Promise<void>;
export type SandboxDrafts = Map<string, Draft>;
export type SandboxRequest = { id: string; json: string };
export type SandboxResponse = {
  status: number;
  body?: unknown;
  assets?: [number, number];
  replay?: boolean;
};

const idField = z.string().trim().min(1);
const amountVnd = z.int().positive();
const requestId = z.uuid();
const money = {
  amountVnd,
  occurredAt: z.iso.datetime({ offset: true }),
  note: z.string().max(500).nullish(),
};
const fields = {
  ...money,
  sourceWalletId: idField,
  purposeWalletId: idField.nullish(),
};
const record = z.strictObject({ ...fields, isExpense: z.boolean(), requestId });
const update = z.strictObject({
  ...fields,
  sourceWalletId: idField.optional(),
});
const confirmation = z.strictObject({
  ...fields,
  isExpense: z.boolean(),
  goalId: idField.nullish(),
});
const transfer = z.strictObject({
  ...money,
  requestId,
  fromWalletId: idField,
  toWalletId: idField,
});
const allocation = z.strictObject({
  requestId,
  amountVnd,
  fromPurposeId: idField.nullable(),
  toPurposeId: idField.nullable(),
});
const page = z.strictObject({
  limit: z.int().min(1).max(200).default(50),
  offset: z.int().nonnegative().default(0),
  isClassified: z.boolean().optional(),
});
const transactions = '/api/v1/ledger/transactions';
const periods = '/api/v1/planning/periods';
const draftsPath = '/api/v1/pumi/drafts';

/** Project an actual ledger entry. @param tx Committed entry. @returns API fields. */
function entry(tx: LedgerTransaction) {
  return {
    id: tx.id,
    sourceWalletId: tx.sourceId,
    purposeWalletId: tx.purposeId || null,
    amountVnd: tx.amount,
    isExpense: tx.type === 'expense',
    occurredAt: tx.occurredAt,
    note: tx.note,
    providerEventId: tx.externalId ?? null,
    isClassified: tx.classification === 'confirmed',
    transferId: tx.transferId ?? null,
    goalId: tx.goalId ?? null,
  };
}
/** Project an inclusive period using an exclusive end. @param period Budget period. @returns Contract dates. */
function dates(period: LedgerState['period']) {
  return {
    startOn: period.start,
    endOnExclusive: addCalendarDays(period.end, 1),
  };
}
/** Summarize current allocations after a write. @param state Committed ledger. @returns Budget response. */
function budget(state: LedgerState) {
  const summary = getLedgerSummary(state);
  const lines = [];
  for (const purpose of state.purposes) {
    if (purpose.kind !== 'expense') continue;
    const line = getLedgerBudget(state, purpose.id);
    lines.push({
      purposeId: purpose.id,
      allocatedVnd: line.limit,
      spentVnd: line.spent,
      remainingVnd: line.remaining,
    });
  }
  return {
    periodId: state.period.id,
    ...dates(state.period),
    confirmedBalanceVnd: summary.assets,
    availableVnd: summary.unallocated,
    shortfallVnd: summary.shortfall,
    lines,
  };
}
/** Convert the supplied timestamp to the same local minute used in the app. @param data Validated payment. @returns Command fields. */
function payment(data: z.infer<typeof update> | z.infer<typeof transfer>) {
  const local = businessTimestamp(Date.parse(data.occurredAt));
  return {
    amount: data.amountVnd,
    date: local.slice(0, 10),
    time: local.slice(11, 16),
    note: data.note ?? '',
  };
}
/** Expose draft data without internal ownership or prompt metadata. @param draft Current proposal. @returns Draft response. */
function proposal(draft: Draft) {
  const d = draft.input;
  return {
    id: draft.id,
    amountVnd: d.amount,
    isExpense: d.type === 'recordExpense',
    cancelled: draft.cancelled ?? false,
    transactionId: draft.transactionId,
    note: d.note,
    occurredDate: d.date,
    sourceWalletId: d.sourceId,
    purposeWalletId: d.purposeId ?? null,
    goalId: d.goalId ?? null,
    receiptDate: null,
    merchant: null,
    expiresAt: d.expiresAt ?? null,
    missingFields: d.missingFields ?? [],
    candidateSourceWallets: d.candidateSources ?? [],
    candidatePurposeWallets: d.candidatePurposes ?? [],
    candidateGoals: d.candidateGoals ?? [],
  };
}

/** Prefill real sandbox IDs and a fresh write identity. @param e Catalog operation. @param ledger Active sandbox. @param drafts Session proposals. @returns Editable inputs. */
export function exampleRequest(
  e: Endpoint,
  ledger: LedgerState,
  drafts: SandboxDrafts,
): SandboxRequest {
  const sources = ledger.sources.filter(
    /** Select usable wallets. @returns Eligibility. */ ({ active, mode }) =>
      active && mode === 'manual',
  );
  const sourceWalletId =
    sources.find(
      /** Prefer cash. @returns Match. */ ({ sourceType }) =>
        sourceType === 'cash',
    )?.id ?? sources[0]?.id;
  const purposeWalletId =
    ledger.purposes.find(
      /** Prefer the fixture lunch category. @returns Match. */ ({
        id,
        active,
      }) => active && id === 'purpose-food',
    )?.id ??
    ledger.purposes.find(
      /** Choose any expense purpose. @returns Match. */ ({ kind, active }) =>
        active && kind === 'expense',
    )?.id ??
    null;
  const occurredAt = businessNow().slice(0, 16) + ':00+07:00';
  const requestId = crypto.randomUUID();
  let body: unknown;
  let id = '';
  if (e.path === transactions) {
    body = e.query
      ? { limit: 50, offset: 0 }
      : {
          requestId,
          sourceWalletId,
          purposeWalletId,
          amountVnd: 45000,
          isExpense: true,
          occurredAt,
          note: 'Ăn trưa',
        };
  } else if (e.path === transactions + '/{id}') {
    const tx = ledger.transactions.findLast(
      /** Prefer the newest editable transaction. @returns Eligibility. */ ({
        internal,
        origin,
        goalId,
      }) => !internal && origin === 'manual' && !goalId,
    );
    id = tx?.id ?? '';
    if (e.method === 'PUT' && tx)
      body = {
        sourceWalletId: tx.sourceId,
        purposeWalletId: tx.purposeId || null,
        amountVnd: tx.amount,
        occurredAt: tx.occurredAt,
        note: tx.note,
      };
  } else if (e.path.endsWith('/report')) {
    body = dates(ledger.period);
  } else if (e.path.includes('-wallets')) {
    const isSource = e.path.includes('/source-wallets');
    if (e.path.includes('{id}')) {
      const restore = e.path.endsWith('/restore');
      const wallet = isSource
        ? ledger.sources.findLast(
            /** Select the most recent eligible source. @returns Eligibility. */ ({
              mode,
              status,
            }) =>
              mode === 'manual' && status === (restore ? 'archived' : 'active'),
          )
        : ledger.purposes.findLast(
            /** Select an expense wallet. @returns Eligibility. */ ({
              kind,
              status,
            }) => kind === 'expense' && status === 'active',
          );
      id = wallet?.id ?? '';
      if (e.path.endsWith('/status')) body = { isActive: !wallet?.active };
      else if (restore) body = { name: null };
      else if (e.method === 'PUT') body = { name: wallet?.name ?? 'Ví mới' };
    } else if (e.method === 'POST') {
      body = isSource
        ? {
            name: 'Ví thử ' + (ledger.sources.length + 1),
            openingBalanceVnd: 500000,
            sourceType: 'cash',
            color: null,
            icon: null,
          }
        : {
            name: 'Mục đích ' + (ledger.purposes.length + 1),
            color: null,
            icon: null,
          };
    }
  } else if (e.path.includes('/goals')) {
    if (e.path.includes('{id}')) {
      const selected = ledger.goals.findLast(
        /** Prefer the most recent matching goal. @returns Eligibility. */ ({
          status,
          deletedAt,
        }) =>
          !deletedAt &&
          status === (e.method === 'DELETE' ? 'cancelled' : 'active'),
      );
      id = selected?.id ?? '';
      if (e.path.endsWith('/savings')) body = { requestId, amountVnd: 50000 };
      else if (e.path.endsWith('/close')) body = { completed: false };
      else if (e.method === 'PUT')
        body = {
          name: selected?.name ?? 'Mục tiêu',
          targetVnd: selected?.target ?? 1000000,
        };
    } else if (e.method === 'POST')
      body = {
        name: 'Mục tiêu ' + (ledger.goals.length + 1),
        targetVnd: 1000000,
        color: null,
        icon: null,
      };
  } else if (e.path.startsWith(periods + '/{id}') && e.method === 'GET') {
    id = ledger.period.id;
  } else if (e.path === '/api/v1/ledger/internal-transfers/manual') {
    body = {
      requestId,
      fromWalletId: sourceWalletId,
      toWalletId: sources.find(
        /** Use a different destination. @returns Match. */ ({ id }) =>
          id !== sourceWalletId,
      )?.id,
      amountVnd: 45000,
      occurredAt,
      note: null,
    };
  } else if (e.path === periods + '/{id}/allocations' && e.method === 'POST') {
    id = ledger.period.id;
    body = {
      requestId,
      fromPurposeId: null,
      toPurposeId: purposeWalletId,
      amountVnd: 200000,
    };
  } else if (e.group === 'Notifications') {
    body = { notificationId: ledger.notifications[0]?.id ?? null };
  } else if (e.group === 'Pumi' && e.path.startsWith(draftsPath)) {
    if (e.path === draftsPath + '/text')
      body = { requestId, text: 'Hôm nay chi 50.000 tiền mặt ăn trưa' };
    else {
      for (const draft of drafts.values())
        if (draft.owner === ledger.profile.id) {
          id = draft.id;
          if (e.method !== 'PUT') continue;
          const d = draft.input;
          body = {
            sourceWalletId: d.sourceId,
            purposeWalletId: d.purposeId ?? null,
            amountVnd: d.amount,
            isExpense: d.type === 'recordExpense',
            occurredAt,
            note: d.note,
            goalId: d.goalId ?? null,
          };
        }
    }
  }
  return { id, json: JSON.stringify(body, null, 2) ?? '' };
}

/** Return sandbox errors without leaking internal state. @param status Local status. @param message Explanation. @returns Error payload. */
function error(status: number, message: string): SandboxResponse {
  return { status, body: { message } };
}
/** Evaluate an allowlisted operation without an HTTP client or configurable destination. @param e Catalog endpoint. @param request Editable input. @param workspace Lab provider. @param drafts Session proposals. @param progress Optional observer awaited at real processing boundaries. @returns Status and live result. */
export async function runSandbox(
  e: Endpoint,
  request: SandboxRequest,
  workspace: Workspace,
  drafts: SandboxDrafts,
  progress?: SandboxProgress,
): Promise<SandboxResponse> {
  await progress?.('access');
  if (
    import.meta.env.VITE_LAB_MODE !== 'true' ||
    apiMode ||
    e.headers ||
    !e.sandbox
  )
    return error(403, 'Chỉ hỗ trợ sandbox cục bộ của Lab.');
  await progress?.('session');
  const { ledger, account } = workspace;
  /** Observe commands at the shared sandbox boundary. @param command Validated ledger write. @returns Updated snapshot. */
  const dispatchFinance: Workspace['dispatchFinance'] = async (command) => {
    await progress?.('dispatch');
    const next = await workspace.dispatchFinance(command);
    await progress?.('receipt');
    return next;
  };
  if (!ledger || !account || ledger.profile.id !== account.id)
    return error(401, 'Chưa có phiên sandbox.');
  if (e.path.includes('{id}')) await progress?.('path');
  const id = request.id.trim();
  if (e.path.includes('{id}') && !id)
    return error(400, 'Nhập id trong đường dẫn.');
  if (e.body || e.query) await progress?.('json');
  let data: unknown;
  try {
    if (e.body || e.query) data = JSON.parse(request.json);
  } catch {
    return error(
      400,
      'JSON không hợp lệ. Kiểm tra dấu ngoặc, dấu phẩy và dấu nháy kép.',
    );
  }
  /** Report the actual effect of a committed command. @param next Result. @param body Response. @param operationId Retry key. @returns Local response. */
  function committed(
    next: LedgerState,
    body?: unknown,
    operationId?: string,
  ): SandboxResponse {
    return {
      status: body === undefined ? 204 : 200,
      body,
      assets: [getLedgerSummary(ledger!).assets, getLedgerSummary(next).assets],
      replay: Boolean(operationId && next.revision === ledger!.revision),
    };
  }
  await progress?.('operation');
  try {
    switch (e.method + ' ' + e.path) {
      case 'GET ' + transactions: {
        const { limit, offset, isClassified } = page.parse(data);
        const sorted = ledger.transactions
          .filter(
            /** Apply classification before paging. @returns Match. */ ({
              classification,
            }) =>
              isClassified === undefined ||
              (classification === 'confirmed') === isClassified,
          )
          .sort(
            /** Newest first. @param a First record. @param b Second record. @returns Ordering. */ (
              a,
              b,
            ) =>
              Date.parse(b.occurredAt) - Date.parse(a.occurredAt) ||
              b.id.localeCompare(a.id),
          );
        return {
          status: 200,
          body: sorted.slice(offset, offset + limit).map(entry),
        };
      }
      case 'POST ' + transactions:
      case 'PUT ' + draftsPath + '/{id}/confirmation': {
        const pumi = e.method === 'PUT';
        const draft = pumi ? drafts.get(id) : undefined;
        if (pumi && (!draft || draft.owner !== account.id))
          return error(
            404,
            'Hãy tạo nháp từ văn bản trong phiên Lab này trước.',
          );
        if (draft?.cancelled) return error(422, 'Bản nháp đã bị hủy.');
        if (draft?.transactionId)
          return { status: 200, body: proposal(draft), replay: true };
        const value = pumi ? confirmation.parse(data) : record.parse(data);
        const operationId = 'requestId' in value ? value.requestId : id;
        const goalId =
          'goalId' in value ? (value.goalId ?? undefined) : undefined;
        const next = await dispatchFinance({
          type: value.isExpense ? 'recordExpense' : 'recordIncome',
          operationId,
          ...payment(value),
          sourceId: value.sourceWalletId,
          purposeId: value.purposeWalletId ?? undefined,
          goalId,
          origin: pumi ? 'pumi' : 'manual',
        });
        const tx = next.transactions.find(
          /** Match the receipt. @returns Match. */ ({ operationId: key }) =>
            key === operationId,
        );
        if (!tx) return error(409, 'Giao dịch đã bị xóa. Hãy đổi requestId.');
        if (!draft) return committed(next, entry(tx), operationId);
        draft.transactionId = tx.id;
        draft.input = {
          origin: 'pumi',
          type: tx.type === 'expense' ? 'recordExpense' : 'recordIncome',
          sourceId: tx.sourceId,
          purposeId: tx.purposeId,
          goalId: tx.goalId,
          date: tx.occurredAt.slice(0, 10),
          amount: tx.amount,
          note: tx.note,
        };
        return committed(next, proposal(draft), operationId);
      }
      case 'PUT ' + transactions + '/{id}':
      case 'DELETE ' + transactions + '/{id}': {
        if (
          !ledger.transactions.some(
            /** Find the target. @returns Match. */ ({ id: key }) => key === id,
          )
        )
          return error(404, 'Không tìm thấy giao dịch.');
        if (e.method === 'DELETE')
          return committed(
            await dispatchFinance({
              type: 'deleteTransaction',
              transactionId: id,
            }),
          );
        const value = update.parse(data);
        const next = await dispatchFinance({
          type: 'updateTransaction',
          transactionId: id,
          ...payment(value),
          sourceId: value.sourceWalletId,
          purposeId: value.purposeWalletId ?? '',
        });
        return committed(
          next,
          entry(
            next.transactions.find(
              /** Locate edited row. @returns Match. */ ({ id: key }) =>
                key === id,
            )!,
          ),
        );
      }
      case 'POST /api/v1/ledger/internal-transfers/manual': {
        const value = transfer.parse(data);
        const next = await dispatchFinance({
          type: 'transferSources',
          operationId: value.requestId,
          fromSourceId: value.fromWalletId,
          toSourceId: value.toWalletId,
          ...payment(value),
        });
        const transferId = next.transactions.find(
          /** Match the transfer. @returns Match. */ ({ operationId }) =>
            operationId === value.requestId,
        )?.transferId;
        return transferId
          ? committed(next, { transferId }, value.requestId)
          : error(409, 'Khoản chuyển đã bị xóa.');
      }
      case 'GET ' + periods:
        return {
          status: 200,
          body: ledger.periods.map(
            /** Convert the period. @param period Ledger period. @returns API record. */ (
              period,
            ) => ({ id: period.id, ...dates(period) }),
          ),
        };
      case 'GET ' + periods + '/{id}':
        return id === ledger.period.id
          ? { status: 200, body: budget(ledger) }
          : error(422, 'Sandbox chỉ tổng hợp số dư của kỳ hiện tại.');
      case 'GET ' + periods + '/{id}/allocations': {
        if (
          !ledger.periods.some(
            /** Check period. @returns Match. */ ({ id: periodId }) =>
              periodId === id,
          )
        )
          return error(404, 'Không tìm thấy kỳ.');
        const body = [];
        for (const row of ledger.allocations)
          if (row.periodId === id && row.purposeId)
            body.push({
              requestId: row.operationId ?? null,
              purposeId: row.purposeId,
              amountVnd: row.amount,
              createdAt: row.createdAt,
            });
        return { status: 200, body };
      }
      case 'POST ' + periods + '/{id}/allocations': {
        if (id !== ledger.period.id)
          return error(422, 'Chỉ phân bổ cho kỳ hiện tại trong sandbox.');
        const {
          fromPurposeId: from,
          toPurposeId: to,
          amountVnd: amount,
          requestId: operationId,
        } = allocation.parse(data);
        if (from === to) return error(422, 'Chọn hai đầu phân bổ khác nhau.');
        const next = await dispatchFinance(
          from && to
            ? {
                type: 'transferAllocation',
                fromPurposeId: from,
                toPurposeId: to,
                amount,
                operationId,
              }
            : {
                type: from ? 'reclaimAllocation' : 'allocateBudget',
                purposeId: (from ?? to)!,
                amount,
                periodId: id,
                operationId,
              },
        );
        return committed(next, budget(next), operationId);
      }
      case 'GET /api/v1/recurring/schedules': {
        const body = [];
        for (const s of ledger.schedules)
          if (s.status !== 'deleted')
            body.push({
              id: s.id,
              name: s.name,
              expectedAmountVnd: s.amount,
              isExpense: s.kind === 'expense',
              frequency: {
                day: 'daily',
                week: 'weekly',
                month: 'monthly',
                year: 'yearly',
              }[s.unit],
              interval: s.interval,
              firstDueOn: s.startDate,
              nextDueOn: s.nextDueDate,
              status: s.status,
              expectedSourceId: s.sourceId || null,
              suggestedPurposeId:
                s.targetType === 'purpose' ? s.targetId : null,
              requiredGoalId: s.targetType === 'goal' ? s.targetId : null,
            });
        return { status: 200, body };
      }
      case 'PUT /api/v1/notifications/read': {
        const { notificationId } = z
          .strictObject({ notificationId: idField.nullable() })
          .parse(data);
        if (
          notificationId &&
          !ledger.notifications.some(
            /** Select a notification. @returns Match. */ ({ id }) =>
              id === notificationId,
          )
        )
          return error(404, 'Không tìm thấy thông báo.');
        await progress?.('dispatch');
        await workspace.dispatchRecurring(
          notificationId
            ? { type: 'markNotificationRead', notificationId }
            : { type: 'markAllNotificationsRead' },
        );
        await progress?.('receipt');
        return { status: 204 };
      }
      case 'GET /api/v1/identity/profile':
        return {
          status: 200,
          body: {
            id: account.id,
            email: account.email,
            name: account.name,
            role: account.role === 'user' ? 'User' : 'Mod',
            locked: account.status === 'locked',
            google: account.google,
            hasPassword: account.hasPassword ?? Boolean(account.password),
            avatarUpdatedAt: account.avatarUpdatedAt ?? null,
          },
        };
      case 'GET ' + draftsPath + '/{id}':
      case 'POST ' + draftsPath + '/{id}/cancel': {
        const draft = drafts.get(id);
        if (!draft || draft.owner !== account.id)
          return error(404, 'Không tìm thấy bản nháp trong phiên Lab.');
        if (e.method === 'GET') return { status: 200, body: proposal(draft) };
        if (draft.transactionId) return error(422, 'Bản nháp đã được ghi sổ.');
        await progress?.('draft');
        draft.cancelled = true;
        return { status: 204 };
      }
      case 'POST ' + draftsPath + '/text': {
        const { requestId: requestKey, text } = z
          .strictObject({ requestId, text: z.string().trim().min(1).max(2000) })
          .parse(data);

        for (const draft of drafts.values())
          if (draft.owner === account.id && draft.requestId === requestKey)
            return draft.text === text
              ? { status: 200, body: proposal(draft), replay: true }
              : error(422, 'Mã yêu cầu đã dùng cho nội dung khác.');
        await progress?.('recognize');
        const result = prepareTextDraft(ledger, text);
        if (result.kind !== 'draft') return error(422, result.message);
        const draft = {
          id: crypto.randomUUID(),
          requestId: requestKey,
          text,
          owner: account.id,
          input: result.draft,
          transactionId: null,
        };
        await progress?.('draft');
        drafts.set(draft.id, draft);
        return { status: 200, body: proposal(draft) };
      }
      default:
        return await runResource(e, id, data, ledger, dispatchFinance);
    }
  } catch (failure) {
    if (failure instanceof z.ZodError) {
      const issue = failure.issues[0];
      const field = issue?.path.join('.') || 'JSON';
      return error(
        422,
        field === 'amountVnd'
          ? 'amountVnd phải là số nguyên dương theo VND.'
          : field +
              ' không hợp lệ. Kiểm tra kiểu dữ liệu và các trường trong hợp đồng.',
      );
    }
    return error(
      422,
      failure instanceof Error
        ? failure.message
        : 'Sandbox không thể xử lý yêu cầu.',
    );
  }
}
