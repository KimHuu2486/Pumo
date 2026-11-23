/** Purpose: Provide modular global dialogs for logout scope selection and sandbox fixture resets. */
import { useState } from 'react';
import type { ChangeEvent, JSX, MouseEvent } from 'react';
import { Modal } from '../../components/Modal';
import { apiMode } from '../data/api-client';
import type { TestScenario } from '../data/phase2-test-fixtures';

interface LogoutScopeDialogProps {
  onClose: () => void;
  onSelectScope: (scope: 'current' | 'all') => Promise<void>;
}

/** Renders the session revocation scope dialog (current device vs all devices).
 * @returns Rendered interface.
 */
export function LogoutScopeDialog({
  onClose,
  onSelectScope,
}: LogoutScopeDialogProps): JSX.Element {
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);

  /** Handles scope click.
   * @param event Event dispatched by the current control.
   * @returns Promise that settles when the operation finishes.
   */
  async function handleScopeClick(
    event: MouseEvent<HTMLButtonElement>,
  ): Promise<void> {
    if (pending) {
      return;
    }
    const scope =
      event.currentTarget.dataset.scope === 'all' ? 'all' : 'current';
    setPending(true);
    setFailure('');
    try {
      await onSelectScope(scope);
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Chưa thể đăng xuất.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal title="Đăng xuất" onClose={onClose}>
      <p>Chọn phiên cần kết thúc. Dữ liệu tài chính vẫn được giữ.</p>
      {failure && <p role="alert">{failure}</p>}
      <div className="dialog-actions">
        <button className="secondary" disabled={pending} onClick={onClose}>
          Hủy
        </button>
        <button
          className="secondary"
          data-scope="all"
          disabled={pending}
          onClick={handleScopeClick}
        >
          {apiMode ? 'Mọi thiết bị' : 'Mọi phiên cục bộ'}
        </button>
        <button
          className="primary"
          data-scope="current"
          disabled={pending}
          onClick={handleScopeClick}
        >
          Phiên hiện tại
        </button>
      </div>
    </Modal>
  );
}

interface ResetSandboxDialogProps {
  onClose: () => void;
  onConfirm: (scope: 'ledger' | 'all', scenario: TestScenario) => Promise<void>;
}

/** Renders the deterministic sandbox fixture reset dialog when ?demoTools=1 is enabled.
 * @returns Rendered interface.
 */
export function ResetSandboxDialog({
  onClose,
  onConfirm,
}: ResetSandboxDialogProps): JSX.Element {
  const [scope, setScope] = useState<'ledger' | 'all'>('ledger');
  const [scenario, setScenario] = useState<TestScenario>('default');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');

  /** Handles scope change.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function handleScopeChange(event: ChangeEvent<HTMLSelectElement>): void {
    setScope(event.target.value === 'all' ? 'all' : 'ledger');
  }

  /** Handles scenario change.
   * @param event Event dispatched by the current control.
   * @returns No value.
   */
  function handleScenarioChange(event: ChangeEvent<HTMLSelectElement>): void {
    setScenario(event.target.value as TestScenario);
  }

  /** Handles submit for the current view.
   * @returns Promise that settles when the operation finishes.
   */
  async function submit(): Promise<void> {
    if (pending) {
      return;
    }
    setPending(true);
    setFailure('');
    try {
      await onConfirm(scope, scenario);
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Chưa thể khôi phục.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal title="Đặt lại dữ liệu mẫu?" onClose={onClose}>
      <p>
        Các thao tác đã lưu trong phạm vi được chọn sẽ được thay bằng dữ liệu
        ban đầu.
      </p>
      <label htmlFor="reset-scope">Phạm vi đặt lại</label>
      <select id="reset-scope" value={scope} onChange={handleScopeChange}>
        <option value="ledger">Sổ hiện tại</option>
        <option value="all">Toàn bộ kịch bản kiểm thử</option>
      </select>
      {scope === 'ledger' && (
        <>
          <label htmlFor="reset-scenario">Kịch bản kiểm thử</label>
          <select
            id="reset-scenario"
            value={scenario}
            onChange={handleScenarioChange}
          >
            <option value="default">Mặc định · 24 giao dịch</option>
            <option value="first-period">Kỳ đầu chờ cấp</option>
            <option value="rollover">Chuyển kỳ</option>
            <option value="expired-wallets">Ví hết hạn</option>
            <option value="quota">Sát giới hạn giao dịch</option>
          </select>
        </>
      )}
      {failure && <p role="alert">{failure}</p>}
      <div className="dialog-actions">
        <button className="secondary" disabled={pending} onClick={onClose}>
          Hủy
        </button>
        <button className="primary" disabled={pending} onClick={submit}>
          Đặt lại
        </button>
      </div>
    </Modal>
  );
}
