/** Purpose: Read the shared prototype UI boundary. Input: provider context. Output: confirmed financial state and actions. */
import { useContext } from 'react';
import { PrototypeContext } from './prototype-context';
import type { PrototypeContextValue } from './prototype-context';
/** Read the provider boundary. @returns Application state and actions. @throws Outside its provider. */
export function usePrototype(): PrototypeContextValue {
  const context = useContext(PrototypeContext);
  if (!context) throw new Error('PrototypeProvider is missing');
  return context;
}
