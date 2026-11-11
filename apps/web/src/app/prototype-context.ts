/** Purpose: Define the UI snapshot and mutation boundary. Input: provider values. Output: shared typed context. */
import { createContext } from 'react';
import type {
  AllocationInput,
  ExpenseInput,
  PrototypeState,
} from '@pumo/shared';
export interface PrototypeContextValue {
  state: PrototypeState | null;
  loading: boolean;
  loadError: string;
  authenticated: boolean;
  stale: boolean;
  reload: () => Promise<void>;
  login: (email: string, password: string) => boolean;
  logout: () => void;
  expense: (input: ExpenseInput) => Promise<PrototypeState>;
  allocate: (input: AllocationInput) => Promise<PrototypeState>;
  reset: () => Promise<void>;
}
export const PrototypeContext = createContext<PrototypeContextValue | null>(
  null,
);
/** Explain a caught UI error. @param error Caught failure. @returns Displayable error message. */
export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Chưa thể lưu. Dữ liệu cũ được giữ nguyên';
}
