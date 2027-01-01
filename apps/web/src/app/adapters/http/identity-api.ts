/** Purpose: Encapsulate Identity & Moderation bounded-context HTTP API calls. */
import { api, ApiError } from '../../data/api-client';
import type {
  AccountActivity,
  AccountAlert,
  LocalAccount,
  ModAction,
} from '../../models/index';
import { detectDeviceLabel } from '../../platform/device-label';
import { sessionRequest } from '../../platform/browser-session';
import { resolveApiUrl } from '../../platform/runtime';

const IDENTITY_BASE = '/api/v1/identity';
const MOD_BASE = '/api/v1/mod';

export interface ApiProfileDto {
  id: string;
  email: string;
  name: string;
  role: 'User' | 'Mod';
  locked: boolean;
  google?: boolean;
  zalo?: boolean;
  telegram?: boolean;
  hasPassword?: boolean;
  avatarUpdatedAt?: string | null;
}

export interface ApiLoginResponse {
  accessToken: string;
  expiresAt: string;
}

export interface ApiActiveSessionDto {
  id: string;
  deviceLabel: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

interface ApiModHistoryDto {
  modId: string;
  userId: string;
  modName?: string | null;
  modEmail?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  locked: boolean;
  reason: string;
  createdAt: string;
}

/** Maps an API profile DTO to the frontend LocalAccount model.
 * @param dto Response from the API.
 * @returns Result of the operation.
 */
export function mapApiProfile(dto: ApiProfileDto): LocalAccount {
  return {
    id: dto.id,
    email: dto.email,
    name: dto.name,
    role: dto.role === 'Mod' ? 'mod' : 'user',
    status: dto.locked ? 'locked' : 'active',
    password: null,
    hasPassword: dto.hasPassword ?? true,
    google: dto.google ?? false,
    zalo: dto.zalo ?? false,
    telegram: dto.telegram ?? false,
    avatarUpdatedAt: dto.avatarUpdatedAt ?? null,
    sessionGeneration: 0,
    currency: 'VND',
    locale: 'vi',
  };
}

/** Fetches the authenticated account profile.
 * @param token Session token for the authenticated request.
 * @returns Result of the operation.
 */
export async function fetchProfile(token: string): Promise<LocalAccount> {
  return mapApiProfile(
    await api<ApiProfileDto>(`${IDENTITY_BASE}/profile`, token),
  );
}

/** Authenticates credentials and returns a signed JWT session.
 * @param email Email address used for the request.
 * @param password Password used for authentication.
 * @param moderator Whether to sign in through the moderator portal.
 * @returns Result of type `Promise<ApiLoginResponse>`.
 */
export async function loginWithEmail(
  email: string,
  password: string,
  moderator: boolean,
): Promise<ApiLoginResponse> {
  const deviceLabel = await detectDeviceLabel();
  return api<ApiLoginResponse>(`${IDENTITY_BASE}/login`, '', 'POST', {
    email,
    password,
    moderator,
    deviceLabel,
  });
}

/** Exchanges a Google-issued ID token for a Pumo session.
 * @param credential Google ID token returned by Google Identity Services.
 * @returns Result of type `Promise<ApiLoginResponse>`.
 */
export async function loginWithGoogle(
  credential: string,
): Promise<ApiLoginResponse> {
  const deviceLabel = await detectDeviceLabel();
  return api<ApiLoginResponse>(`${IDENTITY_BASE}/google`, '', 'POST', {
    credential,
    deviceLabel,
  });
}

export interface ApiZaloOAuthStartResponse {
  authorizeUrl: string;
  state: string;
  codeVerifier: string;
}

/** Fetches whether Zalo Login OAuth v4 is enabled on the API server.
 * @returns Configuration object indicating whether Zalo OAuth is enabled.
 */
export function fetchZaloConfig(): Promise<{ enabled: boolean }> {
  return api<{ enabled: boolean }>(`${IDENTITY_BASE}/zalo/config`, '');
}

/** Starts a Zalo OAuth v4 (+ PKCE) handshake for either sign-in or linking an existing account.
 * @param redirectUri Callback URL matching the Zalo App allowlist.
 * @param mode Flow mode (`login` or `link`).
 * @param token Optional authenticated session token required for `link` mode.
 * @returns Authorize URL, signed state token and PKCE code verifier.
 */
export function startZaloOAuth(
  redirectUri: string,
  mode: 'login' | 'link',
  token = '',
): Promise<ApiZaloOAuthStartResponse> {
  return api<ApiZaloOAuthStartResponse>(
    `${IDENTITY_BASE}/zalo/start`,
    mode === 'link' ? token : '',
    'POST',
    { redirectUri, mode },
  );
}

/** Exchanges a Zalo OAuth v4 authorization code and PKCE verifier for a Pumo session.
 * @param code One-time authorization code returned by Zalo.
 * @param state Signed OAuth state token issued by `/zalo/start`.
 * @param redirectUri Exact callback URL used during authorization.
 * @param codeVerifier PKCE verifier issued by `/zalo/start`.
 * @returns Issued Pumo session token response.
 */
export async function completeZaloLogin(
  code: string,
  state: string,
  redirectUri: string,
  codeVerifier?: string,
): Promise<ApiLoginResponse> {
  const deviceLabel = await detectDeviceLabel();
  return api<ApiLoginResponse>(`${IDENTITY_BASE}/zalo/complete`, '', 'POST', {
    code,
    state,
    redirectUri,
    codeVerifier,
    deviceLabel,
  });
}

/** Links a verified Zalo account to the currently authenticated Pumo account.
 * @param token Active session token.
 * @param code One-time authorization code returned by Zalo.
 * @param state Signed OAuth state token issued by `/zalo/start`.
 * @param redirectUri Exact callback URL used during authorization.
 * @param codeVerifier PKCE verifier issued by `/zalo/start`.
 * @returns Updated account profile DTO.
 */
export async function linkZaloAccount(
  token: string,
  code: string,
  state: string,
  redirectUri: string,
  codeVerifier?: string,
): Promise<LocalAccount> {
  return mapApiProfile(
    await api<ApiProfileDto>(`${IDENTITY_BASE}/zalo/link`, token, 'POST', {
      code,
      state,
      redirectUri,
      codeVerifier,
    }),
  );
}

/** Unlinks Zalo from the currently authenticated Pumo account when another login method remains.
 * @param token Active session token.
 * @returns Updated account profile DTO.
 */
export async function unlinkZaloAccount(token: string): Promise<LocalAccount> {
  return mapApiProfile(
    await api<ApiProfileDto>(`${IDENTITY_BASE}/zalo/link`, token, 'DELETE'),
  );
}

export interface ApiTelegramConfigDto {
  enabled: boolean;
  botId?: string | null;
  botUsername?: string | null;
}

export interface TelegramAuthPayloadDto {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  authDate: number;
  hash: string;
}

/** Reads whether Telegram Login is enabled on the API and its public bot ID.
 * @returns Enabled flag, numeric bot ID and optional username.
 */
export function fetchTelegramConfig(): Promise<ApiTelegramConfigDto> {
  return api<ApiTelegramConfigDto>(`${IDENTITY_BASE}/telegram/config`, '');
}

/** Completes Telegram Login by submitting the signed popup payload for HMAC verification.
 * @param payload Signed auth_result payload from oauth.telegram.org.
 * @returns Authenticated session token response.
 */
export async function completeTelegramLogin(
  payload: TelegramAuthPayloadDto,
): Promise<ApiLoginResponse> {
  const deviceLabel = await detectDeviceLabel();
  return api<ApiLoginResponse>(
    `${IDENTITY_BASE}/telegram/complete`,
    '',
    'POST',
    { ...payload, deviceLabel },
  );
}

/** Links a verified Telegram account to the currently authenticated Pumo account.
 * @param token Active session token.
 * @param payload Signed auth_result payload from oauth.telegram.org.
 * @returns Updated account profile DTO.
 */
export async function linkTelegramAccount(
  token: string,
  payload: TelegramAuthPayloadDto,
): Promise<LocalAccount> {
  return mapApiProfile(
    await api<ApiProfileDto>(
      `${IDENTITY_BASE}/telegram/link`,
      token,
      'POST',
      payload,
    ),
  );
}

/** Unlinks Telegram from the currently authenticated Pumo account when another login method remains.
 * @param token Active session token.
 * @returns Updated account profile DTO.
 */
export async function unlinkTelegramAccount(
  token: string,
): Promise<LocalAccount> {
  return mapApiProfile(
    await api<ApiProfileDto>(`${IDENTITY_BASE}/telegram/link`, token, 'DELETE'),
  );
}

/** Requests a registration or password recovery OTP challenge.
 * @param email Email address used for the request.
 * @param password Password used for authentication.
 * @returns Promise that settles when the OTP email request is accepted.
 */
export function requestOtpChallenge(
  email: string,
  password?: string,
): Promise<void> {
  if (password !== undefined) {
    return api<void>(`${IDENTITY_BASE}/registration/request`, '', 'POST', {
      email,
      password,
      name: email.split('@')[0]?.slice(0, 100),
    });
  }
  return api<void>(`${IDENTITY_BASE}/password/reset/request`, '', 'POST', {
    email,
  });
}

/** Confirms an OTP challenge for registration or password reset.
 * @param email Email address used for the request.
 * @param code One-time verification code.
 * @param newPassword New account password.
 * @returns Result of type `Promise<unknown>`.
 */
export function confirmOtpChallenge(
  email: string,
  code: string,
  newPassword?: string,
): Promise<unknown> {
  if (newPassword !== undefined) {
    return api(`${IDENTITY_BASE}/password/reset/confirm`, '', 'POST', {
      email,
      code,
      newPassword,
    });
  }
  return api(`${IDENTITY_BASE}/registration/confirm`, '', 'POST', {
    email,
    code,
  });
}

/** Revokes the current session or all sessions of the authenticated account.
 * @param token Session token for the authenticated request.
 * @param allDevices Whether to revoke every session for this account.
 * @returns Promise that settles when the operation finishes.
 */
export function logoutSession(
  token: string,
  allDevices: boolean,
): Promise<void> {
  return api(`${IDENTITY_BASE}/logout`, token, 'POST', { allDevices });
}

/** Lists all active non-revoked sessions owned by the authenticated account.
 * @param token Session token for the authenticated request.
 * @returns Active sessions ordered from newest to oldest.
 */
export function fetchActiveSessions(
  token: string,
): Promise<ApiActiveSessionDto[]> {
  return api<ApiActiveSessionDto[]>(`${IDENTITY_BASE}/sessions`, token);
}

/** Revokes one specific session owned by the authenticated account.
 * @param token Session token for the authenticated request.
 * @param sessionId Target session UUID to revoke.
 * @returns Promise settling when the session is revoked.
 */
export function revokeActiveSession(
  token: string,
  sessionId: string,
): Promise<void> {
  return api(`${IDENTITY_BASE}/sessions/${sessionId}`, token, 'DELETE');
}

/** Revokes all other active sessions while keeping the caller's current session active.
 * @param token Session token for the authenticated request.
 * @returns Promise settling when all other sessions are revoked.
 */
export function revokeOtherActiveSessions(token: string): Promise<void> {
  return api(`${IDENTITY_BASE}/sessions?keepCurrent=true`, token, 'DELETE');
}

/** Updates the authenticated user's password and revokes sessions.
 * @param token Session token for the authenticated request.
 * @param currentPassword Current account password.
 * @param newPassword New account password.
 * @returns Promise that settles when the operation finishes.
 */
export function updatePassword(
  token: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  return api(`${IDENTITY_BASE}/password`, token, 'PUT', {
    currentPassword,
    newPassword,
  });
}

/** Updates the authenticated user's display name.
 * @param token Session token for the authenticated request.
 * @param name Display name.
 * @returns Result of the operation.
 */
export async function updateProfileName(
  token: string,
  name: string,
): Promise<LocalAccount> {
  return mapApiProfile(
    await api<ApiProfileDto>(`${IDENTITY_BASE}/profile`, token, 'PUT', {
      name,
    }),
  );
}

/** Uploads a cropped avatar image blob via multipart/form-data and returns the updated profile.
 * @param token Session token for the authenticated request.
 * @param blob Cropped image blob (WebP, JPEG or PNG, <= 128 KiB).
 * @returns Updated LocalAccount profile including avatarUpdatedAt.
 */
export async function uploadAvatar(
  token: string,
  blob: Blob,
): Promise<LocalAccount> {
  const form = new FormData();
  const ext =
    blob.type === 'image/jpeg'
      ? 'jpg'
      : blob.type === 'image/png'
        ? 'png'
        : 'webp';
  form.append('file', blob, `avatar.${ext}`);
  const response = await fetch(
    resolveApiUrl(`${IDENTITY_BASE}/profile/avatar`),
    {
      method: 'PUT',
      ...sessionRequest(token),
      body: form,
    },
  );
  if (!response.ok) {
    const problem = (await response
      .json()
      .catch(
        /** Swallow non-JSON error body. @returns Null. */ () => null,
      )) as { detail?: string; title?: string } | null;
    throw new ApiError(
      response.status,
      problem?.detail ??
        problem?.title ??
        `Yêu cầu thất bại (${response.status}).`,
    );
  }
  const dto = (await response.json()) as ApiProfileDto;
  return mapApiProfile(dto);
}

/** Deletes the authenticated user's stored avatar image.
 * @param token Session token for the authenticated request.
 * @returns Promise settling when deletion completes.
 */
export function deleteAvatar(token: string): Promise<void> {
  return api<void>(`${IDENTITY_BASE}/profile/avatar`, token, 'DELETE');
}

/** Fetches the authenticated user's avatar binary blob, returning null on 404.
 * @param token Session token for the authenticated request.
 * @returns Image Blob or null when the account has no stored avatar.
 */
export async function fetchAvatarBlob(token: string): Promise<Blob | null> {
  const response = await fetch(
    resolveApiUrl(`${IDENTITY_BASE}/profile/avatar`),
    {
      method: 'GET',
      ...sessionRequest(token),
    },
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      `Yêu cầu thất bại (${response.status}).`,
    );
  }
  return await response.blob();
}

/** Searches Moderator Portal user accounts by name or email substring.
 * @param token Session token for the authenticated request.
 * @param query Search query string.
 * @returns Matching user accounts.
 */
export async function searchModerationAccounts(
  token: string,
  query: string,
): Promise<LocalAccount[]> {
  const params = new URLSearchParams({ query: query.trim() });
  const accounts = await api<ApiProfileDto[]>(
    `${MOD_BASE}/accounts?${params.toString()}`,
    token,
  );
  return accounts.map(mapApiProfile);
}

/** Loads Moderator Portal user directory and lock/unlock history concurrently.
 * @param token Session token for the authenticated request.
 * @returns Moderator directory accounts and lock/unlock history actions.
 */
export async function fetchModerationDirectory(token: string): Promise<{
  accounts: LocalAccount[];
  actions: ModAction[];
  activity: AccountActivity[];
  alerts: AccountAlert[];
}> {
  const [accounts, history, activity, alerts] = await Promise.all([
    api<ApiProfileDto[]>(`${MOD_BASE}/accounts`, token),
    api<ApiModHistoryDto[]>(`${MOD_BASE}/history`, token),
    fetchModerationActivity(token),
    fetchModerationAlerts(token),
  ]);

  return {
    accounts: accounts.map(mapApiProfile),
    activity,
    alerts,
    actions: history.map(
      /** Transforms one element for the caller. @param entry Ledger entry. @param index Zero-based position in the input array. @returns Transformed element. */ (
        entry,
        index,
      ) => ({
        id: `${entry.createdAt}:${index}`,
        actorId: entry.modId,
        targetId: entry.userId,
        actorName: entry.modName ?? undefined,
        actorEmail: entry.modEmail ?? undefined,
        targetName: entry.userName ?? undefined,
        targetEmail: entry.userEmail ?? undefined,
        type: entry.locked ? ('lock' as const) : ('unlock' as const),
        reason: entry.reason,
        at: entry.createdAt,
      }),
    ),
  };
}

/** Applies a moderator lock or unlock decision to a target User account.
 * @param token Session token for the authenticated request.
 * @param targetId ID of the target record.
 * @param locked Whether the target account should be locked.
 * @param reason Reason for the moderation decision.
 * @returns Promise that settles when the operation finishes.
 */
export function setModerationAccountLock(
  token: string,
  targetId: string,
  locked: boolean,
  reason: string,
): Promise<void> {
  return api(`${MOD_BASE}/accounts/${targetId}/lock`, token, 'PUT', {
    locked,
    reason,
  });
}

export interface ApiUserActivityDto {
  id: string;
  accountId: string;
  event: AccountActivity['event'];
  category: AccountActivity['category'];
  occurredAt: string;
  device: string;
  ipAddress: string;
  accountName?: string | null;
  accountEmail?: string | null;
}

export interface ApiModAlertDto {
  id: string;
  accountId: string;
  kind: AccountAlert['type'];
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  status: AccountAlert['status'];
  resolvedByModId?: string | null;
  resolutionReason?: string | null;
  resolvedAt?: string | null;
  accountName?: string | null;
  accountEmail?: string | null;
  accountLocked?: boolean | null;
}

/** Fetches sanitized user activity logs for the Moderator Portal (FR-1-12 / U109).
 * @param token Moderator JWT session token.
 * @param userId Optional target User ID filter.
 * @param eventKind Optional event kind filter.
 * @returns Sanitized activity list mapped to frontend models.
 */
export async function fetchModerationActivity(
  token: string,
  userId?: string,
  eventKind?: AccountActivity['event'],
): Promise<AccountActivity[]> {
  const params = new URLSearchParams();
  if (userId) params.set('userId', userId);
  if (eventKind) params.set('eventKind', eventKind);
  const query = params.size > 0 ? `?${params.toString()}` : '';
  const rows = await api<ApiUserActivityDto[]>(
    `${MOD_BASE}/activity${query}`,
    token,
  );
  return rows.map(
    /** Maps one API activity DTO to the frontend AccountActivity model.
     * @param row Sanitized server activity record.
     * @returns Mapped AccountActivity entry.
     */
    (row) => ({
      id: row.id,
      accountId: row.accountId,
      event: row.event,
      category: row.category,
      at: row.occurredAt,
      device: row.device,
      address: row.ipAddress,
      ...(row.accountName ? { accountName: row.accountName } : {}),
      ...(row.accountEmail ? { accountEmail: row.accountEmail } : {}),
    }),
  );
}

/** Fetches aggregated security anomaly alerts for the Moderator Portal (FR-1-13 / U110).
 * @param token Moderator JWT session token.
 * @param status Optional alert status filter.
 * @returns Security alert list mapped to frontend models.
 */
export async function fetchModerationAlerts(
  token: string,
  status?: AccountAlert['status'],
): Promise<AccountAlert[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const rows = await api<ApiModAlertDto[]>(`${MOD_BASE}/alerts${query}`, token);
  return rows.map(
    /** Maps one API alert DTO to the frontend AccountAlert model.
     * @param row Aggregated server alert record.
     * @returns Mapped AccountAlert entry.
     */
    (row) => ({
      id: row.id,
      accountId: row.accountId,
      type: row.kind,
      count: row.count,
      at: row.lastSeenAt,
      status: row.status,
      ...(row.resolutionReason ? { reason: row.resolutionReason } : {}),
      ...(row.resolvedByModId ? { resolvedBy: row.resolvedByModId } : {}),
      ...(row.resolvedAt ? { resolvedAt: row.resolvedAt } : {}),
      ...(row.accountName ? { accountName: row.accountName } : {}),
      ...(row.accountEmail ? { accountEmail: row.accountEmail } : {}),
      ...(typeof row.accountLocked === 'boolean'
        ? { accountLocked: row.accountLocked }
        : {}),
    }),
  );
}

/** Submits a moderator lock or dismiss resolution for a security alert (FR-1-13 / U110).
 * @param token Moderator JWT session token.
 * @param alertId Target security alert ID.
 * @param decision Moderator decision ('lock' or 'dismiss').
 * @param reason Mandatory moderation reason.
 * @returns Promise that settles when the resolution completes.
 */
export function resolveModerationAlert(
  token: string,
  alertId: string,
  decision: 'lock' | 'dismiss',
  reason: string,
): Promise<void> {
  return api(
    `${MOD_BASE}/alerts/${encodeURIComponent(alertId)}/resolution`,
    token,
    'PUT',
    {
      decision,
      reason,
    },
  );
}

/** Request a session-bound email OTP. @param token Active session. @param email Target address. @returns Delivery acceptance. */
export function requestEmailLink(token: string, email: string): Promise<void> {
  return api<void>(`${IDENTITY_BASE}/email/link/request`, token, 'POST', {
    email,
  });
}

/** Attach a verified sign-in method. @param token Active session. @param proof OTP or Google ID token. @returns Updated account. */
export async function linkIdentity(
  token: string,
  proof:
    | { credential: string }
    | { email: string; code: string; newPassword?: string },
): Promise<LocalAccount> {
  const path = 'credential' in proof ? 'google/link' : 'email/link/confirm';
  return mapApiProfile(
    await api<ApiProfileDto>(`${IDENTITY_BASE}/${path}`, token, 'POST', proof),
  );
}
