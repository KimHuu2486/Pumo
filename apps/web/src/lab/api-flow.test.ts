/** Purpose: Check per-operation walkthroughs against catalog boundaries. */
import { expect, it } from 'vitest';
import { core, agent } from './api-catalog';
import { apiFlow } from './api-flow';

it(
  'shows the selected method, route and success result for every operation',
  /** Check request and response pairing. @returns Nothing. */ () => {
    for (const e of [...core, ...agent]) {
      const steps = apiFlow(e);
      expect(steps[0]?.detail).toContain(e.method + ' ' + e.path);
      expect(steps.at(-1)).toMatchObject({
        from: steps[0]?.to,
        to: steps[0]?.from,
      });
      expect(steps.at(-1)?.label).toMatch(
        new RegExp(
          '^' + (e.status ?? (e.result === undefined ? 204 : 200)) + ' ',
        ),
      );
    }
  },
);
it(
  'separates internal, webhook and health operations from user sessions',
  /** Verify special authentication and storage boundaries. @returns Nothing. */ () => {
    for (const e of [...core, ...agent]) {
      const steps = apiFlow(e);
      const targets = steps.map(
        /** List participants. @returns Receiver. */ ({ to }) => to,
      );
      if (
        e.headers ||
        e.auth === 'public' ||
        e.auth === 'sepay' ||
        e.auth === 'xepay'
      )
        expect(
          steps.map(
            /** Collect action names. @returns Label. */ ({ label }) => label,
          ),
        ).not.toContain('Xác thực phiên');
      if (e.headers)
        expect(new Set(targets)).toEqual(new Set(['Pumi', 'Pumi Agent']));
      if (e.group === 'Health')
        expect(targets.includes('PostgreSQL')).toBe(e.path.endsWith('/ready'));
      if (e.path.endsWith('/drafts/text'))
        expect(targets).not.toContain('Ledger');
      if (e.path.endsWith('/drafts/{id}/confirmation'))
        expect(targets).toContain('Ledger');
    }
  },
);
