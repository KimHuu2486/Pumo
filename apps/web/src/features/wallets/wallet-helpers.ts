/** Purpose: Provide shared wallet UI types, labels, icon lookup and provider account parsing helpers. */
import type { ApiXePayAccountDto } from '../../app/adapters/http/ledger-api';
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type {
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';

export type Wallet = LedgerSource | LedgerPurpose;

export type WalletSection =
  'sources' | 'purposes' | 'transactions' | 'pending' | 'archived';

export type WalletDialog = {
  kind:
    | 'source'
    | 'purpose'
    | 'customize'
    | 'link'
    | 'income'
    | 'expense'
    | 'transfer'
    | 'transaction'
    | 'classify';
  wallet?: Wallet;
  transaction?: LedgerTransaction;
  initialClassifyMode?: string;
};

export interface WorkflowProps {
  ledger: LedgerState;
  onSave: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
}

export interface LinkAccountOption {
  id: string;
  name: string;
  balance: number;
  sourceType: 'bank' | 'ewallet';
  hasAuthoritativeBalance: boolean;
}

export const SANDBOX_LINK_CATALOG: LinkAccountOption[] = [
  {
    id: 'bank-a',
    name: 'Ngân hàng A',
    balance: 500000,
    sourceType: 'bank',
    hasAuthoritativeBalance: true,
  },
  {
    id: 'bank-b',
    name: 'Ngân hàng B',
    balance: 300000,
    sourceType: 'bank',
    hasAuthoritativeBalance: true,
  },
  {
    id: 'ewallet',
    name: 'Ví điện tử',
    balance: 250000,
    sourceType: 'ewallet',
    hasAuthoritativeBalance: true,
  },
];

/** Extracts a localized user-facing error message from an unknown failure value.
 * @param failure Error raised by an operation.
 * @returns Vietnamese error description.
 */
export function failureMessage(failure: unknown): string {
  return failure instanceof Error
    ? failure.message
    : 'Chưa thể lưu. Dữ liệu được giữ nguyên; hãy thử lại.';
}

/** Formats a source wallet type into its Vietnamese label.
 * @param type Source wallet classification.
 * @returns Localized label.
 */
export function sourceTypeLabel(type: LedgerSource['sourceType']): string {
  return type === 'cash'
    ? 'Tiền mặt'
    : type === 'bank'
      ? 'Ngân hàng'
      : 'Ví điện tử';
}

/** Resolves the modal heading for the currently active wallet dialog.
 * @param dialog Active dialog descriptor.
 * @returns Localized modal title.
 */
export function dialogTitle(dialog: WalletDialog): string {
  if (dialog.kind === 'source') {
    return dialog.wallet ? 'Sửa ví nguồn' : 'Tạo ví nguồn';
  }
  if (dialog.kind === 'purpose') {
    return dialog.wallet ? 'Sửa ví mục đích' : 'Tạo ví mục đích';
  }
  if (dialog.kind === 'customize') return 'Tùy chỉnh giao diện ví';
  if (dialog.kind === 'link') return 'Liên kết tài khoản ngân hàng / ví';
  if (dialog.kind === 'transfer') return 'Chuyển tiền giữa hai ví';
  if (dialog.kind === 'transaction') return 'Chi tiết & chỉnh sửa giao dịch';
  if (dialog.kind === 'classify') return 'Phân loại giao dịch đồng bộ';
  return dialog.kind === 'income' ? 'Ghi khoản thu' : 'Ghi khoản chi';
}

/** Maps a wallet icon slug to its bundled SVG icon symbol name.
 * @param icon Wallet icon identifier.
 * @returns Bundled icon name.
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

/** Reads the optional `transactionId` route parameter from URL search params.
 * @param query Active route query parameters.
 * @returns Transaction identifier or empty string.
 */
export function transactionIdFromQuery(query?: URLSearchParams): string {
  return query?.get('transactionId') ?? '';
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

/** Parses a non-negative whole-VND initial balance entered during wallet link initialization.
 * @param raw Raw text entered by the user.
 * @returns Non-negative integer VND or null when invalid.
 */
export function parseInitialLinkBalance(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (!/^(?:\d+|[1-9]\d{0,2}(?:[.,]\d{3})+)$/.test(cleaned)) return null;
  const value = Number(cleaned.replaceAll('.', '').replaceAll(',', ''));
  if (!Number.isSafeInteger(value) || value < 0 || value > 999_999_999_999) {
    return null;
  }
  return value;
}
