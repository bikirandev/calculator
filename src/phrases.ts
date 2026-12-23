/**
 * Natural-language phrases, percentages, conversions, functions, and block aggregates.
 */

import { unix, weekday, weekdayOf } from './calendar';
import type { Page } from './context';
import { expression, power, primary, sum } from './reader';
import { BASE_TARGETS, CURRENCY, DAY, known, one, SCALES, UNITS } from './units';
import {
  attempt,
  eatPercent,
  eatSeq,
  eatWord,
  isFigureStart,
  isWord,
  isWordAt,
  matchWord,
  moneyByCode,
  peek,
  readClock,
  readCurrency,
  readDayTarget,
  readUnder,
  readUnit,
  readZone,
  take,
  takeWord,
  tryNamedDay,
  type Cursor,
} from './units-read';
import {
  add,
  amount,
  convert,
  dateSpanAmount,
  dayAt,
  isAmount,
  isPlain,
  isTime,
  lakhFlag,
  later,
  moment,
  multiply,
  none,
  percent,
  raise,
  roundTo,
  scale,
  shape,
  share,
  together,
  type Amount,
  type Value,
} from './values';
import {
  AGGREGATE,
  FRACTION_WORDS,
  FUNCTIONS,
  isKnownWord,
  KEEPS_UNIT,
  MEAN_WORD,
  MULTIPLIERS,
  PCT_OFF,
  PCT_ON,
  TOTAL_WORD,
  WORD_NUMBERS,
} from './words';

/**
 * Add the current block's entries, choosing money or plain numbers when kinds differ. In a sum, `total` is the total
 * written above it, if there is one: `1000 - total` after `paid 1000` is the change.
 */
export function gather(page: Page, mean: boolean, alone: boolean): Value {
  page.summed = true;
  if (!mean && !alone && page.total !== null) return page.total;
  const { total, count } = page.tally.of(page.entries);

  if (mean) return isAmount(total) ? { ...total, n: total.n / count } : total;
  if (alone) page.total = total;

  return total;
}

/** `cm in an inch`, `how many grams in 2 bhori`, `how many taka is $50`. */
export function tryUnitInAmount(c: Cursor, howMany: boolean): Value | null {
  return attempt(c, () => {
    const money = howMany ? readCurrency(c) : null;
    const targetTerms = money === null ? readUnit(c) : one(money);

    if (targetTerms === null || !eatWord(c, 'in', howMany ? 'is' : 'in')) return null;
    const source: Value | null = eatWord(c, 'a', 'an')
      ? ((terms) => (terms === null ? null : amount(1, terms)))(readUnit(c))
      : sum(c);

    return source === null ? null : isAmount(source) ? convert(source, targetTerms, true) : none();
  });
}

export function readSplit(c: Cursor, whole: Value): Value {
  eatWord(c, 'between', 'among', 'into', 'by', 'in');

  return multiply(whole, power(c), -1);
}

export function banglaOfRight(c: Cursor): Value | null {
  const token = peek(c);

  if (token === undefined) return null;

  if (token.type === 'word') {
    const factor = FRACTION_WORDS.get(token.text) ?? MULTIPLIERS.get(token.text);

    if (factor !== undefined) {
      takeWord(c);

      return amount(factor);
    }
  }

  const value = power(c);

  return value.type === 'percent' || isAmount(value) ? value : null;
}

export function shiftRelative(
  c: Cursor,
  duration: Value,
  sign: 1 | -1,
  anchor: Value | null,
): Value {
  if (!isTime(duration)) return none();
  if (anchor !== null) return add(anchor, duration, sign);

  const delta = duration.n * scale(duration.terms);

  if (duration.terms.every((term) => term.unit.size < DAY) && Math.abs(delta) < DAY) {
    return add(moment(c.page.setting.now.getTime(), c.page.setting.zone, false, 12), duration, sign);
  }

  return later(dayAt(c.page.today), duration, sign);
}

export function tryDecimalPlaces(c: Cursor): number | null {
  const num = peek(c);
  const next = peek(c, 1);

  if (
    num?.type !== 'number' ||
    !Number.isInteger(num.n) ||
    next?.type !== 'word' ||
    !/^(?:decimals?|dp)$/u.test(next.text)
  ) {
    return null;
  }

  take(c);
  takeWord(c);
  eatWord(c, 'places', 'place');

  return num.n ?? null;
}

export function afterConversionWord(c: Cursor, left: Value, verb: string): Value {
  if (verb === 'to') {
    if (left.type === 'moment' && !left.dated && peek(c)?.type === 'clock') {
      let diff = (readClock(c).at - left.at) / 1000;

      if (diff <= 0) diff += DAY;

      return amount(diff, one(known('s')), { spoken: true });
    }

    if (left.type === 'day') {
      const right = primary(c);

      return right.type === 'day' ? dateSpanAmount(left.at, right.at) : none();
    }

    if (isAmount(left)) {
      const first = peek(c);
      const pctChange =
        first?.type === 'number' || first?.type === 'sign' || first?.type === 'named'
          ? attempt(c, () => {
              const target = sum(c);

              return eatWord(c, 'in', 'as') && eatPercent(c) ? share(target, left, 'on') : null;
            })
          : null;

      if (pctChange !== null) return pctChange;

      const places = tryDecimalPlaces(c);

      if (places !== null) return roundTo(left, places);
    }
  }

  return conversion(c, left);
}

/** A percentage, and what it is of. `part` is what it comes to, where the whole is asked for: `120 is 20% on what`. */
export function percentage(c: Cursor, n: number, leadingNoun?: string, part?: Value): Value {
  let noun = leadingNoun;
  const next = peek(c);

  if (
    next?.type === 'word' &&
    next.text !== 'off' &&
    (PCT_OFF.test(next.text) ||
      next.text === 'increase' ||
      (next.text.length > 1 && !isKnownWord(next)))
  ) {
    noun = takeWord(c).text;
  }

  const prep = matchWord(c, 'of', 'off', 'on');

  if (prep === null) return percent(n, noun);
  if (prep === 'off') {
    eatWord(c, 'of', 'on');
    if (!isFigureStart(c.list, c.at) && !isWord(c, '-', 'what')) return percent(n, 'off');
  }

  const way =
    prep === 'of'
      ? 'of'
      : prep === 'off' || PCT_OFF.test(noun ?? '')
        ? 'off'
        : noun === undefined || PCT_ON.test(noun)
          ? 'on'
          : 'of';
  const factor = way === 'of' ? n / 100 : way === 'on' ? 1 + n / 100 : 1 - n / 100;
  const back = part !== undefined ? eatWord(c, 'what') || none() : eatSeq(c, 'what', 'is');
  const whole = part ?? power(c);

  if (!isAmount(whole)) return none();

  return back && factor === 0
    ? none()
    : amount(back ? whole.n / factor : whole.n * factor, whole.terms, lakhFlag(whole));
}

export function conversion(c: Cursor, left: Value): Value {
  if (eatPercent(c) || eatSeq(c, 'a', '%') || eatSeq(c, 'a', 'percent')) {
    const way = matchWord(c, 'of', 'off', 'on');

    if (way !== null) return share(left, sum(c), way as 'of' | 'off' | 'on');
    if (left.type === 'percent') return left;

    return isAmount(left) ? percent(left.n * 100) : none();
  }

  if (left.type === 'moment') {
    const targetZone = readZone(c);

    return targetZone === null
      ? none()
      : { ...left, zone: targetZone, said: left.said ?? left.zone, active: true };
  }

  if (!isAmount(left)) return none();

  const next = peek(c);
  const leftShape = shape(left.terms);

  if (next?.type === 'word' && BASE_TARGETS.has(next.text)) {
    takeWord(c);

    return { ...left, base: next.text.slice(0, 3) as NonNullable<Amount['base']> };
  }

  if (
    leftShape === 'length1' &&
    isWord(c, 'ft', 'foot', 'feet') &&
    isWordAt(c, 1, 'and') &&
    isWordAt(c, 2, 'in', 'inch', 'inches')
  ) {
    for (let i = 0; i < 3; i += 1) takeWord(c);

    return { ...convert(left, one(known('inch')), true), ftIn: true };
  }

  const heatId =
    leftShape === 'heat1' && next?.type === 'word'
      ? ({ c: 'celsius', f: 'fahrenheit', k: 'kelvin' } as Record<string, string>)[next.text]
      : undefined;

  if (heatId !== undefined) {
    takeWord(c);

    return convert(left, one(known(heatId)), true);
  }

  if (leftShape === 'length2' && eatWord(c, 'decimal', 'decimals')) {
    return convert(left, one(known('decimals')), true);
  }

  if (eatWord(c, 'decimal')) return amount(left.n);
  if (eatWord(c, 'date')) return moment(unix(left.n), c.page.setting.zone, true, 24);

  const targetScale = next?.type === 'word' ? SCALES.get(next.text) : undefined;

  if (targetScale?.label !== undefined && (left.terms.length === 0 || leftShape === 'money1')) {
    takeWord(c);

    return amount(left.n, left.terms, { ...lakhFlag(left), asScale: targetScale });
  }

  const gbp = moneyByCode(c, 'GBP');

  if (leftShape === 'money1' && gbp !== null && eatWord(c, 'pound', 'pounds')) {
    return convert(left, one(gbp), true);
  }

  const money = readCurrency(c);

  if (money !== null) {
    // In `300K in taka` the K counts thousands. No other currency was given to exchange.
    if (isPlain(left) && /\d[kK]$/u.test(c.list[c.at - 3]?.raw ?? '')) {
      return amount(left.n, one(money));
    }

    const underResult = readUnder(c, one(money));
    const leftUnder = left.terms.filter((term) => term.power < 0);
    const targetTerms =
      underResult.terms.length === 1 && !underResult.perItem && leftUnder.length > 0
        ? [...underResult.terms, ...leftUnder]
        : underResult.terms;
    const src =
      left.terms.length === 1 && left.terms[0]?.unit.id === 'lb' && gbp !== null
        ? amount(left.n, one(gbp))
        : left;

    return convert(src, targetTerms, true);
  }

  const targetTerms = readUnit(c) ?? none();

  return convert(left, readUnder(c, targetTerms).terms, true);
}

function several(c: Cursor): Amount[] {
  const found: Amount[] = [];
  const hadOf = eatWord(c, 'of');
  const open = eatWord(c, '(');

  if (!hadOf && !open) return found;

  while (peek(c) !== undefined && !(open && isWord(c, ')'))) {
    const item = sum(c, false);

    if (!isAmount(item)) return none();
    found.push(item);
    if (!eatWord(c, ',', 'and')) break;
    eatWord(c, 'and');
  }

  return open && !eatWord(c, ')') ? none() : found;
}

function logarithm(n: number, base: number): Amount {
  return base > 0 && base !== 1 ? amount(Math.log(n) / Math.log(base)) : none();
}

function applyFn(c: Cursor, name: string, fn: (x: number) => number): Value {
  const open = (name === 'round' || name === 'log') && eatWord(c, '(');

  if (!open) eatWord(c, 'of');
  const first = open ? expression(c) : power(c);

  if (!isAmount(first)) return none();
  if (open) {
    if (eatWord(c, ',')) {
      const second = expression(c);

      if (!eatWord(c, ')') || !isPlain(second)) return none();
      if (name === 'round') return roundTo(first, second.n);

      return isPlain(first) ? logarithm(first.n, second.n) : none();
    }

    if (!eatWord(c, ')') && c.at !== c.list.length) return none();
  }

  if (name === 'round') {
    const places = attempt(c, () => (eatWord(c, 'to') ? tryDecimalPlaces(c) : null));

    return places === null
      ? amount(fn(first.n), first.terms, lakhFlag(first))
      : roundTo(first, places);
  }

  if ((name === 'log' || name === 'root') && isWord(c, '(')) {
    const second = power(c);

    if (!isAmount(second)) return none();

    return name === 'log' ? logarithm(second.n, first.n) : amount(second.n ** (1 / first.n));
  }

  const n = fn(shape(first.terms) === 'angle1' ? first.n * scale(first.terms) : first.n);

  return KEEPS_UNIT.test(name) ? amount(n, first.terms, lakhFlag(first)) : amount(n);
}

export function said(c: Cursor): Value {
  const { now, zone } = c.page.setting;
  const text = (peek(c) ?? none()).text;

  if (isWordAt(c, 1, 'root') && isWord(c, 'square', 'cube')) {
    const sq = takeWord(c).text === 'square';

    takeWord(c);

    return applyFn(c, 'sqrt', sq ? Math.sqrt : Math.cbrt);
  }

  if (isWordAt(c, 1, 'of', '(') && isWord(c, 'square', 'cube')) {
    const exponent = amount(takeWord(c).text === 'square' ? 2 : 3);

    eatWord(c, 'of');

    return raise(power(c), exponent);
  }

  if (eatSeq(c, 'difference', 'between')) {
    const first = sum(c, false);

    if (!eatWord(c, 'and')) return none();
    const diff = add(first, sum(c, false), -1);

    return isAmount(diff) ? amount(Math.abs(diff.n), diff.terms, lakhFlag(diff)) : diff;
  }

  // Two currencies joined by `to`/`in` mean one of the first (`usd to bdt`, `dollar to taka`).
  if (CURRENCY.has(text) && isWordAt(c, 1, 'to', 'in', 'into')) {
    const cur = readCurrency(c);

    if (cur !== null) return amount(1, one(cur));
  }

  const directFactor = MULTIPLIERS.get(text) ?? FRACTION_WORDS.get(text);
  const count = directFactor === undefined ? WORD_NUMBERS.get(text) : undefined;
  const part =
    count !== undefined && peek(c, 1)?.type === 'word'
      ? FRACTION_WORDS.get(peek(c, 1)?.text ?? '')
      : undefined;

  if (directFactor !== undefined || (count !== undefined && part !== undefined)) {
    takeWord(c);
    if (directFactor === undefined) takeWord(c);
    const factor = directFactor ?? (count ?? 0) * (part ?? 0);

    eatWord(c, 'of');

    return multiply(amount(factor, [], { frac: factor < 1 }), power(c), 1);
  }

  const place = readZone(c);

  if (place !== null) {
    return eatWord(c, 'time', 'now') ? moment(now.getTime(), place, false, 12, true, zone) : none();
  }

  const spanUnit = UNITS.get(text);

  if (
    spanUnit?.kind === 'time' &&
    isWordAt(c, 1, 'between', 'from', 'until', 'till', 'since', 'to')
  ) {
    takeWord(c);
    const prep = takeWord(c).text;

    if (prep === 'between' || prep === 'from') {
      const first = primary(c);
      const second = eatWord(c, prep === 'from' ? 'to' : 'and') ? primary(c) : none();

      if (first.type === 'moment' && second.type === 'moment') {
        if (first.dated !== second.dated) return none();
        let seconds = (second.at - first.at) / 1000;

        // Only `from ... to` says which way round the clock to go overnight.
        if (!first.dated && seconds <= 0) {
          if (prep === 'from') seconds += DAY;
          else if (seconds < 0) return none();
        }

        return convert(amount(seconds, one(known('s'))), one(spanUnit), true);
      }

      return first.type === 'day' && second.type === 'day'
        ? dateSpanAmount(first.at, second.at, spanUnit)
        : none();
    }

    const back = prep === 'since';
    const target = readDayTarget(c, back ? 'past' : 'future') ?? primary(c);

    if (target.type !== 'day') return none();

    return back
      ? dateSpanAmount(target.at, c.page.today, spanUnit)
      : dateSpanAmount(c.page.today, target.at, spanUnit);
  }

  const namedDay = tryNamedDay(c, null);

  if (namedDay !== null) return namedDay;

  const fn = FUNCTIONS.get(text);

  if (fn !== undefined) {
    takeWord(c);

    return applyFn(c, text, fn);
  }

  const rel = matchWord(c, 'today', 'tomorrow', 'yesterday');

  if (rel !== null) {
    return dayAt(
      c.page.today + (rel === 'tomorrow' ? 1 : rel === 'yesterday' ? -1 : 0) * DAY * 1000,
    );
  }

  if (eatWord(c, 'now', 'time')) {
    const converting = isWord(c, 'in');

    return moment(now.getTime(), zone, !converting, converting ? 12 : 24);
  }

  const back =
    isWord(c, 'next', 'last') && weekdayOf(peek(c, 1)?.text ?? '') >= 0
      ? takeWord(c).text === 'last'
      : false;
  const dayIndex = weekdayOf(peek(c)?.text ?? '');

  if (dayIndex >= 0) {
    takeWord(c);

    return weekday(c.page.today, dayIndex, back);
  }

  if (AGGREGATE(text)) {
    takeWord(c);
    const listed = several(c);

    return listed.length > 0
      ? together(text, listed)
      : TOTAL_WORD.test(text) || MEAN_WORD.test(text)
        ? gather(c.page, MEAN_WORD.test(text), c.list.length === 1)
        : none();
  }

  if (eatWord(c, 'prev', 'previous')) return c.page.last ?? none();
  if (eatWord(c, 'pi')) return amount(Math.PI);

  if (
    text === 'e' &&
    (c.list.length === 1 || c.list[c.at - 1]?.type === 'mark' || peek(c, 1)?.type === 'mark')
  ) {
    takeWord(c);

    return amount(Math.E);
  }

  if (eatWord(c, 'fromunix')) {
    const when = power(c);

    return isAmount(when) ? moment(unix(when.n), zone, true, 24) : none();
  }

  return none();
}
