/** Purpose: Share desktop page-header chrome controls (notification bell and primary quick-add button) from AppShell into PageHeader. */
import { createContext, useContext, type ReactNode } from 'react';

export interface PageChromeContextValue {
  isMobile: boolean;
  bell: ReactNode;
  quickAdd: ReactNode;
  enterMinimal?: () => void;
}

export const PageChromeContext = createContext<PageChromeContextValue | null>(
  null,
);

/** Read the shared page chrome controls provided by AppShell, or null outside AppShell (such as ModShell).
 * @returns Active page chrome context value or null.
 */
export function usePageChrome(): PageChromeContextValue | null {
  return useContext(PageChromeContext);
}
