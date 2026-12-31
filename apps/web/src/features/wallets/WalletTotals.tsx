/** Purpose: Show source assets or the current period's expense envelopes above the wallet list. */
import type { JSX, ReactNode } from 'react';
import { formatDate } from '../../app/domain/dates';
import { formatMoney } from '../../app/domain/money';
import type { getLedgerSummary } from '../../app/domain/phase2-selectors';
import type { LedgerState } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { BalanceSummary } from '../../components/BalanceSummary';

interface WalletTotalsProps {
  actions?: ReactNode;
  summary: ReturnType<typeof getLedgerSummary>;
  period: LedgerState['period'];
  spending?: { limit: number; spent: number; remaining: number };
}

/** Show a total with the two supporting amounts relevant to this tab.
 * @param props Source summary, current period and optional purpose amounts.
 * @returns Wallet summary panel.
 */
export function WalletTotals({
  summary,
  period,
  spending,
  actions,
}: WalletTotalsProps): JSX.Element {
  // An overspent wallet does not draw down other envelopes.
  const excess = spending
    ? spending.remaining + spending.spent - spending.limit
    : 0;
  return (
    <BalanceSummary
      label={spending ? 'Ngân sách còn lại' : 'Tổng tài sản ví nguồn'}
      amount={spending ? spending.remaining : summary.assets}
      note={
        spending && (
          <>
            <Icon name="calendar" />
            {formatDate(period.start)} – {formatDate(period.end)}
          </>
        )
      }
      first={
        spending
          ? ['Đã phân bổ', spending.limit]
          : ['Tiền chưa phân bổ', summary.unallocated]
      }
      second={
        spending
          ? ['Đã chi theo ví', spending.spent]
          : ['Tiền đang dành', summary.reserved]
      }
    >
      {excess > 0 && (
        <p className="wallet-excess">
          Chi ngoài ngân sách: {formatMoney(excess)}
        </p>
      )}
      {actions && <div className="wallet-total-actions">{actions}</div>}
    </BalanceSummary>
  );
}
