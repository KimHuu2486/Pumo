/** Purpose: Validate server environment. Input: process environment. Output: typed configuration. */
import { z } from 'zod';
const environmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('127.0.0.1'),
});
/** Validate application settings without printing environment values. @param environment Environment mapping. @returns Validated host and port. */
export function readEnvironment(
  environment: NodeJS.ProcessEnv,
): z.infer<typeof environmentSchema> {
  const result = environmentSchema.safeParse(environment);
  if (!result.success) throw new Error('Invalid server configuration');
  return result.data;
}
