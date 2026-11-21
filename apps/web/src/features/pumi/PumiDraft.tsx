/** Purpose: Reuse the manual transaction editor for an editable, uncommitted Pumi draft. */
import type { JSX } from 'react';
import type { LedgerState } from '../../app/models/index';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { PumiDraftInput } from '../../app/domain/phase2-pumi';
import { TransactionEditor } from '../wallets/TransactionEditor';
import { Modal } from '../../components/Modal';
interface Props {
  ledger: LedgerState;
  draft: PumiDraftInput;
  onSave: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
}
/** Render a shared transaction confirmation editor. @param props Draft and finance persistence boundary. @returns Editable draft dialog. */
export function PumiDraft({
  ledger,
  draft,
  onSave,
  onClose,
}: Props): JSX.Element {
  return (
    <Modal title="Kiểm tra giao dịch Pumi" onClose={onClose} wide>
      <p>
        Giao dịch chưa được ghi. Hãy kiểm tra nội dung và chọn mục đích hoặc mục
        tiêu trước khi xác nhận.
      </p>
      <TransactionEditor
        ledger={ledger}
        initial={draft}
        onSave={onSave}
        onClose={onClose}
      />
    </Modal>
  );
}
