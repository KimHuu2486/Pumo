/**
 * Purpose: Verify optional Pumi warnings throughout the conversation and draft confirmation lifecycle.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { PumiChatProvider } from './PumiChatProvider';
import { PumiConversation } from './PumiConversation';

const session = vi.hoisted(
  /** Provide a stable workspace and controllable API responses. @returns Test state. */ () => ({
    apiMode: true,
    insights: vi.fn(),
    confirm: vi.fn(),
    workspace: {
      token: 'user-token',
      refreshAfterWrite: vi.fn(),
      clearSession: vi.fn(),
    },
  }),
);

vi.mock(
  '../../app/use-workspace',
  /** Supply the authenticated workspace. @returns Workspace module. */ () => ({
    /** Read this session. @returns Workspace stub. */
    useWorkspace: () => session.workspace,
  }),
);

const draft = {
  id: 'draft-1',
  amountVnd: 50_000,
  sourceWalletId: 'source-cash',
  purposeWalletId: 'purpose-food',
  occurredDate: '2026-11-01',
  isExpense: true,
  cancelled: false,
  transactionId: null,
};

vi.mock(
  '../../app/data/api-client',
  /** Keep real adapters and replace the HTTP boundary. @returns API module. */ async () => ({
    ...(await vi.importActual<typeof import('../../app/data/api-client')>(
      '../../app/data/api-client',
    )),
    /** Read the active test mode. @returns Whether to use HTTP. */
    get apiMode() {
      return session.apiMode;
    },
    /** Serve the chat requests. @param path API path. @param token Owner token. @returns Endpoint response. */
    async api(path: string, token: string) {
      switch (path) {
        case '/api/v1/pumi/insights':
          return session.insights(token);
        case '/api/v1/pumi/usage/today':
          return 0;
        case '/api/v1/pumi/assistant/query':
          return { kind: 'draft', draft, usageToday: 1, message: 'Kiểm tra' };
        case '/api/v1/pumi/drafts/draft-1/confirmation':
          return session.confirm();
        default:
          throw new Error(path);
      }
    },
  }),
);

const warnings = {
  items: [
    { purposeId: 'food', message: 'Ăn uống đã vượt ngân sách 50.000 ₫.' },
    { purposeId: 'books', message: 'Sách đã dùng hết ngân sách kỳ này.' },
  ],
};
let host: HTMLDivElement;
let root: Root;

beforeEach(
  /** Prepare a fresh conversation. @returns Nothing. */ () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    session.apiMode = true;
    session.insights.mockReset().mockResolvedValue(warnings);
    session.confirm
      .mockReset()
      .mockResolvedValue({ ...draft, transactionId: 'saved' });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  },
);

afterEach(
  /** Release timers, effects and DOM nodes. @returns Cleanup completion. */ async () => {
    await act(/** Unmount the chat. @returns Nothing. */ () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  },
);

/** Render the shared conversation. @param variant Chat layout. @returns Settled effects. */
async function mount(variant: 'page' | 'panel' = 'page'): Promise<void> {
  await act(
    /** Attach the chat with an editable prompt. @returns Nothing. */ () => {
      root.render(
        <PumiChatProvider>
          <PumiConversation
            variant={variant}
            ledger={createPhase2Ledger()}
            dispatchFinance={vi.fn()}
            dispatchRecurring={vi.fn()}
            prefill="Chi 50k ăn trưa"
          />
        </PumiChatProvider>,
      );
    },
  );
}

/** Activate a chat control. @param selector Button selector. @returns Settled effects. */
async function click(selector: string): Promise<void> {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button?.disabled).toBe(false);
  await act(
    /** Dispatch a real button click. @returns Nothing. */ () =>
      button!.click(),
  );
}

/** Pause the next read until the test delivers its response. @returns Response resolver. */
function deferInsights(): (value: typeof warnings) => void {
  let resolve!: (value: typeof warnings) => void;
  session.insights.mockReturnValueOnce(
    new Promise<typeof warnings>(
      /** Capture the resolver. @param done Resolver. @returns Nothing. */ (
        done,
      ) => {
        resolve = done;
      },
    ),
  );
  return resolve;
}

it.each(['page', 'panel'] as const)(
  'shows server messages above the %s thread without moving focus',
  /** Check ordering, labelling and focus. @param variant Chat layout. @returns Test completion. */
  async (variant) => {
    const resolve = deferInsights();
    await mount(variant);
    const composer = host.querySelector('textarea')!;
    composer.focus();
    await act(
      /** Deliver warnings while typing. @returns Nothing. */ () =>
        resolve(warnings),
    );
    expect(session.insights).toHaveBeenCalledWith('user-token');
    const region = host.querySelector('section[aria-labelledby]')!;
    expect(region.nextElementSibling?.getAttribute('role')).toBe('log');
    expect(region.querySelector('h2')?.id).toBe(
      region.getAttribute('aria-labelledby'),
    );
    expect(region.querySelector('h2')?.textContent).toBe('Pumi lưu ý');
    expect(
      Array.from(
        region.querySelectorAll('li'),
        /** Read each message. @param row Warning row. @returns Exact displayed text. */ (
          row,
        ) => row.textContent,
      ),
    ).toEqual([warnings.items[0]!.message, warnings.items[1]!.message]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(composer);
  },
);

it(
  'renders nothing for an empty response',
  /** Verify empty state. @returns Test completion. */ async () => {
    session.insights.mockResolvedValueOnce({ items: [] });
    await mount();
    expect(host.firstElementChild?.getAttribute('role')).toBe('log');
  },
);

it(
  'ignores malformed messages',
  /** Keep bad payloads out of the chat. @returns Test completion. */ async () => {
    session.insights.mockResolvedValueOnce({
      items: [{ purposeId: 'food', message: {} }],
    });
    await mount();
    expect(host.firstElementChild?.getAttribute('role')).toBe('log');
  },
);

it(
  'leaves chat usable when the request fails',
  /** Verify silent failure. @returns Test completion. */ async () => {
    session.insights.mockRejectedValueOnce(new Error('offline'));
    await mount();
    expect(host.firstElementChild?.getAttribute('role')).toBe('log');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('textarea')?.disabled).toBe(false);
    expect(session.workspace.clearSession).not.toHaveBeenCalled();
  },
);

it(
  'skips insights in sandbox mode',
  /** Verify API isolation. @returns Test completion. */ async () => {
    session.apiMode = false;
    await mount();
    expect(session.insights).not.toHaveBeenCalled();
  },
);

it(
  'keeps dismissal through confirmation until remount',
  /** Verify local dismissal. @returns Test completion. */ async () => {
    await mount();
    await click('[aria-label="Ẩn lưu ý"]');
    expect(host.textContent).not.toContain('Pumi lưu ý');
    await click('.pumi-composer .button-primary');
    await click('.pumi-draft .button-primary');
    await click('dialog button[type="submit"]');
    expect(session.insights).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain('Pumi lưu ý');
    await act(/** Leave Pumi. @returns Nothing. */ () => root.render(null));
    await mount();
    expect(host.textContent).toContain('Pumi lưu ý');
  },
);

it(
  'refreshes only after successful confirmation',
  /** Exercise the real draft editor and retry. @returns Test completion. */ async () => {
    const resolveInitial = deferInsights();
    session.confirm.mockRejectedValueOnce(new Error('retry'));
    await mount();
    await click('.pumi-composer .button-primary');
    await click('.pumi-draft .button-primary');
    await click('dialog button[type="submit"]');
    expect(session.confirm).toHaveBeenCalledTimes(1);
    expect(session.insights).toHaveBeenCalledTimes(1);
    session.insights.mockResolvedValueOnce({ items: [] });
    await click('dialog button[type="submit"]');
    expect(session.confirm).toHaveBeenCalledTimes(2);
    expect(session.insights).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Đã ghi giao dịch');
    await act(
      /** Deliver the older mount response after the refresh. @returns Nothing. */ () =>
        resolveInitial(warnings),
    );
    expect(host.textContent).not.toContain('Pumi lưu ý');
  },
);
