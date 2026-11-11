/** Purpose: Serialize demo mutations and persist a validated complete snapshot. */
import {
  prototypeStateSchema,
  legacyPrototypeStateSchema,
  PROTOTYPE_DEMO_NOW,
  expenseInputSchema,
  allocationInputSchema,
  type PrototypeState,
  type ExpenseInput,
  type AllocationInput,
} from '@pumo/shared';
import { createDemoFixture } from './demo-fixture';
import {
  applyExpense,
  applyAllocation,
  PrototypeError,
} from '../domain/prototype-commands';
export const STATE_KEY = 'pumo.prototype.state.v1';
export type PrototypeStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;
export class LocalPrototypeRepository {
  private queue: Promise<unknown> = Promise.resolve();
  /** Bind storage. @param storage Browser or test storage. @returns Repository. */
  constructor(private readonly storage: PrototypeStorage) {}
  /** Read a validated snapshot, initializing only an absent key. @returns Current snapshot. */
  async loadState(): Promise<PrototypeState> {
    const { state, migrated } = this.read();
    return migrated ? this.persist(state) : state;
  }
  /** Reset only the application's financial key. @returns Persisted fixture. */
  resetDemo(): Promise<PrototypeState> {
    return this.enqueue(reset);
    /** Persist fixture. @param this Repository instance. @returns Fresh snapshot. */
    async function reset(
      this: LocalPrototypeRepository,
    ): Promise<PrototypeState> {
      return this.persist(createDemoFixture());
    }
  }
  /** Save a single expense with optimistic revision and idempotency checks. @param input Expense command. @returns Latest persisted snapshot. */
  recordExpense(input: ExpenseInput): Promise<PrototypeState> {
    const checked = expenseInputSchema.safeParse(input);
    if (!checked.success)
      return Promise.reject(
        new PrototypeError('validation', 'Khoản chi không hợp lệ'),
      );
    const submitted = checked.data;
    return this.enqueue(save);
    /** Apply expense. @param this Repository instance. @returns New or duplicate snapshot. */
    async function save(
      this: LocalPrototypeRepository,
    ): Promise<PrototypeState> {
      const { state: current, migrated } = this.read();
      const candidate = applyExpense(current, submitted);
      return !migrated && candidate.revision === current.revision
        ? current
        : this.persist(candidate);
    }
  }
  /** Add budget without affecting ledger income or source balances. @param input Allocation command. @returns Latest persisted snapshot. */
  allocateBudget(input: AllocationInput): Promise<PrototypeState> {
    const checked = allocationInputSchema.safeParse(input);
    if (!checked.success)
      return Promise.reject(
        new PrototypeError('validation', 'Phân bổ không hợp lệ'),
      );
    const submitted = checked.data;
    return this.enqueue(save);
    /** Apply allocation. @param this Repository instance. @returns New or duplicate snapshot. */
    async function save(
      this: LocalPrototypeRepository,
    ): Promise<PrototypeState> {
      const { state: current, migrated } = this.read();
      const candidate = applyAllocation(current, submitted);
      return !migrated && candidate.revision === current.revision
        ? current
        : this.persist(candidate);
    }
  }
  /** Validate stored data before deriving a clock-only migration without writing it. @returns Current state and whether migration needs persistence; throws on invalid data. */
  private read(): { state: PrototypeState; migrated: boolean } {
    let raw: string | null;
    try {
      raw = this.storage.getItem(STATE_KEY);
    } catch {
      throw new PrototypeError(
        'storage-unavailable',
        'Không đọc được bộ nhớ trình duyệt',
      );
    }
    if (raw === null)
      return { state: this.persist(createDemoFixture()), migrated: false };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new PrototypeError(
        'invalid-state',
        'Không đọc được dữ liệu đã lưu. Vui lòng thử lại hoặc khôi phục dữ liệu',
      );
    }
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      parsed.version !== 1
    )
      throw new PrototypeError(
        'unsupported-version',
        'Phiên bản dữ liệu chưa được hỗ trợ',
      );
    const result = prototypeStateSchema.safeParse(parsed);
    if (result.success) return { state: result.data, migrated: false };
    const legacy = legacyPrototypeStateSchema.safeParse(parsed);
    if (!legacy.success)
      throw new PrototypeError(
        'invalid-state',
        'Không đọc được dữ liệu đã lưu. Vui lòng thử lại hoặc khôi phục dữ liệu',
      );
    return {
      state: { ...legacy.data, demoNow: PROTOTYPE_DEMO_NOW },
      migrated: true,
    };
  }
  /** Validate and write before returning a snapshot. @param state Candidate state. @returns Persisted snapshot. */
  private persist(state: PrototypeState): PrototypeState {
    const result = prototypeStateSchema.safeParse(state);
    if (!result.success)
      throw new PrototypeError('invalid-state', 'Dữ liệu không hợp lệ');
    const valid = result.data;
    try {
      this.storage.setItem(STATE_KEY, JSON.stringify(valid));
    } catch {
      throw new PrototypeError(
        'storage-unavailable',
        'Chưa thể lưu. Dữ liệu cũ được giữ nguyên',
      );
    }
    return valid;
  }
  /** Serialize mutations and recover the queue after failures. @param action Mutation body. @returns Mutation result. */
  private enqueue(
    action: (this: LocalPrototypeRepository) => Promise<PrototypeState>,
  ): Promise<PrototypeState> {
    const next = this.queue.then(action.bind(this), action.bind(this));
    this.queue = next.then(ignore, ignore);
    return next;
    /** Ignore settled queue result. @returns Nothing. */
    function ignore(): void {}
  }
}
