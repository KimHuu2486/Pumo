/**
 * Purpose: Verify Pumi wording choices load, save and recover from a failed save.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PumiStyleSettings } from './PumiStyleSettings';

const http = vi.hoisted(
  /** Provide a controllable HTTP boundary. @returns Mock. */ () => ({
    api: vi.fn(),
  }),
);
vi.mock(
  '../../app/data/api-client',
  /** Replace the HTTP boundary. @returns API module. */ () => http,
);

const style = {
  address: 'minh-ban',
  length: 'medium',
  emoji: false,
  nudge: 'gentle',
};
let host: HTMLDivElement;
let root: Root;

beforeEach(
  /** Prepare a fresh host. @returns Nothing. */ () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    http.api.mockReset().mockResolvedValue({ enabled: true, style });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  },
);

afterEach(
  /** Release the DOM. @returns Cleanup completion. */ async () => {
    await act(/** Unmount. @returns Nothing. */ () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  },
);

/** Render the settings. @returns Settled effects. */
async function mount(): Promise<void> {
  await act(
    /** Attach the settings. @returns Nothing. */ () =>
      root.render(<PumiStyleSettings token="user-token" />),
  );
}

/** Pick an address form. @param value Option code. @returns Settled save. */
async function pick(value: string): Promise<void> {
  const select = host.querySelector('select')!;
  await act(
    /** Dispatch a real change. @returns Nothing. */ () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
  );
}

it(
  'saves the full choice after one change',
  /** Check the request. @returns Test completion. */ async () => {
    await mount();
    await pick('to-cau');
    expect(http.api).toHaveBeenLastCalledWith(
      '/api/v1/pumi/style',
      'user-token',
      'PUT',
      { ...style, address: 'to-cau' },
    );
    expect(host.querySelector('select')?.value).toBe('to-cau');
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Đã lưu',
    );
  },
);

it(
  'restores the saved choice when saving fails',
  /** Check recovery. @returns Test completion. */ async () => {
    await mount();
    http.api.mockRejectedValueOnce(new Error('offline'));
    await pick('to-cau');
    expect(host.querySelector('select')?.value).toBe('minh-ban');
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Chưa lưu được',
    );
  },
);

it(
  'stays hidden when Pumi cannot follow a style',
  /** Check the flag. @returns Test completion. */ async () => {
    http.api.mockResolvedValue({ enabled: false, style });
    await mount();
    expect(host.innerHTML).toBe('');
  },
);
