/** Purpose: Match wallet labels locally to plain text abbreviations.
 * Bank names and codes from https://api.vietqr.io/v2/banks.
 */
import aliases from './bank-aliases.json';

import type { Wallet } from './wallet-types';

/** Normalize Vietnamese names, abbreviations and SePay display labels.
 * @param value Bank name or code, optionally followed by a SePay account label.
 * @returns Exact lookup key with accents and common bank prefixes removed.
 */
function bankKey(value: string): string {
  return value
    .split('·', 1)[0]!
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd')
    .trim()
    .replace(/^(?:ngan hang|nh)\s+/, '')
    .replace(/^(?:tmcp|tnhh mtv)\s+/, '')
    .replace(/[\s.-]/g, '');
}
const banks = new Map<string, string>();
for (const [label, names] of Object.entries(aliases)) {
  for (const name of names) banks.set(bankKey(name), label);
}
const ewallets = new Map([
  ['momo', 'MM'],
  ['zalopay', 'ZP'],
  ['shopeepay', 'SP'],
  ['vnpay', 'VN'],
  ['viettelmoney', 'VT'],
  ['vnptmoney', 'VP'],
  ['airpay', 'SP'],
  ['viettelpay', 'VT'],
]);
/** Keep custom icons and abbreviate recognized financial providers.
 * @param wallet Wallet displayed in the list.
 * @returns Text badge or undefined to preserve the wallet icon.
 */
export function walletInitials(wallet: Wallet): string | undefined {
  if (
    wallet.kind !== 'manual' ||
    wallet.sourceType === 'cash' ||
    ![wallet.sourceType, 'wallet', ''].includes(wallet.icon)
  )
    return;
  return wallet.sourceType === 'ewallet'
    ? ewallets.get(
        bankKey(
          wallet.name.normalize('NFC').replace(/^ví(?: điện tử)?\s+/i, ''),
        ),
      )
    : banks.get(bankKey(wallet.name));
}
