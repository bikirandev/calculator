/**
 * Cursor primitives and leaf readers (numbers, fractions, units, currencies, dates, clocks, zones).
 */

import { calendarDay, momentAt, monthOf, weekday, weekdayOf, zoneNamed } from './calendar';
import type { Page, Part } from './context';
import type { Token } from './tokens';
import {
  banglaCaseOf,
  CURRENCY,
  isKnownTarget,
  isTargetPrefix,
  known,
  LAKH_SCALE,
  lookupUnit,
  one,
  RATES,
  SCALES,
  type BanglaCase,
  type Term,
  type Unit,
} from './units';
import { amount, moment, moneyUnit, none, type Amount, type Day, type Moment } from './values';
import { FUNCTIONS, isKnownWord, isStructural, isUnitOrMoney, PCT_WORD } from './words';

const MAX_DEPTH = 64;

export interface Cursor {
  readonly list: readonly Token[];
  readonly page: Page;
  at: number;
  depth: number;
  of: boolean;
  in: boolean;
}

export const isFigureStart = (tokens: readonly Token[], i: number): boolean => {
  const t = tokens[i];

  return (
    t !== undefined &&
    (t.type === 'number' ||
      t.type === 'sign' ||
      t.type === 'named' ||
      (t.type === 'mark' && t.text === '(') ||
      (t.type === 'word' && CURRENCY.has(t.text) && tokens[i + 1]?.type === 'number'))
  );
};

export const isTargetToken = (t: Token | undefined): boolean =>
  t !== undefined &&
  ((t.type === 'mark' && t.text === '%') ||
    t.type === 'sign' ||
    (t.type === 'word' && isKnownTarget(t.raw, t.text)));

export const createCursor = (list: readonly Token[], page: Page, at = 0): Cursor => ({
  list,
  page,
  at,
  depth: 0,
  of: false,
  in: false,
});

export const peek = (c: Cursor, ahead = 0): Token | undefined => c.list[c.at + ahead];

export function take(c: Cursor, part?: Part): Token {
  const token = c.list[c.at] ?? none();

  if (part !== undefined) token.part = part;
  c.at += 1;

  return token;
}

export const takeWord = (c: Cursor): Token => take(c, 'word');

const isText = (token: Token | undefined): token is Token =>
  token !== undefined && (token.type === 'word' || token.type === 'mark');

export const isWordAt = (c: Cursor, ahead: number, ...texts: readonly string[]): boolean => {
  const token = peek(c, ahead);

  return isText(token) && texts.includes(token.text);
};

export const isWord = (c: Cursor, ...texts: readonly string[]): boolean => isWordAt(c, 0, ...texts);

function matchToken(c: Cursor, ok: (text: string) => boolean): string | null {
  const token = peek(c);

  if (!isText(token) || !ok(token.text)) return null;

  return take(c, token.type === 'word' ? 'word' : undefined).text;
}

export const matchWord = (c: Cursor, ...texts: readonly string[]): string | null =>
  matchToken(c, (text) => texts.includes(text));

export const eatWord = (c: Cursor, ...texts: readonly string[]): boolean =>
  matchWord(c, ...texts) !== null;

export const matchRe = (c: Cursor, pattern: RegExp): string | null =>
  matchToken(c, (text) => pattern.test(text));

export const eatRe = (c: Cursor, pattern: RegExp): boolean => matchRe(c, pattern) !== null;

export function eatSeq(c: Cursor, ...words: readonly string[]): boolean {
  if (!words.every((word, index) => isWordAt(c, index, word))) return false;
  for (let i = 0; i < words.length; i += 1) {
    take(c, peek(c)?.type === 'word' ? 'word' : undefined);
  }

  return true;
}

export const eatPercent = (c: Cursor): boolean => eatRe(c, PCT_WORD) || eatSeq(c, 'per', 'cent');

export function attempt<T>(c: Cursor, read: () => T | null): T | null {
  const saved = c.at;

  try {
    const result = read();

    if (result !== null) return result;
  } catch {
    // Restore cursor on failed speculative read.
  }

  c.at = saved;

  return null;
}

export function enter(c: Cursor): void {
  c.depth += 1;
  if (c.depth > MAX_DEPTH) none();
}

export function leave(c: Cursor): void {
  c.depth -= 1;
}

export const unitWord = (c: Cursor, token: Token | undefined): Unit | undefined =>
  token?.type === 'word' ? lookupUnit(token.raw, token.text, c.page.em, c.page.ppi) : undefined;

export function moneyByCode(c: Cursor, code: string): Unit | null {
  const row = CURRENCY.get(code.toLowerCase());

  return row === undefined ? null : moneyUnit(row[0], row[1], c.page.setting.rates[code]);
}

/**
 * Read a currency word or sign. Between two numbers, full words (`taka`, `টাকা`, `dollars`) attach
 * to the number before, while signs and codes (`৳`, `$`, `Tk`, `BDT`) attach to the number after
 * unless that following number counts something (`500 tk 5 people`).
 */
export function readCurrency(c: Cursor, suffixOnly = false): Unit | null {
  const token = peek(c);

  if (token === undefined || (token.type !== 'word' && token.type !== 'sign')) return null;
  const row = CURRENCY.get(token.text);

  if (row === undefined) return null;

  const isFull =
    token.type === 'word' &&
    token.text !== row[0].toLowerCase() &&
    (token.text.charCodeAt(0) >= 0x0980 || /^[a-z]{3,}$/u.test(token.text));

  if (suffixOnly && !isFull) {
    const after = peek(c, 1);
    const nextToken = peek(c, 2);
    const tightNeg =
      after?.type === 'mark' &&
      after.text === '-' &&
      token.end === after.start &&
      nextToken?.type === 'number' &&
      after.end === nextToken.start;
    const afterCountsSomething =
      after?.type === 'number' &&
      after.int === true &&
      nextToken?.type === 'word' &&
      !isKnownWord(nextToken);

    if (tightNeg || (after?.type === 'number' && !afterCountsSomething)) return null;
  }

  const unit = moneyByCode(c, row[0]);

  if (unit === null) return null;
  take(c, token.type === 'sign' ? 'number' : 'word');

  return unit;
}

export const banglaCase = (c: Cursor): BanglaCase | null => {
  const token = peek(c);

  return token?.type === 'word' ? banglaCaseOf(token.text) : null;
};

export function readUnit(c: Cursor): readonly Term[] | null {
  const token = peek(c);

  if (token?.type !== 'word') return null;

  // `in` is inches unless followed by a conversion target (`5 ft 7 in in cm`, `12 ft 6 in x 10 ft`).
  if (token.text === 'in') {
    const next = peek(c, 1);

    if (
      next !== undefined &&
      next.text !== 'in' &&
      (isTargetToken(next) ||
        (next.type === 'word' &&
          (zoneNamed(next.text) !== undefined ||
            (peek(c, 2) === undefined && isTargetPrefix(next.text)))))
    ) {
      return null;
    }

    takeWord(c);

    return one(known('inch'));
  }

  // Lower-case `c` and `f` are degrees when converted to another temperature unit (`37 c in f`).
  if (
    (token.text === 'c' || token.text === 'f') &&
    isWordAt(c, 1, 'in', 'to', 'into') &&
    /^(?:c|f|k|celsius|fahrenheit|kelvin|°c|°f)$/u.test(peek(c, 2)?.text ?? '')
  ) {
    takeWord(c);

    return one(known(token.text === 'c' ? 'celsius' : 'fahrenheit'));
  }

  if (/^deg(?:rees?)?$/u.test(token.text) && unitWord(c, peek(c, 1))?.kind === 'heat') {
    takeWord(c);

    return readUnit(c);
  }

  const areaOrVol = /^(?:sq|square)$/u.test(token.text)
    ? 2
    : /^(?:cu|cb|cubic)$/u.test(token.text)
      ? 3
      : 0;

  if (areaOrVol > 0) {
    const next = peek(c, 1);
    const base = next?.text === 'in' ? known('inch') : unitWord(c, next);

    if (base === undefined || base.kind !== 'length' || base.span !== 1) return null;
    takeWord(c);
    takeWord(c);

    return one(base, areaOrVol);
  }

  const rate = RATES.get(token.text);

  if (rate !== undefined) {
    takeWord(c);

    return rate;
  }

  const base = unitWord(c, token);

  if (base === undefined) return null;
  takeWord(c);

  // `m²`, `cm³`, or tight `m2`, `cm3` on alphabetic length units (never on `'` in `6'2"`).
  if (base.kind === 'length' && base.span === 1 && /^\p{L}+$/u.test(token.raw)) {
    const next = peek(c);
    const exp =
      next?.start !== token.end
        ? 0
        : next.text === '²' || (next.type === 'number' && next.raw === '2')
          ? 2
          : next.text === '³' || (next.type === 'number' && next.raw === '3')
            ? 3
            : 0;

    if (exp > 0) {
      takeWord(c);

      return one(base, exp);
    }
  }

  return one(base);
}

/** Denominator unit or per-item marker (`km/h`, `৳800/hour`, `৳850 a month`, `৳450/pc`, `500 per head`). */
export function readUnder(
  c: Cursor,
  terms: readonly Term[],
): { readonly terms: readonly Term[]; readonly perItem: boolean } {
  const token = peek(c);
  const next = peek(c, 1);
  const unit = unitWord(c, next);
  const isSlash = token?.type === 'mark' && token.text === '/';
  const isPer = token?.type === 'word' && token.text === 'per';
  const isArticle = token?.type === 'word' && (token.text === 'a' || token.text === 'an');

  if (unit !== undefined && (isSlash || isPer || (isArticle && unit.kind === 'time'))) {
    take(c, isSlash ? undefined : 'word');
    takeWord(c);

    return { terms: [...terms, { unit, power: -1 }], perItem: false };
  }

  // Price per unnamed item (`৳450/pc`, `৳60 per plate`, `500 per head`, `৳3500 per night`).
  const tightSlash = isSlash && c.list[c.at - 1]?.end === token.start && token.end === next?.start;

  if (
    (isPer || tightSlash) &&
    next?.type === 'word' &&
    next.text !== 'cent' &&
    !isStructural(next.text) &&
    !FUNCTIONS.has(next.text) &&
    !CURRENCY.has(next.text)
  ) {
    take(c, isPer ? 'word' : undefined);
    take(c, 'quiet');

    return { terms, perItem: true };
  }

  return { terms, perItem: false };
}

const isTightFraction = (
  num: Token | undefined,
  slash: Token | undefined,
  den: Token | undefined,
): boolean =>
  num?.type === 'number' &&
  num.int === true &&
  slash?.type === 'mark' &&
  slash.text === '/' &&
  den?.type === 'number' &&
  den.int === true &&
  num.end === slash.start &&
  slash.end === den.start &&
  (den.n ?? 0) > 0;

/** Read a number, including mixed/tight fractions (`2 1/2`, `3/4 inch`) and scales (`2 crore 35 lakh`). */
export function readNumber(c: Cursor): Amount {
  const token = take(c);

  if (token.type !== 'number') return none();

  let n = token.n ?? 0;
  let lakh = token.lakh === true;
  let frac = token.frac === true;

  if (token.int === true) {
    const a = peek(c, 0);
    const b = peek(c, 1);
    const d = peek(c, 2);

    if (isTightFraction(a, b, d)) {
      c.at += 3;
      n += (a?.n ?? 0) / (d?.n ?? 1);
      frac = true;
    } else if (
      isTightFraction(token, a, b) &&
      d?.type === 'word' &&
      (d.text === 'of' || isUnitOrMoney(d.raw, d.text))
    ) {
      c.at += 2;
      n /= b?.n ?? 1;
      frac = true;
    }
  }

  let lastScale = Infinity;

  for (;;) {
    const next = peek(c);
    const times = next?.type === 'word' ? SCALES.get(next.text)?.size : undefined;

    if (times !== undefined) {
      const said = take(c, 'number').text;

      n *= times;
      lastScale = times;
      lakh = lakh || LAKH_SCALE.test(said);
      continue;
    }

    const afterNext = lastScale !== Infinity && next?.type === 'number' ? peek(c, 1) : undefined;
    const smaller = afterNext?.type === 'word' ? SCALES.get(afterNext.text)?.size : undefined;

    if (smaller === undefined || smaller >= lastScale) break;
    n += (take(c).n ?? 0) * smaller;
    const said = take(c, 'number').text;

    lastScale = smaller;
    lakh = lakh || LAKH_SCALE.test(said);
  }

  return amount(n, [], { lakh, frac });
}

const isYearToken = (token: Token | undefined): boolean =>
  token?.type === 'number' &&
  token.int === true &&
  (token.n ?? 0) >= 1900 &&
  (token.n ?? 0) <= 2200;

const dayOfMonth = (token: Token | undefined): number =>
  token?.type === 'ordinal'
    ? (token.n ?? -1)
    : token?.type === 'number' && token.int === true && (token.n ?? 0) >= 1 && (token.n ?? 0) <= 31
      ? (token.n ?? -1)
      : -1;

const namedDayPair = (
  first: Token | undefined,
  second: Token | undefined,
): readonly [number, number] | null => {
  if (first === undefined || second === undefined) return null;
  const d1 = dayOfMonth(first);
  const m1 = d1 >= 1 ? monthOf(second.text) : -1;

  if (m1 >= 0) return [m1, d1];
  const m2 = first.type === 'word' ? monthOf(first.text) : -1;
  const d2 = m2 >= 0 ? dayOfMonth(second) : -1;

  return d2 >= 1 ? [m2, d2] : null;
};

export const isNamedDayStart = (list: readonly Token[], i: number): boolean =>
  namedDayPair(list[i], list[i + 1]) !== null;

export function tryNamedDay(c: Cursor, dir: 'future' | 'past' | null): Day | null {
  const pair = namedDayPair(peek(c), peek(c, 1));

  if (pair === null) return null;
  take(c, 'number');
  take(c, 'number');
  if (isWord(c, ',') && isYearToken(peek(c, 1))) take(c);

  const hasYear = isYearToken(peek(c));
  const year = hasYear ? (take(c).n ?? 0) : new Date(c.page.today).getUTCFullYear();
  const [month, dayNum] = pair;
  const result = calendarDay(year, month, dayNum);
  const shift = hasYear
    ? 0
    : dir === 'future' && result.at < c.page.today
      ? 1
      : dir === 'past' && result.at > c.page.today
        ? -1
        : 0;

  return shift === 0 ? result : calendarDay(year + shift, month, dayNum);
}

export function readDayTarget(c: Cursor, dir: 'future' | 'past'): Day | null {
  const named = tryNamedDay(c, dir);

  if (named !== null) return named;
  const first = peek(c);
  const index = first?.type === 'word' ? weekdayOf(first.text) : -1;

  if (index < 0) return null;
  takeWord(c);

  return weekday(c.page.today, index, dir === 'past');
}

/** Match a time zone name of 1 to 3 words starting at `from`, returning `{ zone, count }`. */
export function zoneSpan(
  list: readonly Token[],
  from: number,
  counts: readonly number[] = [3, 2, 1],
): { readonly zone: string; readonly count: number } | null {
  for (const count of counts) {
    let joined = '';
    let ok = true;

    for (let i = 0; i < count; i += 1) {
      const token = list[from + i];

      if (token?.type !== 'word') {
        ok = false;
        break;
      }

      joined = i === 0 ? token.text : `${joined} ${token.text}`;
    }

    if (ok) {
      const zone = zoneNamed(joined);

      if (zone !== undefined) return { zone, count };
    }
  }

  return null;
}

/** A place with a clock, in up to three words (`New York`, `Abu Dhabi`, `London`). */
export function readZone(c: Cursor): string | null {
  const found = zoneSpan(c.list, c.at);

  if (found === null) return null;
  for (let i = 0; i < found.count; i += 1) takeWord(c);

  return found.zone;
}

export function readClock(c: Cursor): Moment {
  const token = take(c);
  const place = readZone(c);

  if (place !== null) eatWord(c, 'time');
  const zone = place ?? c.page.setting.zone;

  return moment(
    momentAt(token.n ?? 0, zone, c.page.setting.now.getTime()),
    zone,
    false,
    token.text === '24' ? 24 : 12,
    false,
  );
}
