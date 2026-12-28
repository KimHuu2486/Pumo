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
