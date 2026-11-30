/** Purpose: Launch cross-platform local Pumo development workflows (mock API + Vite or Vite API mode) on Windows, macOS and Linux. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const webDir = path.join(rootDir, 'apps', 'web');
const viteBin = [
  path.join(webDir, 'node_modules', 'vite', 'bin', 'vite.js'),
  path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js'),
].find(
  /** Checks whether a candidate Vite CLI path exists on disk.
   * @param candidate Absolute file path to test.
   * @returns Whether the candidate exists.
   */
  (candidate) => existsSync(candidate),
);
const mockServer = path.join(rootDir, 'scripts', 'mock-api', 'server.mjs');

/** Resolves the requested dev workflow mode from CLI arguments.
 * @param argv Process arguments excluding node and script path.
 * @returns Validated mode name (`mock` or `api`).
 */
function parseMode(argv) {
  const mode = (argv[0] ?? '').trim().toLowerCase();
  if (mode === 'mock' || mode === 'api') {
    return mode;
  }
  console.error('Usage: node scripts/dev.mjs <mock|api>');
  process.exit(1);
}

/** Terminates all spawned child processes cleanly without throwing on already-exited children.
 * @param children Active child process handles.
 * @returns Nothing.
 */
function stopChildren(children) {
  for (const child of children) {
    if (!child.killed && child.exitCode === null) {
      child.kill('SIGTERM');
    }
  }
}

const mode = parseMode(process.argv.slice(2));
if (!viteBin) {
  console.error(
    'Missing frontend dependencies. Run `pnpm install` from the repository root first.',
  );
  process.exit(1);
}

const mockPort =
  process.env.MOCK_API_PORT || process.env.PUMO_MOCK_PORT || '3101';
const webPort = process.env.PUMO_WEB_PORT || '4174';
const apiTarget =
  mode === 'mock'
    ? `http://127.0.0.1:${mockPort}`
    : process.env.PUMO_API_TARGET || 'http://127.0.0.1:3001';

const children = [];
let shuttingDown = false;

/** Registers exit forwarding so stopping one process tears down the whole dev session.
 * @param child Spawned child process.
 * @returns Nothing.
 */
function trackChild(child) {
  children.push(child);
  child.on(
    'exit',
    /** Handles child exit and stops remaining processes.
     * @param code Child exit code.
     * @param signal Termination signal, if any.
     * @returns Nothing.
     */
    (code, signal) => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      stopChildren(children);
      if (signal) {
        process.exit(1);
      }
      process.exit(code ?? 0);
    },
  );
}

if (mode === 'mock') {
  trackChild(
    spawn(process.execPath, [mockServer], {
      cwd: rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        MOCK_API_PORT: String(mockPort),
        PUMO_MOCK_PORT: String(mockPort),
      },
    }),
  );
}

trackChild(
  spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', webPort], {
    cwd: webDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_PUMO_API_MODE: 'true',
      PUMO_API_TARGET: apiTarget,
    },
  }),
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(
    signal,
    /** Handles termination signals by stopping all spawned dev processes.
     * @returns Nothing.
     */
    () => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      stopChildren(children);
    },
  );
}
