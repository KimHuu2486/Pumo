/** Purpose: Retain the active Pumi conversation, busy flag, remote usage and draft text across routes and same-tab page reloads for the keyed authenticated user session. */
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import {
  clearStoredPumiChat,
  loadStoredPumiChat,
  MAX_STORED_PUMI_TURNS,
  PumiChatContext,
  pumiChatStorageKey,
  type PumiRemoteUsage,
  type PumiTurn,
  type StoredPumiChat,
} from './pumi-chat-context';

/** Own active conversation state; callers must key by authenticated user and token.
 * @param props Nested routes, shell children and optional user-scoped storage key.
 * @returns Session context boundary.
 */
export function PumiChatProvider({
  children,
  storageKey,
}: {
  children: ReactNode;
  storageKey?: string;
}): JSX.Element {
  const [initial] = useState<StoredPumiChat>(
    /** Initialize once from sessionStorage on mount. @returns Initial chat state. */ () =>
      loadStoredPumiChat(storageKey),
  );
  const [turns, setTurns] = useState<PumiTurn[]>(initial.turns);
  const [conversationId, setConversationId] = useState<string>(
    initial.conversationId,
  );
  const [busy, setBusy] = useState(false);
  const [remoteUsage, setRemoteUsage] = useState<PumiRemoteUsage | null>(null);
  const [draftText, setDraftText] = useState(initial.draftText);

  useEffect(
    /** Persist settled turns and draft text so F5 reloads keep the latest thread. @returns Nothing. */ () => {
      if (!storageKey) return;
      const settled = turns
        .filter(
          /** Exclude in-flight requests so reloads never leave a stuck spinner. @param turn Candidate turn. @returns True when settled. */ (
            turn,
          ) => turn.status !== 'pending',
        )
        .slice(-MAX_STORED_PUMI_TURNS);
      if (settled.length === 0 && !draftText.trim()) {
        clearStoredPumiChat(storageKey);
        return;
      }
      try {
        const payload: StoredPumiChat = {
          conversationId,
          turns: settled,
          draftText,
        };
        window.sessionStorage.setItem(
          pumiChatStorageKey(storageKey),
          JSON.stringify(payload),
        );
      } catch {
        // Ignore storage quota or private-mode errors.
      }
    },
    [storageKey, conversationId, turns, draftText],
  );

  return (
    <PumiChatContext.Provider
      value={{
        conversationId,
        setConversationId,
        turns,
        setTurns,
        busy,
        setBusy,
        remoteUsage,
        setRemoteUsage,
        draftText,
        setDraftText,
      }}
    >
      {children}
    </PumiChatContext.Provider>
  );
}
