/** Purpose: Exercise Try it against the isolated Lab gateway, including retries and denied operations. */
// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FinanceCommand } from '../app/domain/phase2-finance';
import type { RecurringCommand } from '../app/domain/phase2-recurring';
import { core, agent } from './api-catalog';
import { clearLabEvents } from './lab-store';
import { createTracingSandboxGateway } from './tracing-workspace-gateway';
import {
  exampleRequest,
  runSandbox,
  type SandboxDrafts,
  type SandboxStage,
} from './sandbox-api';

beforeEach(
  /** Use the same fixture clock as the browser. @returns Nothing. */ () => {
    vi.stubEnv('VITE_LAB_MODE', 'true');
    vi.stubGlobal('fetch', vi.fn());
    localStorage.clear();
    sessionStorage.clear();
    clearLabEvents();
  },
);
afterEach(
  /** Guard against network access. @returns Nothing. */ () => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  },
);

/** Keep the workspace snapshot in sync like the provider. @returns Request helpers. */
async function setup() {
  const gateway = createTracingSandboxGateway('lab-try:');
  let snapshot = await gateway.load();
  const drafts: SandboxDrafts = new Map();
  const stages: SandboxStage[] = [];
  /** Apply ledger writes through the gateway. @param command Operation. @returns Committed ledger. */
  async function dispatchFinance(command: FinanceCommand) {
    snapshot = await gateway.dispatchFinance(command, snapshot);
    return snapshot.ledger!;
  }
  /** Apply notification commands. @param command Operation. @returns Completion. */
  async function dispatchRecurring(command: RecurringCommand) {
    snapshot = await gateway.dispatchRecurring(command, snapshot);
  }
  /** Locate a named operation. @param title Menu label. @returns Contract. */
  function endpoint(title: string) {
    return [...core, ...agent].find(
      /** Find endpoint. @param item Candidate. @returns Match. */ (item) =>
        item.title === title,
    )!;
  }
  /** Create editor data. @param title Menu label. @returns Default request. */
  function sample(title: string) {
    return exampleRequest(endpoint(title), snapshot.ledger!, drafts);
  }
  /** Submit through the same entry point as the editor. @param title Menu label. @param request Overrides. @returns Sandbox response. */
  function send(title: string, request = sample(title)) {
    stages.length = 0;
    return runSandbox(
      endpoint(title),
      request,
      { ...snapshot, dispatchFinance, dispatchRecurring },
      drafts,
      /** Collect the actual boundary before the action. @param stage Current checkpoint. @returns Completion. */ (
        stage,
      ) => {
        stages.push(stage);
        return Promise.resolve();
      },
    );
  }
  return { send, sample, stages };
}

it(
  'writes once, pages real results, edits and removes the same entry',
  /** Verify actual CRUD and replay. @returns Completion. */ async () => {
    const { send, sample } = await setup();
    const create = 'Ghi giao dịch';
    const request = sample(create);
    const first = await send(create, request);
    expect(first).toMatchObject({
      status: 200,
      assets: [3955000, 3910000],
      body: { amountVnd: 45000 },
    });
    expect(await send(create, request)).toMatchObject({
      replay: true,
      body: first.body,
      assets: [3910000, 3910000],
    });
    expect(
      (
        await send(create, {
          ...request,
          json: request.json.replace('45000', '47000'),
        })
      ).status,
    ).toBe(422);
    const edit = sample('Sửa giao dịch');
    expect(first.body).toMatchObject({ id: edit.id });
    expect(
      await send('Sửa giao dịch', {
        ...edit,
        json: edit.json.replace('45000', '51000'),
      }),
    ).toMatchObject({ body: { id: edit.id, amountVnd: 51000 } });
    expect((await send('Liệt kê giao dịch')).body).toContainEqual(
      expect.objectContaining({ id: edit.id, amountVnd: 51000 }),
    );
    expect(await send('Xóa giao dịch', edit)).toMatchObject({
      status: 204,
      assets: [3904000, 3955000],
    });
    expect((await send('Xóa giao dịch', edit)).status).toBe(404);
  },
);

it(
  'rejects invalid input, service operations and non-Lab builds',
  /** Verify deny paths and identity projection. @returns Completion. */ async () => {
    const { send, sample } = await setup();
    const request = sample('Ghi giao dịch');
    for (const [json, status] of [
      ['{', 400],
      [request.json.replace('45000', '12.5'), 422],
      [request.json.replace('45000', '-15'), 422],
      [
        JSON.stringify({
          ...(JSON.parse(request.json) as Record<string, unknown>),
          ownerId: 'invalid',
        }),
        422,
      ],
    ] as const) {
      expect((await send('Ghi giao dịch', { id: '', json })).status).toBe(
        status,
      );
    }
    expect(
      (await send('Liệt kê giao dịch', { id: '', json: '{"limit":201}' }))
        .status,
    ).toBe(422);
    const profile = await send('Hồ sơ hiện tại');
    expect(profile.status).toBe(200);
    expect(profile.body).not.toHaveProperty('password');
    expect(profile.body).not.toHaveProperty('token');
    expect((await send(agent[0]!.title)).status).toBe(403);
    expect((await send('Trạng thái kết nối')).status).toBe(403);
    vi.stubEnv('VITE_LAB_MODE', 'false');
    expect((await send('Ghi giao dịch', request)).status).toBe(403);
    expect(localStorage.getItem('pumo.prototype.state.v2')).toBeNull();
  },
);

it(
  'uses live periods, schedules, notifications and both types of wallet',
  /** Verify projections and asset invariants. @returns Completion. */ async () => {
    const { send } = await setup();
    expect((await send('Kỳ ngân sách')).body).toContainEqual(
      expect.objectContaining({
        startOn: '2026-11-01',
        endOnExclusive: '2026-12-01',
      }),
    );
    expect((await send('Lịch định kỳ')).body).toBeInstanceOf(Array);
    expect((await send('Đánh dấu đã đọc')).status).toBe(204);
    expect(await send('Phân bổ ngân sách')).toMatchObject({
      status: 200,
      body: { availableVnd: 1700000 },
      assets: [3955000, 3955000],
    });
    expect(await send('Chuyển nội bộ')).toMatchObject({
      status: 200,
      assets: [3955000, 3955000],
      body: { transferId: expect.any(String) },
    });
  },
);

it(
  'keeps Pumi drafts separate from a confirmed write',
  /** Verify draft and confirmation retries. @returns Completion. */ async () => {
    const { send, sample } = await setup();
    const create = 'Tạo nháp từ văn bản';
    const confirm = 'Xác nhận bản nháp';
    const request = sample(create);
    const draft = await send(create, request);
    expect(draft).toMatchObject({
      status: 200,
      body: { amountVnd: 50000, transactionId: null },
    });
    expect(await send(create, request)).toMatchObject({
      replay: true,
      body: draft.body,
    });
    const posted = await send(confirm);
    expect(posted).toMatchObject({
      assets: [3955000, 3905000],
      body: { transactionId: expect.any(String) },
    });
    expect(await send(confirm)).toMatchObject({
      replay: true,
      body: posted.body,
    });
  },
);

it(
  'creates and manages local wallets',
  /** Check live wallet balances and status transitions. @returns Completion. */ async () => {
    const { send, sample } = await setup();
    const create = await send('Tạo ví nguồn');
    expect(create).toMatchObject({ status: 201, body: { balanceVnd: 500000 } });
    const edit = sample('Sửa ví nguồn');
    expect(create.body).toMatchObject({ id: edit.id });
    expect(
      await send('Sửa ví nguồn', {
        ...edit,
        json: JSON.stringify({ name: 'Ví phụ' }),
      }),
    ).toMatchObject({ status: 200, body: { name: 'Ví phụ' } });
    expect((await send('Danh sách ví nguồn')).body).toContainEqual(
      expect.objectContaining({ id: edit.id, name: 'Ví phụ' }),
    );
    expect(await send('Lưu trữ ví nguồn')).toMatchObject({
      status: 200,
      body: { archivedAt: expect.any(String) },
    });
    expect(await send('Khôi phục ví nguồn')).toMatchObject({
      status: 200,
      body: { id: edit.id, archivedAt: null },
    });
    const purpose = await send('Tạo ví mục đích');
    expect(purpose.status).toBe(201);
    const status = sample('Bật hoặc tắt mục đích');
    expect(purpose.body).toMatchObject({ id: status.id });
    expect(await send('Bật hoặc tắt mục đích', status)).toMatchObject({
      status: 200,
      body: { isActive: false },
    });
    expect((await send('Danh sách ví mục đích')).body).toContainEqual(
      expect.objectContaining({ id: status.id, isActive: false }),
    );
  },
);

it(
  'applies goal savings once per request',
  /** Ensure a retry never doubles savings. @returns Completion. */ async () => {
    const { send, sample } = await setup();
    const goal = await send('Tạo mục tiêu');
    expect(goal).toMatchObject({ status: 201, body: { targetVnd: 1000000 } });
    const save = 'Nạp hoặc rút mục tiêu';
    const req = sample(save);
    expect(goal.body).toMatchObject({ id: req.id });
    expect(await send(save, req)).toMatchObject({
      status: 200,
      body: { savedVnd: 50000 },
    });
    expect(await send(save, req)).toMatchObject({
      status: 200,
      replay: true,
      body: { savedVnd: 50000 },
    });
    expect(
      (await send(save, { ...req, json: req.json.replace('50000', '70000') }))
        .status,
    ).toBe(422);
    expect((await send('Danh sách mục tiêu')).body).toContainEqual(
      expect.objectContaining({ id: req.id, savedVnd: 50000 }),
    );
    expect(await send('Đóng mục tiêu')).toMatchObject({
      status: 200,
      body: { status: 'cancelled' },
    });
    expect((await send('Xóa mục tiêu')).status).toBe(204);
  },
);

it(
  'reads live reports, allocations and occurrences',
  /** Inspect sandbox projections and query validation. @returns Completion. */ async () => {
    const { send } = await setup();
    expect((await send('Báo cáo thu chi')).body).toBeInstanceOf(Array);
    expect((await send('Báo cáo thu chi', { id: '', json: '{}' })).status).toBe(
      422,
    );
    expect((await send('Các lần đến hạn')).body).toBeInstanceOf(Array);
    expect((await send('Phân bổ ngân sách')).status).toBe(200);
    expect((await send('Chi tiết ngân sách kỳ')).body).toMatchObject({
      availableVnd: 1700000,
    });
    expect((await send('Lịch sử phân bổ')).body).toContainEqual(
      expect.objectContaining({ amountVnd: 200000 }),
    );
  },
);

it(
  'prevents confirmation after cancellation',
  /** Read the draft and check its final state. @returns Completion. */ async () => {
    const { send } = await setup();
    expect((await send('Tạo nháp từ văn bản')).status).toBe(200);
    expect((await send('Hủy bản nháp')).status).toBe(204);
    expect((await send('Xem bản nháp')).body).toMatchObject({
      cancelled: true,
      transactionId: null,
    });
    expect((await send('Xác nhận bản nháp')).status).toBe(422);
  },
);

it(
  'stops the live map at the rejected stage and distinguishes replay',
  /** Verify trace paths without inferring stages from HTTP status. @returns Completion. */ async () => {
    const { send, sample, stages } = await setup();
    const title = 'Ghi giao dịch';
    const input = sample(title);
    expect((await send(title, { ...input, json: '{' })).status).toBe(400);
    expect(stages).toEqual(['access', 'session', 'json']);
    expect(
      (await send(title, { ...input, json: input.json.replace('45000', '0') }))
        .status,
    ).toBe(422);
    expect(stages.at(-1)).toBe('operation');
    expect((await send(title, input)).status).toBe(200);
    expect(stages).toEqual([
      'access',
      'session',
      'json',
      'operation',
      'dispatch',
      'receipt',
    ]);
    expect((await send(title, input)).replay).toBe(true);
    expect(stages.at(-1)).toBe('receipt');
    expect(
      (
        await send(title, {
          ...input,
          json: input.json.replace('45000', '48000'),
        })
      ).status,
    ).toBe(422);
    expect(stages.at(-1)).toBe('dispatch');
    expect((await send('Xóa giao dịch', { id: '', json: '' })).status).toBe(
      400,
    );
    expect(stages.at(-1)).toBe('path');
    expect((await send('Tạo nháp từ văn bản')).status).toBe(200);
    expect(stages.slice(-2)).toEqual(['recognize', 'draft']);
    expect(stages).not.toContain('dispatch');
    expect((await send('Hồ sơ hiện tại')).status).toBe(200);
    expect(stages).toEqual(['access', 'session', 'operation']);
    expect((await send(agent[0]!.title)).status).toBe(403);
    expect(stages).toEqual(['access']);
  },
);
