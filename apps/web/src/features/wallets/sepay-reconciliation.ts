/** Purpose: Confirm SePay reconciliation through a live sync or a disconnected wallet balance correction. */
import { fetchSePayStatus } from '../../app/adapters/http/ledger-api';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import { formatMoney } from '../../app/domain/money';
import type { LedgerSource } from '../../app/models/index';

/** Confirms a bank balance using the connection's current status and returns the appropriate success notice.
 * @param source SePay wallet awaiting reconciliation.
 * @param confirmedBalanceVnd Balance read by the owner in the bank app.
 * @param apiMode Whether this workspace uses the server API.
 * @param token Authenticated session token.
 * @param dispatch Workspace command dispatcher, including the post-write refresh.
 * @returns Success notice after the balance is saved and workspace refreshed.
 */
export async function reconcileSePayBalance(
  source: LedgerSource,
  confirmedBalanceVnd: number,
  apiMode: boolean,
  token: string,
  dispatch: (command: FinanceCommand) => Promise<void>,
): Promise<string> {
  const connected = apiMode ? (await fetchSePayStatus(token)).connected : true;
  if (apiMode && connected) {
    await dispatch({
      type: 'receiveSyncBatch',
      sourceId: source.id,
      batchId: '',
      balance: source.linkedBalance ?? 0,
      transactions: [],
      version: 0,
      confirmedBalanceVnd,
    });
  } else {
    await dispatch({
      type: 'updateSource',
      sourceId: source.id,
      confirmedBalanceVnd,
    });
  }
  return `Đã xác nhận số dư ${formatMoney(confirmedBalanceVnd)}. ${
    connected
      ? 'Ví SePay tiếp tục tự cập nhật.'
      : 'Vui lòng kết nối lại SePay để ví tiếp tục tự cập nhật.'
  }`;
}
