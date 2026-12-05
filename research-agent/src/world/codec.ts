// Entities and events are stored as JSON. Dates and byte arrays do not survive JSON.stringify,
// so they are written as tagged objects and turned back into Date and Uint8Array on read.

function replacer(this: Record<string, unknown>, key: string, value: unknown): unknown {
  // `value` has already been through Date#toJSON, so look at the original.
  const raw = this[key];
  if (raw instanceof Date) return { __type: 'Date', value: raw.toISOString() };
  if (value instanceof Uint8Array) return { __type: 'Uint8Array', data: Buffer.from(value).toString('base64') };
  return value;
}

function reviver(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object') {
    const tagged = value as { __type?: unknown; value?: unknown; data?: unknown };
    if (tagged.__type === 'Date' && typeof tagged.value === 'string') return new Date(tagged.value);
    if (tagged.__type === 'Uint8Array' && typeof tagged.data === 'string') {
      return new Uint8Array(Buffer.from(tagged.data, 'base64'));
    }
  }
  return value;
}

export function encode(value: unknown): string {
  return JSON.stringify(value, replacer);
}

export function decode<T>(text: unknown): T {
  return JSON.parse(String(text), reviver) as T;
}
