/**
 * How the line being typed goes on: the rest of a word, or the next words. One guess, or none.
 *
 * Each rule knows one way a line goes on. What an amount is turned into is first tried on a copy of the
 * page, so nothing is offered that the calculator could not answer.
 */

import { monthOf, zoneNamed } from './calendar';
import type { Page, Setting } from './context';
import { readPage, tryLine, type Tried } from './page';
import { plain } from './tokens';
import { CURRENCY, RATES, SCALES, UNITS } from './units';
import { isAmount, isMoney, shape, type Value } from './values';

const list = (words: string): readonly string[] => words.split(',');

/** What one kind of amount is turned into. */
interface Kind {
  /** The likeliest first. */
  readonly into: readonly string[];

  /** Where the likeliest is offered before a letter of it: after `in `, or after the amount alone too. */
  readonly soon?: 'in' | 'alone';

  /** What it is asked for in Bangla: `১০০ ডলার কত টাকা`. */
  readonly bangla?: readonly string[];
}

const MONEY = list('dollars,riyal,rupees,euros,pounds,ringgit,dirham,yuan,yen,dinar,lakh,crore');
const LAND = list('sq ft,katha,decimals,bigha,acres,sq m');
const TAKA: Kind = { into: MONEY, soon: 'in', bangla: list('ডলার,রিয়াল') };
const OTHER_MONEY: Kind = { into: ['taka', ...MONEY], soon: 'alone', bangla: ['টাকা'] };
const NUMBER: Kind = { into: list('hex,binary,lakh,crore,million,octal') };
const HEIGHT: Kind = { into: list('cm,metres,inches'), soon: 'alone' };
const GOLD: Kind = { into: list('grams,ana,ounces'), soon: 'alone', bangla: ['গ্রাম'] };
const HOURS: Kind = { into: list('hours,minutes,days,seconds,weeks,months') };
const SCREEN: Kind = { into: list('px,rem,em,pt'), soon: 'alone' };

/** The other kinds, by a unit's id where it has its own and by what is measured otherwise. */
const KINDS = new Map<string, Kind>([
  ['katha', { into: LAND, soon: 'alone', bangla: ['বর্গফুট'] }],
  ['length2', { into: LAND, bangla: list('কাঠা,বর্গফুট') }],
  ['km', { into: list('miles,metres') }],
  ['mi', { into: list('km,metres'), soon: 'in' }],
  ['length1', { into: list('feet,inches,metres,cm') }],
  ['length3', { into: list('litres,ml,gallons,cups') }],

  // Pounds are money too: `100 pounds in taka`.
  ['mass1', { into: list('grams,pounds,kg,ounces,taka,tonnes,bhori') }],
  ['time1', { into: list('hours,days,weeks,months,years,minutes,seconds') }],
  ['heat1', { into: list('°C,°F,celsius,fahrenheit,kelvin'), soon: 'alone' }],
  ['data1 time-1', { into: list('MB/s,Mbps,GB/s'), soon: 'in' }],
  ...list('bhori,ana,roti').map((unit) => [unit, GOLD] as const),
  ...list('h,min,s').map((unit) => [unit, HOURS] as const),
  ...list('px,rem,em,pt').map((unit) => [unit, SCREEN] as const),
]);

/** What a figure may be of, the likeliest first. With `s` after a bar, more than one ends in it. */
const OF_A_FIGURE = list(
  'taka,dollar|s,dozen,riyal,rupee|s,euro|s,pound|s,ringgit,dirham,lakh,crore,million,billion,' +
    'thousand,hour|s,minute|s,second|s,day|s,week|s,month|s,year|s,katha,bigha,bhori,decimal|s,' +
    'acre|s,gram|s,litre|s,metre|s,kilometre|s,gallon|s,tonne|s,ounce|s,celsius,fahrenheit',
);

/** Those written so often that two letters are enough. The others wait for a third. */
const OFTEN = new Set(
  list('taka,dollar|s,riyal,euro|s,rupee|s,lakh,crore,thousand,hour|s,day|s,week|s,katha,bhori'),
);

/** Other words that follow a figure and begin as a unit does: `450 minus 12`, `5 miles`. */
const NOT_A_UNIT = list('minus,miles,বিয়োগ').map((word) => word.normalize('NFC'));

/** The words it offers, for the tests to hold the calculator to reading each. */
export const OFFERED = {
  into: [TAKA, OTHER_MONEY, NUMBER, HEIGHT, ...KINDS.values()].flatMap((kind) => kind.into),
  ofAFigure: OF_A_FIGURE.map((word) => word.replace('|', '')),
  ofMoney: list('lakh,crore,thousand,million,billion'),
  ofAPrice: list('hour,day,week,month,year,minute'),
  ofAPercentage: list('discount,commission,interest'),
  bangla: list('টাকা,ডলার,রিয়াল,লাখ,হাজার,কোটি,কেজি,গ্রাম,কাঠা,বিঘা,ভরি,দিন,মাস,বছর,ঘণ্টা,মিনিট'),
  months: list(
    'January,February,March,April,May,June,July,August,September,October,November,December',
  ),
  cities: list('Dhaka,London,New York,Dubai,Riyadh,Singapore,Sydney'),
  otherCities: list(
    'Toronto,Kolkata,Kuala Lumpur,Tokyo,Paris,Berlin,Los Angeles,Chicago,Melbourne,Hong Kong,' +
      'Kuwait,Muscat,Istanbul,Rome,Madrid,Karachi,Bangkok,Seoul,Shanghai,Manila,Jakarta',
  ),
  openings: list('today,tomorrow,yesterday,total,average,time in '),
  longOpenings: list('days until ,days since ,days between ,weeks until ,square root of '),
} as const;

/** The line as far as it is typed, and the page it is on. */
interface Typed {
  readonly line: string;
  readonly zone: string;

  /** The reader's own city, as their zone names it, where the calculator reads it. */
  readonly own: string | undefined;

  /** The names given above, the latest first. */
  readonly names: () => readonly string[];

  /** What a line would be worth in this one's place. */
  readonly worth: (line: string) => Tried;
}

/** What a rule offers: null where nothing is to be, and undefined where the next rule may know. */
type Offer = string | null | undefined;

/** The rest of the first option that begins as typed, or null where what is typed is one already. */
function rest(typed: string, options: readonly string[]): string | null {
  const start = typed.normalize('NFC').toLowerCase();

  // It follows the case being typed: `cost + v` goes on with `at`, for VAT.
  const small = /\p{Ll}/u.test(typed) && !/\p{Lu}/u.test(typed);

  for (const option of options) {
    const whole = option.normalize('NFC');

    if (start !== '' && whole.toLowerCase().trim() === start.trim()) return null;
    if (!whole.toLowerCase().startsWith(start)) continue;
    const more = small ? whole.slice(start.length).toLowerCase() : whole.slice(start.length);

    // One letter is quicker typed, and a Bangla letter is not drawn apart from a sign that joins it.
    if (more.trim().length > 1 && !/^\p{M}/u.test(more) && !/\u09cd$/u.test(typed)) return more;
  }

  return null;
}

/** The rest of a city's name, once one is likelier than the others. */
function city(typed: string, own: string | undefined): string | null {
  const start = typed.toLowerCase();
  const beginning = (names: readonly string[]) =>
    names.filter((name) => name.toLowerCase().startsWith(start));

  if (own?.toLowerCase().startsWith(start)) return rest(typed, [own]);

  // One letter may be a zone's short name: `est`, `pst`, `gmt`.
  const likely = beginning(OFFERED.cities);
  const found = likely.length > 0 || typed.length < 2 ? likely : beginning(OFFERED.otherCities);

  return found.length === 1 ? rest(typed, found) : null;
}

/** What kind of amount a value is. */
function kindOf(value: Value | null): Kind | undefined {
  if (value === null || !isAmount(value)) return undefined;
  const money = value.terms.find(({ unit, power }) => unit.kind === 'money' && power === 1);

  if (money !== undefined) return money.unit.id === 'BDT' ? TAKA : OTHER_MONEY;
  if (value.terms.length === 0) return NUMBER;

  // `5 ft 7 in` is feet, shown in inches.
  if (value.asUnit?.id === 'in') return HEIGHT;

  return KINDS.get(value.terms[0]?.unit.id ?? '') ?? KINDS.get(shape(value.terms));
}

/** The zone of a clock alone, which has no answer until something is done with it: `10 am New York`. */
function zoneOfClock(words: string, { worth }: Typed): string | undefined {
  if (!/\d\s*(?:am|pm)\b|\d:\d\d/iu.test(words)) return undefined;
  const { value } = worth(`${words} + 0 min`);

  return value?.type === 'moment' ? value.zone : undefined;
}

/** What an amount is asked for in Bangla: `১০০ ডলার ` goes on with `কত টাকা`. */
function inBangla({ line, worth }: Typed): Offer {
  const asked = /^(.*\S)\s+কত\s+([\p{L}\p{M}]*)$/u.exec(line);
  const [, left, typed = ''] =
    asked ?? /^\s*([০-৯][০-৯,.]*\s*[\p{L}\p{M}]+)\s(ক?)$/u.exec(line) ?? [];

  if (left === undefined) return undefined;
  const kind = kindOf(worth(left).value);
  const into = kind?.bangla ?? [];

  if (asked !== null) return typed === '' && kind?.soon === undefined ? null : rest(typed, into);

  return kind?.soon === 'alone'
    ? rest(
        typed,
        into.map((word) => `কত ${word}`),
      )
    : null;
}

/** What an amount or a clock is turned into: `500 riyal in t`, `10 am New York in D`, `time in L`. */
function turnedInto(typed: Typed): Offer {
  const match = /^(.*\S)\s+(in|to|into)\s+([\p{L}\p{M}°%/][\p{L}\p{M}/ ]*)?$/iu.exec(typed.line);

  if (match === null) return undefined;
  const [, left = '', verb = '', target = ''] = match;

  // After `to`, a figure is as likely: `from $20 to $30`.
  const bare = target === '';

  if (bare && verb !== 'in') return null;
  if (/^(?:.*[=:]\s*)?time$/iu.test(left)) return bare ? null : city(target, undefined);
  const zone = zoneOfClock(left, typed);

  if (zone !== undefined) {
    const own = zone === typed.zone ? undefined : typed.own;

    return bare ? (own ?? null) : city(target, own);
  }

  const { value, answer } = typed.worth(left);
  const kind = kindOf(value);

  // A plain number beside words counts something: `5 rooms in h`.
  if (kind === undefined || (kind === NUMBER && /\p{L}/u.test(left))) return null;
  if (bare && kind.soon === undefined) return null;

  // `in min` and `in C` are finished as they are.
  const finished = /^(?:\p{Lu}|..+)$/u.test(target) ? typed.worth(typed.line).answer : null;

  for (const option of kind.into) {
    if (option.toLowerCase() === target.trim().toLowerCase()) return null;
    const more = rest(target, [option]);
    const turned = more === null ? null : typed.worth(typed.line + more).answer;

    // Where the likeliest cannot be had, as another currency cannot without its rate, the next is no guess.
    if (bare && turned === null) return null;
    if (turned !== null && turned !== answer) return turned === finished ? null : more;
  }

  return null;
}

/** An amount or a clock by itself, with a space after it and perhaps the beginning of `in`. */
const ALONE =
  /^\s*([$€£₹]\s*[\d,.]+|\d[\d:.]*\s*(?:am|pm)(?:\s\p{L}+)+|[\d,.]+\s*\p{L}+(?:\s[\d,.]+\s*\p{L}+)?)\s(i|in)?$/u;

/** What an amount alone on its line is mostly wanted in: `500 riyal ` goes on with `in taka`. */
function alone(typed: Typed): Offer {
  const [, left, begun = ''] = ALONE.exec(typed.line) ?? [];

  if (left === undefined) return undefined;
  const wanted =
    zoneOfClock(left, typed) !== undefined || kindOf(typed.worth(left).value)?.soon === 'alone';
  const target = wanted ? turnedInto({ ...typed, line: `${left} in ` }) : null;

  return target ? `${'in '.slice(begun.length)}${target}` : null;
}

/** Whose clock it is: `10 am New Y`. */
function whoseClock({ line, own }: Typed): Offer {
  const typed = /\d\s*(?:am|pm)\s+(\p{L}[\p{L} ]*\p{L})$/iu.exec(line)?.[1];

  return typed === undefined || /^(?:in|to|into)$/iu.test(typed) ? undefined : city(typed, own);
}

/** What a price is for: `৳800/h`, `৳500 per d`. */
function ofAPrice({ line, worth }: Typed): Offer {
  const [, left = '', typed = ''] = /^(.*\S)(?:\/|\s+per\s+)([a-z]+)$/iu.exec(line) ?? [];
  const units = OFFERED.ofAPrice.filter((unit) => unit.startsWith(typed.toLowerCase()));

  if (typed === '' || units.length !== 1) return undefined;
  const { value } = worth(left);

  return value !== null && isMoney(value) ? rest(typed, units) : undefined;
}

/** What a percentage is: `15% di`. */
function ofAPercentage({ line }: Typed): Offer {
  const typed = /%\s+([a-z]{2,})$/iu.exec(line)?.[1];

  return typed === undefined || typed === 'in'
    ? undefined
    : (rest(typed, OFFERED.ofAPercentage) ?? undefined);
}

/** A sign or a word of a sum, which a name can follow: `Cost + V`, `5% of C`. */
const BEFORE_A_NAME =
  /(?:[=+\-*/×÷(]|\S\s+(?:of|off|on|and|with|minus|plus|times|less|per|by|from|x|এর|যোগ|বিয়োগ))\s*$/iu;

/** A name given above: from its third letter where the line begins, and from its first in a sum. */
function aName({ line, names }: Typed): Offer {
  for (const { index } of line.matchAll(/[\p{L}_]/gu)) {
    // Looked at by hand: a browser from before 2023 stops at a pattern that looks behind itself.
    if (/[\p{L}\p{M}\d'’]/u.test(line.charAt(index - 1))) continue;
    const before = line.slice(0, index);
    const typed = line.slice(index);
    const first = before.trim() === '';

    if (first ? typed.trim().length < 3 : !BEFORE_A_NAME.test(before)) continue;

    // Below `Year 1`, a line that begins `Yea` is likelier to be about `Year 2`.
    const given = first ? names().filter((name) => !/[\d০-৯]$/u.test(name)) : names();

    if (given.some((name) => name.toLowerCase() === typed.trim().toLowerCase())) return null;
    const more = rest(typed, given);

    if (more !== null) return more;
  }

  return undefined;
}

/** Words, and whole dates, that make the figure after them a day: `days until 16 de`. */
const BEFORE_A_DAY =
  /\b(?:until|till|since|between|from|today|born|age|days? to)\b|\d[./-]\d{1,2}[./-]\d\d/iu;

/** The month of a day: `16 De`, `days until 16 de`, `16 dece`. */
function monthOfADay(before: string, day: number, typed: string): Offer {
  const start = typed.toLowerCase();

  // A capital after a figure begins a month or somebody's name, never a unit: `Rahim 500 Ka`.
  const sure =
    /^\p{Lu}/u.test(typed) ||
    BEFORE_A_DAY.test(before) ||
    before.split(' ').some((word) => monthOf(word.toLowerCase()) >= 0);

  if (!sure && typed.length < 4) return undefined;
  const months = OFFERED.months.filter((month) => month.toLowerCase().startsWith(start));

  if (Number.isInteger(day) && day >= 1 && day <= 31 && months.length === 1) {
    return rest(typed, months);
  }

  return sure ? null : undefined;
}

/** A figure and the word begun after it, with its sign and its lakh or thousand: `৳1.5 lakh ta`. */
const FIGURE = new RegExp(
  `(?:^|[\\s(=:+\\-*/×÷]|([৳$€£₹¥])\\s*)([\\d০-৯](?:[\\d০-৯,.]*[\\d০-৯])?)` +
    `(\\s+(?:${OFFERED.ofMoney.join('|')}|লাখ|হাজার|কোটি))?\\s+([\\p{L}\\p{M}]{2,})$`,
  'iu',
);

/** What a figure is of: `500 ri`, `৳5 la`. */
function ofAFigure({ line }: Typed): Offer {
  const match = FIGURE.exec(line);

  if (match === null) return undefined;
  const [, sign, figure = '', scale, typed = ''] = match;
  const word = typed.normalize('NFC').toLowerCase();

  // A code in capitals and a word it knows are finished: `100 USD`, `5 min`, `16 Dec`.
  if (/^\p{Lu}+$/u.test(typed) || monthOf(word) >= 0 || SCALES.has(word)) return null;
  if (sign !== undefined && scale === undefined) return rest(typed, OFFERED.ofMoney);
  if ([UNITS, CURRENCY, RATES].some((known) => known.has(word))) return null;
  if (NOT_A_UNIT.some((other) => other.startsWith(word))) return null;

  // With a lakh or a thousand after it, a figure is neither one, nor a few, nor a day.
  const n = scale === undefined ? Number(plain(figure).replace(/,/gu, '')) : Infinity;

  // Fewer than ten are counted, not paid: `3 dozen`, `3 tables`, `৩ টা`.
  if (n < 10 && /^(?:do|ta|টা)$/u.test(word)) return null;
  if (/[\u0980-\u09ff]/u.test(typed)) return rest(typed, OFFERED.bangla);
  const month = monthOfADay(line.slice(0, match.index), n, typed);

  if (month !== undefined) return month;

  return rest(
    typed,
    OF_A_FIGURE.filter((unit) => typed.length > 2 || OFTEN.has(unit)).map((unit) =>
      unit.replace(n === 1 ? '|s' : '|', ''),
    ),
  );
}

/** `450 is ` goes on with `what % of `. */
function share({ line }: Typed): Offer {
  const match = /^\s*[$৳]?[\d,.]+\s+is\s+([\p{L}%][\p{L}% ]*)?$/u.exec(line);

  return match === null ? undefined : rest(match[1] ?? '', ['what % of ']);
}

/** The ways a line begins, from the third letter, or the second word of a longer one: `tod`, `days u`. */
function opening({ line }: Typed): Offer {
  const typed = /^(?:.*[=:]\s*|\s*)(\p{L}[\p{L} ]{2,})$/u.exec(line)?.[1];

  if (typed === undefined) return null;

  return rest(typed, /\S\s+\S/u.test(typed) ? OFFERED.longOpenings : OFFERED.openings);
}

const RULES: readonly ((typed: Typed) => Offer)[] = [
  inBangla,
  turnedInto,
  whoseClock,
  ofAPrice,
  ofAPercentage,
  aName,
  ofAFigure,
  share,
  alone,
  opening,
];

/** What is likeliest to come next at `caret`, when it is at the end of its line. */
export function suggest(text: string, caret: number, setting: Setting): string | null {
  const start = text.lastIndexOf('\n', caret - 1) + 1;
  const line = text.slice(start, caret);

  if (!/^[^\S\n]*(?:\n|$)/u.test(text.slice(caret)) || /^\s*(?:$|#|\/\/)/u.test(line)) return null;

  // The lines above are read once, and only where a rule asks.
  let above: Page | undefined;
  const page = () => (above ??= readPage(text.slice(0, Math.max(0, start - 1)), setting));
  const own = setting.zone.slice(setting.zone.lastIndexOf('/') + 1).replace(/_/gu, ' ');
  const typed: Typed = {
    line,
    zone: setting.zone,
    own: zoneNamed(own.toLowerCase()) === undefined ? undefined : own,
    names: () => [...page().written.values()].reverse(),
    worth: (words) => tryLine(words, page()),
  };

  for (const rule of RULES) {
    const offer = rule(typed);

    if (offer !== undefined) return offer;
  }

  return null;
}
