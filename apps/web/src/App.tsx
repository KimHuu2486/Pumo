/** Purpose: Composition Root wiring the active IWorkspaceGateway adapter into WorkspaceProvider and PumoApplication while excluding sandbox chunks from API builds. */
import { useEffect, useState, type JSX } from 'react';
import { createHttpWorkspaceGateway } from './app/adapters/http/http-workspace-gateway';
import type { IWorkspaceGateway } from './app/ports/workspace-gateway';
import { PumoApplication } from './app/shell/PumoRouter';
import { WorkspaceProvider } from './app/WorkspaceProvider';

const isApiMode = import.meta.env.VITE_PUMO_API_MODE === 'true';
const httpGateway: IWorkspaceGateway | null = isApiMode
  ? createHttpWorkspaceGateway()
  : null;
let sandboxGatewayPromise: Promise<IWorkspaceGateway> | null = null;

/** Lazily loads the local sandbox gateway chunk only when running outside API mode.
 * @returns Promise resolving to the local sandbox workspace gateway.
 */
function loadSandboxGateway(): Promise<IWorkspaceGateway> {
  if (!sandboxGatewayPromise) {
    sandboxGatewayPromise =
      import('./app/adapters/sandbox/local-sandbox-gateway').then(
        /** Instantiates the lazily loaded local sandbox gateway. @param module Sandbox gateway module. @returns Gateway instance. */ (
          module,
        ) => module.createLocalSandboxGateway(),
      );
  }
  return sandboxGatewayPromise;
}

/** Renders the Pumo application root with its configured persistence gateway.
 * @returns Rendered interface.
 */
export function App(): JSX.Element {
  const [gateway, setGateway] = useState<IWorkspaceGateway | null>(httpGateway);

  useEffect(
    /** Loads the local sandbox gateway on demand when API mode is disabled. @returns Cleanup callback cancelling state updates after unmount. */ () => {
      if (isApiMode || gateway) {
        return;
      }
      let active = true;
      void loadSandboxGateway().then(
        /** Stores the resolved sandbox gateway when still mounted. @param resolved Resolved sandbox gateway. @returns No value. */ (
          resolved,
        ) => {
          if (active) {
            setGateway(resolved);
          }
        },
      );
      return /** Cancels gateway state assignment on unmount. @returns No value. */ () => {
        active = false;
      };
    },
    [gateway],
  );

  if (!gateway) {
    return (
      <main className="status-page">
        <h1>Pumo</h1>
        <p>Đang tải dữ liệu…</p>
      </main>
    );
  }

  return (
    <WorkspaceProvider gateway={gateway}>
      <PumoApplication />
    </WorkspaceProvider>
  );
}
