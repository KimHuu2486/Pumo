/** Purpose: Persist validated phase 2 envelopes atomically while preserving raw phase 1 data and local owner guards. */
import {
  phase2StateSchema,
  prototypeStateSchema,
  createLedger,
  createEmptyLedger,
  type Phase2State,
  type PrototypeState,
  type LocalAccount,
} from '../models/index';
import { STATE_KEY, type PrototypeStorage } from './local-prototype-repository';
import { businessTimestamp } from './api-client';
import { catchUpLinkedSources } from './simulated-integrations';
import { createTestScenario, type TestScenario } from './phase2-test-fixtures';
import { createPhase2Fixture } from './phase2-fixture';
import {
  applyAccount,
  resolveAccountSession,
  appendBusinessActivity,
  type AccountCommand,
  type AccountResult,
} from '../domain/phase2-accounts';
import { applyFinance, type FinanceCommand } from '../domain/phase2-finance';
import {
  applyRecurring,
  reconcileOccurrenceLinks,
  refreshPlanningNotifications,
  type RecurringCommand,
} from '../domain/phase2-recurring';
export const PHASE2_STATE_KEY = 'pumo.prototype.state.v2';
export const PHASE2_SESSION_KEY = 'pumo.prototype.session.v2';
export interface Phase2Load {
  state: Phase2State | null;
  legacy: PrototypeState | null;
  legacyRaw: string | null;
  migrationRequired: boolean;
}
/** Hash upgrade bytes without persisting or logging the financial payload. @param raw Original bytes. @returns SHA-256 checksum. */
async function checksum(raw: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(hash)).map(hexByte).join('');
  /** Format one byte. @param value Byte value. @returns Two hexadecimal digits. */
  function hexByte(value: number): string {
    return value.toString(16).padStart(2, '0');
  }
}
export class LocalPhase2Repository {
  private queue: Promise<unknown> = Promise.resolve();
  /** Bind storage without writing. @param storage Browser or injected storage. @param clock Authentication clock. @returns Repository. */
  constructor(
    private readonly storage: PrototypeStorage,
    private readonly clock: () => number = Date.now,
  ) {}
  /** Read the authentication clock while keeping financial time fixed in the ledger. @returns ISO timestamp. */
  now(): string {
    return new Date(this.clock()).toISOString();
  }
  /** Load v2, or offer a one-time explicit v1 upgrade; only initialize when both keys are absent. @returns Valid state or intact legacy data. */
  load(): Promise<Phase2Load> {
    return this.enqueue(load);
    /** Serialize initialization with every other persistence operation. @param this Repository instance. @returns Existing state or one fresh envelope. */
    async function load(this: LocalPhase2Repository): Promise<Phase2Load> {
      const raw = this.storage.getItem(PHASE2_STATE_KEY);
      if (raw !== null)
        return {
          state: this.parse(raw),
          legacy: null,
          legacyRaw: null,
          migrationRequired: false,
        };
      const legacyRaw = this.storage.getItem(STATE_KEY);
      if (legacyRaw !== null)
        return {
          state: null,
          legacy: prototypeStateSchema.parse(JSON.parse(legacyRaw)),
          legacyRaw,
          migrationRequired: true,
        };
      const candidate = await createPhase2Fixture(this.now());
      const current = this.storage.getItem(PHASE2_STATE_KEY);
      if (current !== null)
        return {
          state: this.parse(current),
          legacy: null,
          legacyRaw: null,
          migrationRequired: false,
        };
      const newlyStoredLegacy = this.storage.getItem(STATE_KEY);
      if (newlyStoredLegacy !== null)
        return {
          state: null,
          legacy: prototypeStateSchema.parse(JSON.parse(newlyStoredLegacy)),
          legacyRaw: newlyStoredLegacy,
          migrationRequired: true,
        };
      const state = this.persist(candidate);
      return { state, legacy: null, legacyRaw: null, migrationRequired: false };
    }
  }
  /** Copy exactly the user-approved v1 snapshot into v2, leaving v1 bytes untouched. @param expectedRaw Preview bytes. @returns Confirmed v2 state. */
  upgrade(expectedRaw: string): Promise<Phase2State> {
    return this.enqueue(convert);
    /** Validate and commit the explicit upgrade. @param this Repository instance. @returns New envelope. */
    async function convert(this: LocalPhase2Repository): Promise<Phase2State> {
      if (this.storage.getItem(STATE_KEY) !== expectedRaw)
        throw new Error(
          'Dữ liệu đã thay đổi. Vui lòng tải lại trước khi nâng cấp.',
        );
      const digest = await checksum(expectedRaw);
      const current = this.storage.getItem(PHASE2_STATE_KEY);
      if (current !== null) {
        const existing = this.parse(current);
        if (existing.importedV1?.checksum === digest) return existing;
        throw new Error('Đã có dữ liệu mới. Vui lòng tải lại.');
      }
      const legacy = prototypeStateSchema.parse(JSON.parse(expectedRaw));
      const state = await createPhase2Fixture(this.now());
      state.ledgers[legacy.profile.id] = createLedger(legacy);
      state.importedV1 = { checksum: digest };
      if (this.storage.getItem(STATE_KEY) !== expectedRaw)
        throw new Error(
          'Dữ liệu đã thay đổi. Vui lòng tải lại trước khi nâng cấp.',
        );
      const latest = this.storage.getItem(PHASE2_STATE_KEY);
      if (latest !== null) {
        const existing = this.parse(latest);
        if (existing.importedV1?.checksum === digest) return existing;
        throw new Error('Đã có dữ liệu mới. Vui lòng tải lại.');
      }
      return this.persist(state);
    }
  }
  /** Apply identity changes and logs together, including failed authentication attempt counters. @param command Typed account command. @param token Current tab session reference. @returns Result and persisted envelope. */
  account(
    command: AccountCommand,
    token?: string,
  ): Promise<{ state: Phase2State; result: AccountResult }> {
    return this.enqueue(save);
    /** Commit identity facts without exposing financial data to Mod. @param this Repository instance. @returns Account result and current state. */
    async function save(
      this: LocalPhase2Repository,
    ): Promise<{ state: Phase2State; result: AccountResult }> {
      const expectedRaw = this.storage.getItem(PHASE2_STATE_KEY);
      const state = this.read();
      const result = await applyAccount(state.identities, command, {
        now: this.now(),
        sessionToken: token,
      });
      if (this.storage.getItem(PHASE2_STATE_KEY) !== expectedRaw)
        throw new Error(
          'Dữ liệu đã thay đổi ở tab khác. Vui lòng tải lại trước khi thử lại.',
        );
      const next = structuredClone(state);
      next.identities = result.identities;
      for (const account of next.identities.accounts)
        if (account.role === 'user') {
          if (!next.ledgers[account.id])
            next.ledgers[account.id] = createEmptyLedger(
              {
                id: account.id,
                name: account.name,
                email: account.email,
              },
              businessTimestamp(this.clock()),
            );
          const ledger = next.ledgers[account.id];
          if (ledger)
            ledger.profile = {
              id: account.id,
              name: account.name,
              email: account.email,
            };
        }
      if (result.session && result.account?.role === 'user') {
        const current = next.ledgers[result.account.id];
        if (current)
          next.ledgers[result.account.id] = applyRecurring(
            catchUpLinkedSources(
              applyFinance(applyFinance(current, { type: 'expireWallets' }), {
                type: 'processDuePeriods',
              }),
            ),
            { type: 'processDueOccurrences' },
          );
      }
      if (JSON.stringify(next) === JSON.stringify(state))
        return { state, result };
      next.revision += 1;
      return { state: this.persist(next), result };
    }
  }
  /** Execute a financial command only on the authenticated owner's ledger. @param command Finance operation. @param token Tab session. @param expectedRevision Envelope revision visible to the caller. @returns Confirmed envelope. */
  finance(
    command: FinanceCommand,
    token: string,
    expectedRevision?: number,
  ): Promise<Phase2State> {
    return this.mutate(token, expectedRevision, change, 'transaction');
    /** Apply financial rules and reconcile links before one commit. @param ledger Owner's current ledger. @returns Complete candidate ledger. */
    function change(ledger: import('../models/index').LedgerState) {
      const changed = reconcileOccurrenceLinks(applyFinance(ledger, command));
      if (command.type === 'receiveSyncBatch')
        for (const item of changed.notifications)
          if (
            item.type === 'sync-error' &&
            item.referenceId === command.sourceId
          )
            item.conditionActive = false;
      return refreshPlanningNotifications(
        command.type === 'restoreWallet'
          ? catchUpLinkedSources(changed, command.walletId)
          : changed,
      );
    }
  }
  /** Apply schedule, Pumi usage and notification changes to the same owner snapshot. @param command Planning operation. @param token Tab session. @param expectedRevision Caller revision. @returns Confirmed envelope. */
  recurring(
    command: RecurringCommand,
    token: string,
    expectedRevision?: number,
  ): Promise<Phase2State> {
    return this.mutate(
      token,
      expectedRevision,
      change,
      command.type === 'recordPumiUsage' ? 'pumi' : 'schedule',
    );
    /** Apply the requested occurrence or notification rule. @param ledger Owner ledger. @returns Candidate. */
    function change(ledger: import('../models/index').LedgerState) {
      return applyRecurring(ledger, command);
    }
  }
  /** Reset the requested local test scope only after UI confirmation. @param scope Current ledger or complete test setup. @param scenario Explicit opt-in fixture. @param token Current session. @returns Reset envelope. */
  reset(
    scope: 'ledger' | 'all',
    token?: string,
    scenario: TestScenario = 'default',
  ): Promise<Phase2State> {
    return this.enqueue(reset);
    /** Persist the requested reset while retaining v1 and unrelated keys. @param this Repository instance. @returns Reset state. */
    async function reset(this: LocalPhase2Repository): Promise<Phase2State> {
      if (scope === 'all') {
        const expectedRaw = this.storage.getItem(PHASE2_STATE_KEY);
        let revision = 0;
        try {
          revision = this.read().revision;
        } catch {
          /* Explicit recovery is allowed even when v2 is unreadable. */
        }
        const replacement = await createPhase2Fixture(this.now());
        if (this.storage.getItem(PHASE2_STATE_KEY) !== expectedRaw)
          throw new Error(
            'Dữ liệu đã thay đổi. Vui lòng tải lại trước khi đặt lại.',
          );
        replacement.revision = revision + 1;
        return this.persist(replacement);
      }
      const current = this.read();
      const account = this.owner(current, token);
      const next = structuredClone(current);
      next.ledgers[account.id] =
        account.id === 'demo-kim-huu' || scenario !== 'default'
          ? createTestScenario(scenario, {
              id: account.id,
              name: account.name,
              email: account.email,
            })
          : createEmptyLedger(
              {
                id: account.id,
                name: account.name,
                email: account.email,
              },
              businessTimestamp(this.clock()),
            );
      next.revision += 1;
      return this.persist(next);
    }
  }
  /** Serialize and validate one owner mutation before publication. @param token Session reference. @param expectedRevision Optional optimistic envelope revision. @param action Pure owner mutation. @param category Safe business log category. @returns Persisted envelope. */
  private mutate(
    token: string,
    expectedRevision: number | undefined,
    action: (
      ledger: import('../models/index').LedgerState,
    ) => import('../models/index').LedgerState,
    category: 'transaction' | 'schedule' | 'pumi',
  ): Promise<Phase2State> {
    return this.enqueue(save);
    /** Compute a complete candidate then write once. @param this Repository instance. @returns Confirmed envelope. */
    async function save(this: LocalPhase2Repository): Promise<Phase2State> {
      const state = this.read();
      const account = this.owner(state, token);
      const ledger = state.ledgers[account.id];
      if (!ledger) throw new Error('Không tìm thấy sổ của tài khoản.');
      const changed = action(ledger);
      if (JSON.stringify(changed) === JSON.stringify(ledger)) return state;
      if (expectedRevision !== undefined && state.revision !== expectedRevision)
        throw new Error('Dữ liệu đã thay đổi. Vui lòng tải lại trước khi lưu.');
      const next = structuredClone(state);
      next.ledgers[account.id] = changed;
      next.identities = appendBusinessActivity(
        next.identities,
        account.id,
        category,
        this.now(),
      );
      next.revision += 1;
      return this.persist(next);
    }
  }
  /** Require a current active User session for finance operations. @param state Current envelope. @param token Session token. @returns Authorized local account. */
  private owner(state: Phase2State, token?: string): LocalAccount {
    const account = resolveAccountSession(state.identities, token, this.now());
    if (!account || account.role !== 'user')
      throw new Error(
        'Phiên không hợp lệ hoặc không có quyền. Vui lòng đăng nhập lại.',
      );
    return account;
  }
  /** Read without seeding over malformed data. @returns Valid envelope. */
  private read(): Phase2State {
    const raw = this.storage.getItem(PHASE2_STATE_KEY);
    if (raw === null) throw new Error('Chưa khởi tạo dữ liệu.');
    return this.parse(raw);
  }
  /** Validate raw bytes. @param raw Stored envelope. @returns Validated state. */
  private parse(raw: string): Phase2State {
    try {
      return phase2StateSchema.parse(JSON.parse(raw));
    } catch {
      throw new Error(
        'Không đọc được dữ liệu đã lưu. Vui lòng thử lại hoặc khôi phục có xác nhận.',
      );
    }
  }
  /** Persist only a complete valid envelope. @param candidate Candidate state. @returns Confirmed state. */
  private persist(candidate: Phase2State): Phase2State {
    const valid = phase2StateSchema.parse(candidate);
    try {
      this.storage.setItem(PHASE2_STATE_KEY, JSON.stringify(valid));
    } catch {
      throw new Error('Chưa thể lưu. Dữ liệu cũ được giữ nguyên.');
    }
    return valid;
  }
  /** Serialize commands and recover the queue after a rejection. @param action Work bound to this repository. @returns Work result. */
  private enqueue<T>(
    action: (this: LocalPhase2Repository) => Promise<T>,
  ): Promise<T> {
    const next = this.queue.then(action.bind(this), action.bind(this));
    this.queue = next.then(ignore, ignore);
    return next;
    /** Release a settled mutation without swallowing its returned error. @returns Nothing. */
    function ignore(): void {}
  }
}
