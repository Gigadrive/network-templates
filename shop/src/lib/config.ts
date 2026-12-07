import 'server-only';

/** Treats an unset or blank variable as absent, and turns a typed "\n" into a line break. */
function text(name: string): string | null {
  const value = process.env[name]?.replace(/\\n/g, '\n').trim();
  return value ? value : null;
}

function currency(): string {
  const code = (text('CURRENCY') ?? 'EUR').toUpperCase();
  if (!/^[A-Z]{3}$/.test(code) || !Intl.supportedValuesOf('currency').includes(code)) {
    throw new Error(`CURRENCY must be an ISO 4217 code such as EUR or USD, not "${code}".`);
  }
  return code;
}

function holdHours(): number {
  const value = text('HOLD_HOURS');
  if (value === null) return 72;
  const hours = Number(value);
  // The queue delivers a delayed message up to a year ahead.
  if (!Number.isFinite(hours) || hours < 0 || hours > 24 * 365) {
    throw new Error(`HOLD_HOURS must be a number of hours from 0 to 8760, not "${value}".`);
  }
  return hours;
}

/** Everything the shop reads from its own environment variables, checked once. */
export const config = {
  shopName: text('SHOP_NAME') ?? 'Shop',
  currency: currency(),
  bankTransferDetails: text('BANK_TRANSFER_DETAILS'),
  pickupDetails: text('PICKUP_DETAILS'),
  holdHours: holdHours(),
};

export function paymentMethods(): ('transfer' | 'pickup')[] {
  const methods: ('transfer' | 'pickup')[] = [];
  if (config.bankTransferDetails) methods.push('transfer');
  if (config.pickupDetails) methods.push('pickup');
  return methods;
}
