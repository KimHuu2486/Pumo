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
/** Format VND. @param value Integer amount. @returns Localized currency. */
export function formatMoney(value: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
}
