/** Purpose: Encapsulate Pumi AI assistant bounded-context HTTP API calls. */
import { api } from '../../data/api-client';
import { prepareReceiptUpload } from './receipt-upload';

const PUMI_BASE = '/api/v1/pumi';

export interface ApiPumiInsightDto {
  purposeId: string;
  status: string;
  message: string;
  forecast: {
    purposeId: string;
    name: string;
    status: string;
    allocatedVnd: number;
    spentVnd: number;
    daysRemaining: number;
    projectedSpendVnd: number | null;
    projectedOverspendVnd: number | null;
    exceedOn: string | null;
    runwayDays: number | null;
    safeDailySpendVnd: number | null;
  };
}

/** Reads open-period warnings without consuming assistant quota.
 * @param token Authenticated session token.
 * @returns Prioritized warnings with server-formatted messages.
 */
export function fetchPumiInsights(
  token: string,
): Promise<{ items: ApiPumiInsightDto[] }> {
  return api(`${PUMI_BASE}/insights`, token);
}

export interface ApiPumiStreakDto {
  enabled: boolean;
  days: number;
  bestDays: number;
  loggedToday: boolean;
  week: { date: string; logged: boolean }[];
}

/** Reads how many days in a row the user recorded a transaction.
 * @param token Authenticated session token.
 * @returns Current and best run, disabled when the feature is off.
 */
export function fetchPumiStreak(token: string): Promise<ApiPumiStreakDto> {
  return api(`${PUMI_BASE}/streak`, token);
}

export interface ApiPumiStyleDto {
  address: string;
  length: string;
  emoji: boolean;
  nudge: string;
}

/** Reads how the user wants Pumi to talk.
 * @param token Authenticated session token.
 * @returns Saved or default choices, and whether answers can follow them.
 */
export function fetchPumiStyle(
  token: string,
): Promise<{ enabled: boolean; style: ApiPumiStyleDto }> {
  return api(`${PUMI_BASE}/style`, token);
}

/** Replaces the user's wording choices.
 * @param token Authenticated session token.
 * @param style Fixed option codes.
 * @returns The saved choices.
 */
export function savePumiStyle(
  token: string,
  style: ApiPumiStyleDto,
): Promise<{ enabled: boolean; style: ApiPumiStyleDto }> {
  return api(`${PUMI_BASE}/style`, token, 'PUT', style);
}

export interface ApiPumiZaloBotStatusDto {
  enabled: boolean;
  linked: boolean;
  botUsername?: string | null;
  displayName?: string | null;
  linkedAt?: string | null;
  lastInteractionAt?: string | null;
  alertsEnabled?: boolean;
}

export interface ApiPumiZaloBotLinkCodeDto {
  code: string;
  expiresAt: string;
  botUsername?: string | null;
  command: string;
}

/** Reads whether Zalo Pumi Bot is enabled and linked to the signed-in account.
 * @param token Authenticated session token.
 * @returns Bot configuration and pairing state.
 */
export function fetchPumiZaloBotStatus(
  token: string,
): Promise<ApiPumiZaloBotStatusDto> {
  return api(`${PUMI_BASE}/zalo-bot/status`, token);
}

/** Generates a single-use 10-minute pairing code for Zalo Pumi Bot.
 * @param token Authenticated session token.
 * @returns Pairing code, expiry and command string.
 */
export function createPumiZaloBotLinkCode(
  token: string,
): Promise<ApiPumiZaloBotLinkCodeDto> {
  return api(`${PUMI_BASE}/zalo-bot/link-code`, token, 'POST');
}

/** Removes any Zalo Pumi Bot pairing for the signed-in account.
 * @param token Authenticated session token.
 * @returns Completion promise.
 */
export function unlinkPumiZaloBot(token: string): Promise<void> {
  return api(`${PUMI_BASE}/zalo-bot/link`, token, 'DELETE');
}

/** Changes proactive alerts for the signed-in user's private Zalo chat.
 * @param token Authenticated session token.
 * @param enabled Whether to forward new notifications.
 * @returns Updated Zalo link status.
 */
export function updatePumiZaloBotAlerts(
  token: string,
  enabled: boolean,
): Promise<ApiPumiZaloBotStatusDto> {
  return api(`${PUMI_BASE}/zalo-bot/alerts`, token, 'PUT', { enabled });
}

export interface ApiPumiTelegramBotStatusDto {
  enabled: boolean;
  linked: boolean;
  botUsername?: string | null;
  displayName?: string | null;
  linkedAt?: string | null;
  lastInteractionAt?: string | null;
  alertsEnabled?: boolean;
}

export interface ApiPumiTelegramBotLinkCodeDto {
  code: string;
  expiresAt: string;
  botUsername?: string | null;
  command: string;
  deepLink?: string | null;
}

/** Reads whether Telegram Pumi Bot is enabled and linked to the signed-in account.
 * @param token Authenticated session token.
 * @returns Bot configuration and pairing state.
 */
export function fetchPumiTelegramBotStatus(
  token: string,
): Promise<ApiPumiTelegramBotStatusDto> {
  return api(`${PUMI_BASE}/telegram-bot/status`, token);
}

/** Generates a single-use 10-minute pairing code and deep link for Telegram Pumi Bot.
 * @param token Authenticated session token.
 * @returns Pairing code, expiry, command and optional deep link.
 */
export function createPumiTelegramBotLinkCode(
  token: string,
): Promise<ApiPumiTelegramBotLinkCodeDto> {
  return api(`${PUMI_BASE}/telegram-bot/link-code`, token, 'POST');
}

/** Removes any Telegram Pumi Bot pairing for the signed-in account.
 * @param token Authenticated session token.
 * @returns Completion promise.
 */
export function unlinkPumiTelegramBot(token: string): Promise<void> {
  return api(`${PUMI_BASE}/telegram-bot/link`, token, 'DELETE');
}

/** Toggles proactive Telegram alerts for the signed-in account's linked chat.
 * @param token Authenticated session token.
 * @param enabled Whether proactive alerts should be delivered.
 * @returns Updated Telegram bot status.
 */
export function updatePumiTelegramBotAlerts(
  token: string,
  enabled: boolean,
): Promise<ApiPumiTelegramBotStatusDto> {
  return api(`${PUMI_BASE}/telegram-bot/alerts`, token, 'PUT', { enabled });
}

export interface ApiPumiNamedOptionDto {
  id: string;
  name: string;
  kind: string;
  balanceOrRemainingVnd?: number | null;
  isUncertain?: boolean | null;
}

export interface ApiPumiDraftDto {
  id: string;
  amountVnd: number | null;
  isExpense: boolean | null;
  receiptDate?: string | null;
  merchant?: string | null;
  expiresAt?: string | null;
  cancelled: boolean;
  transactionId: string | null;
  note?: string | null;
  occurredDate?: string | null;
  sourceWalletId?: string | null;
  purposeWalletId?: string | null;
  goalId?: string | null;
  missingFields?: string[] | null;
  candidateSourceWallets?: ApiPumiNamedOptionDto[] | null;
  candidatePurposeWallets?: ApiPumiNamedOptionDto[] | null;
  candidateGoals?: ApiPumiNamedOptionDto[] | null;
}

export interface ApiPumiClarifyDto {
  reason: string;
  missingFields: string[];
  candidateWallets: ApiPumiNamedOptionDto[];
  candidatePurposes: ApiPumiNamedOptionDto[];
  candidateGoals: ApiPumiNamedOptionDto[];
}

export interface ApiPumiWalletBalanceFactDto {
  walletId: string;
  name: string;
  walletKind: string;
  balanceVnd: number | null;
  remainingVnd: number | null;
  allocatedVnd: number | null;
  spentVnd: number | null;
  asOf: string | null;
  isUnknown: boolean;
  statusNote: string | null;
}

export interface ApiPumiAnswerDto {
  scopeLabel: string;
  asOf: string | null;
  startOn: string | null;
  endOnInclusive: string | null;
  totalIncomeVnd: number | null;
  totalExpenseVnd: number | null;
  unclassifiedExpenseVnd: number;
  goalExpenseVnd: number;
  hasUnknownData: boolean;
  unknownReason: string | null;
  wallets: ApiPumiWalletBalanceFactDto[];
}

export interface ApiPumiContributionFactDto {
  groupKey: string;
  name: string;
  firstPeriodVnd: number;
  secondPeriodVnd: number;
  deltaVnd: number;
}

export interface ApiPumiCompareDto {
  firstFrom: string;
  firstTo: string;
  secondFrom: string;
  secondTo: string;
  scopeLabel: string;
  sourceWalletId: string | null;
  purposeWalletId: string | null;
  firstExpenseVnd: number;
  secondExpenseVnd: number;
  differenceVnd: number;
  changePercent: number | null;
  baseIsZero: boolean;
  unclassifiedExpenseVnd: number;
  goalExpenseVnd: number;
  hasIncompleteData: boolean;
  incompleteReason: string | null;
  contributions: ApiPumiContributionFactDto[];
}

export interface ApiPumiSuggestionDto {
  periodId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  confirmedBalanceVnd: number;
  availableUnallocatedVnd: number;
  shortfallVnd: number;
  canApply: boolean;
  actionKind: 'allocate' | 'transfer' | null;
  fromPurposeId: string | null;
  fromPurposeName: string | null;
  targetPurposeId: string | null;
  targetPurposeName: string | null;
  suggestedAmountVnd: number | null;
  basis: string;
  lines: {
    purposeId: string;
    name: string;
    allocatedVnd: number;
    spentVnd: number;
    remainingVnd: number;
    utilizationPercent: number | null;
    priority: number | null;
  }[];
}

export interface ApiPumiVisualItemDto {
  label: string;
  value: number;
  reference?: number | null;
  status?: string | null;
  walletId?: string | null;
  transactionId?: string | null;
  detail?: string | null;
}

export interface ApiPumiVisualActionDto {
  kind: string;
  count?: number | null;
  transactionId?: string | null;
  autoOpen?: boolean | null;
}

/** Chart or transaction-list data computed by the backend. The client skips a kind it does not know. */
export interface ApiPumiVisualDto {
  kind: string;
  title: string;
  unit: string;
  items: ApiPumiVisualItemDto[];
  subtitle?: string | null;
  total?: number | null;
  valueLabel?: string | null;
  referenceLabel?: string | null;
  projection?: {
    from: string;
    today: string;
    until: string;
    value: number;
    exceedOn: string | null;
  } | null;
  action?: ApiPumiVisualActionDto | null;
}

/** Budget proposal computed by the backend. Only the user can save it. */
export interface ApiPumiPlanDto {
  current: boolean;
  from: string;
  until: string;
  cadence: string;
  days: number;
  historyPeriods: number;
  usualIncomeVnd: number;
  goalsVnd: number;
  leftVnd: number | null;
  replacesSaved: boolean;
  lines: {
    id: string;
    name: string;
    currentVnd: number;
    spentVnd: number;
    usualVnd: number;
    proposedVnd: number;
  }[];
}

export interface ApiPumiAssistantResponseDto {
  kind: 'draft' | 'clarify' | 'answer' | 'compare' | 'suggestion';
  message: string;
  usageToday: number;
  draft?: ApiPumiDraftDto | null;
  clarify?: ApiPumiClarifyDto | null;
  answer?: ApiPumiAnswerDto | null;
  compare?: ApiPumiCompareDto | null;
  suggestion?: ApiPumiSuggestionDto | null;
  visual?: ApiPumiVisualDto | null;
  plan?: ApiPumiPlanDto | null;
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

/** Submits natural-language Vietnamese text to the unified Pumi U502-U505 assistant endpoint.
 * @param token Session token for the authenticated request.
 * @param requestId Client-generated ID used for idempotency and quota deduplication.
 * @param text User prompt text.
 * @param conversationId Groups the turns that Pumi may remember.
 * @returns Structured assistant response DTO.
 */
export function queryPumiAssistant(
  token: string,
  requestId: string,
  text: string,
  conversationId?: string,
): Promise<ApiPumiAssistantResponseDto> {
  return api<ApiPumiAssistantResponseDto>(
    `${PUMI_BASE}/assistant/query`,
    token,
    'POST',
    { requestId, text, conversationId },
  );
}

/** Makes Pumi forget a conversation without touching quota or drafts.
 * @param token Session token for the authenticated request.
 * @param conversationId Conversation to forget.
 * @returns Completion of the request.
 */
export function forgetPumiConversation(
  token: string,
  conversationId: string,
): Promise<void> {
  return api<void>(
    `${PUMI_BASE}/conversations/${conversationId}`,
    token,
    'DELETE',
  );
}

/** Requests a backend-computed two-period spending comparison on the same scope (U504).
 * @param token Session token for the authenticated request.
 * @param requestId Client-generated ID used for idempotency and quota deduplication.
 * @param payload Comparison date ranges and optional scope filters.
 * @returns Structured assistant comparison response DTO.
 */
export function comparePumiAssistant(
  token: string,
  requestId: string,
  payload: {
    firstFrom: string;
    firstTo: string;
    secondFrom: string;
    secondTo: string;
    sourceWalletId?: string | null;
    purposeWalletId?: string | null;
  },
): Promise<ApiPumiAssistantResponseDto> {
  return api<ApiPumiAssistantResponseDto>(
    `${PUMI_BASE}/assistant/compare`,
    token,
    'POST',
    { requestId, ...payload },
  );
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

/** Submits a single reviewed image to the authenticated receipt OCR endpoint.
 * @param token Session token for the authenticated request.
 * @param requestId Client-generated ID used to deduplicate the operation.
 * @param file JPEG or PNG receipt image blob.
 * @returns Result of type `Promise<ApiPumiDraftDto>`.
 */
export async function recognizeReceipt(
  token: string,
  requestId: string,
  file: Blob,
): Promise<ApiPumiDraftDto> {
  if (
    !['image/jpeg', 'image/png'].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  ) {
    throw new Error('Chọn ảnh JPEG hoặc PNG tối đa 5 MB.');
  }
  const upload = await prepareReceiptUpload(file);
  const image = await new Promise<string>(
    /** Reads the selected receipt blob into base64. @param resolve Resolves with base64 image payload. @param reject Rejects on file read error. @returns No value. */ (
      resolve,
      reject,
    ) => {
      const reader = new FileReader();
      reader.onload =
        /** Resolves the base64 payload once reading succeeds. @returns No value. */ () =>
          resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror =
        /** Rejects the promise when reading the blob fails. @returns No value. */ () =>
          reject(new Error('Không đọc được ảnh.'));
      reader.readAsDataURL(upload);
    },
  );
  return api<ApiPumiDraftDto>(`${PUMI_BASE}/drafts/receipt`, token, 'POST', {
    requestId,
    mimeType: file.type,
    image,
  });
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
