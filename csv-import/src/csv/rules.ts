/**
 * What a clean contact looks like. Edit this file to import something else: the canonical
 * columns, the header spellings that map to them, and one normalising check per column.
 */

/** The columns the importer understands, in the order the cleaned file lists them. */
export const CANONICAL_COLUMNS = ['email', 'first_name', 'last_name', 'company', 'phone', 'country'] as const;
export type CanonicalColumn = (typeof CANONICAL_COLUMNS)[number];

/** Header spellings, compared after lowercasing and dropping everything but letters and digits. */
const ALIASES: Record<CanonicalColumn, string[]> = {
  email: ['email', 'emailaddress', 'mail', 'eaddress'],
  first_name: ['firstname', 'first', 'givenname', 'forename'],
  last_name: ['lastname', 'last', 'surname', 'familyname'],
  company: ['company', 'companyname', 'organization', 'organisation', 'employer'],
  phone: ['phone', 'phonenumber', 'telephone', 'tel', 'mobile', 'mobilephone'],
  country: ['country', 'countrycode'],
};

const BY_ALIAS = new Map<string, CanonicalColumn>(
  CANONICAL_COLUMNS.flatMap((column) => ALIASES[column].map((alias) => [alias, column] as const))
);

export function canonicalColumn(header: string): CanonicalColumn | undefined {
  return BY_ALIAS.get(header.toLowerCase().replace(/[^a-z0-9]/g, ''));
}

/** Labels for the problem summary on the job page and the `problem` column of the error report. */
export const PROBLEMS = {
  missingEmail: 'Missing email',
  invalidEmail: 'Invalid email',
  duplicateEmail: 'Duplicate email',
  invalidPhone: 'Invalid phone number',
  invalidCountry: 'Country is not a two-letter code',
  tooLong: 'Value too long',
  fieldCount: 'Wrong number of fields',
  unreadable: 'Unreadable row',
} as const;
export type Problem = (typeof PROBLEMS)[keyof typeof PROBLEMS];

/** The normalised value, or the problem that rejects the row. */
export type Check = { value: string } | { problem: Problem; detail: string };

// The WHATWG pattern for <input type="email">, applied after lowercasing, plus a dot in the domain.
const EMAIL =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const collapse = (value: string) => value.trim().replace(/\s+/g, ' ');

function text(column: string, max: number) {
  return (raw: string): Check => {
    const value = collapse(raw);
    return value.length > max
      ? { problem: PROBLEMS.tooLong, detail: `${column} is longer than ${max} characters` }
      : { value };
  };
}

export const CHECKS: Record<CanonicalColumn, (raw: string) => Check> = {
  email(raw) {
    const value = raw.trim().toLowerCase();
    if (!value) return { problem: PROBLEMS.missingEmail, detail: 'email is empty' };
    if (value.length > 254 || !EMAIL.test(value)) {
      return { problem: PROBLEMS.invalidEmail, detail: `"${raw.trim()}" is not an email address` };
    }
    return { value };
  },
  first_name: text('first_name', 100),
  last_name: text('last_name', 100),
  company: text('company', 200),
  phone(raw) {
    if (!raw.trim()) return { value: '' };
    // Keep a leading + (or the international 00 prefix), drop the usual separators.
    const value = raw
      .trim()
      .replace(/^00/, '+')
      .replace(/[\s().\-/]/g, '');
    return /^\+?\d{7,15}$/.test(value)
      ? { value }
      : { problem: PROBLEMS.invalidPhone, detail: `"${raw.trim()}" is not a phone number` };
  },
  country(raw) {
    const value = raw.trim().toUpperCase();
    if (!value) return { value };
    return /^[A-Z]{2}$/.test(value)
      ? { value }
      : { problem: PROBLEMS.invalidCountry, detail: `"${raw.trim()}" is not an ISO 3166 code such as DE` };
  },
};
