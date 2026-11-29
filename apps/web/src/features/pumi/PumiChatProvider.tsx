/** Purpose: Retain one RAM conversation, busy flag, remote usage and draft text across routes for the keyed authenticated session. */
import { useState, type JSX, type ReactNode } from 'react';
import {
  PumiChatContext,
  type PumiRemoteUsage,
  type PumiTurn,
} from './pumi-chat-context';

/** Own session conversation state; callers must key by authenticated user and token.
 * @param props Nested routes and shell children.
 * @returns Session context boundary.
 */
export function PumiChatProvider({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const [turns, setTurns] = useState<PumiTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [remoteUsage, setRemoteUsage] = useState<PumiRemoteUsage | null>(null);
  const [draftText, setDraftText] = useState('');

  return (
    <PumiChatContext.Provider
      value={{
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
