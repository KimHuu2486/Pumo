/** Purpose: Project sandbox wallets, goals, occurrences and reports without accessing HTTP adapters. */
import { z } from 'zod';
import {
  getLedgerSourceBalance,
  getLedgerSummary,
} from '../app/domain/phase2-selectors';
import type {
  LedgerState,
  LedgerSource,
  LedgerPurpose,
  LedgerGoal,
} from '../app/models';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { WorkspaceContextValue } from '../app/workspace-context';
import type { Endpoint } from './api-catalog';
import type { SandboxResponse } from './sandbox-api';

const name = z.string().trim().min(1).max(100);
const sourceType = z.enum(['cash', 'bank', 'ewallet']).nullish();
const look = {
  color: z
    .string()
    .regex(/^#[a-f0-9]{6}$/i)
    .nullish(),
  icon: name.nullish(),
};
const vnd = z.int().positive();
const updateWallet = z.strictObject({
  name: name.nullish(),
  sourceType,
  isActive: z.boolean().nullish(),
  confirmedBalanceVnd: z.int().nonnegative().nullish(),
  ...look,
});
const sourceBase = '/api/v1/ledger/source-wallets';
const purposeBase = '/api/v1/ledger/purpose-wallets';
const goals = '/api/v1/planning/goals';

/** Select only fields in WalletSummary. @param state Workspace ledger. @param s Source. @returns Source response. */
function source(state: LedgerState, s: LedgerSource) {
  return {
    id: s.id,
    name: s.name,
    balanceVnd: getLedgerSourceBalance(state, s.id),
    provider: s.provider ?? null,
    awaitingReconciliation: s.awaitingReconciliation ?? false,
    providerAccountId: s.linkedAccountId ?? null,
    sourceType: s.sourceType,
    color: s.color,
    icon: s.icon,
    balanceConfirmedAt: s.balanceConfirmedAt ?? null,
    archivedAt: s.archivedAt ?? null,
    deletedAt: null,
    excludeBalanceUntil: s.excludeBalanceUntil ?? null,
    confirmedBalanceVnd: s.linkedBalance ?? null,
  };
}
/** Select PurposeSummary fields. @param p Purpose. @returns Purpose response. */
function purpose(p: LedgerPurpose) {
  return {
    id: p.id,
    name: p.name,
    isActive: p.active,
    color: p.color,
    icon: p.icon,
  };
}
/** Select GoalSummary fields. @param g Goal. @returns Goal response. */
function goal(g: LedgerGoal) {
  return {
    id: g.id,
    name: g.name,
    targetVnd: g.target,
    savedVnd: g.held,
    spentVnd: g.used,
    status: g.status,
    color: g.color,
    icon: g.icon,
  };
}

/** Compute per-category totals from the selected business dates. @param ledger Current state. @param data Editable query. @returns Groups without internal transfers. */
function report(ledger: LedgerState, data: unknown) {
  const q = z
    .strictObject({
      startOn: z.iso.date(),
      endOnExclusive: z.iso.date(),
      sourceWalletId: name.nullish(),
      purposeWalletId: name.nullish(),
    })
    .parse(data);
  if (q.startOn >= q.endOnExclusive)
    throw new Error('Ngày kết thúc phải sau ngày bắt đầu.');
  const groups = new Map<
    string,
    {
      purposeWalletId: string | null;
      goalId: string | null;
      isExpense: boolean;
      totalVnd: number;
      entryCount: number;
    }
  >();
  for (const tx of ledger.transactions) {
    const date = tx.occurredAt.slice(0, 10);
    if (
      tx.internal ||
      date < q.startOn ||
      date >= q.endOnExclusive ||
      (q.sourceWalletId && tx.sourceId !== q.sourceWalletId) ||
      (q.purposeWalletId && tx.purposeId !== q.purposeWalletId)
    )
      continue;
    const key = JSON.stringify([tx.purposeId, tx.goalId, tx.type]);
    const row = groups.get(key) ?? {
      purposeWalletId: tx.purposeId || null,
      goalId: tx.goalId ?? null,
      isExpense: tx.type === 'expense',
      totalVnd: 0,
      entryCount: 0,
    };
    row.totalVnd += tx.amount;
    row.entryCount++;
    groups.set(key, row);
  }
  return [...groups.values()];
}

/** Route additional allowlisted operations through the authenticated Lab workspace. @param e Endpoint. @param id Path parameter. @param data Parsed fields. @param state Active ledger. @param dispatch Finance dispatcher. @returns Local result. */
export async function runResource(
  e: Endpoint,
  id: string,
  data: unknown,
  state: LedgerState,
  dispatch: WorkspaceContextValue['dispatchFinance'],
): Promise<SandboxResponse> {
  const key = e.method + ' ' + e.path;
  const sources = state.sources.filter(
    /** Skip expired wallets. @returns Visibility. */ ({ status }) =>
      status !== 'deleted',
  );
  const purposes = state.purposes.filter(
    /** Include expense purposes only. @returns Visibility. */ ({
      status,
      kind,
    }) => status !== 'deleted' && kind === 'expense',
  );
  const visibleGoals = state.goals.filter(
    /** Skip removed goals. @returns Visibility. */ ({ deletedAt }) =>
      !deletedAt,
  );
  const isSource = e.path.startsWith(sourceBase);
  const isGoal = e.path.startsWith(goals);
  /** Find the requested resource in the matching collection. @param item Record. @returns Match. */
  function matches(item: { id: string }) {
    return item.id === id;
  }
  if (
    id &&
    !(isSource ? sources : isGoal ? visibleGoals : purposes).some(matches)
  )
    return {
      status: 404,
      body: { message: 'Không tìm thấy tài nguyên trong sổ Lab.' },
    };
  let command: FinanceCommand;
  switch (key) {
    case 'GET ' + sourceBase:
      return {
        status: 200,
        body: sources.map(
          /** Compute current balance. @param wallet Source. @returns Wallet. */ (
            wallet,
          ) => source(state, wallet),
        ),
      };
    case 'GET ' + purposeBase:
      return { status: 200, body: purposes.map(purpose) };
    case 'GET ' + goals:
      return { status: 200, body: visibleGoals.map(goal) };
    case 'GET /api/v1/ledger/report':
      return { status: 200, body: report(state, data) };
    case 'GET /api/v1/recurring/occurrences':
      return {
        status: 200,
        body: state.occurrences.map(
          /** Project the current link. @param o Occurrence. @returns Due record. */ (
            o,
          ) => ({
            id: o.id,
            scheduleId: o.scheduleId,
            dueOn: o.dueDate,
            isExpense: o.kind === 'expense',
            expectedAmountVnd: o.amount,
            suggestedPurposeId:
              o.targetType === 'purpose' ? (o.targetId ?? null) : null,
            requiredGoalId:
              o.targetType === 'goal' ? (o.targetId ?? null) : null,
            transactionId: o.transactionId ?? null,
            isSkipped: o.status === 'skipped',
            expectedSourceId: o.sourceId || null,
            name: o.name,
          }),
        ),
      };
    case 'POST ' + sourceBase: {
      const d = z
        .strictObject({
          name,
          openingBalanceVnd: z.int().nonnegative(),
          sourceType,
          ...look,
        })
        .parse(data);
      id = crypto.randomUUID();
      command = {
        type: 'createSource',
        id,
        name: d.name,
        openingBalance: d.openingBalanceVnd,
        sourceType: d.sourceType ?? undefined,
        color: d.color ?? undefined,
        icon: d.icon ?? undefined,
      };
      break;
    }
    case 'POST ' + purposeBase: {
      const d = z.strictObject({ name, ...look }).parse(data);
      id = crypto.randomUUID();
      command = {
        type: 'createPurpose',
        id,
        name: d.name,
        kind: 'expense',
        color: d.color ?? undefined,
        icon: d.icon ?? undefined,
      };
      break;
    }
    case 'POST ' + sourceBase + '/{id}/archive':
      command = { type: 'archiveWallet', walletId: id };
      break;
    case 'POST ' + sourceBase + '/{id}/restore': {
      const d = z.strictObject({ name: name.nullish() }).parse(data);
      command = {
        type: 'restoreWallet',
        walletId: id,
        name: d.name ?? undefined,
      };
      break;
    }
    case 'PUT ' + purposeBase + '/{id}/status': {
      const d = z.strictObject({ isActive: z.boolean() }).parse(data);
      command = { type: 'updatePurpose', purposeId: id, active: d.isActive };
      break;
    }
    case 'PUT ' + sourceBase + '/{id}':
    case 'PUT ' + purposeBase + '/{id}': {
      const d = updateWallet.parse(data);
      const current = isSource
        ? sources.find(matches)!
        : purposes.find(matches)!;
      if (
        (isSource && d.isActive != null) ||
        (!isSource && (d.sourceType || d.confirmedBalanceVnd != null))
      )
        throw new Error('Trường không áp dụng cho loại ví đã chọn.');
      if (d.color || d.icon) {
        if (
          d.name ||
          d.sourceType ||
          d.isActive != null ||
          d.confirmedBalanceVnd != null
        )
          throw new Error(
            'Trong sandbox, hãy gửi màu và biểu tượng riêng với các thay đổi khác.',
          );
        command = {
          type: 'customizeWallet',
          walletId: id,
          color: d.color ?? current.color,
          icon: d.icon ?? current.icon,
        };
      } else
        command = isSource
          ? {
              type: 'updateSource',
              sourceId: id,
              name: d.name ?? undefined,
              sourceType: d.sourceType ?? undefined,
              confirmedBalanceVnd: d.confirmedBalanceVnd ?? undefined,
            }
          : {
              type: 'updatePurpose',
              purposeId: id,
              name: d.name ?? undefined,
              active: d.isActive ?? undefined,
            };
      break;
    }
    case 'POST ' + goals: {
      const d = z.strictObject({ name, targetVnd: vnd, ...look }).parse(data);
      id = crypto.randomUUID();
      command = {
        type: 'createGoal',
        id,
        name: d.name,
        target: d.targetVnd,
        color: d.color ?? undefined,
        icon: d.icon ?? undefined,
      };
      break;
    }
    case 'PUT ' + goals + '/{id}': {
      const d = z
        .strictObject({
          name: name.nullish(),
          targetVnd: vnd.nullish(),
          ...look,
        })
        .parse(data);
      command = {
        type: 'updateGoal',
        goalId: id,
        name: d.name ?? undefined,
        target: d.targetVnd ?? undefined,
        color: d.color ?? undefined,
        icon: d.icon ?? undefined,
      };
      break;
    }
    case 'POST ' + goals + '/{id}/savings': {
      const d = z
        .strictObject({ requestId: z.uuid(), amountVnd: z.int() })
        .parse(data);
      command = {
        type: d.amountVnd > 0 ? 'fundGoal' : 'withdrawGoal',
        goalId: id,
        amount: Math.abs(d.amountVnd),
        operationId: d.requestId,
      };
      break;
    }
    case 'POST ' + goals + '/{id}/close': {
      const { completed } = z
        .strictObject({ completed: z.boolean() })
        .parse(data);
      command = { type: completed ? 'completeGoal' : 'cancelGoal', goalId: id };
      break;
    }
    case 'DELETE ' + goals + '/{id}':
      command = { type: 'deleteGoal', goalId: id };
      break;
    default:
      return {
        status: 403,
        body: { message: 'Thao tác này chỉ có tài liệu.' },
      };
  }
  const next = await dispatch(command);
  const body =
    e.status === 204
      ? undefined
      : isSource
        ? source(next, next.sources.find(matches)!)
        : isGoal
          ? goal(next.goals.find(matches)!)
          : purpose(next.purposes.find(matches)!);
  return {
    status: e.status ?? 200,
    body,
    assets: [getLedgerSummary(state).assets, getLedgerSummary(next).assets],
    replay: Boolean(command.operationId && state.revision === next.revision),
  };
}
