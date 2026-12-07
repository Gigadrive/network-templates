/** How many minor units a currency has: 2 for EUR and USD, 0 for JPY. */
export function minorDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Formats whole minor units, such as 2450 cents, as "€24.50". */
export function formatMoney(cents: number, currency: string): string {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat('en', { style: 'currency', currency, minimumFractionDigits: digits }).format(
    cents / 10 ** digits,
  );
}

/** Shows minor units as the plain number an admin types, such as "24.50". */
export function centsToInput(cents: number, currency: string): string {
  const digits = minorDigits(currency);
  return (cents / 10 ** digits).toFixed(digits);
}

/**
 * Reads a price an admin typed, such as "24.5", "24,50" or "1200", into whole minor units without
 * going through floating point. Returns null for anything else.
 */
export function parsePrice(input: string, currency: string): number | null {
  const digits = minorDigits(currency);
  const match = /^(\d{1,9})(?:[.,](\d*))?$/.exec(input.trim());
  if (!match) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return null;
  return Number(match[1]) * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
}
