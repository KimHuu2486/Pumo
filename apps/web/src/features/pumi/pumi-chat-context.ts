/** Purpose: Define session-only Pumi conversation state without ledger or image payloads. */
import { createContext, type Dispatch, type SetStateAction } from 'react';
import type { ApiPumiCompareDto } from '../../app/adapters/http/pumi-api';
import type { PumiResult } from '../../app/domain/phase2-pumi';
export interface PumiComparisonState {
  first: { from: string; to: string };
  second: { from: string; to: string };
  comparisonPurpose: string;
  comparisonSource?: string;
  scopeLabel?: string;
  comparison: string;
  compareFacts?: ApiPumiCompareDto;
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
}
export interface PumiChatState {
  turns: PumiTurn[];
  setTurns: Dispatch<SetStateAction<PumiTurn[]>>;
}
export const PumiChatContext = createContext<PumiChatState | undefined>(
  undefined,
);
