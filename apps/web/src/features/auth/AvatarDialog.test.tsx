/** Purpose: Verify AvatarDialog releases its pending state after a 401 and clears the avatar cache after removal.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../app/data/api-client';
import { deleteAvatar } from '../../app/adapters/http/identity-api';
import { clearAvatarCache } from '../../app/platform/avatar-cache';
import type { LocalAccount } from '../../app/models/index';
import { AvatarDialog } from './AvatarDialog';

const clearSession = vi.fn().mockResolvedValue(undefined);
const refreshAfterWrite = vi.fn().mockResolvedValue(undefined);

vi.mock(
  '../../app/data/api-client',
  /** Forces API mode while keeping the real ApiError. @param importOriginal Loader of the real module. @returns Module with apiMode enabled. */ async (
    importOriginal,
  ) => ({
    ...(await importOriginal<typeof import('../../app/data/api-client')>()),
    apiMode: true,
  }),
);
vi.mock(
  '../../app/adapters/http/identity-api',
  /** Stubs avatar HTTP calls. @returns Module stub. */ () => ({
    uploadAvatar: vi.fn(),
    deleteAvatar: vi.fn(),
  }),
);
vi.mock(
  '../../app/platform/avatar-cache',
  /** Stubs the avatar cache. @returns Module stub. */ () => ({
    clearAvatarCache: vi.fn(),
    getAvatarUrl: vi.fn().mockResolvedValue(null),
  }),
);
vi.mock(
  '../../app/use-workspace',
  /** Supplies workspace services used by AvatarDialog. @returns Workspace hook stub. */ () => ({
    useWorkspace:
      /** Provides stable session services. @returns Session services. */ () => ({
        token: 'jwt',
        dispatchAccount: vi.fn(),
        refreshAfterWrite,
        clearSession,
      }),
  }),
);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(
  /** Removes dialogs left mounted by a failed test. @returns No value. */ () => {
    document.body.innerHTML = '';
  },
);

const account = {
  id: 'account-1',
  name: 'Hữu',
  avatarUpdatedAt: '2026-01-01T00:00:00Z',
} as unknown as LocalAccount;

/** Mounts the dialog and clicks its first action (the remove button). @returns Mounted root cleanup and the document body. */
async function mountAndRemove(): Promise<() => void> {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(
    /** Mounts the dialog. @returns No value. */ async () => {
      root.render(<AvatarDialog account={account} onClose={vi.fn()} />);
    },
  );
  const remove = document.querySelector<HTMLButtonElement>(
    '.dialog-actions button',
  )!;
  await act(
    /** Clicks remove and lets promises settle. @returns No value. */ async () => {
      remove.click();
      await new Promise(
        /** Waits briefly so rejected promises settle. @param resolve Promise resolver. @returns Timer handle. */ (
          resolve,
        ) => setTimeout(resolve, 20),
      );
    },
  );
  return /** Unmounts the dialog. @returns No value. */ () =>
    act(
      /** Unmounts inside act. @returns No value. */ () => root.unmount(),
    ) as unknown as void;
}

it(
  'clears the avatar cache after the photo is removed',
  /** Verifies the old blob URL is released. @returns Completion. */ async () => {
    vi.mocked(deleteAvatar).mockResolvedValueOnce(undefined);
    vi.mocked(clearAvatarCache).mockClear();
    const unmount = await mountAndRemove();
    expect(deleteAvatar).toHaveBeenCalledWith('jwt');
    expect(clearAvatarCache).toHaveBeenCalledTimes(1);
    unmount();
  },
);

it(
  'releases pending after a 401 so the dialog buttons are usable again',
  /** Verifies the early-return branch still resets pending. @returns Completion. */ async () => {
    vi.mocked(deleteAvatar).mockRejectedValueOnce(new ApiError(401, 'expired'));
    clearSession.mockClear();
    const unmount = await mountAndRemove();
    expect(clearSession).toHaveBeenCalledTimes(1);
    const pick = document.querySelector<HTMLButtonElement>(
      '.avatar-pickers button',
    )!;
    expect(pick.disabled).toBe(false);
    unmount();
  },
);
