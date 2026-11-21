/** Purpose: Apply validated financial commands without storage or React. */
import {
  PROTOTYPE_DEMO_NOW,
  expenseInputSchema,
  allocationInputSchema,
  type PrototypeState,
  type ExpenseInput,
  type AllocationInput,
} from '../models/index';
import { getScenarioDate } from './dates';
import { getSourceBalance, getSummary } from './prototype-selectors';
export type PrototypeErrorCode =
  | 'validation'
  | 'insufficient-funds'
  | 'insufficient-unallocated'
  | 'storage-unavailable'
  | 'invalid-state'
  | 'unsupported-version'
  | 'stale-state'
  | 'operation-conflict';
export class PrototypeError extends Error {
  /** Create a typed domain error. @param code Stable error category. @param message User-facing explanation. @returns Error instance. */
  constructor(
    public readonly code: PrototypeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PrototypeError';
  }
}
/** Apply a command to a snapshot. @param snapshot Current snapshot. @param input Command. @returns Candidate snapshot. */
export function applyExpense(
  snapshot: PrototypeState,
  input: ExpenseInput,
): PrototypeState {
  const result = expenseInputSchema.safeParse(input);
  if (!result.success)
    throw new PrototypeError('validation', 'Khoản chi không hợp lệ');
  const command = result.data;
  const state = structuredClone(snapshot);
  const existing = state.transactions.find(match);
  /** Match operation. @param tx Transaction. @returns Whether matching. */
  function match(tx: PrototypeState['transactions'][number]): boolean {
    return tx.operationId === command.operationId;
  }
  if (existing) {
    if (
      existing.amount !== command.amount ||
      existing.sourceId !== command.sourceId ||
      existing.purposeId !== command.purposeId ||
      existing.occurredAt.slice(0, 10) !== command.date ||
      existing.note !== command.note
    )
      throw new PrototypeError(
        'operation-conflict',
        'Mã thao tác đã dùng cho nội dung khác',
      );
    return state;
  }
  checkCommand(state, command);
  const source = state.sources.find(sourceMatch);
  const purpose = state.purposes.find(purposeMatch);
  /** Match active manual source. @param value Source. @returns Whether eligible. */
  function sourceMatch(value: PrototypeState['sources'][number]): boolean {
    return (
      value.id === command.sourceId && value.active && value.kind === 'manual'
    );
  }
  /** Match expense purpose. @param value Purpose. @returns Whether eligible. */
  function purposeMatch(value: PrototypeState['purposes'][number]): boolean {
    return (
      value.id === command.purposeId && value.active && value.kind === 'expense'
    );
  }
  if (!source || !purpose)
    throw new PrototypeError(
      'validation',
      'Chọn nguồn tiền và mục đích hợp lệ',
    );
  if (
    command.date < state.period.start ||
    command.date > state.period.end ||
    command.date > getScenarioDate()
  )
    throw new PrototypeError(
      'validation',
      'Ngày khoản chi phải trong kỳ và không sau ngày hiện tại',
    );
  if (command.amount > getSourceBalance(state, source.id))
    throw new PrototypeError('insufficient-funds', 'Số dư nguồn tiền không đủ');
  let sequence = 0;
  for (const tx of state.transactions)
    sequence = Math.max(sequence, tx.sequence);
  state.transactions.push({
    id: `expense-${command.operationId}`,
    operationId: command.operationId,
    amount: command.amount,
    type: 'expense',
    sourceId: source.id,
    purposeId: purpose.id,
    occurredAt: `${command.date}T18:00:00+07:00`,
    note: command.note,
    sequence: sequence + 1,
  });
  if (state.demoNow < PROTOTYPE_DEMO_NOW) state.demoNow = PROTOTYPE_DEMO_NOW;
  state.lastSourceId = source.id;
  state.revision += 1;
  return state;
}
/** Apply a command to a snapshot. @param snapshot Current snapshot. @param input Command. @returns Candidate snapshot. */
export function applyAllocation(
  snapshot: PrototypeState,
  input: AllocationInput,
): PrototypeState {
  const result = allocationInputSchema.safeParse(input);
  if (!result.success)
    throw new PrototypeError('validation', 'Phân bổ không hợp lệ');
  const command = result.data;
  const state = structuredClone(snapshot);
  const existing = state.allocations.find(match);
  /** Match operation. @param allocation Allocation. @returns Whether matching. */
  function match(allocation: PrototypeState['allocations'][number]): boolean {
    return allocation.operationId === command.operationId;
  }
  if (existing) {
    if (
      existing.amount !== command.amount ||
      existing.purposeId !== command.purposeId
    )
      throw new PrototypeError(
        'operation-conflict',
        'Mã thao tác đã dùng cho nội dung khác',
      );
    return state;
  }
  checkCommand(state, command);
  const purpose = state.purposes.find(eligiblePurpose);
  /** Match an eligible expense purpose. @param value Purpose. @returns Whether eligible. */
  function eligiblePurpose(value: PrototypeState['purposes'][number]): boolean {
    return (
      value.id === command.purposeId && value.active && value.kind === 'expense'
    );
  }
  if (command.purposeId !== 'purpose-food' || !purpose)
    throw new PrototypeError('validation', 'Chỉ có thể bổ sung cho Ăn uống');
  const summary = getSummary(state);
  if (summary.shortfall > 0 || command.amount > summary.unallocated)
    throw new PrototypeError(
      'insufficient-unallocated',
      'Số tiền chưa phân bổ không đủ',
    );
  state.allocations.push({
    id: `allocation-${command.operationId}`,
    operationId: command.operationId,
    purposeId: command.purposeId,
    amount: command.amount,
    kind: 'supplement',
    periodId: state.period.id,
    createdAt: PROTOTYPE_DEMO_NOW,
  });
  if (state.demoNow < PROTOTYPE_DEMO_NOW) state.demoNow = PROTOTYPE_DEMO_NOW;
  state.revision += 1;
  return state;
}
/** Validate optimistic revision and cross-command identity. @param state Snapshot. @param input Command identity. @returns Nothing. */
function checkCommand(
  state: PrototypeState,
  input: { operationId: string; expectedRevision: number },
): void {
  for (const item of [...state.transactions, ...state.allocations])
    if (item.operationId === input.operationId)
      throw new PrototypeError(
        'operation-conflict',
        'Mã thao tác đã được sử dụng',
      );
  if (state.revision !== input.expectedRevision)
    throw new PrototypeError(
      'stale-state',
      'Dữ liệu đã thay đổi. Vui lòng tải lại trước khi lưu',
    );
}
