/** Purpose: Define the shared health response contract. Input: API payloads. Output: validated health data. */
import { z } from 'zod';
export const healthResponseSchema = z.object({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export * from './prototype.js';
export * from './prototype-accounts.js';
export * from './prototype-planning.js';
export * from './prototype-ledger.js';
export * from './prototype-v2.js';
