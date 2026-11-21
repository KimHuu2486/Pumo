/** Purpose: Read the session conversation provided by the authenticated route boundary. */
import { useContext } from 'react';
import { PumiChatContext, type PumiChatState } from './pumi-chat-context';
/** Require a session-scoped conversation provider. @returns Conversation state. @throws Missing route provider. */
export function usePumiChat(): PumiChatState {
  const state = useContext(PumiChatContext);
  if (!state) throw new Error('PumiChatProvider is required');
  return state;
}
