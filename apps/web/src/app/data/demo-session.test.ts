/** Purpose: Verify local marker authentication does not persist passwords. */
import { it, expect } from 'vitest';
import { DemoSession } from './demo-session';
/** Verify login and logout. @returns Nothing. */
function verifySession() {
  const values = new Map<string, string>();
  const session = new DemoSession({ getItem, setItem, removeItem });
  /** Read key. @param key Key. @returns Value. */
  function getItem(key: string) {
    return values.get(key) ?? null;
  }
  /** Write key. @param key Key. @param value Value. @returns Nothing. */
  function setItem(key: string, value: string) {
    values.set(key, value);
  }
  /** Remove key. @param key Key. @returns Nothing. */
  function removeItem(key: string) {
    values.delete(key);
  }
  expect(session.login('kimhuu@example.com', 'bad')).toBe(false);
  expect(session.read()).toBe(false);
  expect(session.login(' KIMHUU@EXAMPLE.COM ', 'PumoDemo!2026')).toBe(true);
  expect([...values.values()]).toEqual(['demo-kim-huu']);
  session.logout();
  expect(session.read()).toBe(false);
}
it('saves only the profile marker and removes it on logout', verifySession);
