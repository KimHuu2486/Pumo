/** Purpose: Render a recent transaction as a detail button or navigation link. */
import type { CSSProperties, JSX } from 'react';
import { MetaDivider } from '../../components/MetaDivider';
import { Icon } from '../../components/Button';
import { formatMoney } from '../../app/domain/money';
import { displayColor } from '../../app/domain/palette';
import { transferLegLabel } from '../../app/domain/transfer-display';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import type {
  LedgerTransaction,
  FinancialSnapshot,
} from '../../app/models/index';
import type { ActiveTheme } from '../../hooks/useActiveTheme';

interface RecentTransactionRowProps {
  tx: LedgerTransaction;
  purpose: FinancialSnapshot['purposes'][number] | undefined;
  sourceLabel: string;
  direction: string | undefined;
  activeTheme: ActiveTheme;
  pending: boolean;
  isNew: boolean;
  onOpenTransaction: ((id: string) => void) | undefined;
}

/** Render the transaction with its wallet metadata and signed amount.
 * @param props Transaction data and optional detail handler.
 * @returns Interactive row.
 */
export function RecentTransactionRow({
  tx,
  purpose,
  sourceLabel,
  direction,
  activeTheme,
  pending,
  isNew,
  onOpenTransaction,
}: RecentTransactionRowProps): JSX.Element {
  const iconName = tx.internal
    ? 'swap'
    : purpose
      ? getWalletIconName(purpose)
      : tx.type === 'income'
        ? 'income'
        : 'expense';
  const color = tx.internal
    ? 'var(--ink-3)'
    : tx.type === 'income'
      ? 'var(--pos)'
      : purpose
        ? displayColor(purpose.color, activeTheme)
        : 'var(--brand)';

  const subLabel = tx.internal
    ? (direction ?? sourceLabel)
    : [purpose?.name, sourceLabel].filter(Boolean).join(', ');
  const metadata =
    !tx.internal && purpose?.name && sourceLabel ? (
      <>
        {purpose.name}
        <MetaDivider />
        {sourceLabel}
      </>
    ) : (
      subLabel
    );

  const subtitle = (subLabel || pending) && (
    <small>
      {metadata}
      {pending && subLabel && <MetaDivider />}
      {pending && 'Chờ phân loại'}
    </small>
  );
  const label =
    !tx.internal &&
    tx.type === 'expense' &&
    /^MOMO-CASHIN-/i.test(tx.note ?? '')
      ? 'Nạp tiền MoMo'
      : !tx.internal &&
          tx.type === 'income' &&
          /chuyen tien\s+[a-z0-9]+\/\d+$/i.test(tx.note ?? '')
        ? 'Nhận chuyển khoản'
        : tx.note || (tx.internal ? transferLegLabel(tx.type) : 'Giao dịch');
  const signedAmount = `${tx.type === 'income' ? '+' : '−'}${formatMoney(tx.amount)}`;

  const content = (
    <>
      <span
        className="overview-tx-icon"
        style={{ '--c': color } as CSSProperties}
      >
        <Icon name={iconName} />
      </span>
      <span className="overview-tx-meta">
        <strong title={tx.note || undefined}>{label}</strong>
        {subtitle}
      </span>
      <strong
        className={`overview-tx-amount${tx.type === 'income' && !tx.internal ? ' income' : ''}`}
      >
        {signedAmount}
      </strong>
    </>
  );
  const className = isNew ? 'recent-tx-row is-new' : 'recent-tx-row';
  const ariaLabel = tx.internal
    ? [label, subLabel, signedAmount].filter(Boolean).join(', ')
    : undefined;
  return onOpenTransaction ? (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      onClick={
        /** Open the selected transaction. @returns Nothing. */ () =>
          onOpenTransaction(tx.id)
      }
    >
      {content}
    </button>
  ) : (
    <a
      className={className}
      aria-label={ariaLabel}
      href={
        '#/wallets/' +
        (pending ? 'pending' : 'manage') +
        '?transactionId=' +
        tx.id
      }
    >
      {content}
    </a>
  );
}
