/** Purpose: Define the shared health response contract. Input: API payloads. Output: validated health data. */
import { z } from 'zod';
export const healthResponseSchema = z.object({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export * from './prototype.js';
