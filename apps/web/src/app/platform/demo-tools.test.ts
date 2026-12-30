/** Purpose: Verify that sandbox demo tools can only be enabled outside API mode. */
import { describe, expect, test } from 'vitest';
import { resolveDemoTools } from './demo-tools';

describe(
  'resolveDemoTools',
  /** Groups demo tool gating checks. @returns Nothing. */ () => {
    test(
      'enables the tools in the sandbox when any query asks for them',
      /** Checks page and hash queries. @returns Nothing. */ () => {
        expect(resolveDemoTools(false, ['?demoTools=1'])).toBe(true);
        expect(
          resolveDemoTools(false, ['', new URLSearchParams('demoTools=1')]),
        ).toBe(true);
      },
    );

    test(
      'stays off in the sandbox without the exact flag',
      /** Checks absent and other values. @returns Nothing. */ () => {
        expect(
          resolveDemoTools(false, ['', new URLSearchParams('demoTools=true')]),
        ).toBe(false);
      },
    );

    test(
      'never enables the tools in API mode',
      /** Checks production gating against both query forms. @returns Nothing. */ () => {
        expect(
          resolveDemoTools(true, [
            '?demoTools=1',
            new URLSearchParams('demoTools=1'),
          ]),
        ).toBe(false);
      },
    );
  },
);
