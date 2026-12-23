/**
 * Formatting calculator answers in English or Bangla, with cached Intl formatters.
 *
 * Calendar days print as `4 Mar 2027` and dated moments as `15 Nov 2026, 14:32`; Bangla lines
 * with no Latin digits print in Bangla numerals with Bangla month and unit words where one exists.
 */

import { BANGLA_MONTHS, wall } from './calendar';
import { CURRENCY, DAY, known, one, type Term } from './units';
import { convert, none, rounded, scale, shape, type Moment, type Value } from './values';

const ENGLISH_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';
const NUMBER_FORMATS = new Map<string, Intl.NumberFormat>();

function numberFormat(lakh: boolean, min: number, max: number): Intl.NumberFormat {
  const key = `${lakh ? 'I' : 'U'}:${min}:${max}`;
  let format = NUMBER_FORMATS.get(key);

  if (format === undefined) {
    format = new Intl.NumberFormat(lakh ? 'en-IN' : 'en-US', {
      minimumFractionDigits: min,
      maximumFractionDigits: max,
    });
    NUMBER_FORMATS.set(key, format);
  }

  return format;
}

function grouped(n: number, decimals: number, lakh: boolean, whole = false): string {
  const near = rounded(n, decimals);
  const value = near === 0 ? 0 : near;
  const min = whole && !Number.isInteger(value) ? decimals : 0;

  return numberFormat(lakh, min, decimals).format(value);
}

/** A figure to as many places as it needs: more under one, fewer over a thousand. */
function figure(n: number, lakh: boolean): string {
  const size = Math.abs(n);

  if (size !== 0 && (size < 1e-6 || size >= 1e15)) {
    return n
      .toExponential(5)
      .replace(/\.?0+(?=e)/u, '')
      .replace('e+', 'e');
  }

  const decimals =
    size >= 1000 ? 2 : size >= 1 ? 4 : Math.min(10, 4 - Math.floor(Math.log10(size || 1)));

  return grouped(n, decimals, lakh);
}

function unitLabel({ unit, power }: Term, printed: string, bangla: boolean): string {
  if (power === 2)
    return ['ft', 'in', 'yd', 'mi'].includes(unit.label) ? `sq ${unit.label}` : `${unit.label}²`;
  if (power === 3) return `${unit.label}³`;
  if (bangla && unit.bangla !== undefined) return unit.bangla;

  return printed === '1' ? unit.label : (unit.many ?? unit.label);
}

/** 4,000 seconds as somebody would say it: `1 h 6 min 40 s`. */
function spokenTime(seconds: number, bangla: boolean): string {
  const sign = seconds < 0 ? '-' : '';
  const total = Math.abs(seconds);
  const u = (id: string) => (bangla ? (known(id).bangla ?? id) : id);

  if (total < 60) return `${sign}${figure(total, false)} ${u('s')}`;

  const whole = Math.round(total);
  const text = (
    [
      [Math.floor(whole / 3600), 'h'],
      [Math.floor((whole % 3600) / 60), 'min'],
      [whole % 60, 's'],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, id]) => `${grouped(count, 0, false)} ${u(id)}`)
    .join(' ');

  return `${sign}${text}`;
}

function dayText(at: number, bangla: boolean): string {
  const date = new Date(at);
  const month = (bangla ? BANGLA_MONTHS : ENGLISH_MONTHS)[date.getUTCMonth()];

  return month === undefined ? none() : `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
}

function momentText({ at, zone, said, start, dated, hours }: Moment): string {
  const reading = wall(at, zone);
  const minutes = Math.floor(reading.time / 60_000);
  const hour = Math.floor(minutes / 60);
  const minute = String(minutes % 60).padStart(2, '0');

  if (dated) {
    return `${dayText(reading.day, false)}, ${String(hour).padStart(2, '0')}:${minute}`;
  }

  const clock =
    hours === 24
      ? `${String(hour).padStart(2, '0')}:${minute}`
      : `${hour % 12 || 12}:${minute} ${hour < 12 ? 'am' : 'pm'}`;
  const days = (reading.day - wall(start ?? at, said ?? zone).day) / (DAY * 1000);

  if (days === 0) return clock;
  if (Math.abs(days) === 1) return `${clock}, ${days > 0 ? 'next day' : 'day before'}`;

  return `${clock}, ${Math.abs(days)} days ${days > 0 ? 'later' : 'before'}`;
}

export function print(value: Value, bangla = false): string {
  const result = formatValue(value, bangla);

  return bangla ? result.replace(/\d/gu, (digit) => BANGLA_DIGITS[Number(digit)] ?? digit) : result;
}

function formatValue(value: Value, bangla: boolean): string {
  if (value.type === 'day') return dayText(value.at, bangla);
  if (value.type === 'moment') return momentText(value);
  if (value.type === 'percent')
    return `${grouped(value.n, Math.abs(value.n) < 0.1 ? 4 : 2, false)}%`;

  if (value.base === 'sci') return value.n.toExponential().replace('e+', 'e');

  if (value.base !== undefined) {
    if (!Number.isInteger(value.n)) return none();
    const t = value.n;
    const hex = value.base === 'hex';
    const digits = Math.abs(t).toString(hex ? 16 : value.base === 'bin' ? 2 : 8);

    return `${t < 0 ? '-' : ''}0${hex ? 'x' : value.base[0]}${hex ? digits.toUpperCase() : digits}`;
  }

  if (value.ftIn === true) {
    const total = Math.round(Math.abs(value.n) * 10) / 10;
    const feet = Math.floor(total / 12);

    return `${value.n < 0 ? '-' : ''}${feet} ft ${grouped(total - feet * 12, 1, false)} in`;
  }

  const singleUnit =
    value.terms.length === 1 && value.terms[0]?.power === 1 ? value.terms[0].unit : undefined;

  if (
    !value.exact &&
    !value.span &&
    (value.spoken ||
      (singleUnit?.kind === 'time' &&
        singleUnit.size > 1 &&
        Math.abs(value.n) > 0 &&
        Math.abs(value.n) < 1))
  ) {
    return spokenTime(value.n * scale(value.terms), bangla);
  }

  const shown = value.asUnit === undefined ? value : convert(value, one(value.asUnit));
  const { n, terms, asScale, dp, span } = shown;
  const lakh = shown.lakh === true;

  const money = terms.find((term) => term.unit.kind === 'money' && term.power === 1);
  const over = terms.filter((term) => term !== money && term.power > 0);
  const under = terms
    .filter((term) => term.power < 0)
    .map((term) => `/${unitLabel({ unit: term.unit, power: -term.power }, '1', bangla)}`)
    .join('');

  if (asScale?.label !== undefined) {
    const scaled = n / asScale.size;
    const scaleName = bangla ? (asScale.bangla ?? asScale.label) : asScale.label;
    const head =
      money !== undefined
        ? `${scaled < 0 ? '-' : ''}${money.unit.label}${figure(Math.abs(scaled), false)}`
        : figure(scaled, false);

    return `${head} ${scaleName}${under}`;
  }

  if (money !== undefined) {
    const row = CURRENCY.get(money.unit.id.toLowerCase()) ?? none();
    const size = Math.abs(n);
    const small = size !== 0 && size < 0.01;
    const places =
      dp ?? (small ? Math.min(10, 4 - Math.floor(Math.log10(size))) : (row[3] ?? 2));
    const inLakhs = row[0] === 'BDT' || row[0] === 'INR';
    const text = grouped(size, places, inLakhs, dp !== undefined || !small);

    return `${n < 0 && Number(text.replace(/,/gu, '')) !== 0 ? '-' : ''}${money.unit.label}${text}${under}`;
  }

  const formattedNumber =
    dp !== undefined
      ? grouped(n, dp, lakh)
      : span === true && shape(terms) === 'time1'
        ? grouped(n, terms[0]?.unit.id === 'day' ? 0 : 1, lakh)
        : figure(n, lakh);
  const label = over.map((term) => unitLabel(term, formattedNumber, bangla)).join(' ');

  return `${formattedNumber}${label === '' || label.startsWith('°') ? '' : ' '}${label}${under}`;
}
