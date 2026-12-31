/**
 * Purpose: Verify active Pumi conversation persistence across remounts and account boundaries.
 * @vitest-environment happy-dom
 */
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { PumiChatProvider } from './PumiChatProvider';
import { clearStoredPumiChat } from './pumi-chat-context';
import { usePumiChat } from './usePumiChat';
import type { PumiTurn } from './pumi-chat-context';

let host: HTMLDivElement;
let root: Root;
let latestControls: ReturnType<typeof usePumiChat> | undefined;

/** Create a minimal Pumi turn fixture for persistence tests.
 * @param id Unique turn ID.
 * @param status Turn status.
 * @returns Turn fixture.
 */
function makeTurn(id: string, status: PumiTurn['status'] = 'ready'): PumiTurn {
  return {
    id,
    text: `Turn ${id}`,
    status,
    operationId: `op-${id}`,
    fingerprint: `fp-${id}`,
    kind: 'text',
  };
}

/** Read and expose Pumi chat context state for test assertions.
 * @returns Minimal readout.
 */
function Probe() {
  const state = usePumiChat();
  useEffect(
    /** Keep the latest context controls accessible to test assertions outside render. @returns Nothing. */ () => {
      latestControls = state;
    },
    [state],
  );
  return (
    <div>
      <span data-testid="cid">{state.conversationId}</span>
      <span data-testid="count">{state.turns.length}</span>
      <span data-testid="draft">{state.draftText}</span>
    </div>
  );
}

/** Render a keyed PumiChatProvider into the test host.
 * @param storageKey Optional user-scoped storage key.
 * @returns Nothing.
 */
function mount(storageKey?: string): void {
  act(
    /** Mount the provider tree. @returns Nothing. */ () => {
      root.render(
        <PumiChatProvider key={storageKey ?? 'none'} storageKey={storageKey}>
          <Probe />
        </PumiChatProvider>,
      );
    },
  );
}

beforeEach(
  /** Prepare DOM host and clear sessionStorage before each test. @returns Nothing. */ () => {
    window.sessionStorage.clear();
    latestControls = undefined;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  },
);

afterEach(
  /** Unmount rendered tree and remove DOM host after each test. @returns Nothing. */ () => {
    act(
      /** Dispose React root. @returns Nothing. */ () => {
        root.unmount();
      },
    );
    host.remove();
  },
);

it(
  'restores conversationId, settled turns and draftText after remount',
  /** Simulate F5 reload for the same user storageKey. @returns Nothing. */ () => {
    mount('user-1');

    let savedId = '';
    act(
      /** Record a settled turn, pending turn and unsent draft text. @returns Nothing. */ () => {
        savedId = latestControls!.conversationId;
        latestControls!.setTurns([
          makeTurn('1', 'ready'),
          makeTurn('2', 'pending'),
        ]);
        latestControls!.setDraftText('An trua 45k');
      },
    );

    act(
      /** Simulate page unload. @returns Nothing. */ () => {
        root.unmount();
      },
    );
    root = createRoot(host);
    mount('user-1');

    expect(host.querySelector('[data-testid="cid"]')?.textContent).toBe(
      savedId,
    );
    expect(host.querySelector('[data-testid="count"]')?.textContent).toBe('1');
    expect(host.querySelector('[data-testid="draft"]')?.textContent).toBe(
      'An trua 45k',
    );
  },
);

it(
  'clears stored conversation when reset or explicitly cleared',
  /** Verify both UI reset and logout cleanup remove the key. @returns Nothing. */ () => {
    mount('user-2');

    act(
      /** Seed a settled turn into storage. @returns Nothing. */ () => {
        latestControls!.setTurns([makeTurn('1', 'saved')]);
      },
    );
    expect(
      window.sessionStorage.getItem('pumo.pumi.chat.v1:user-2'),
    ).not.toBeNull();

    act(
      /** Reset thread like clicking New Conversation. @returns Nothing. */ () => {
        latestControls!.setTurns([]);
        latestControls!.setDraftText('');
      },
    );
    expect(
      window.sessionStorage.getItem('pumo.pumi.chat.v1:user-2'),
    ).toBeNull();

    act(
      /** Seed again and verify explicit clear helper. @returns Nothing. */ () => {
        latestControls!.setDraftText('draft');
      },
    );
    expect(
      window.sessionStorage.getItem('pumo.pumi.chat.v1:user-2'),
    ).not.toBeNull();
    clearStoredPumiChat('user-2');
    expect(
      window.sessionStorage.getItem('pumo.pumi.chat.v1:user-2'),
    ).toBeNull();
  },
);

it(
  'isolates users and falls back cleanly on corrupt JSON',
  /** Verify separate user keys never leak and invalid storage JSON does not throw. @returns Nothing. */ () => {
    window.sessionStorage.setItem('pumo.pumi.chat.v1:user-a', '{not-json');
    mount('user-a');
    expect(host.querySelector('[data-testid="count"]')?.textContent).toBe('0');
    expect(host.querySelector('[data-testid="draft"]')?.textContent).toBe('');

    act(
      /** Save a turn under user-a. @returns Nothing. */ () => {
        latestControls!.setTurns([makeTurn('a1', 'ready')]);
      },
    );

    mount('user-b');
    expect(host.querySelector('[data-testid="count"]')?.textContent).toBe('0');
  },
);
