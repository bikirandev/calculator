/**
 * Calendar days, weekdays, and time zone clocks for the notepad calculator.
 *
 * `Intl.DateTimeFormat` instances are cached per time zone so repeated calls on a page stay fast.
 */

import { DAY } from './units';
import { isDateMs, none, type Day } from './values';

export const BANGLA_MONTHS =
  'জানুয়ারি ফেব্রুয়ারি মার্চ এপ্রিল মে জুন জুলাই আগস্ট সেপ্টেম্বর অক্টোবর নভেম্বর ডিসেম্বর'.split(
    ' ',
  );

const MONTHS = new Map<string, number>([['sept', 8]]);
const WEEKDAY_INDEX = new Map<string, number>();

const addIndexed = (map: Map<string, number>, words: readonly string[], abbrev = false): void =>
  words.forEach((word, index) => {
    const key = word.normalize('NFC');

    map.set(key, index);
    if (abbrev) map.set(key.slice(0, 3), index);
  });

addIndexed(
  MONTHS,
  'january february march april may june july august september october november december'.split(
    ' ',
  ),
  true,
);
addIndexed(MONTHS, BANGLA_MONTHS);
addIndexed(WEEKDAY_INDEX, 'sunday monday tuesday wednesday thursday friday saturday'.split(' '));
addIndexed(WEEKDAY_INDEX, 'রবিবার সোমবার মঙ্গলবার বুধবার বৃহস্পতিবার শুক্রবার শনিবার'.split(' '));

export const monthOf = (word: string): number => MONTHS.get(word.normalize('NFC')) ?? -1;
export const weekdayOf = (word: string): number => WEEKDAY_INDEX.get(word.normalize('NFC')) ?? -1;

let zones: Map<string, string> | null = null;

const cityOf = (zone: string): string =>
  zone.slice(zone.lastIndexOf('/') + 1).replace(/_/gu, ' ').toLowerCase();

/** Older clocks know the zones but cannot list them. Some still use a city's former name. */
function cityClocks(): Map<string, string> {
  const cities = new Map<string, string>();

  try {
    for (const zone of Intl.supportedValuesOf('timeZone')) cities.set(cityOf(zone), zone);
  } catch {
    // The names below work without a list from Intl.
  }

  for (const [zone, names = ''] of [
    ['UTC', 'gmt'],
    ['America/New_York', 'et,est,edt,washington,boston,miami'],
    ['America/Los_Angeles', 'pt,pst,pdt,california,san francisco'],
    ['America/Chicago'], ['America/Toronto'], ['America/Sao_Paulo', 'são paulo'],
    ['Europe/London', 'uk'], ['Europe/Berlin', 'cet'], ['Europe/Madrid', 'barcelona'],
    ['Europe/Paris'], ['Europe/Rome'], ['Europe/Moscow'], ['Europe/Istanbul'],
    ['Europe/Kiev', 'kyiv'],
    ['Asia/Dubai', 'abu dhabi'], ['Asia/Riyadh', 'jeddah'], ['Asia/Qatar', 'doha'],
    ['Asia/Karachi', 'islamabad,lahore'],
    ['Asia/Dhaka', 'bangladesh,chittagong,chattogram,sylhet'],
    ['Asia/Calcutta', 'kolkata,ist,delhi,mumbai,chennai,bangalore,bengaluru,hyderabad'],
    ['Asia/Katmandu', 'kathmandu'], ['Asia/Rangoon', 'yangon'],
    ['Asia/Saigon', 'ho chi minh,ho chi minh city,hanoi'],
    ['Asia/Hong_Kong', 'hkt'], ['Asia/Shanghai', 'beijing,shenzhen'], ['Asia/Tokyo', 'osaka'],
    ['Asia/Kuwait'], ['Asia/Muscat'], ['Asia/Bangkok'], ['Asia/Singapore'],
    ['Asia/Kuala_Lumpur'], ['Asia/Jakarta'], ['Asia/Manila'], ['Asia/Seoul'],
    ['Australia/Sydney', 'aest'], ['Australia/Melbourne'],
    ['Africa/Cairo'], ['Africa/Lagos'], ['Africa/Nairobi'], ['Africa/Johannesburg'],
  ] as const) {
    const city = cityOf(zone);
    const aliases = names === '' ? [] : names.split(',');
    const listed = cities.get(city) ?? cities.get(aliases[0] ?? '') ?? zone;

    cities.set(city, listed);
    for (const name of aliases) cities.set(name, listed);
  }

  return cities;
}

/** Every city Intl has a clock for, and the short names people use for a few of them. */
export function zoneNamed(words: string): string | undefined {
  zones ??= cityClocks();

  return zones.get(words.replace(/_/gu, ' '));
}

const clocks = new Map<string, Intl.DateTimeFormat>();

function clockFormat(zone: string): Intl.DateTimeFormat {
  let format = clocks.get(zone);

  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        hourCycle: 'h23',
      });
    } catch {
      return none();
    }

    clocks.set(zone, format);
  }

  return format;
}

/** The wall clock of a moment in a zone, as UTC midnight plus elapsed milliseconds of the day. */
export function wall(at: number, zone: string): { readonly day: number; readonly time: number } {
  if (!isDateMs(at)) return none();

  const values: Record<string, number> = {};

  for (const part of clockFormat(zone).formatToParts(at)) {
    values[part.type] = Number(part.value);
  }

  return {
    day: Date.UTC(values['year'] ?? 0, (values['month'] ?? 1) - 1, values['day'] ?? 1),
    time:
      (((values['hour'] ?? 0) * 60 + (values['minute'] ?? 0)) * 60 + (values['second'] ?? 0)) *
      1000,
  };
}

/** The moment a zone's clock reads `time` today, there. */
export function momentAt(time: number, zone: string, now: number): number {
  const wanted = wall(now, zone).day + time;
  let at = wanted;

  for (let turn = 0; turn < 2; turn += 1) {
    const shown = wall(at, zone);

    at += wanted - (shown.day + shown.time);
  }

  return at;
}

/** A Unix timestamp in seconds, or in milliseconds when it has their digits. */
export const unix = (n: number): number => (Math.abs(n) >= 1e11 ? n : n * 1000);

/** A real calendar day, rejecting rollovers such as 31 February. */
export function calendarDay(year: number, month: number, day: number): Day {
  if (
    ![year, month, day].every(Number.isInteger) ||
    year < 1 ||
    year > 9999 ||
    month < 0 ||
    month > 11 ||
    day < 1 ||
    day > 31
  ) {
    return none();
  }

  const date = new Date(0);

  date.setUTCFullYear(year, month, day);

  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
    ? { type: 'day', at: date.getTime() }
    : none();
}

/** A day without a year. The next or last 29 February can be several years away. */
export function namedDay(
  today: number,
  month: number,
  day: number,
  dir: 'future' | 'past' | null,
): Day {
  if (!isDateMs(today)) return none();
  let year = new Date(today).getUTCFullYear();

  if (dir !== null) {
    const step = dir === 'future' ? 1 : -1;

    if ((Date.UTC(year, month, day) - today) * step < 0) year += step;
    if (month === 1 && day === 29) {
      while (year % 4 !== 0 || (year % 100 === 0 && year % 400 !== 0)) year += step;
    }
  }

  return calendarDay(year, month, day);
}

/** Next or previous occurrence of a weekday strictly away from `today`. */
export function weekday(today: number, index: number, back: boolean): Day {
  const distance = (index - new Date(today).getUTCDay() + 7) % 7;
  const days = back ? distance - 7 : distance === 0 ? 7 : distance;

  return { type: 'day', at: today + days * DAY * 1000 };
}
