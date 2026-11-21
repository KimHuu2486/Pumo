/** Purpose: Provide typed hook access to the active WorkspaceContext. */
import { useContext } from 'react';
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from './workspace-context';

/** Reads the authenticated workspace state and command dispatchers.
 * @returns Result of type `WorkspaceContextValue`.
 */
export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) {
    throw new Error('WorkspaceProvider is missing');
  }
  return value;
}
