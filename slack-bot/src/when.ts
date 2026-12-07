// Reads the time at the start of a /later command and turns wall-clock times in
// the team's time zone into instants. Plain code, no IO, so the intake can refuse
// a command it cannot read before anything is queued.
//
//   in 20m <what>, 20 minutes <what>, 2h <what>, 3 days <what>
//   at 14:30 <what>, 14:30 <what>, 9am <what>      today, or tomorrow once it has passed
//   tomorrow <what>, tomorrow at 9:15 <what>       09:00 when no time is given
//   monday <what>, friday 16:00 <what>             the next such day

const UNITS: Record<string, number> = {
  m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
  d: 86400, day: 86400, days: 86400,
};

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The queue delivers at most a year ahead. */
const MAX_AHEAD_MS = 365 * 86400 * 1000;
const MIN_AHEAD_MS = 60 * 1000;
export const MAX_REMINDER_CHARS = 1000;

export type ParsedReminder = { dueAt: Date; text: string } | { error: string };

interface LocalDate {
  year: number;
  month: number;
  day: number;
  weekday: number;
}

/** The calendar date and weekday of an instant in a time zone. */
export function localDate(instant: Date, timeZone: string): LocalDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'long',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: WEEKDAYS.indexOf(get('weekday').toLowerCase()),
  };
}

/** `YYYY-MM-DD` of an instant in a time zone: the day a standup update belongs to. */
export function localDay(instant: Date, timeZone: string): string {
  const { year, month, day } = localDate(instant, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Milliseconds the zone is ahead of UTC at an instant. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The instant a wall-clock time in a zone happens. A time skipped by daylight saving moves forward. */
function zonedTime(date: { year: number; month: number; day: number }, hour: number, minute: number, timeZone: string): Date {
  const naive = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  let instant = naive - offsetAt(naive, timeZone);
  // A second pass settles the offset when the first guess crossed a daylight saving change.
  instant = naive - offsetAt(instant, timeZone);
  return new Date(instant);
}

function addDays(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

/** `14:30`, `9`, `9am`, `3:15pm` → hour and minute. */
function readClock(token: string | undefined): { hour: number; minute: number } | null {
  const match = token?.toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3];
  if (!match[2] && !meridiem) return null; // a bare "9" is too easy to misread
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function parseReminder(input: string, now: Date, timeZone: string): ParsedReminder {
  const words = input.trim().split(/\s+/).filter(Boolean);
  const take = () => words.shift();
  const peek = () => words[0]?.toLowerCase();
  let dueAt: Date | null = null;

  if (peek() === 'in') take();
  const relative = peek()?.match(/^(\d+)([a-z]+)?$/);
  // "9am" is a clock time, not a duration.
  if (relative && relative[2] !== 'am' && relative[2] !== 'pm') {
    // "20m" or "20 minutes"
    take();
    const unit = relative[2] ?? take()?.toLowerCase();
    const seconds = unit ? UNITS[unit] : undefined;
    if (!seconds) return { error: `I could not read the unit "${unit ?? ''}". Use m, h or d, such as \`in 20m\`.` };
    dueAt = new Date(now.getTime() + Number(relative[1]) * seconds * 1000);
  } else {
    const today = localDate(now, timeZone);
    let day: LocalDate | null = null;
    const first = peek();
    if (first === 'today') {
      take();
      day = today;
    } else if (first === 'tomorrow') {
      take();
      day = addDays(today, 1);
    } else if (first && WEEKDAYS.includes(first)) {
      take();
      const ahead = (WEEKDAYS.indexOf(first) - today.weekday + 7) % 7 || 7;
      day = addDays(today, ahead);
    }
    if (peek() === 'at') take();
    const clock = readClock(peek());
    if (clock) take();

    if (!day && !clock) {
      return {
        error: 'Start with when: `in 20m`, `at 14:30`, `tomorrow 9:00` or `friday 16:00`, then what to remind you of.',
      };
    }
    const time = clock ?? { hour: 9, minute: 0 };
    dueAt = zonedTime(day ?? today, time.hour, time.minute, timeZone);
    // "at 14:30" after 14:30 means tomorrow.
    if (!day && dueAt.getTime() <= now.getTime()) dueAt = zonedTime(addDays(today, 1), time.hour, time.minute, timeZone);
  }

  const text = words.join(' ').trim();
  if (!text) return { error: 'Add what to remind you of after the time, such as `/later in 20m check the deploy`.' };
  if (text.length > MAX_REMINDER_CHARS) return { error: `Keep a reminder to ${MAX_REMINDER_CHARS} characters.` };
  const ahead = dueAt.getTime() - now.getTime();
  if (ahead < MIN_AHEAD_MS) return { error: 'That time has passed or is less than a minute away.' };
  if (ahead > MAX_AHEAD_MS) return { error: 'A reminder can be at most a year ahead.' };
  return { dueAt, text };
}

/** "Tue 9 Dec, 14:30" in the team's zone, for messages. */
export function formatWhen(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}
