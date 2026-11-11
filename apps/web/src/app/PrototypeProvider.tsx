/** Purpose: Load one financial snapshot and publish confirmed repository mutations. Input: child views. Output: persisted demo state context. */
import { useCallback, useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import type {
  AllocationInput,
  ExpenseInput,
  PrototypeState,
} from '@pumo/shared';
import { PrototypeContext, errorMessage } from './prototype-context';
import { LocalPrototypeRepository } from './data/local-prototype-repository';
import type { PrototypeRepository } from './data/prototype-repository';
import { DemoSession } from './data/demo-session';

const STORAGE = {
  /** Read browser storage only on demand. @param key Storage key. @returns Stored value. */
  getItem(key: string): string | null {
    return window.localStorage.getItem(key);
  },
  /** Persist one storage value. @param key Storage key. @param value Serialized value. @returns No value. */
  setItem(key: string, value: string): void {
    window.localStorage.setItem(key, value);
  },
  /** Remove only the requested application key. @param key Storage key. @returns No value. */
  removeItem(key: string): void {
    window.localStorage.removeItem(key);
  },
};
const REPOSITORY: PrototypeRepository = new LocalPrototypeRepository(STORAGE);
const SESSION = new DemoSession(STORAGE);
/** Own UI lifecycle while keeping business decisions in the repository. @param props Child view tree. @returns Context provider. */
export function PrototypeProvider({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const [state, setState] = useState<PrototypeState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [stale, setStale] = useState(false);
  const reload = useCallback(
    /** Load persisted data and session. @returns Completion after publishing a valid snapshot. */ async (): Promise<void> => {
      setLoading(true);
      try {
        setAuthenticated(SESSION.read());
        const next = await REPOSITORY.loadState();
        setState(next);
        setLoadError('');
        setStale(false);
      } catch (error) {
        setLoadError(errorMessage(error));
      } finally {
        setLoading(false);
      }
    },
    [],
  );
  useEffect(
    /** Start loading outside render and observe external writes. @returns Listener cleanup. */ () => {
      void Promise.resolve().then(reload);
      /** Mark the tab stale after an external ledger change. @param event Storage change event. @returns No value. */
      function handleStorage(event: StorageEvent): void {
        if (event.key === 'pumo.prototype.state.v1' || event.key === null)
          setStale(true);
      }
      window.addEventListener('storage', handleStorage);
      return /** Stop observing storage. @returns No value. */ () =>
        window.removeEventListener('storage', handleStorage);
    },
    [reload],
  );
  /** Check credentials and persist the demo marker. @param email Entered email. @param password Entered password. @returns Whether credentials match. */
  function login(email: string, password: string): boolean {
    const success = SESSION.login(email, password);
    if (success) setAuthenticated(true);
    return success;
  }
  /** End the current demo session. @returns No value. */
  function logout(): void {
    SESSION.logout();
    setAuthenticated(false);
  }
  /** Save an expense and publish only a confirmed snapshot. @param input Validated form command. @returns Persisted snapshot. */
  async function expense(input: ExpenseInput): Promise<PrototypeState> {
    if (stale)
      throw new Error(
        'Dữ liệu đã thay đổi ở tab khác. Vui lòng tải lại trước khi lưu.',
      );
    const next = await REPOSITORY.recordExpense(input);
    setState(next);
    return next;
  }
  /** Save an additional allocation. @param input Allocation command. @returns Persisted snapshot. */
  async function allocate(input: AllocationInput): Promise<PrototypeState> {
    if (stale)
      throw new Error(
        'Dữ liệu đã thay đổi ở tab khác. Vui lòng tải lại trước khi lưu.',
      );
    const next = await REPOSITORY.allocateBudget(input);
    setState(next);
    return next;
  }
  /** Restore the fixture, keeping the session. @returns Completion after confirmed persistence. */
  async function reset(): Promise<void> {
    const next = await REPOSITORY.resetDemo();
    setState(next);
    setLoadError('');
    setStale(false);
  }
  return (
    <PrototypeContext
      value={{
        state,
        loading,
        loadError,
        authenticated,
        stale,
        reload,
        login,
        logout,
        expense,
        allocate,
        reset,
      }}
    >
      {children}
    </PrototypeContext>
  );
}
