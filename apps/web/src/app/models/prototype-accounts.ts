/** Purpose: Describe and validate the local identity registry without financial data. */
import { z } from 'zod';
export const passwordVerifierSchema = z
  .object({
    salt: z.string(),
    verifier: z.string(),
    iterations: z.literal(100000),
  })
  .strict();
export type PasswordVerifier = z.infer<typeof passwordVerifierSchema>;
export const localAccountSchema = z
  .object({
    id: z.string(),
    email: z.email(),
    name: z.string().min(1).max(100),
    role: z.enum(['user', 'mod']),
    status: z.enum(['active', 'locked']),
    password: passwordVerifierSchema.nullable(),
    google: z.boolean(),
    zalo: z.boolean().optional(),
    telegram: z.boolean().optional(),
    hasPassword: z.boolean().optional(),
    sessionGeneration: z.number().int().nonnegative(),
    avatar: z.string().optional(),
    avatarUpdatedAt: z.string().nullable().optional(),
    phone: z.string().max(20).optional(),
    currency: z.literal('VND'),
    locale: z.literal('vi'),
  })
  .strict();
export type LocalAccount = z.infer<typeof localAccountSchema>;
export const localSessionSchema = z
  .object({
    id: z.string(),
    token: z.string(),
    accountId: z.string(),
    generation: z.number().int().nonnegative(),
    deviceLabel: z.string().max(120).optional(),
    createdAt: z.string(),
    expiresAt: z.string(),
  })
  .strict();
export type LocalSession = z.infer<typeof localSessionSchema>;
export const otpChallengeSchema = z
  .object({
    id: z.string(),
    kind: z.enum(['registration', 'recovery']),
    email: z.email(),
    password: passwordVerifierSchema.nullable(),
    codeVerifier: z.string(),
    expiresAt: z.string(),
    windowStart: z.string(),
    sends: z.number().int().min(1).max(3),
    attempts: z.number().int().min(0).max(3),
    used: z.boolean(),
  })
  .strict();
export type OtpChallenge = z.infer<typeof otpChallengeSchema>;
export const accountActivitySchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    event: z.enum([
      'login-success',
      'login-failure',
      'logout',
      'password-change',
      'password-reset',
      'profile-update',
      'business',
      'rate-limited',
    ]),
    category: z.enum([
      'authentication',
      'profile',
      'security',
      'wallet',
      'transaction',
      'planning',
      'schedule',
      'notification',
      'pumi',
    ]),
    at: z.string(),
    device: z.string().min(1).max(160),
    address: z.string().min(1).max(64),
    accountName: z.string().optional(),
    accountEmail: z.string().optional(),
  })
  .strict();
export type AccountActivity = z.infer<typeof accountActivitySchema>;
export const modActionSchema = z
  .object({
    id: z.string(),
    actorId: z.string(),
    targetId: z.string(),
    actorName: z.string().optional(),
    actorEmail: z.string().optional(),
    targetName: z.string().optional(),
    targetEmail: z.string().optional(),
    type: z.enum(['lock', 'unlock', 'dismiss']),
    reason: z.string().min(1).max(500),
    at: z.string(),
  })
  .strict();
export type ModAction = z.infer<typeof modActionSchema>;
export const accountAlertSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    type: z.enum(['repeated-login-failure', 'rate-limit-exceeded']),
    count: z.number().int().positive().optional(),
    at: z.string(),
    status: z.enum(['pending', 'locked', 'dismissed']),
    reason: z.string().optional(),
    resolvedBy: z.string().optional(),
    resolvedAt: z.string().optional(),
    accountName: z.string().optional(),
    accountEmail: z.string().optional(),
    accountLocked: z.boolean().optional(),
  })
  .strict();
export type AccountAlert = z.infer<typeof accountAlertSchema>;
export const identityStateSchema = z
  .object({
    accounts: z.array(localAccountSchema),
    sessions: z.array(localSessionSchema),
    challenges: z.array(otpChallengeSchema),
    activity: z.array(accountActivitySchema),
    modActions: z.array(modActionSchema),
    alerts: z.array(accountAlertSchema),
  })
  .strict();
export type IdentityState = z.infer<typeof identityStateSchema>;
export type ModDirectoryEntry = Pick<
  LocalAccount,
  'id' | 'email' | 'name' | 'status'
>;
export interface ModWorkspaceData {
  users: ModDirectoryEntry[];
  activity: AccountActivity[];
  actions: ModAction[];
  alerts: AccountAlert[];
}
