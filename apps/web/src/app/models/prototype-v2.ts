/** Purpose: Validate the complete local phase 2 envelope while retaining the phase 1 reader and owner ledgers. */
import { z } from 'zod';
import { identityStateSchema } from './prototype-accounts.js';
import { ledgerStateSchema, type LedgerState } from './prototype-ledger.js';
import type { PrototypeState } from './prototype.js';
export const phase2StateSchema = z
  .object({
    version: z.literal(2),
    revision: z.number().int().nonnegative(),
    identities: identityStateSchema,
    ledgers: z.record(z.string(), ledgerStateSchema),
    importedV1: z.object({ checksum: z.string() }).optional(),
  })
  .strict()
  .superRefine(checkOwners);
export type Phase2State = z.infer<typeof phase2StateSchema>;
export type FinancialSnapshot = PrototypeState | LedgerState;
/** Reject foreign ledger owners or duplicate account IDs before persisting. @param state Candidate envelope. @param context Validation errors. @returns Nothing. */
function checkOwners(
  state: {
    identities: z.infer<typeof identityStateSchema>;
    ledgers: Record<string, LedgerState>;
  },
  context: z.RefinementCtx,
): void {
  const ids = new Set<string>();
  let invalid = false;
  for (const account of state.identities.accounts) {
    if (ids.has(account.id)) invalid = true;
    ids.add(account.id);
    if (
      account.role === 'user' &&
      state.ledgers[account.id]?.profile.id !== account.id
    )
      invalid = true;
    if (account.role === 'mod' && state.ledgers[account.id]) invalid = true;
  }
  for (const [id, ledger] of Object.entries(state.ledgers))
    if (!ids.has(id) || ledger.profile.id !== id) invalid = true;
  if (invalid)
    context.addIssue({
      code: 'custom',
      message: 'Chủ sở hữu sổ tài chính không hợp lệ',
    });
}
