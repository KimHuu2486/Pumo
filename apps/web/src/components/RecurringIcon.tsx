/** Purpose: Give recurring entries the same icon and wallet color across views. */
import { Icon } from './Button';
import type { JSX } from 'react';
import { displayColor } from '../app/domain/palette';
import { getWalletIconName } from '../app/domain/wallet-appearance';
import type { Occurrence, Schedule } from '../app/models/index';
import type { ActiveTheme } from '../hooks/useActiveTheme';

/** Render the payment type or the associated purpose wallet.
 * @param props Schedule or occurrence, wallet lookup and current theme.
 * @returns Tinted recurring entry icon.
 */
export function RecurringIcon({
  item,
  purposes,
  theme,
}: {
  item: Occurrence | Schedule;
  purposes: ReadonlyMap<string, { id: string; color: string; icon?: string }>;
  theme: ActiveTheme;
}): JSX.Element {
  const purpose =
    item.targetType === 'purpose' && item.targetId
      ? purposes.get(item.targetId)
      : undefined;
  const name =
    item.kind === 'income'
      ? 'income'
      : item.targetType === 'goal'
        ? 'target'
        : /\b(internet|wi-?fi)\b/i.test(item.name)
          ? 'wifi'
          : purpose
            ? getWalletIconName(purpose)
            : 'repeat';
  const color =
    item.kind === 'income'
      ? 'var(--pos)'
      : purpose
        ? displayColor(purpose.color, theme)
        : 'var(--brand-text)';
  return (
    <span className="ledger-icon" style={{ color }}>
      <Icon name={name} />
    </span>
  );
}
