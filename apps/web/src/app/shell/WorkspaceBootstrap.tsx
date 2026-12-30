/** Purpose: Gate initial workspace loading, error recovery and legacy migration before rendering routes. */
import { Suspense, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { Modal } from '../../components/Modal';
import { apiMode } from '../data/api-client';
import { navigate } from '../hash-router';
import { useWorkspace } from '../use-workspace';

/** Guards initial loading, error recovery and legacy migration before rendering routes.
 * @param props Bootstrap props containing route content.
 * @returns Rendered interface.
 */
export function WorkspaceBootstrap({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const workspace = useWorkspace();
  const [upgradePending, setUpgradePending] = useState(false);
  const [upgradeError, setUpgradeError] = useState('');
  const [recoverOpen, setRecoverOpen] = useState(false);

  /** Handles upgrade.
   * @returns Promise that settles when the operation finishes.
   */
  async function handleUpgrade(): Promise<void> {
    if (upgradePending) {
      return;
    }
    setUpgradePending(true);
    setUpgradeError('');
    try {
      await workspace.upgrade();
    } catch (failure) {
      setUpgradeError(
        failure instanceof Error
          ? failure.message
          : 'Chưa thể nâng cấp. Dữ liệu cũ được giữ nguyên.',
      );
    } finally {
      setUpgradePending(false);
    }
  }

  /** Confirms recovery.
   * @returns Promise that settles when the operation finishes.
   */
  async function confirmRecovery(): Promise<void> {
    if (upgradePending) {
      return;
    }
    setUpgradePending(true);
    try {
      await workspace.reset('all');
      setRecoverOpen(false);
      await workspace.reload();
    } catch (failure) {
      setUpgradeError(
        failure instanceof Error ? failure.message : 'Chưa thể khôi phục.',
      );
    } finally {
      setUpgradePending(false);
    }
  }

  /** Clears the local API session and returns to the appropriate login route.
   * @returns Promise settling after session cleanup and navigation.
   */
  async function clearApiSessionAndReturn(): Promise<void> {
    const modPortal = location.hash.startsWith('#/mod');
    await workspace.clearSession();
    navigate(modPortal ? '/mod-portal' : '/login', undefined, true);
  }

  if (workspace.loading) {
    return (
      <main className="status-page">
        <h1>Pumo</h1>
        <p>Đang tải dữ liệu…</p>
      </main>
    );
  }

  if (workspace.error) {
    const isPostLoginFailure = apiMode && workspace.errorPhase === 'post-login';
    return (
      <main className="status-page">
        <h1>
          {isPostLoginFailure
            ? 'Đã xác thực phiên nhưng chưa tải được dữ liệu'
            : 'Chưa thể tải dữ liệu'}
        </h1>
        <p role="alert">{workspace.error}</p>

        <div>
          <button
            className="primary"
            onClick={
              /** Retries loading workspace data using the saved session. @returns No value. */ () =>
                void workspace.reload()
            }
          >
            Thử lại
          </button>
          {apiMode ? (
            <button
              className="secondary"
              onClick={
                /** Clears local session token and navigates to login. @returns No value. */ () =>
                  void clearApiSessionAndReturn()
              }
            >
              Xóa phiên và về đăng nhập
            </button>
          ) : (
            <button
              className="secondary"
              onClick={
                /** Handles activation of this control. @returns No value. */ () =>
                  setRecoverOpen(true)
              }
            >
              Khôi phục dữ liệu
            </button>
          )}
        </div>
        {!apiMode && recoverOpen && (
          <Modal
            title="Khôi phục dữ liệu?"
            onClose={
              /** Closes the current dialog. @returns No value. */ () =>
                setRecoverOpen(false)
            }
          >
            <p>
              Dữ liệu hiện tại của ứng dụng sẽ được thay bằng dữ liệu ban đầu.
            </p>
            {upgradeError && <p role="alert">{upgradeError}</p>}
            <div className="dialog-actions">
              <button
                className="secondary"
                onClick={
                  /** Handles activation of this control. @returns No value. */ () =>
                    setRecoverOpen(false)
                }
              >
                Hủy
              </button>
              <button
                className="primary"
                onClick={confirmRecovery}
                disabled={upgradePending}
              >
                Khôi phục
              </button>
            </div>
          </Modal>
        )}
      </main>
    );
  }

  if (workspace.migrationRaw) {
    return (
      <main className="status-page">
        <section className="card phase2-upgrade">
          <h1>Tiếp tục với dữ liệu đang có</h1>
          <p>
            Nâng cấp để sử dụng đầy đủ các chức năng mới. Giao dịch, phân bổ và
            số dư được giữ nguyên.
          </p>
          {upgradeError && (
            <p role="alert" className="error-banner">
              {upgradeError}
            </p>
          )}
          <div className="dialog-actions">
            <button
              className="primary"
              disabled={upgradePending}
              onClick={handleUpgrade}
            >
              {upgradePending ? 'Đang nâng cấp…' : 'Nâng cấp dữ liệu'}
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <Suspense fallback={<main className="status-page">Đang mở trang…</main>}>
      {children}
    </Suspense>
  );
}
