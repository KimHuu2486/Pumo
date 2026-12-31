/** Purpose: Share wallet workspace types, dialog descriptors and Sandbox bank catalog across wallet forms. */
import type { FinanceCommand } from '../../app/domain/phase2-finance';
import type { RecurringCommand } from '../../app/domain/phase2-recurring';
import type {
  LedgerPurpose,
  LedgerSource,
  LedgerState,
  LedgerTransaction,
} from '../../app/models/index';

export type Wallet = LedgerSource | LedgerPurpose;
export type WalletSection =
  'sources' | 'purposes' | 'transactions' | 'pending' | 'archived';

export interface ManagerProps {
  ledger: LedgerState;
  dispatch: (command: FinanceCommand) => Promise<void>;
  dispatchRecurring?: (command: RecurringCommand) => Promise<void>;
  query?: URLSearchParams;
  section?: WalletSection;
}

export type Dialog = {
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
  pending?: boolean;
  ledger: LedgerState;
  onSave: (command: FinanceCommand) => Promise<void>;
  onClose: () => void;
}

export const catalog = [
  {
    id: 'bank-a',
    name: 'Ngân hàng A',
    balance: 500000,
    sourceType: 'bank' as const,
    hasAuthoritativeBalance: true,
  },
  {
    id: 'bank-b',
    name: 'Ngân hàng B',
    balance: 300000,
    sourceType: 'bank' as const,
    hasAuthoritativeBalance: true,
  },
  {
    id: 'ewallet',
    name: 'Ví điện tử',
    balance: 250000,
    sourceType: 'ewallet' as const,
    hasAuthoritativeBalance: true,
  },
];

export interface LinkAccountOption {
  id: string;
  name: string;
  balance: number;
  sourceType: 'bank' | 'ewallet';
  hasAuthoritativeBalance: boolean;
}
