/** Purpose: Resolve persisted wallet icon choices to existing Version 2 assets while preserving legacy default appearances. */
const ICON_NAMES: Record<string, string> = {
  food: 'fork',
  shopping: 'layers',
  home: 'house',
  travel: 'car',
  bank: 'bank',
  cash: 'cash',
  ewallet: 'ewallet',
  target: 'target',
  wallet: 'wallet',
};
const LEGACY_ICONS: Record<string, string> = {
  'source-bank': 'bank',
  'source-cash': 'cash',
  'source-ewallet': 'ewallet',
  'purpose-home': 'house',
  'purpose-food': 'fork',
  'purpose-transport': 'car',
};
/** Resolve an explicit choice, falling back to the original entity appearance. @param wallet Wallet identity and persisted presentation. @returns Existing icon asset name. */
export function getWalletIconName(wallet: {
  id: string;
  icon?: string;
  sourceType?: string;
}): string {
  if (wallet.icon) return ICON_NAMES[wallet.icon] ?? 'wallet';
  return (
    LEGACY_ICONS[wallet.id] ??
    (wallet.sourceType ? ICON_NAMES[wallet.sourceType] : undefined) ??
    'wallet'
  );
}
