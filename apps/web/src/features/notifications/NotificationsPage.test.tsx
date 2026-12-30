/**
 * Purpose: Verify NotificationsPage routes Sandbox period-level budget alerts and API budget-period alerts to /budgets instead of ?purposeId=.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import type { LedgerState } from '../../app/models/index';

const mockState = vi.hoisted(
  /** Initializes hoisted apiMode flag for Sandbox vs API routing checks. @returns Mutable test state. */ () => ({
    apiMode: false,
  }),
);

vi.mock(
  '../../app/data/api-client',
  /** Mocks apiMode while forwarding remaining exports. @returns Mock api-client module. */ async () => {
    const actual = await vi.importActual<
      typeof import('../../app/data/api-client')
    >('../../app/data/api-client');
    return {
      ...actual,
      get apiMode(): boolean {
        return mockState.apiMode;
      },
    };
  },
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe(
  'NotificationsPage',
  /** Groups component tests verifying Sandbox and API budget notification navigation routes. @returns No value. */ () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(
      /** Mounts a fresh DOM host before each test. @returns No value. */ () => {
        mockState.apiMode = false;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      },
    );

    afterEach(
      /** Unmounts rendered tree and resets module cache after each test. @returns No value. */ () => {
        act(
          /** Unmounts active React root. @returns No value. */ () => {
            root.unmount();
          },
        );
        container.remove();
        vi.resetModules();
        vi.restoreAllMocks();
      },
    );

    it(
      'routes Sandbox allocation-missing/shortfall alerts and API budget-period alerts to /budgets while keeping purpose alerts scoped',
      /** Verifies click targets for period-level vs purpose-level budget alerts. @returns Promise settling after assertions. */ async () => {
        const { NotificationsPage } = await import('./NotificationsPage');
        const base = createPhase2Ledger();
        const ledger: LedgerState = {
          ...base,
          notifications: [
            {
              id: 'notif-allocation-missing',
              key: `allocation-missing:${base.period.id}`,
              type: 'budget',
              title: 'Phân bổ chưa đủ',
              message: 'Thiếu phân bổ kỳ này',
              createdOn: '2026-11-11',
              read: false,
              referenceId: base.period.id,
              conditionActive: true,
            },
            {
              id: 'notif-shortfall',
              key: `shortfall:${base.period.id}`,
              type: 'budget',
              title: 'Tiền dành đang thiếu',
              message: 'Thiếu tiền dành kỳ này',
              createdOn: '2026-11-11',
              read: false,
              referenceId: base.period.id,
              conditionActive: true,
            },
            {
              id: 'notif-purpose-near',
              key: `budget:${base.period.id}:purpose-food:80`,
              type: 'budget',
              title: 'Ngân sách gần hết',
              message: 'Ăn uống đạt 80%',
              createdOn: '2026-11-11',
              read: false,
              referenceId: 'purpose-food',
              conditionActive: true,
            },
            {
              id: 'notif-api-period',
              key: `funds:${base.period.id}`,
              type: 'budget',
              targetType: 'budget-period',
              title: 'Thiếu hụt nguồn tiền',
              message: 'Thông báo API theo kỳ ngân sách',
              createdOn: '2026-11-11',
              read: false,
              referenceId: 'other-period-id',
              conditionActive: true,
            },
          ],
        };

        const navigated: string[] = [];
        const onNavigate = vi.fn(
          /** Captures target navigation routes. @param route Destination path. @returns No value. */ (
            route: string,
          ) => {
            navigated.push(route);
          },
        );

        act(
          /** Renders NotificationsPage with Sandbox and API-shaped budget alerts. @returns No value. */ () => {
            root.render(
              <NotificationsPage
                ledger={ledger}
                dispatch={vi.fn(
                  /** Resolves dispatch stub. @returns Resolved promise. */ async () => {},
                )}
                onNavigate={onNavigate}
              />,
            );
          },
        );

        const detailButtons = Array.from(
          container.querySelectorAll<HTMLButtonElement>('button'),
        ).filter(
          /** Selects "Mở chi tiết" navigation buttons. @param btn Button element. @returns Match flag. */ (
            btn,
          ) => btn.getAttribute('aria-label') === 'Mở chi tiết',
        );
        expect(detailButtons).toHaveLength(4);

        for (const button of detailButtons) {
          await act(
            /** Waits for the read mutation and the controls to re-enable before the next click. @returns Completion. */ async () => {
              button.click();
            },
          );
        }

        // Sandbox renders [...ledger.notifications].reverse(), so order is: api-period, purpose-near, shortfall, allocation-missing
        expect(navigated).toEqual([
          '/budgets',
          '/budgets?purposeId=purpose-food',
          '/budgets',
          '/budgets',
        ]);
      },
    );
  },
);
