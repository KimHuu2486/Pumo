/** Purpose: Project financial-data-free moderator workspace views without pulling sandbox account seed credentials into production chunks. */
import type {
  IdentityState,
  LocalAccount,
  ModDirectoryEntry,
  ModWorkspaceData,
} from '../models/index';

/** Resolve an unexpired, active, current-generation local session.
 * @param state Registry.
 * @param token Current tab token.
 * @param now Current timestamp.
 * @returns Account or null.
 */
export function resolveAccountSession(
  state: IdentityState,
  token: string | null | undefined,
  now: string,
): LocalAccount | null {
  const session = state.sessions.find(
    /** Match a live token. @param entry Session row. @returns Match flag. */ (
      entry,
    ) => entry.token === token && Date.parse(entry.expiresAt) > Date.parse(now),
  );
  if (!session) return null;
  return (
    state.accounts.find(
      /** Match active owner and generation. @param account Registry account. @returns Match flag. */ (
        account,
      ) =>
        account.id === session.accountId &&
        account.status === 'active' &&
        account.sessionGeneration === session.generation,
    ) ?? null
  );
}

/** Project a safe Mod directory.
 * @param state Registry.
 * @returns User-only public account metadata.
 */
export function selectModDirectory(state: IdentityState): ModDirectoryEntry[] {
  return state.accounts
    .filter(
      /** Keep Users. @param account Registry row. @returns Role flag. */ (
        account,
      ) => account.role === 'user',
    )
    .map(
      /** Pick allowlisted fields. @param account User account. @returns Directory row. */ ({
        id,
        email,
        name,
        status,
      }) => ({ id, email, name, status }),
    );
}

/** Projects directory data after the caller has verified the moderator session.
 * @param state State used by this operation.
 * @returns Result of type `ModWorkspaceData`.
 */
export function projectModWorkspace(state: IdentityState): ModWorkspaceData {
  return structuredClone({
    users: selectModDirectory(state),
    activity: state.activity,
    actions: state.modActions,
    alerts: state.alerts,
  });
}

/** Authorize and project Mod-only views.
 * @param state Registry.
 * @param token Current session.
 * @param now Current timestamp.
 * @returns DTO without credentials, sessions or financial fields.
 */
export function selectModWorkspace(
  state: IdentityState,
  token: string,
  now: string,
): ModWorkspaceData | null {
  if (resolveAccountSession(state, token, now)?.role !== 'mod') return null;
  return projectModWorkspace(state);
}
