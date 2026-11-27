/** Purpose: Guard initial workspace loading, API/sandbox fatal error recovery and legacy data migration before mounting routes. */
import { useState, type JSX, type ReactNode } from 'react';
import { Modal } from '../../components/Modal';
import { apiMode } from '../data/api-client';
import { navigate } from '../hash-router';
import { useWorkspace } from '../use-workspace';

interface WorkspaceBootstrapGateProps {
  children: ReactNode;
}

/** Blocks route rendering while initial workspace loading, error recovery or legacy upgrade is active.
 * @param props Child application routes rendered once ready.
 * @returns Status view, migration prompt or children.
 */
export function WorkspaceBootstrapGate({
  children,
}: WorkspaceBootstrapGateProps): JSX.Element {
  const workspace = useWorkspace();
  const [upgradePending, setUpgradePending] = useState(false);
  const [upgradeError, setUpgradeError] = useState('');
  const [recoverOpen, setRecoverOpen] = useState(false);

  /** Handles legacy local data migration into version 2 schema.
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

  /** Confirms full local sandbox recovery when loading fails.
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
        {apiMode && (
          <p className="muted">
            {isPostLoginFailure
              ? 'Phiên đăng nhập của bạn đã được lưu. Bấm "Thử lại" để chỉ tải lại dữ liệu mà không cần gửi lại yêu cầu đăng nhập.'
              : 'Bấm "Thử lại" để tải lại dữ liệu bằng phiên hiện có, hoặc xóa phiên cục bộ để quay về trang đăng nhập.'}
          </p>
        )}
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
                /** Opens sandbox recovery confirmation dialog. @returns No value. */ () =>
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
              /** Closes the recovery confirmation dialog. @returns No value. */ () =>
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
                  /** Cancels sandbox recovery. @returns No value. */ () =>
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

  return <>{children}</>;
}
