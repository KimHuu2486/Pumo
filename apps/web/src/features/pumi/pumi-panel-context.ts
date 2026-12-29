/** Purpose: Expose floating Pumi chat panel open/close controls to descendant pages such as Overview. */
import { createContext, useContext } from 'react';

export interface PumiPanelContextValue {
  open: (
    prefill?: string,
    initialMode?: 'text' | 'receipt' | 'capture',
  ) => void;
  close: () => void;
  isOpen: boolean;
}

export const PumiPanelContext = createContext<PumiPanelContextValue | null>(
  null,
);

/** Read the floating Pumi panel context if mounted inside AppShell.
 * @returns Panel controller or null when outside AppShell.
 */
export function usePumiPanel(): PumiPanelContextValue | null {
  return useContext(PumiPanelContext);
}
