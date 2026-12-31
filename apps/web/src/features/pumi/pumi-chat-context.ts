/** Purpose: Define session-only Pumi conversation state shared between the Pumi page and floating chat panel. */
import { createContext, type Dispatch, type SetStateAction } from 'react';
import type {
  ApiPumiCompareDto,
  ApiPumiVisualDto,
} from '../../app/adapters/http/pumi-api';
import type { PumiResult } from '../../app/domain/phase2-pumi';

export interface PumiComparisonState {
  first: { from: string; to: string };
  second: { from: string; to: string };
  comparisonPurpose: string;
  comparisonSource?: string;
  scopeLabel?: string;
  comparison: string;
  compareFacts?: ApiPumiCompareDto;
  visual?: ApiPumiVisualDto;
  executedKey?: string;
  error: string;
  requestId?: string;
}

export interface PumiTurn {
  remoteDraftId?: string;
  comparisonState?: PumiComparisonState;
  id: string;
  text: string;
  result?: PumiResult;
  error?: string;
  status: 'pending' | 'ready' | 'saved' | 'cancelled' | 'failed';
  operationId: string;
  fingerprint: string;
  kind: 'text' | 'receipt';
  /** Budget amounts by purpose that the user typed into this answer's table. */
  budgetEdits?: Record<string, number>;
  /** Budget amounts by purpose after the last save from this answer. */
  budgetSaved?: Record<string, number>;
}

export interface PumiRemoteUsage {
  used: number;
  limit: number;
}

export interface PumiChatState {
  conversationId: string;
  setConversationId: Dispatch<SetStateAction<string>>;
  turns: PumiTurn[];
  setTurns: Dispatch<SetStateAction<PumiTurn[]>>;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  remoteUsage: PumiRemoteUsage | null;
  setRemoteUsage: Dispatch<SetStateAction<PumiRemoteUsage | null>>;
  draftText: string;
  setDraftText: Dispatch<SetStateAction<string>>;
}

export const PumiChatContext = createContext<PumiChatState | undefined>(
  undefined,
);

const STORAGE_PREFIX = 'pumo.pumi.chat.v1:';
export const MAX_STORED_PUMI_TURNS = 30;
const SETTLED_STATUSES = new Set<PumiTurn['status']>([
  'ready',
  'saved',
  'cancelled',
  'failed',
]);

export interface StoredPumiChat {
  conversationId: string;
  turns: PumiTurn[];
  draftText: string;
}

/** Build the sessionStorage key scoped to one authenticated user ID.
 * @param storageKey Authenticated user ID.
 * @returns Namespaced sessionStorage key.
 */
export function pumiChatStorageKey(storageKey: string): string {
  return `${STORAGE_PREFIX}${storageKey}`;
}

/** Check whether a parsed turn entry has the required shape and settled status.
 * @param value Unknown array item from JSON.
 * @returns True when safe to restore.
 */
function isSettledTurn(value: unknown): value is PumiTurn {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PumiTurn>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.text === 'string' &&
    typeof candidate.status === 'string' &&
    SETTLED_STATUSES.has(candidate.status as PumiTurn['status']) &&
    typeof candidate.operationId === 'string' &&
    typeof candidate.fingerprint === 'string' &&
    (candidate.kind === 'text' || candidate.kind === 'receipt')
  );
}

/** Remove the persisted active Pumi conversation for one user.
 * @param storageKey Authenticated user ID.
 * @returns Nothing.
 */
export function clearStoredPumiChat(storageKey: string): void {
  if (!storageKey) return;
  try {
    window.sessionStorage.removeItem(pumiChatStorageKey(storageKey));
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

/** Remove every persisted Pumi conversation, optionally keeping one user's thread.
 * @param keepStorageKey Optional authenticated user ID whose conversation is preserved.
 * @returns Nothing.
 */
export function clearAllStoredPumiChats(keepStorageKey?: string): void {
  try {
    const keep = keepStorageKey ? pumiChatStorageKey(keepStorageKey) : '';
    const storage = window.sessionStorage;
    for (let i = storage.length - 1; i >= 0; i -= 1) {
      const key = storage.key(i);
      if (key?.startsWith(STORAGE_PREFIX) && key !== keep) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

/** Restore the latest settled conversation from sessionStorage for F5 reload continuity.
 * shortcut: sessionStorage keeps 1 active tab thread only (cleared on tab close); upgrade to backend GET /conversations/latest if cross-device sync is ever needed.
 * @param storageKey Optional authenticated user ID.
 * @returns Restored or fresh conversation state.
 */
export function loadStoredPumiChat(storageKey?: string): StoredPumiChat {
  const fallback: StoredPumiChat = {
    conversationId: crypto.randomUUID(),
    turns: [],
    draftText: '',
  };
  if (!storageKey) return fallback;
  try {
    const raw = window.sessionStorage.getItem(pumiChatStorageKey(storageKey));
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const data = parsed as Partial<StoredPumiChat>;
    if (
      typeof data.conversationId !== 'string' ||
      !data.conversationId.trim() ||
      !Array.isArray(data.turns) ||
      typeof data.draftText !== 'string'
    ) {
      return fallback;
    }
    return {
      conversationId: data.conversationId,
      turns: data.turns.filter(isSettledTurn).slice(-MAX_STORED_PUMI_TURNS),
      draftText: data.draftText,
    };
  } catch {
    return fallback;
  }
}
