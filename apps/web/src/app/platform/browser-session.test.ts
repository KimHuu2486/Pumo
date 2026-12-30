/** Purpose: Check that the browser session marker never becomes a bearer credential. */
import { expect, test } from 'vitest';
import {
  usesBrowserSession,
  sessionRequest,
  markerExpiry,
} from './browser-session';

test(
  'first-party sessions use only the matching API',
  /** Verifies exact origin pairs. @returns Nothing. */ () => {
    expect(usesBrowserSession('https://pumo.uk', 'https://api.pumo.uk')).toBe(
      true,
    );
    expect(
      usesBrowserSession('https://mod.pumo.uk', 'https://api.pumo.uk'),
    ).toBe(true);
    expect(
      usesBrowserSession(
        'https://staging.pumo.uk',
        'https://api-staging.pumo.uk',
      ),
    ).toBe(true);
    expect(
      usesBrowserSession(
        'https://mod.staging.pumo.uk',
        'https://api-staging.pumo.uk',
      ),
    ).toBe(true);
    expect(
      usesBrowserSession('https://staging.pumo.uk', 'https://api.pumo.uk'),
    ).toBe(false);
    expect(
      usesBrowserSession('https://mod.staging.pumo.uk', 'https://api.pumo.uk'),
    ).toBe(false);
    expect(
      usesBrowserSession('https://pumo.uk.example.com', 'https://api.pumo.uk'),
    ).toBe(false);
  },
);

test(
  'cookie markers restore expiry without a readable JWT',
  /** Verifies transport settings. @returns Nothing. */ () => {
    const marker = 'cookie:0123456789abcdef0123456789abcdef:1800000000';
    expect(markerExpiry(marker)).toBe(new Date(1800000000000).toISOString());
    expect(sessionRequest(marker)).toEqual({
      credentials: 'include',
      headers: { 'X-Pumo-Session': marker },
    });
    expect(sessionRequest('legacy').headers).toEqual({
      Authorization: 'Bearer legacy',
    });
  },
);
