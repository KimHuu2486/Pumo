/** Purpose: Encapsulate Pumi AI assistant bounded-context HTTP API calls. */
import { api } from '../../data/api-client';

const PUMI_BASE = '/api/v1/pumi';

export interface ApiPumiDraftDto {
  id: string;
  amountVnd: number | null;
  isExpense: boolean | null;
  cancelled: boolean;
  transactionId: string | null;
}

/** Fetches today's recognized Pumi usage count for the authenticated user.
 * @param token Session token for the authenticated request.
 * @returns Result of type `Promise<number>`.
 */
export function fetchPumiDailyUsage(token: string): Promise<number> {
  return api<number>(`${PUMI_BASE}/usage/today`, token);
}

/** Submits natural-language Vietnamese text to Pumi to create a transaction draft.
 * @param token Session token for the authenticated request.
 * @param requestId Client-generated ID used to deduplicate the operation.
 * @param text Text entered by the user.
 * @returns Result of type `Promise<ApiPumiDraftDto>`.
 */
export function recognizePumiTextDraft(
  token: string,
  requestId: string,
  text: string,
): Promise<ApiPumiDraftDto> {
  return api<ApiPumiDraftDto>(`${PUMI_BASE}/drafts/text`, token, 'POST', {
    requestId,
    text,
  });
}

/** Fetches a persisted Pumi transaction draft by ID.
 * @param token Session token for the authenticated request.
 * @param draftId Pumi draft ID.
 * @returns Draft summary DTO.
 */
export function fetchPumiDraft(
  token: string,
  draftId: string,
): Promise<ApiPumiDraftDto> {
  return api<ApiPumiDraftDto>(`${PUMI_BASE}/drafts/${draftId}`, token);
}

/** Cancels an unconfirmed Pumi transaction draft.
 * @param token Session token for the authenticated request.
 * @param draftId Pumi draft ID.
 * @returns Promise that settles when the operation finishes.
 */
export function cancelPumiDraft(token: string, draftId: string): Promise<void> {
  return api(`${PUMI_BASE}/drafts/${draftId}/cancel`, token, 'POST');
}

/** Confirms a Pumi transaction draft and records the corresponding ledger entry.
 * @param token Session token for the authenticated request.
 * @param draftId Pumi draft ID.
 * @param payload Payload used by this operation.
 * @returns Result of type `Promise<ApiPumiDraftDto>`.
 */
export function confirmPumiDraft(
  token: string,
  draftId: string,
  payload: {
    sourceWalletId: string;
    purposeWalletId: string | null;
    goalId: string | null;
    isExpense: boolean;
    amountVnd: number;
    occurredAt: string;
    note?: string;
  },
): Promise<ApiPumiDraftDto> {
  return api<ApiPumiDraftDto>(
    `${PUMI_BASE}/drafts/${draftId}/confirmation`,
    token,
    'PUT',
    payload,
  );
}
