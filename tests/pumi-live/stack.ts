/** Purpose: Own the disposable API hosts and Agent, keeping only sanitized cross-service spans. */
import {
  spawn,
  execFileSync,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect } from '@playwright/test';

export const password = 'Live1!' + randomUUID();
const LIVE_TOKEN = randomUUID();
type Span = {
  server: string;
  provider?: string;
  path: string;
  trace: string;
  id: string;
  parent?: string;
  durationMs: number;
};
const spans: Span[] = [];
const signals = new Set<string>();
let api: ChildProcessWithoutNullStreams;
let agent: ChildProcessWithoutNullStreams;

/** Collect only test markers from a child. @param child Fixture process. @returns Nothing. */
function observe(child: ChildProcessWithoutNullStreams) {
  child.stderr.on(
    'data',
    /** Report startup failures. @param data Diagnostic bytes. @returns Nothing. */ (
      data,
    ) => {
      console.error(data.toString());
    },
  );
  createInterface({ input: child.stdout }).on(
    'line',
    /** Read a sanitized event. @param line Output line. @returns Nothing. */ (
      line,
    ) => {
      if (line.startsWith('SPAN ')) spans.push(JSON.parse(line.slice(5)));
      if (
        [
          'LIVE_READY',
          'REPLICA_READY',
          'MODEL_WAITING',
          'DB_VERIFIED',
        ].includes(line)
      )
        signals.add(line);
    },
  );
}

/** Start both servers for a single isolated run. @returns Promise resolving when both are ready. */
export async function start() {
  if (!process.env.PUMO_TEST_POSTGRES)
    throw new Error('Set PUMO_TEST_POSTGRES to an isolated test database');
  const python = resolve(
    'apps/pumi-agent/.venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
  );
  agent = spawn(python, ['-B', 'tests/pumi-live/agent.py'], {
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      PYTHONPATH: resolve('apps/pumi-agent/src'),
      LIVE_TOKEN,
    },
  });
  observe(agent);
  api = spawn('dotnet', ['tests/pumi-live/bin/Debug/net10.0/Pumi.Live.dll'], {
    env: {
      ...process.env,
      ASPNETCORE_TEST_CONTENTROOT_PUMO_API: resolve('apps'),
      LIVE_TOKEN,
      LIVE_PASSWORD: password,
    },
  });
  observe(api);
  await expect
    .poll(
      /** Wait for the private health probe. @returns HTTP status. */ async () => {
        try {
          return (await fetch('http://127.0.0.1:8198/health/ready')).status;
        } catch {
          return 0;
        }
      },
    )
    .toBe(200);
  await expect
    .poll(
      /** Wait for all four providers. @returns Whether initialized. */ () =>
        signals.has('LIVE_READY') && signals.has('REPLICA_READY'),
      { timeout: 60000 },
    )
    .toBe(true);
}

/** Kill the real Agent after Gemini dispatch. @returns Promise resolving after exit. */
export async function interrupt() {
  await expect
    .poll(
      /** Inspect the model boundary. @returns Whether waiting. */ () =>
        signals.has('MODEL_WAITING'),
      { timeout: 4000, intervals: [30] },
    )
    .toBe(true);
  agent.kill('SIGKILL');
  await expect
    .poll(
      /** Check the child. @returns Process termination state. */ () =>
        agent.exitCode !== null || agent.signalCode !== null,
    )
    .toBe(true);
}

/** Verify persisted effects and matched server spans, then save a report without tokens or payloads. @returns Promise resolving after checks. */
export async function verify() {
  api.stdin.end('verify\n');
  await expect
    .poll(
      /** Inspect the database verification signal. @returns Whether complete. */ () =>
        signals.has('DB_VERIFIED'),
    )
    .toBe(true);
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const prompt = execFileSync(
    'git',
    ['hash-object', 'apps/pumi-agent/src/pumi/prompts.py'],
    { encoding: 'utf8' },
  ).trim();
  mkdirSync('build/pumi-live', { recursive: true });
  writeFileSync(
    'build/pumi-live/' + sha + '.json',
    JSON.stringify(
      {
        sha,
        prompt,
        model: 'fixture-model',
        providers: ['python', 'gemini', 'local', 'mixed'],
        spans,
      },
      null,
      2,
    ),
  );
  for (const [internal, external] of [
    ['interpret', 'assistant/query'],
    ['recognize/text', 'drafts/text'],
    ['recognize/receipt', 'drafts/receipt'],
  ]) {
    const children = spans.filter(
      /** Locate a recognition span. @param s Recorded span. @returns Match. */ (
        s,
      ) => s.path === '/internal/v1/' + internal,
    );
    const providers = new Set<string>();
    for (const child of children) {
      const parent = spans.find(
        /** Match both W3C identifiers. @param s Server span. @returns Whether it issued this request. */
        (s) =>
          s.server === 'api' &&
          s.trace === child.trace &&
          s.id === child.parent,
      );
      expect(parent?.path).toBe('/api/v1/pumi/' + external);
      providers.add(parent!.provider!);
    }
    expect(providers, internal).toEqual(
      new Set(internal === 'recognize/text' ? ['python', 'mixed'] : ['python']),
    );
  }
}

/** Close stdin so the .NET fixture drops its database even after a failed assertion. @returns Shutdown completion. */
export async function stop() {
  agent?.kill('SIGKILL');
  if (!api) return;
  if (!api.stdin.writableEnded) api.stdin.end('stop\n');
  await expect
    .poll(
      /** Wait for database disposal. @returns Host exit status. */ () =>
        api.exitCode,
      { timeout: 30000 },
    )
    .toBe(0);
}
