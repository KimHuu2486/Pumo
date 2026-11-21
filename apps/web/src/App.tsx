/** Purpose: Composition Root wiring the active IWorkspaceGateway adapter into WorkspaceProvider and PumoApplication. */
import type { JSX } from 'react';
import { createHttpWorkspaceGateway } from './app/adapters/http/http-workspace-gateway';
import { createLocalSandboxGateway } from './app/adapters/sandbox/local-sandbox-gateway';
import { apiMode } from './app/data/api-client';
import { PumoApplication } from './app/shell/PumoRouter';
import { WorkspaceProvider } from './app/WorkspaceProvider';

const ACTIVE_GATEWAY = apiMode
  ? createHttpWorkspaceGateway()
  : createLocalSandboxGateway();

/** Renders the Pumo application root with its configured persistence gateway.
 * @returns Rendered interface.
 */
export function App(): JSX.Element {
  return (
    <WorkspaceProvider gateway={ACTIVE_GATEWAY}>
      <PumoApplication />
    </WorkspaceProvider>
  );
}
