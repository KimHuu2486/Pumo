/** Purpose: Parse strict whole-VND input and format monetary values. */
/** Parse a complete amount. @param raw Input text. @returns Positive integer VND. */
export function parseMoney(raw: string): number {
  if (!/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)$/.test(raw))
    throw new Error('Nhập số tiền nguyên hợp lệ');
  const value = Number(raw.replaceAll('.', ''));
  if (!Number.isSafeInteger(value) || value <= 0 || value > 999999999)
    throw new Error('Số tiền phải từ 1 đến 999.999.999 ₫');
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
