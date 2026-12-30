/** Purpose: Keep web deployment policies identical except for their allowed API origins. */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const stagingApi = 'https://api-staging.pumo.uk';
const stagingFallback = 'https://pumo-api-staging.onrender.com';
const productionApi = 'https://api.pumo.uk';
const fallbackApi =
  'https://pumo-api-my.happysand-b5c70123.malaysiawest.azurecontainerapps.io';

/** Read a deployment file from the web public directory. @param name File name. @returns File contents. */
function readPublicFile(name: string): string {
  return readFileSync(
    new URL(`../../../public/${name}`, import.meta.url),
    'utf8',
  );
}

test(
  'web policies restrict connections and images and differ only by API origin',
  /** Check both source lists and the remaining directives. @returns Nothing. */ () => {
    const staging = readPublicFile('_headers').match(
      /^\s*Content-Security-Policy:\s*(.+)$/m,
    )![1]!;
    const production: string = JSON.parse(
      readPublicFile('staticwebapp.config.json'),
    ).globalHeaders['Content-Security-Policy'];

    for (const [policy, origins] of [
      [staging, [stagingApi, stagingFallback]],
      [production, [productionApi, fallbackApi]],
    ] as const) {
      expect(
        policy.match(/(?:^|;)\s*connect-src\s+([^;]+)/)?.[1]?.split(/\s+/),
      ).toEqual(["'self'", ...origins, 'https://accounts.google.com/gsi/']);
      expect(
        policy.match(/(?:^|;)\s*img-src\s+([^;]+)/)?.[1]?.split(/\s+/),
      ).toEqual(["'self'", 'data:', 'blob:']);
    }
    expect(
      staging.replace(
        [stagingApi, stagingFallback].join(' '),
        [productionApi, fallbackApi].join(' '),
      ),
    ).toBe(production);
  },
);
