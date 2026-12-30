/**
 * Purpose: Verify editing and saving a budget inside a Pumi conversation, and the streak line above it.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { addCalendarDays } from '../../app/domain/dates';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { PumiChatProvider } from './PumiChatProvider';
import { PumiConversation } from './PumiConversation';

const session = vi.hoisted(
  /** Provides a stable workspace and controllable replies. @returns Test state. */ () => ({
    answer: vi.fn(),
    streak: vi.fn(),
    workspace: {
      token: 'user-token',
      refreshAfterWrite: vi.fn(),
      clearSession: vi.fn(),
    },
  }),
);

vi.mock(
  '../../app/use-workspace',
  /** Supplies the authenticated workspace. @returns Workspace module. */ () => ({
    /** Reads this session. @returns Workspace stub. */
    useWorkspace: () => session.workspace,
  }),
);
vi.mock(
  '../../app/data/api-client',
  /** Keeps real adapters and replaces the HTTP boundary. @returns API module. */ async () => ({
    ...(await vi.importActual<typeof import('../../app/data/api-client')>(
      '../../app/data/api-client',
    )),
    apiMode: true,
    /** Serves the chat requests. @param path API path. @returns Endpoint response. */
    async api(path: string) {
      if (path === '/api/v1/pumi/streak') return session.streak();
      if (path === '/api/v1/pumi/insights') return { items: [] };
      if (path === '/api/v1/pumi/usage/today') return 0;
      if (path === '/api/v1/pumi/style') return { enabled: false };
      if (path === '/api/v1/pumi/assistant/query') return session.answer();
      throw new Error(path);
    },
  }),
);

vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-11T05:00:00Z') });
const ledger = createPhase2Ledger();
const [food, other] = ledger.purposes.filter(
  /** Keeps purposes that take a budget. @param item Purpose. @returns Keep flag. */ (
    item,
  ) => item.kind === 'expense' && item.active && item.status === 'active',
);
const from = addCalendarDays(ledger.period.end, 1);
let host: HTMLDivElement;
let root: Root;
let dispatch: ReturnType<typeof vi.fn<(c: FinanceCommand) => Promise<void>>>;

/** Finds a button by its text. @param text Button text. @returns Button, if present. */
function button(text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find(
    /** Matches the text. @param item Button. @returns Match flag. */ (item) =>
      item.textContent?.trim() === text,
  );
}

/** Clicks a button and waits for its effects. @param text Button text. @returns Completion. */
async function click(text: string): Promise<void> {
  await act(
    /** Clicks. @returns Completion. */ async () => {
      button(text)!.click();
    },
  );
}

/** Types into a control the way a user would.
 * @param field Input or textarea.
 * @param value New text.
 * @returns Completion.
 */
async function type(
  field: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  await act(
    /** Changes the value. @returns Completion. */ async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        'value',
      )!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    },
  );
}

/** Asks one question with a prepared reply. @param reply Extra response fields. @returns Completion. */
async function ask(reply: object): Promise<void> {
  session.answer.mockResolvedValue({
    kind: 'answer',
    message: 'Đây là bảng.',
    usageToday: 1,
    ...reply,
  });
  await act(
    /** Renders the conversation. @returns Completion. */ async () => {
      root.render(
        <PumiChatProvider>
          <PumiConversation
            variant="page"
            ledger={ledger}
            dispatchFinance={dispatch}
            dispatchRecurring={vi.fn()}
          />
        </PumiChatProvider>,
      );
    },
  );
  await type(host.querySelector('textarea')!, 'Lên kế hoạch');
  await click('Gửi yêu cầu');
}

beforeEach(
  /** Mounts an empty host. @returns Nothing. */ () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    dispatch = vi
      .fn<(c: FinanceCommand) => Promise<void>>()
      .mockResolvedValue();
    session.streak.mockResolvedValue({ enabled: false });
  },
);
afterEach(
  /** Removes the host. @returns Nothing. */ () => {
    act(/** Unmounts the tree. @returns Nothing. */ () => root.unmount());
    host.remove();
  },
);

const plan = {
  current: false,
  from,
  until: addCalendarDays(from, 9),
  cadence: 'month',
  days: 10,
  historyPeriods: 2,
  usualIncomeVnd: 1_000_000,
  goalsVnd: 0,
  leftVnd: null,
  replacesSaved: false,
  lines: [
    {
      id: food!.id,
      name: food!.name,
      currentVnd: 0,
      spentVnd: 0,
      usualVnd: 480_000,
      proposedVnd: 500_000,
    },
  ],
};

it(
  'edits a plan by day, saves it once and keeps the same identity on retry',
  /** Checks the plan table. @returns Completion. */ async () => {
    await ask({ plan });
    expect(host.textContent).toContain('Thường chi 480.000 ₫');
    await click('Theo ngày');
    const input = host.querySelector<HTMLInputElement>('.pumi-budget input')!;
    expect(input.value).toBe('50.000');
    await type(input, '120000');
    expect(host.textContent).toContain('Cả kỳ 1.200.000 ₫');
    expect(host.textContent).toContain('cao hơn thu nhập');
    expect(dispatch).not.toHaveBeenCalled();

    dispatch.mockRejectedValueOnce(new Error('Mất kết nối'));
    await click('Lưu kế hoạch');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Mất kết nối');
    await click('Lưu kế hoạch');
    const [first, second] = dispatch.mock.calls.map(
      /** Reads the command. @param call Call. @returns Command. */ (call) =>
        call[0],
    );
    expect(second).toEqual(first);
    expect(first).toMatchObject({
      type: 'saveBudgetPlan',
      plan: { effectiveFrom: from },
    });
    expect(
      first!.type === 'saveBudgetPlan' &&
        first!.plan.items.find(
          /** Finds the edited purpose. @param item Rule. @returns Match flag. */ (
            item,
          ) => item.targetId === food!.id,
        )!.amount,
    ).toBe(1_200_000);
  },
);

it(
  'edits the budget chart in place and can be cancelled',
  /** Checks the chart table. @returns Completion. */ async () => {
    await ask({
      visual: {
        kind: 'budget',
        title: 'Đã chi so với ngân sách',
        unit: 'vnd',
        items: [other!, food!].map(
          /** Draws one purpose. @param item Purpose. @returns Mark. */ (
            item,
          ) => ({
            label: item.name,
            value: 1,
            reference: 2,
            walletId: item.id,
          }),
        ),
      },
    });
    expect(host.querySelector('.pumi-budget')).toBeNull();
    await click('Sửa ngân sách tại đây');
    // The chart shows two purposes, the table offers all of them in the same order.
    expect(host.querySelectorAll('.pumi-budget input').length).toBeGreaterThan(
      2,
    );
    expect(host.querySelector('.pumi-budget label')!.textContent).toBe(
      other!.name,
    );
    expect(button('Lưu ngân sách')!.disabled).toBe(true);
    await type(
      host.querySelector<HTMLInputElement>('.pumi-budget input')!,
      '999999999999',
    );
    expect(host.querySelector('[role=alert]')!.textContent).toContain(
      'còn thiếu',
    );
    expect(button('Lưu ngân sách')!.disabled).toBe(true);
    await click('Hủy');
    expect(host.querySelector('.pumi-budget')).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  },
);

it(
  'shows the streak only when the server enables it',
  /** Checks the streak line. @returns Completion. */ async () => {
    session.streak.mockResolvedValue({
      enabled: true,
      days: 5,
      bestDays: 9,
      loggedToday: false,
      week: [
        { date: '2026-12-26', logged: true },
        { date: '2026-12-27', logged: false },
      ],
    });
    await ask({});
    const line = host.querySelector('.pumi-streak')!;
    expect(line.textContent).toContain('Chuỗi 5 ngày');
    expect(line.textContent).toContain('để duy trì chuỗi');
    expect(line.querySelectorAll('[data-logged]')).toHaveLength(1);
    expect(line.textContent).toContain('CN');
  },
);
