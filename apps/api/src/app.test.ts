/** Purpose: Verify HTTP health and environment validation. Input: isolated requests. Output: assertions. */
import { once } from 'node:events';
import { test, expect } from 'vitest';
import { createApp } from './app.js';
import { readEnvironment } from './env.js';
/** Exercise health over a real loopback socket. @returns Completion after server cleanup. */
async function verifyHealth(): Promise<void> {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing server address');
    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(response.headers.has('x-powered-by')).toBe(false);
  } finally {
    server.close();
    await once(server, 'close');
  }
}
/** Reject invalid server ports and validate defaults. @returns Nothing. */
function verifyEnvironment(): void {
  expect(readEnvironment({})).toEqual({ HOST: '127.0.0.1', PORT: 3001 });
  expect(invalidConfiguration).toThrow('Invalid server configuration');
}
/** Supply an invalid port. @returns No value because validation throws. */
function invalidConfiguration(): void {
  readEnvironment({ PORT: '0' });
}
test('serves the health contract', verifyHealth);
test('validates server configuration', verifyEnvironment);
