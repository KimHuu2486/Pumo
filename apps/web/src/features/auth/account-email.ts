/** Purpose: Keep internal sign-in addresses out of account labels. */

/** Identify the provider behind a placeholder address.
 * @param email Address from the account or profile.
 * @returns Provider name for a placeholder, otherwise null.
 */
export function syntheticEmailProvider(
  email: string,
): 'Zalo' | 'Telegram' | null {
  const normalized = email.trim().toLowerCase();
  if (normalized.endsWith('@zalo.pumo.invalid')) return 'Zalo';
  if (normalized.endsWith('@telegram.pumo.invalid')) return 'Telegram';
  return null;
}
