/** Purpose: Provide pure formatting, query parsing and provider mapping helpers for wallet workflows. */
import type { ApiXePayAccountDto } from '../../app/adapters/http/ledger-api';
import {
  getManualTransferPair,
  type FinanceCommand,
} from '../../app/domain/phase2-finance';
import type {
  FinancialSnapshot as PrototypeState,
  LedgerSource,
} from '../../app/models/index';
import type { Dialog, LinkAccountOption } from './wallet-types';

export const EMPTY_SOURCE_LABEL = 'Chưa có ví nguồn, hãy tạo ví trước';

/** Finds the pair ID to offer for deletion from a transaction detail. @param state Workspace snapshot. @param transaction Opened history row. @returns Eligible transfer ID, if available. */
export function getDeletableTransferId(
  state: PrototypeState,
  transaction: PrototypeState['transactions'][number],
): string | undefined {
  if (
    !('goals' in state) ||
    !('internal' in transaction) ||
    !transaction.internal ||
    !transaction.transferId
  )
    return undefined;
  return getManualTransferPair(state, transaction.transferId)
    ? transaction.transferId
    : undefined;
}

/** Handles failure message for the current view.
 * @param failure Error raised by the operation.
 * @returns Computed text.
 */
export function failureMessage(failure: unknown): string {
  return failure instanceof Error
    ? failure.message
    : 'Chưa thể lưu. Dữ liệu được giữ nguyên; hãy thử lại.';
}

/** Handles source type label for the current view.
 * @param type Operation or record type.
 * @returns Computed text.
 */
export function sourceTypeLabel(type: LedgerSource['sourceType']): string {
  return type === 'cash'
    ? 'Tiền mặt'
    : type === 'bank'
      ? 'Ngân hàng'
      : 'Ví điện tử';
}

/** Handles dialog title for the current view.
 * @param dialog Dialog to open.
 * @returns Computed text.
 */
export function dialogTitle(dialog: Dialog): string {
  if (dialog.kind === 'source')
    return dialog.wallet ? 'Sửa ví nguồn' : 'Tạo ví nguồn';
  if (dialog.kind === 'purpose')
    return dialog.wallet ? 'Sửa ví mục đích' : 'Tạo ví mục đích';
  if (dialog.kind === 'customize') return 'Tùy chỉnh giao diện ví';
  if (dialog.kind === 'link') return 'Liên kết tài khoản ngân hàng / ví';
  if (dialog.kind === 'transfer') return 'Chuyển tiền giữa hai ví';
  if (dialog.kind === 'transaction') return 'Sửa giao dịch';
  if (dialog.kind === 'classify') return 'Phân loại giao dịch đồng bộ';
  return dialog.kind === 'income' ? 'Ghi khoản thu' : 'Ghi khoản chi';
}

/** Name the action being reviewed in both wallet and quick transaction dialogs.
 * @param command Pending wallet or transaction change.
 * @returns Confirmation dialog heading.
 */
export function reviewTitle(command: FinanceCommand): string {
  switch (command.type) {
    case 'recordIncome':
      return 'Xác nhận khoản thu';
    case 'recordExpense':
      return 'Xác nhận khoản chi';
    case 'updateTransaction':
      return 'Xác nhận sửa giao dịch';
    case 'deleteTransaction':
      return 'Xác nhận xóa giao dịch';
    case 'transferSources':
      return 'Xác nhận chuyển tiền';
    case 'deleteTransferSources':
      return 'Xác nhận xóa khoản chuyển';
    case 'classifyTransaction':
      return 'Xác nhận phân loại giao dịch';
    case 'pairLinkedManual':
    case 'pairLinkedTransactions':
      return 'Xác nhận ghép giao dịch';
    case 'archiveWallet':
      return 'Xác nhận lưu trữ ví';
    case 'deleteArchivedWallet':
      return 'Xác nhận xóa vĩnh viễn ví nguồn';
    case 'deleteUnusedPurpose':
      return 'Xác nhận xóa vĩnh viễn ví mục đích';
    case 'restoreWallet':
      return 'Xác nhận khôi phục ví';
    case 'updatePurpose':
      return command.active === false
        ? 'Tạm ngưng ví mục đích'
        : command.active === true
          ? 'Kích hoạt lại ví mục đích'
          : 'Xác nhận cập nhật ví mục đích';
    case 'linkSource':
      return 'Xác nhận liên kết ví';
    case 'unlinkSource':
      return 'Xác nhận ngắt liên kết ví';
    default:
      return 'Kiểm tra thông tin';
  }
}

/** Maps a bank provider account snapshot into a wallet link option.
 * @param provider Provider identifier (`sepay` or `xepay`).
 * @param row Raw account snapshot from the API.
 * @returns Normalized link account option.
 */
export function mapProviderAccount(
  provider: 'sepay' | 'xepay',
  row: ApiXePayAccountDto,
): LinkAccountOption {
  return {
    id: row.id,
    name: row.name,
    balance: row.balanceVnd,
    sourceType:
      provider === 'xepay' &&
      ['nono', 'zolapay', 'shopipay'].includes(row.id.split('-')[0] ?? '')
        ? 'ewallet'
        : 'bank',
    hasAuthoritativeBalance:
      provider === 'sepay' ? false : (row.hasAuthoritativeBalance ?? true),
  };
}

/** Per-wallet balance ceiling shared with the .NET API (10^15 VND, BUG-17). */
export const MAX_WALLET_VND = 1_000_000_000_000_000;

/** Parses a non-negative whole-VND initial balance entered during wallet link initialization.
 * @param raw Raw text entered by the user.
 * @returns Non-negative integer VND or null when invalid.
 */
export function parseInitialLinkBalance(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (!/^(?:\d+|[1-9]\d{0,2}(?:[.,]\d{3})+)$/.test(cleaned)) return null;
  const value = Number(cleaned.replaceAll('.', '').replaceAll(',', ''));
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_WALLET_VND) {
    return null;
  }
  return value;
}

/** Handles wallet icon for the current view.
 * @param icon Icon to display.
 * @returns Computed text.
 */
export function walletIcon(icon: string): string {
  const names: Record<string, string> = {
    food: 'fork',
    shopping: 'layers',
    home: 'house',
    travel: 'car',
    bank: 'bank',
    cash: 'cash',
    ewallet: 'ewallet',
    target: 'target',
  };
  return names[icon] ?? 'wallet';
}

/** Select active manual source wallets eligible for user-entered transactions. @param state Workspace snapshot. @returns Eligible manual sources. */
export function getAvailableManualSources<T extends PrototypeState>(
  state: T,
): T['sources'] {
  return state.sources.filter(
    /** Keep active manual sources. @param source Source wallet. @returns Eligibility flag. */ (
      source,
    ) =>
      source.active &&
      (!('status' in source) || source.status === 'active') &&
      (!('mode' in source) || source.mode === 'manual'),
  ) as T['sources'];
}

/** Handles transaction id from query for the current view.
 * @param query Query used by this operation.
 * @returns Computed text.
 */
export function transactionIdFromQuery(query?: URLSearchParams): string {
  return query?.get('transactionId') ?? '';
}

/** Identifies routine submissions that finish in the form. @param command Submitted operation. @returns Success message or undefined when review is needed. */
export function directSaveNotice(command: FinanceCommand): string | undefined {
  switch (command.type) {
    case 'recordExpense':
    case 'recordIncome':
      return command.origin === 'pumi' ? undefined : 'Đã lưu giao dịch.';
    case 'classifyTransaction':
      return 'Đã lưu phân loại giao dịch.';
    case 'updateTransaction':
      return 'Đã cập nhật giao dịch.';
    default:
      return undefined;
  }
}

/** Names the operation performed after review. @param command Reviewed operation. @returns Final button label. */
export function reviewAction(command: FinanceCommand): string {
  switch (command.type) {
    case 'pairLinkedManual':
    case 'pairLinkedTransactions':
      return 'Ghép giao dịch';
    case 'linkSource':
      return 'Liên kết ví';
    case 'unlinkSource':
      return 'Ngắt liên kết và tự ghi giao dịch từ bây giờ';
    case 'receiveSyncBatch':
      return 'Đồng bộ giao dịch';
    case 'archiveWallet':
      return 'Lưu trữ ví';
    case 'restoreWallet':
      return 'Khôi phục ví';
    case 'deleteArchivedWallet':
    case 'deleteUnusedPurpose':
      return 'Xóa vĩnh viễn';
    case 'deleteTransaction':
      return 'Xóa giao dịch';
    case 'deleteTransferSources':
      return 'Xóa cả hai giao dịch';
    case 'updatePurpose':
      if (command.active !== undefined)
        return command.active ? 'Kích hoạt lại' : 'Tạm ngưng';
      return 'Lưu thay đổi';
    default:
      return 'Lưu thay đổi';
  }
}
