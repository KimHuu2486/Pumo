/** Purpose: Cross-platform mobile bundle builder setting CAPACITOR_BUILD and API mode before running Vite + Capacitor sync. */
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const env = {
  ...process.env,
  CAPACITOR_BUILD: 'true',
  VITE_PUMO_API_MODE: process.env.VITE_PUMO_API_MODE ?? 'true',
};

/** Handles run for the current view.
 * @param command Requested operation.
 * @returns No value.
 */
const run = (command) => {
  execSync(command, { stdio: 'inherit', env });
};

run('pnpm run build');

if (!existsSync('android')) {
  run('pnpm exec cap add android');
}
if (!existsSync('ios')) {
  run('pnpm exec cap add ios');
}

run('pnpm exec cap sync');
