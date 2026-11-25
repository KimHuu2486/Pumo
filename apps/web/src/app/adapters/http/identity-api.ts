/** Purpose: Encapsulate Identity & Moderation bounded-context HTTP API calls. */
import { api } from '../../data/api-client';
import type { LocalAccount, ModAction } from '../../models/index';
import { detectDeviceLabel } from '../../platform/device-label';

const IDENTITY_BASE = '/api/v1/identity';
const MOD_BASE = '/api/v1/mod';

export interface ApiProfileDto {
  id: string;
  email: string;
  name: string;
  role: 'User' | 'Mod';
  locked: boolean;
  google?: boolean;
  hasPassword?: boolean;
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
      name: email.split('@')[0]?.slice(0, 80),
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

/** Loads Moderator Portal user directory and lock/unlock history concurrently.
 * @param token Session token for the authenticated request.
 * @returns Result of the operation.
 */
export async function fetchModerationDirectory(token: string): Promise<{
  accounts: LocalAccount[];
  actions: ModAction[];
}> {
  const [accounts, history] = await Promise.all([
    api<ApiProfileDto[]>(`${MOD_BASE}/accounts`, token),
    api<ApiModHistoryDto[]>(`${MOD_BASE}/history`, token),
  ]);

  return {
    accounts: accounts.map(mapApiProfile),
    actions: history.map(
      /** Transforms one element for the caller. @param entry Ledger entry. @param index Zero-based position in the input array. @returns Transformed element. */ (
        entry,
        index,
      ) => ({
        id: `${entry.createdAt}:${index}`,
        actorId: entry.modId,
        targetId: entry.userId,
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
