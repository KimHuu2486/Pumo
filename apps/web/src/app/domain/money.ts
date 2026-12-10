/** Purpose: Parse strict whole-VND input and format monetary values. */
import { apiMode } from '../data/api-client';

export const MAX_SANDBOX_MONEY_VND = 999_999_999;
export const MAX_API_MONEY_VND = 1_000_000_000_000_000;

/** Parse a complete amount.
 * @param raw Input text.
 * @param allowApiRange Optional override enabling the API-mode ceiling (`1.000.000.000.000.000 ₫`).
 * @returns Positive integer VND.
 */
export function parseMoney(raw: string, allowApiRange = apiMode): number {
  if (!/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)$/.test(raw))
    throw new Error('Nhập số tiền nguyên hợp lệ');
  const value = Number(raw.replaceAll('.', ''));
  const maxAmount = allowApiRange ? MAX_API_MONEY_VND : MAX_SANDBOX_MONEY_VND;
  if (!Number.isSafeInteger(value) || value <= 0 || value > maxAmount)
    throw new Error(
      `Số tiền phải từ 1 đến ${maxAmount.toLocaleString('vi-VN')} ₫`,
    );
  return value;
}
const wholeVndFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});

const currencyVndFormatter = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});

/** Format VND. @param value Integer amount. @returns Localized currency. */
export function formatMoney(value: number): string {
  return currencyVndFormatter.format(value);
}

/** Format a whole VND integer with Vietnamese grouping separators and no currency symbol.
 * @param value Whole VND amount.
 * @returns Formatted numeric string.
 */
export function formatAmountNumber(value: number): string {
  return wholeVndFormatter.format(Math.round(value));
}
