/** Purpose: Guard read-only Lab history, financial diffs and one record per submitted request. */
// @vitest-environment happy-dom
import { beforeEach, afterEach, it, expect } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  withActivity,
  activitySnapshot,
  requestSnapshot,
  linkRequest,
  recordRequest,
  togglePin,
  useArchiveStatus,
  clearActivity,
} from './activity';
import { createTracingSandboxGateway } from './tracing-workspace-gateway';
import { archive, hasCredentials, retain } from './request-archive';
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

it(
  'captures field values once and resets history with the workspace',
  /** Compare observed wallet creation and an unrelated subsequent write. @returns Completion. */ async () => {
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
        stages: [
          'access',
          'session',
          'json',
          'operation',
          'dispatch',
          'receipt',
        ],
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
  },
);

it(
  'limits history and never keeps response bodies or account credentials',
  /** Ensure replay data is a projection. @returns Nothing. */ () => {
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
    expect(JSON.stringify(activitySnapshot())).not.toContain(
      'sensitive-example',
    );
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
  },
);

it(
  'keeps isolated Try it snapshots until reset',
  /** Verify bounded, detached request history. @returns Nothing. */ () => {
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
  },
);
it(
  'keeps credentials out of persistent snapshots',
  /** Cover raw invalid JSON, escapes and nested response data. @returns Nothing. */ () => {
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
  },
);
it(
  'combines Vietnamese request search with exact method and response status',
  /** Keep app events visible only when HTTP filters permit them. @returns Nothing. */ () => {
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
      matchingIds(items, requestSnapshot(), {
        query: '',
        method: '',
        status: '',
      }).size,
    ).toBe(3);
  },
);

const originalIndexedDb = globalThis.indexedDB;

/** Install a minimal in-memory IndexedDB stub for archive lifecycle tests.
 * @returns Backing map and failure toggle helper.
 */
function installMemoryIndexedDb(): {
  buckets: Map<string, unknown>;
  setFailNext: (fail: boolean) => void;
} {
  const buckets = new Map<string, unknown>();
  let failNext = false;

  const mockIndexedDb = {
    open: /** Return an asynchronous open request backed by memory. @returns Mock IDBOpenDBRequest. */ () => {
      const req: Record<string, unknown> = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(
        /** Complete open request on the next microtask. @returns Nothing. */ () => {
          if (failNext) {
            failNext = false;
            const onerror = req.onerror as (() => void) | null;
            onerror?.();
            return;
          }
          const db = {
            createObjectStore:
              /** No-op store creator. @returns Nothing. */ () => undefined,
            close: /** No-op database close. @returns Nothing. */ () =>
              undefined,
            transaction:
              /** Create an in-memory transaction. @returns Mock transaction. */ () => {
                const tx: Record<string, unknown> = {
                  error: null,
                  oncomplete: null,
                  onabort: null,
                  objectStore:
                    /** Return store operations backed by the map. @returns Mock store. */ () => ({
                      get: /** Read a bucket entry asynchronously. @param key Bucket key. @returns Mock read request. */ (
                        key: string,
                      ) => {
                        const readReq: Record<string, unknown> = {
                          result: buckets.get(key),
                          onsuccess: null,
                        };
                        queueMicrotask(
                          /** Deliver read result and commit transaction. @returns Nothing. */ () => {
                            const onsuccess = readReq.onsuccess as
                              (() => void) | null;
                            onsuccess?.();
                            const oncomplete = tx.oncomplete as
                              (() => void) | null;
                            oncomplete?.();
                          },
                        );
                        return readReq;
                      },
                      put: /** Store a bucket value. @param value Bucket payload. @param key Bucket key. @returns Nothing. */ (
                        value: unknown,
                        key: string,
                      ) => {
                        buckets.set(key, value);
                      },
                      delete:
                        /** Remove one bucket. @param key Bucket key. @returns Nothing. */ (
                          key: string,
                        ) => {
                          buckets.delete(key);
                        },
                      clear:
                        /** Remove every bucket and commit. @returns Nothing. */ () => {
                          buckets.clear();
                          queueMicrotask(
                            /** Commit clear transaction. @returns Nothing. */ () => {
                              const oncomplete = tx.oncomplete as
                                (() => void) | null;
                              oncomplete?.();
                            },
                          );
                        },
                    }),
                };
                return tx;
              },
          };
          req.result = db;
          const onsuccess = req.onsuccess as (() => void) | null;
          onsuccess?.();
        },
      );
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    writable: true,
    configurable: true,
    value: mockIndexedDb,
  });

  return {
    buckets,
    setFailNext:
      /** Toggle whether the next IndexedDB open should fail. @param fail Next failure flag. @returns Nothing. */ (
        fail: boolean,
      ) => {
        failNext = fail;
      },
  };
}

afterEach(
  /** Restore global indexedDB after each test. @returns Nothing. */ () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      writable: true,
      configurable: true,
      value: originalIndexedDb,
    });
  },
);

it(
  'toggles pin deterministically across rapid repeated calls',
  /** Confirms togglePin reads current row state instead of stale entry. @returns Nothing. */ async () => {
    installMemoryIndexedDb();
    const gateway = withActivity(createTracingSandboxGateway('lab-pin:'));
    const state = await gateway.load();
    const endpoint = core.find(
      /** Pick a sandbox endpoint. @param item Endpoint contract. @returns Eligibility. */ (
        item,
      ) => item.sandbox,
    )!;
    recordRequest(
      endpoint,
      { stages: ['access'], result: { status: 200 } },
      [],
      {
        owner: state.ledger!.profile.id,
        request: { id: 'p1', json: '{}' },
      },
    );
    const captured = requestSnapshot()[0]!;
    togglePin(captured);
    expect(requestSnapshot()[0]?.pinned).toBe(true);
    togglePin(captured);
    expect(requestSnapshot()[0]?.pinned).toBe(false);
  },
);

it(
  'clears all profile buckets from IndexedDB on resetSandbox all',
  /** Verifies reset clears other profiles even when active profile changed. @returns Completion. */ async () => {
    const db = installMemoryIndexedDb();
    const gateway = withActivity(createTracingSandboxGateway('lab-reset:'));
    const state = await gateway.load();
    const endpoint = core.find(
      /** Pick a sandbox endpoint. @param item Endpoint contract. @returns Eligibility. */ (
        item,
      ) => item.sandbox,
    )!;
    await archive(
      'other-profile',
      /** Seed one request under a different profile. @returns Seeded archive array. */ () => [
        {
          owner: 'other-profile',
          endpoint,
          request: { id: 'x', json: '{}' },
          created: 1,
          pinned: false,
          trace: {
            stages: ['access'],
            result: { status: 200 },
            activity: {
              id: 'other-1',
              time: '10:00:00',
              created: 1,
              source: 'Try it',
              title: endpoint.title,
              route: `${endpoint.method} ${endpoint.path}`,
              steps: [],
              changes: [],
              status: 200,
            },
          },
        },
      ],
    );
    expect(db.buckets.has('other-profile')).toBe(true);
    await gateway.resetSandbox!('all', state.token);
    expect(db.buckets.size).toBe(0);
  },
);

it(
  'recovers archive status after a transient IndexedDB failure',
  /** Confirms a later successful write clears the failed indicator. @returns Completion. */ async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    const db = installMemoryIndexedDb();
    const gateway = withActivity(createTracingSandboxGateway('lab-recover:'));
    const state = await gateway.load();
    const endpoint = core.find(
      /** Pick a sandbox endpoint. @param item Endpoint contract. @returns Eligibility. */ (
        item,
      ) => item.sandbox,
    )!;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    /** Render current archive status text for assertion. @returns Status span. */
    function StatusProbe() {
      return createElement('span', null, useArchiveStatus());
    }

    act(
      /** Mount status observer. @returns Nothing. */ () => {
        root.render(createElement(StatusProbe));
      },
    );
    db.setFailNext(true);
    recordRequest(
      endpoint,
      { stages: ['access'], result: { status: 200 } },
      [],
      {
        owner: state.ledger!.profile.id,
        request: { id: 'f1', json: '{}' },
      },
    );
    await new Promise(
      /** Let queued microtask finish. @param resolve Timer callback. @returns Nothing. */ (
        resolve,
      ) => setTimeout(resolve, 20),
    );
    expect(container.textContent).toBe('failed');

    recordRequest(
      endpoint,
      { stages: ['access'], result: { status: 200 } },
      [],
      {
        owner: state.ledger!.profile.id,
        request: { id: 'f2', json: '{}' },
      },
    );
    await new Promise(
      /** Let queued recovery write finish. @param resolve Timer callback. @returns Nothing. */ (
        resolve,
      ) => setTimeout(resolve, 20),
    );
    expect(container.textContent).toBe('ready');

    act(
      /** Unmount status observer. @returns Nothing. */ () => {
        root.unmount();
      },
    );
    container.remove();
  },
);
