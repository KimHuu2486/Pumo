/** Purpose: Guard read-only Lab history, financial diffs and one record per submitted request. */
// @vitest-environment happy-dom
import { beforeEach, it, expect } from 'vitest';
import {
  withActivity,
  activitySnapshot,
  requestSnapshot,
  linkRequest,
  recordRequest,
  clearActivity,
} from './activity';
import { createTracingSandboxGateway } from './tracing-workspace-gateway';
import { hasCredentials, retain } from './request-archive';
import { matchingIds } from './HistoryFilters';
import { core } from './api-catalog';
import type { Change } from './ledger-diff';
import type { FinanceCommand } from '../app/domain/phase2-finance';

beforeEach(
  /** Start from a deterministic isolated ledger. @returns Nothing. */ () => {
    localStorage.clear();
    sessionStorage.clear();
    clearActivity();
  },
);

it('captures field values once and resets history with the workspace', /** Compare observed wallet creation and an unrelated subsequent write. @returns Completion. */ async () => {
  const gateway = withActivity(createTracingSandboxGateway('lab-inspector:'));
  const first = await gateway.load();
  const command: FinanceCommand = {
    type: 'createSource',
    id: crypto.randomUUID(),
    name: 'Ví mẫu',
    openingBalance: 60000,
  };
  const next = await gateway.dispatchFinance(command, first);
  const [item] = activitySnapshot();
  expect(item?.changes).toContainEqual(
    expect.objectContaining({
      field: 'assets',
      before: 3955000,
      after: 4015000,
    }),
  );
  expect(item?.changes).toContainEqual(
    expect.objectContaining({
      row: 'Ví mẫu',
      field: 'balanceVnd',
      after: 60000,
    }),
  );
  expect(item?.source).toBe('Ứng dụng');
  const changes: Change[] = [];
  const another = { ...command, id: crypto.randomUUID(), name: 'Ví thứ hai' };
  linkRequest(another, changes);
  const last = await gateway.dispatchFinance(another, next);
  expect(activitySnapshot()).toHaveLength(1);
  const endpoint = core.find(
    /** Identify the same route as the linked command. @returns Match. */ ({
      title,
    }) => title === 'Tạo ví nguồn',
  )!;
  const captured = recordRequest(
    endpoint,
    {
      stages: ['access', 'session', 'json', 'operation', 'dispatch', 'receipt'],
      result: { status: 201 },
    },
    changes,
  );
  expect(activitySnapshot()).toHaveLength(2);
  expect(captured).toBe(activitySnapshot()[0]);
  expect(activitySnapshot()[0]?.changes).toContainEqual(
    expect.objectContaining({
      field: 'assets',
      before: 4015000,
      after: 4075000,
    }),
  );
  expect(activitySnapshot()[1]).toBe(item);
  await gateway.resetSandbox!('all', last.token);
  expect(activitySnapshot()).toHaveLength(0);
});

it('limits history and never keeps response bodies or account credentials', /** Ensure replay data is a projection. @returns Nothing. */ () => {
  const e = core[0]!;
  for (let i = 0; i < 102; i++)
    recordRequest(
      e,
      {
        stages: ['access', 'session'],
        result: { status: 200, body: { token: 'sensitive-example' } },
      },
      [],
    );
  expect(activitySnapshot()).toHaveLength(100);
  expect(JSON.stringify(activitySnapshot())).not.toContain('sensitive-example');
  recordRequest(
    e,
    {
      stages: ['access', 'session', 'json'],
      result: { status: 400, body: { message: 'JSON lỗi' } },
    },
    [],
  );
  expect(activitySnapshot()[0]?.error).toBe('JSON lỗi');
  expect(activitySnapshot()[0]?.steps).toHaveLength(3);
});

it('keeps isolated Try it snapshots until reset', /** Verify bounded, detached request history. @returns Nothing. */ () => {
  const endpoint = core[0]!;
  const request = { id: 'sample', json: '{' };
  const result = { status: 400, body: { message: 'JSON lỗi' } };
  for (let i = 0; i < 101; i++)
    recordRequest(endpoint, { stages: ['access', 'json'], result }, [], {
      owner: 'demo',
      request,
    });
  request.json = '{}';
  result.body.message = 'changed';
  expect(requestSnapshot()).toHaveLength(100);
  expect(requestSnapshot()[0]?.request.json).toBe('{');
  expect(requestSnapshot()[0]?.trace.result?.body).toEqual({
    message: 'JSON lỗi',
  });
  expect(requestSnapshot()[0]?.trace.activity.id).toBe(
    activitySnapshot()[0]?.id,
  );
  expect(activitySnapshot()[0]).not.toHaveProperty('request');
  const oldest = { ...requestSnapshot()[99]!, created: 1, pinned: true };
  const retained = retain([...requestSnapshot(), oldest]);
  expect(retained).toHaveLength(100);
  expect(retained[0]).toBe(oldest);
  expect(retained[1]).toBe(requestSnapshot()[0]);
  clearActivity();
  expect(requestSnapshot()).toHaveLength(0);
});
it('keeps credentials out of persistent snapshots', /** Cover raw invalid JSON, escapes and nested response data. @returns Nothing. */ () => {
  expect(hasCredentials({ json: '{"accessToken":"demo"' })).toBe(true);
  expect(hasCredentials({ json: '{"api\\u004bey":"demo"}' })).toBe(true);
  expect(hasCredentials({ body: [{ refresh_token: 'demo' }] })).toBe(true);
  expect(hasCredentials({ id: 'Bearer demo' })).toBe(true);
  expect(
    hasCredentials({
      json: '{"requestId":"sample","amount":45000}',
      body: { id: 'test' },
    }),
  ).toBe(false);
});
it('combines Vietnamese request search with exact method and response status', /** Keep app events visible only when HTTP filters permit them. @returns Nothing. */ () => {
  const endpoint = core[0]!;
  for (const status of [200, 400]) {
    recordRequest(endpoint, { stages: ['access'], result: { status } }, [], {
      owner: 'demo',
      request: { id: 'sample', json: '{"note":"Ăn trưa"}' },
    });
  }
  const failed = activitySnapshot()[0]!;
  const items = [
    ...activitySnapshot(),
    {
      ...failed,
      id: 'local',
      source: 'Ứng dụng' as const,
      route: 'createTransaction',
      status: undefined,
    },
  ];
  const filter = { method: 'POST', status: '400', query: 'an trua' };
  expect([...matchingIds(items, requestSnapshot(), filter)]).toEqual([
    failed.id,
  ]);
  expect(
    matchingIds(items, requestSnapshot(), { ...filter, method: 'GET' }).size,
  ).toBe(0);
  expect(
    matchingIds(items, requestSnapshot(), { ...filter, status: '40' }).size,
  ).toBe(0);
  expect(
    matchingIds(items, requestSnapshot(), { ...filter, query: endpoint.path })
      .size,
  ).toBe(1);
  expect(
    matchingIds(items, requestSnapshot(), { query: '', method: '', status: '' })
      .size,
  ).toBe(3);
});
