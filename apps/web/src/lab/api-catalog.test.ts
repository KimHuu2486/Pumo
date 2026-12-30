/** Purpose: Keep published examples aligned with the checked-in schemas. */
import { describe, expect, it } from 'vitest';
import spec from '../../../pumi-agent/contracts/v1/openapi.json';
import { agent, core } from './api-catalog';

describe(
  'Lab reference',
  /** Check contract coverage and samples. @returns Nothing. */ () => {
    it(
      'covers all registered Core methods and paths',
      /** Compare the catalog to .NET route declarations. @returns Nothing. */ () => {
        const files = import.meta.glob<string>(
          ['../../../modules/*/*.API/*Endpoints.cs', '../../../Program.cs'],
          { eager: true, query: '?raw', import: 'default' },
        );
        const expected = new Set<string>();
        for (const source of Object.values(files)) {
          let prefix = '';
          for (const [, method, path] of source.matchAll(
            /\.Map(Group|Get|Post|Put|Patch|Delete)\(\s*"([^"]*)"/g,
          )) {
            if (method === 'Group') {
              if (path) prefix = path;
              continue;
            }
            const route = (
              path?.startsWith('/api/') ? path : prefix + path
            ).replaceAll(':guid', '');
            if (route.startsWith('/api/v1/') || route.startsWith('/health'))
              expected.add(method!.toUpperCase() + ' ' + route);
          }
        }
        const actual = new Set<string>();
        for (const e of core) actual.add(e.method + ' ' + e.path);
        expect(actual).toEqual(expected);
      },
    );

    it(
      'includes every internal route and only its documented error codes',
      /** Compare paths and response keys. @returns Nothing. */ () => {
        expect(
          agent.map(
            /** Read the documented route. @param item Operation. @returns Path. */ (
              item,
            ) => item.path,
          ),
        ).toEqual(Object.keys(spec.paths));
        for (const item of agent) {
          const { post } = spec.paths[item.path as keyof typeof spec.paths];
          expect(['200', ...Object.keys(item.errors ?? {})]).toEqual(
            Object.keys(post.responses),
          );
          expect(Object.keys(item.headers ?? {})).toEqual([
            'traceparent',
            'X-Pumi-Operation-Id',
            'X-Pumi-Deadline-Ms',
          ]);
        }
      },
    );

    it(
      'describes the fields shown in request and response examples',
      /** Compare the displayed top-level properties. @returns Nothing. */ () => {
        const seen = new Set<string>();
        for (const entry of [...core, ...agent]) {
          const route = entry.method + ' ' + entry.path;
          expect(seen.has(route)).toBe(false);
          seen.add(route);
          for (const [sample, fields] of [
            [entry.body, entry.request],
            [entry.result, entry.response],
          ] as const) {
            if (!sample) continue;
            const keys = Object.keys(fields ?? {}).filter(
              /** Exclude nested fields. @param key Field path. @returns Top-level flag. */ (
                key,
              ) => !key.includes('.'),
            );
            expect(
              Object.keys(Array.isArray(sample) ? sample[0] : sample).sort(),
              route,
            ).toEqual(keys.sort());
          }
        }
      },
    );
  },
);
