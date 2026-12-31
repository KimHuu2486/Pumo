/** Purpose: Resolve bank identities locally without sending account labels to a third party.
 * Source: https://api.vietqr.io/v2/banks (roundLogo, or logo for missing / ambiguous marks).
 * Optional licensed files go in src/assets/wallet-logos using the catalog filenames.
 */
import logos from './bank-logos.json';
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
const files = new Map<string, string>();
for (const [file, names] of Object.entries(logos)) {
  for (const name of names) files.set(bankKey(name), file);
}

const initials: Record<string, string> = {
  'momo.png': 'MM',
  'vnpay.png': 'VN',
  'shopeepay.png': 'SP',
  'zalopay.png': 'ZP',
  'viettelmoney.png': 'VT',
  'vnptmoney.png': 'VP',
  '970454.png': 'BV',
  '970444.png': 'VCN',
  '970406.png': 'VK',
  '970414.png': 'MBV',
};
/** Provide a text label when artwork is unavailable. @param file Known logo filename. @returns Short badge text. */
export function bankInitials(file: string): string {
  const catalog: Record<string, string[]> = logos;
  const code = initials[file] ?? catalog[file]?.[0] ?? '';
  return code.length <= 4
    ? code.toUpperCase()
    : code.replace(/[^A-Z]/g, '').slice(0, 3) || code.slice(0, 2).toUpperCase();
}
const ewallets = new Map([
  ['momo', 'momo.png'],
  ['zalopay', 'zalopay.png'],
  ['shopeepay', 'shopeepay.png'],
  ['vnpay', 'vnpay.png'],
  ['viettelmoney', 'viettelmoney.png'],
  ['vnptmoney', 'vnptmoney.png'],
  ['airpay', 'shopeepay.png'],
  ['viettelpay', 'viettelmoney.png'],
]);
/** Only substitute default icons of recognized bank sources.
 * @param wallet Source or purpose shown in the wallet list.
 * @returns Local filename or undefined for the selected wallet icon.
 */
export function bankLogo(wallet: Wallet): string | undefined {
  if (wallet.kind !== 'manual') return;
  if (
    wallet.sourceType === 'ewallet' &&
    ['ewallet', 'wallet', ''].includes(wallet.icon)
  )
    return ewallets.get(
      bankKey(wallet.name.replace(/^ví(?: điện tử)?\s+/i, '')),
    );
  if (
    wallet.sourceType !== 'bank' ||
    !['bank', 'wallet', ''].includes(wallet.icon)
  )
    return;
  return files.get(bankKey(wallet.name));
}
