/**
 * Values and dimensional arithmetic for the notepad calculator.
 *
 * An unreadable expression aborts with a shared sentinel rather than an Error so failing lines
 * never pay for stack trace capture.
 */

import {
  DAY,
  known,
  one,
  SCREEN_UNIT,
  type Kind,
  type ScaleInfo,
  type Term,
  type Unit,
} from './units';

export const PCT_OFF = /^(?:discount|decrease|reduction|off)$/u;

export interface Amount {
  readonly type: 'amount';
  readonly n: number;
  readonly terms: readonly Term[];
  readonly lakh?: boolean | undefined;
  readonly spoken?: boolean | undefined;
  readonly exact?: boolean | undefined;
  readonly span?: boolean | undefined;

  /** Whole calendar months in a mixed duration, also included in its ordinary length in seconds. */
  readonly months?: number | undefined;

  /** The two days that a span lies between, so that its months and years can be counted by the calendar. */
  readonly between?: readonly [number, number] | undefined;
  readonly asScale?: ScaleInfo | undefined;
  readonly asUnit?: Unit | undefined;
  readonly drop?: boolean | undefined;

  /** The unit of a quantity taken so many times (`25 x 50 kg`), which may as well be a price for it. */
  readonly packs?: readonly Term[] | undefined;
  readonly each?: boolean | undefined;
  readonly ftIn?: boolean | undefined;
  readonly frac?: boolean | undefined;
  readonly dp?: number | undefined;
  readonly base?: 'hex' | 'bin' | 'oct' | 'sci' | undefined;
}

export interface Percent {
  readonly type: 'percent';
  readonly n: number;
  readonly noun?: string | undefined;
}

/** A calendar day, stored as midnight UTC so adding days never meets a clock change. */
export interface Day {
  readonly type: 'day';
  readonly at: number;
}

export interface Moment {
  readonly type: 'moment';
  readonly at: number;
  readonly zone: string;
  readonly said?: string | undefined;
  readonly start?: number | undefined;
  readonly dated: boolean;
  readonly hours: 12 | 24;
  readonly active?: boolean | undefined;
}

export type Value = Amount | Percent | Day | Moment;

const NO_ANSWER = Symbol('no-answer');
const MAX_DATE_MS = 8.6e15;

export function none(): never {
  throw NO_ANSWER;
}

export const isAmount = (v: Value): v is Amount => v.type === 'amount';
export const isPlain = (v: Value): v is Amount => isAmount(v) && v.terms.length === 0;
export const isTime = (v: Value): v is Amount => isAmount(v) && shape(v.terms) === 'time1';
export const isMoney = (v: Value): v is Amount => isAmount(v) && shape(v.terms) === 'money1';

export const lakhFlag = (
  a?: { readonly lakh?: boolean | undefined },
  b?: { readonly lakh?: boolean | undefined },
  spoken = false,
): Partial<Amount> => ({ lakh: Boolean(a?.lakh || b?.lakh), spoken });

export function amount(n: number, terms: readonly Term[] = [], more: Partial<Amount> = {}): Amount {
  if (!Number.isFinite(n)) return none();

  for (const { unit, power } of terms) {
    const deg = Math.abs(power * unit.span);

    if (deg > 1 && (unit.kind !== 'length' || deg > 3)) return none();
  }

  return { ...more, type: 'amount', n, terms };
}

/** Drop the unit from quantity×price results once the line finishes without converting them. */
export const finalize = (value: Value): Value =>
  isAmount(value) && value.drop
    ? amount(value.n, [], { ...lakhFlag(value), packs: value.packs })
    : value;

export function percent(n: number, noun?: string): Percent {
  if (!Number.isFinite(n)) return none();

  return { type: 'percent', n, noun };
}

export const isDateMs = (at: number): boolean => Number.isFinite(at) && Math.abs(at) <= MAX_DATE_MS;

export const dayAt = (at: number): Day => (isDateMs(at) ? { type: 'day', at } : none());

export const moment = (
  at: number,
  zone: string,
  dated: boolean,
  hours: 12 | 24,
  active = true,
  said?: string,
): Moment => (isDateMs(at) ? { type: 'moment', at, zone, dated, hours, active, said } : none());

/** Each kind's total power: an acre and a square foot are both two of length. */
export function shape(terms: readonly Term[]): string {
  const powers = new Map<Kind, number>();

  for (const { unit, power } of terms) {
    powers.set(unit.kind, (powers.get(unit.kind) ?? 0) + power * unit.span);
  }

  return [...powers]
    .filter(([, power]) => power !== 0)
    .map(([kind, power]) => `${kind}${power}`)
    .sort()
    .join(' ');
}

export const scale = (terms: readonly Term[]): number =>
  terms.reduce((product, { unit, power }) => product * unit.size ** power, 1);

const denomShape = (under: readonly Term[]): string =>
  shape(under.map(({ unit, power }) => ({ unit, power: -power })));

function heat(n: number, from: string, to: string): number {
  const c = from === '°F' ? ((n - 32) * 5) / 9 : from === 'K' ? n - 273.15 : n;

  return to === '°F' ? (c * 9) / 5 + 32 : to === 'K' ? c + 273.15 : c;
}

/**
 * How many of `to` one of `from` is.
 *
 * A unit on both sides comes to the power 0, which is 1 whatever its size. So a currency with no exchange rate, whose
 * size is not known, is still worth itself.
 */
function ratio(from: readonly Term[], to: readonly Term[]): number {
  const left = new Map<string, Term>();

  for (const { unit, power } of [...from, ...to.map((term) => ({ ...term, power: -term.power }))]) {
    left.set(unit.id, { unit, power: power + (left.get(unit.id)?.power ?? 0) });
  }

  return scale([...left.values()]);
}

export function convert(value: Amount, terms: readonly Term[], exact = false): Amount {
  if (value.terms.length === 0 || shape(value.terms) !== shape(terms)) return none();

  const from = value.terms[0]?.unit;
  const to = terms[0]?.unit;
  const extra: Partial<Amount> = { lakh: value.lakh, exact, span: value.span };

  if (value.between !== undefined && terms.length === 1 && (to?.id === 'month' || to?.id === 'year')) {
    return amount(monthsBetween(value.between, to.id === 'year' ? 12 : 1), terms, extra);
  }

  // Only a temperature has a freezing point. A rate measures a change in temperature.
  if (from?.kind === 'heat' && to?.kind === 'heat' && shape(terms) === 'heat1') {
    return amount(heat(value.n, from.id, to.id), terms, extra);
  }

  return amount(value.n * ratio(value.terms, terms), terms, extra);
}

/**
 * A figure to so many places, a half away from zero. It goes by the digits that a person sees: 185.175 is 185.18,
 * though the fraction that a computer keeps of it lies a little below.
 */
export function rounded(n: number, places: number): number {
  const [digits = '0', power = '0'] = Math.abs(n).toPrecision(15).split('e');
  const scaled = Number(`${digits}e${Number(power) + places}`);

  // A computer keeps fifteen digits for certain. Where more are asked for, they are the ones that it has.
  if (!(scaled < 1e15)) return Number(n.toFixed(places));

  return Math.sign(n) * Number(`${Math.round(scaled)}e-${places}`);
}

/** How many places a figure was typed with, or `null` where it is no such figure: a third, or a long one. */
function placesOf(n: number): number | null {
  const [digits = '', power = '0'] = String(Math.abs(n)).split('e');
  const [whole = '', part = ''] = digits.split('.');
  const places = part.length - Number(power);

  return whole.length + part.length > 15 || places > 15 ? null : Math.max(0, places);
}

/**
 * Two figures added up as on paper. What a computer keeps of 0.3, 0.1 and 0.2 doesn't come to nothing where one is
 * taken from the other, and a page would show what is left as -2.77556e-17.
 */
export function plus(left: number, right: number): number {
  const sum = left + right;
  const size = Math.max(Math.abs(left), Math.abs(right));

  if (!Number.isFinite(sum) || (Number.isInteger(left) && Number.isInteger(right))) return sum;

  const ofLeft = placesOf(left);
  const ofRight = placesOf(right);

  if (ofLeft !== null && ofRight !== null && size < 10 ** (15 - Math.max(ofLeft, ofRight))) {
    return Number(sum.toFixed(Math.max(ofLeft, ofRight))) || 0;
  }

  return Math.abs(sum) < size * 1e-12 ? 0 : sum;
}

/** A figure without what a computer adds to it behind the digits that it keeps for certain: 4.35 × 100 is 435. */
export const clean = (n: number): number =>
  Number.isInteger(n) ? n : Number(n.toPrecision(15));

/** What is left of a division: nothing, too, where only a computer's leftover is. */
export function remainder(left: number, right: number): number {
  const rest = left % right;
  const size = Math.abs(right);
  const near = Math.min(Math.abs(rest), size - Math.abs(rest));

  return near < size * 1e-12 ? 0 : rest;
}

export function roundTo(value: Amount, places: number): Amount {
  if (!Number.isInteger(places) || places < 0 || places > 12) return none();

  return amount(rounded(value.n, places), value.terms, {
    lakh: value.lakh,
    dp: places,
  });
}

export function dateSpanAmount(from: number, to: number, unit?: Unit): Amount {
  const days = amount((to - from) / (DAY * 1000), one(known('day')), {
    span: true,
    between: [from, to],
  });

  return unit === undefined ? days : convert(days, one(unit));
}

/** A day so many months on, or the last of that month where it has no such day. */
function monthsOn(at: number, months: number): number {
  const from = new Date(at);
  const first = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();

  return first.setUTCDate(Math.min(from.getUTCDate(), last));
}

/** How often `step` months fit between two days, and what share of the next ones the rest is. */
function monthsBetween([from, to]: readonly [number, number], step: number): number {
  const [start, end] = from <= to ? [from, to] : [to, from];
  const [first, last] = [new Date(start), new Date(end)];
  const apart =
    (last.getUTCFullYear() - first.getUTCFullYear()) * 12 +
    last.getUTCMonth() -
    first.getUTCMonth();
  let whole = Math.floor(apart / step);

  if (monthsOn(start, whole * step) > end) whole -= 1;

  const since = monthsOn(start, whole * step);
  const count = whole + (end - since) / (monthsOn(start, (whole + 1) * step) - since);

  return from <= to ? count : -count;
}

export function raise(base: Value, exponent: Value): Value {
  return isAmount(base) && isPlain(exponent)
    ? amount(
        base.n ** exponent.n,
        base.terms.map(({ unit, power }) => ({ unit, power: power * exponent.n })),
      )
    : none();
}

export function subtractValues(left: Value, right: Value): Value {
  // `9 am - 5 pm` is 8 h; `5:30 pm - 9 am` is ambiguous (subtraction vs overnight shift) -> no answer.
  if (left.type === 'moment' && right.type === 'moment' && !left.dated && !right.dated) {
    return right.at <= left.at
      ? none()
      : amount((right.at - left.at) / 1000, one(known('s')), { spoken: true });
  }

  return add(left, right, -1);
}

export function calendarMonths(n: number, unit: Unit | undefined): number {
  const months = unit?.id === 'year' ? n * 12 : unit?.id === 'month' ? n : 0;

  return Number.isInteger(months) ? months : 0;
}

const monthsOf = (value: Amount): number =>
  value.months ?? calendarMonths(value.n, value.terms[0]?.unit);

export function add(left: Value, right: Value, sign: 1 | -1): Value {
  if (left.type === 'percent' && right.type === 'percent') {
    return percent(plus(left.n, sign * right.n));
  }

  if (right.type === 'percent') {
    return isAmount(left)
      ? amount(
          left.n * (1 + (sign * right.n) / 100),
          left.terms,
          lakhFlag(left, undefined, left.spoken === true),
        )
      : none();
  }

  if (left.type === 'day') {
    if (right.type === 'day') return sign === -1 ? dateSpanAmount(right.at, left.at) : none();

    return isAmount(right) ? later(left, right, sign) : none();
  }

  if (left.type === 'moment' && isTime(right)) {
    const at = left.at + sign * right.n * scale(right.terms) * 1000;

    return isDateMs(at) ? { ...left, at, start: left.start ?? left.at, active: true } : none();
  }

  if (!isAmount(left) || !isAmount(right)) return none();

  const bare = left.terms.length === 0 || right.terms.length === 0;
  const terms = left.terms.length === 0 ? right.terms : left.terms;

  // A price and a length of time are two things (`35000 x 12 + 2 months advance`).
  if (bare && shape(terms) === 'time1' && Math.max(Math.abs(left.n), Math.abs(right.n)) >= 1000) {
    return none();
  }

  const rightN = bare ? right.n : convert(right, left.terms).n;
  const drop = bare && Boolean(left.drop || right.drop);
  const spoken =
    !drop &&
    shape(terms) === 'time1' &&
    Boolean(
      left.spoken ||
      right.spoken ||
      (!bare &&
        left.terms.length === 1 &&
        right.terms.length === 1 &&
        left.terms[0]?.unit.id !== right.terms[0]?.unit.id),
    );

  return amount(plus(left.n, sign * rightN), terms, {
    lakh: Boolean(left.lakh || right.lakh),
    spoken,
    months: spoken ? monthsOf(left) + sign * monthsOf(right) : undefined,
    drop,
  });
}

/** A day shifted by a length of time: months and years by the calendar, the rest by the day. */
export function later(day: Day, by: Amount, sign: 1 | -1): Day {
  const unit = by.terms[0]?.unit;

  if (unit === undefined) return dayAt(day.at + sign * Math.round(by.n) * DAY * 1000);
  if (by.terms.length !== 1 || by.terms[0]?.power !== 1 || unit.kind !== 'time') return none();

  const count = monthsOf(by);
  const months = Number.isInteger(count) ? count : 0;

  if (Math.abs(months) > 1_200_000) return none();
  const at = months === 0 ? day.at : monthsOn(day.at, sign * months);
  const rest = by.n * unit.size - months * known('month').size;

  return dayAt(at + sign * Math.round(clean(rest / DAY)) * DAY * 1000);
}

/**
 * Units multiplied through: opposite-sign terms cancel first (making multiplication commutative
 * for rates like `3 days × 8 hours/day`), and different spans (`km` and `L`) stay distinct.
 */
function combine(
  n: number,
  left: readonly Term[],
  right: readonly Term[],
): { readonly n: number; readonly terms: Term[] } {
  const terms = left.map((term) => ({ ...term }));
  let total = n;

  const apply = (item: Term, cancelOnly: boolean): boolean => {
    const same = (t: Term) =>
      t.power !== 0 && t.unit.kind === item.unit.kind && t.unit.span === item.unit.span;
    let at = terms.findIndex((t) =>
      cancelOnly ? t.unit.id === item.unit.id && t.power * item.power < 0 : same(t),
    );

    if (at < 0 && cancelOnly) at = terms.findIndex((t) => same(t) && t.power * item.power < 0);
    const found = terms[at];

    if (found === undefined) return false;
    total *= found.unit.id === item.unit.id ? 1 : (item.unit.size / found.unit.size) ** item.power;
    terms[at] = { unit: found.unit, power: found.power + item.power };

    return true;
  };

  for (const item of right.filter((r) => !apply(r, true))) {
    if (!apply(item, false)) terms.push({ ...item });
  }

  return { n: total, terms: terms.filter((term) => term.power !== 0) };
}

export function multiply(left: Value, right: Value, way: 1 | -1): Value {
  if (left.type === 'percent' && isAmount(right) && way === 1) {
    return amount((right.n * left.n) / 100, right.terms, lakhFlag(right));
  }

  if (left.type === 'percent' && isPlain(right)) return percent(left.n / right.n, left.noun);
  if (!isAmount(left)) return none();

  if (right.type === 'percent') {
    return amount(
      way === 1 ? (left.n * right.n) / 100 : left.n / (right.n / 100),
      left.terms,
      lakhFlag(left),
    );
  }

  if (!isAmount(right) || (way === -1 && right.n === 0)) return none();

  // A price found on the way is a plain number to what follows (`180 × 5 days × 4 weeks`).
  if (way === 1 && left.terms.length > 0 && right.terms.length > 0 && (left.drop || right.drop)) {
    return multiply(finalize(left), finalize(right), 1);
  }

  // So much a month × whole count (`৳850/month × 12`); non-money/data/screen quantity × plain >= 20 is priced.
  if (way === 1 && (left.terms.length === 0 || right.terms.length === 0)) {
    const [count, priced] = left.terms.length === 0 ? [left, right] : [right, left];
    const money = priced.terms.find((term) => term.unit.kind === 'money' && term.power === 1);

    if (
      Number.isInteger(count.n) &&
      priced.terms.some((term) => term.power < 0) &&
      (money !== undefined || priced.terms.every((term) => term.power < 0))
    ) {
      return amount(count.n * priced.n, money === undefined ? [] : [money], lakhFlag(left, right));
    }

    const keepsUnit = priced.terms.some(
      ({ unit, power }) =>
        power < 0 || unit.kind === 'money' || unit.kind === 'data' || SCREEN_UNIT.test(unit.id),
    );
    const isMany = Math.abs(count.n) >= 20;
    const drop = priced.terms.length > 0 && Boolean(priced.drop || (!keepsUnit && isMany));
    const isPacked = priced.drop ? priced.packs !== undefined && !isMany : count === left;

    return amount(count.n * priced.n, priced.terms, {
      lakh: Boolean(left.lakh || right.lakh),
      spoken: !drop && Boolean(priced.spoken) && shape(priced.terms) === 'time1',
      months: priced.months === undefined ? undefined : priced.months * count.n,
      drop,
      packs: drop && isPacked ? priced.terms : undefined,
    });
  }

  // One length of time times a different length of time is the shorter unit, that many times (`8 hours x 5 days`).
  const l0 = left.terms[0];
  const r0 = right.terms[0];
  const lakh = Boolean(left.lakh || right.lakh);

  if (
    way === 1 &&
    left.terms.length === 1 &&
    right.terms.length === 1 &&
    l0?.power === 1 &&
    r0?.power === 1 &&
    l0.unit.kind === 'time' &&
    r0.unit.kind === 'time' &&
    l0.unit.id !== r0.unit.id
  ) {
    return amount(left.n * right.n, one(l0.unit.size < r0.unit.size ? l0.unit : r0.unit), { lakh });
  }

  const flipped = right.terms.map(({ unit, power }) => ({ unit, power: power * way }));
  const { n, terms } = combine(
    way === 1 ? left.n * right.n : left.n / right.n,
    left.terms,
    flipped,
  );
  const paid = terms.some((term) => term.unit.kind === 'money' && term.power === 1);
  const counted = paid
    ? terms.filter((term) => term.unit.kind === 'money' || term.power < 0)
    : terms;
  const countedShape = shape(counted);

  // Data rate × time auto-scales to the neatest byte unit (`20 Mbps × 1 hour` -> `9 GB`).
  if (
    countedShape === 'data1' &&
    [...left.terms, ...right.terms].some((term) => term.unit.kind === 'time')
  ) {
    const totalBits = n * scale(counted);
    const chosen =
      'pb tb gb mb kb byte'
        .split(' ')
        .map(known)
        .find((unit) => Math.abs(totalBits) >= unit.size) ?? known('byte');

    return amount(totalBits / chosen.size, one(chosen));
  }

  const spoken =
    countedShape === 'time1' &&
    Boolean(left.spoken || (shape(left.terms) !== 'time1' && shape(right.terms) !== 'time1'));

  return amount(n, counted, {
    lakh,
    spoken,
    months: left.months !== undefined && right.terms.length === 0 ? left.months / right.n : undefined,
    drop: left.drop === true && right.terms.length === 0,
  });
}

/**
 * `at` / `@`: a price each (`5 kg rice at 65`), a speed for a time (`3 hours at 60 km/h`), or
 * how long or how much something takes (`300 km at 60 km/h`, `2 GB at 20 Mbps`, `300 km at 12 km/l`).
 */
export function atPrice(count: Value, price: Value): Value {
  if (!isAmount(count)) return none();
  if (price.type === 'percent') {
    return PCT_OFF.test(price.noun ?? '') ? add(count, price, -1) : multiply(count, price, 1);
  }

  if (!isAmount(price)) return none();

  const under = price.terms.filter((term) => term.power < 0);

  if (under.length === 0) return multiply(amount(count.n, [], lakhFlag(count)), price, 1);
  if (count.terms.length === 0) return multiply(count, price, 1);

  const over = price.terms.filter((term) => term.power > 0);
  const cs = shape(count.terms);
  const hitOver = cs === shape(over);
  const hitUnder = cs === denomShape(under);

  if (!hitOver && !hitUnder) return none();
  const c0 = count.terms[0]?.unit;
  const u0 = under[0]?.unit;
  const div =
    hitOver &&
    (!hitUnder ||
      c0 === undefined ||
      u0 === undefined ||
      over.some((t) => t.unit.id === c0.id) ||
      c0.size < u0.size);

  return multiply(count, price, div ? -1 : 1);
}

/** Multiply a rate or per-item price by a duration or count (`1500 taka a day for 30 days`, `1200 each for 5 people`). */
export function rateFor(rate: Value, span: Value): Value {
  if (!isAmount(rate) || !isAmount(span)) return none();
  if (rate.each === true && span.terms.length === 0) return multiply(rate, span, 1);
  const under = rate.terms.filter((term) => term.power < 0);

  return under.length > 0 && shape(span.terms) === denomShape(under)
    ? multiply(rate, span, 1)
    : none();
}

/** One value as a share of another: of it, added on to it, or taken off it. */
export function share(part: Value, whole: Value, way: 'of' | 'off' | 'on'): Value {
  if (!isAmount(part) || !isAmount(whole) || whole.n === 0) return none();
  const same =
    part.terms.length === 0 || whole.terms.length === 0 ? part.n : convert(part, whole.terms).n;
  const ratio = same / whole.n;

  return percent((way === 'of' ? ratio : way === 'on' ? ratio - 1 : 1 - ratio) * 100);
}

export function bitwise(sign: string, left: Value, right: Value): Value {
  if (
    !isPlain(left) ||
    !isPlain(right) ||
    !Number.isSafeInteger(left.n) ||
    !Number.isSafeInteger(right.n) ||
    ((sign === '<<' || sign === '>>') && (right.n < 0 || right.n > 1024))
  ) {
    return none();
  }

  const a = BigInt(Math.trunc(left.n));
  const b = BigInt(Math.trunc(right.n));
  const result =
    sign === '&'
      ? a & b
      : sign === '|'
        ? a | b
        : sign === '<<'
          ? a << b
          : sign === '>>'
            ? a >> b
            : a ^ b;

  return amount(Number(result));
}

export function together(name: string, list: readonly Amount[]): Value {
  if (name === 'product') {
    // An explicit product multiplies the units too. No factor is an implied price.
    return list.reduce((total, item) => {
      const { n, terms } = combine(total.n * item.n, total.terms, item.terms);

      return amount(n, terms, lakhFlag(total, item));
    }, amount(1));
  }

  const first = list.find((item) => item.terms.length > 0) ?? list[0] ?? none();
  const each = list.map((item) =>
    first.terms.length === 0 || item.terms.length === 0 ? item.n : convert(item, first.terms).n,
  );

  each.sort((a, b) => a - b);
  const sum = each.reduce(plus, 0);
  const mid = (each.length - 1) / 2;
  const n =
    name === 'max'
      ? (each[each.length - 1] ?? 0)
      : name === 'min'
        ? (each[0] ?? 0)
        : name === 'median'
          ? ((each[Math.floor(mid)] ?? 0) + (each[Math.ceil(mid)] ?? 0)) / 2
          : name[0] === 'a' || name === 'গড়'
            ? sum / each.length
            : sum;

  return amount(n, first.terms, lakhFlag(first));
}

/** A currency with no exchange rate has no size, so a sum that needs one has no answer. */
export const moneyUnit = (code: string, sign: string, rate = Number.NaN): Unit => ({
  id: code,
  kind: 'money',
  span: 1,
  size: rate > 0 ? 1 / rate : Number.NaN,
  label: sign,
});
