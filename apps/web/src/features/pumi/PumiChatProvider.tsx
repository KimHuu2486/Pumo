/** Purpose: Retain one RAM conversation across routes for the keyed authenticated session. */
import { useMemo, useState, type JSX, type ReactNode } from 'react';
import { PumiChatContext, type PumiTurn } from './pumi-chat-context';

/** Own session conversation; callers must key by authenticated user and token.
 * @param props Nested routes.
 * @returns Session boundary.
 */
export function PumiChatProvider({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const [turns, setTurns] = useState<PumiTurn[]>([]);
  const value = useMemo(
    /** Memoizes chat context value so consumers only re-render when turns change. @returns Context payload. */ () => ({
      turns,
      setTurns,
    }),
    [turns],
  );
  return (
    <PumiChatContext.Provider value={value}>
      {children}
    </PumiChatContext.Provider>
  );
}
