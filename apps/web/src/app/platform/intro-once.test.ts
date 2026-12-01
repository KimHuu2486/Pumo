/** Purpose: Verify one-time session intro gating handles first call, repeated call, null storage and storage exceptions. */
import { describe, expect, test } from 'vitest';
import { shouldPlayIntro } from './intro-once';

/** Build an in-memory Storage subset for deterministic unit tests. @returns Minimal getItem/setItem store. */
function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map<string, string>();
  return {
    /** Read stored value. @param key Storage key. @returns Stored value or null. */
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    /** Persist value. @param key Storage key. @param value Value string. @returns Nothing. */
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

describe('shouldPlayIntro', /** Groups session intro helper cases. @returns Nothing. */ () => {
  test('returns true once per key then false', /** Verifies first invocation returns true, subsequent returns false, and separate keys are independent. @returns Nothing. */ () => {
    const storage = createMemoryStorage();
    expect(shouldPlayIntro('pumo.overview.intro', storage)).toBe(true);
    expect(shouldPlayIntro('pumo.overview.intro', storage)).toBe(false);
    expect(shouldPlayIntro('pumo.other.intro', storage)).toBe(true);
  });

  test('returns false when storage is null or throws', /** Verifies private/blocked storage safely suppresses intro animations. @returns Nothing. */ () => {
    expect(shouldPlayIntro('pumo.overview.intro', null)).toBe(false);
    const broken: Pick<Storage, 'getItem' | 'setItem'> = {
      /** Throw on read. @returns Never returns. */
      getItem(): string | null {
        throw new Error('QuotaExceeded');
      },
      /** Throw on write. @returns Never returns. */
      setItem(): void {
        throw new Error('QuotaExceeded');
      },
    };
    expect(shouldPlayIntro('pumo.overview.intro', broken)).toBe(false);
  });
});
