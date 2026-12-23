/**
 * Recursive-descent expression grammar for the notepad calculator.
 *
 * Uses plain module functions over a cursor with a depth bound so no expression can overflow the
 * call stack, delegating natural-language statements and conversions to `./phrases`.
 */

import type { Page } from './context';
import {
  afterConversionWord,
  banglaOfRight,
  gather,
  percentage,
  readSplit,
  said,
  shiftRelative,
  tryUnitInAmount,
} from './phrases';
import type { Token } from './tokens';
import { CURRENCY, HUNDREDTHS, known, one, UNITS, type Term, type Unit } from './units';
import {
  attempt,
  banglaCase,
  createCursor,
  eatPercent,
  eatRe,
  eatSeq,
  eatWord,
  enter,
  isFigureStart,
  isWord,
  isWordAt,
  leave,
  matchRe,
  matchWord,
  moneyByCode,
  peek,
  readClock,
  readCurrency,
  readNumber,
  readUnder,
  readUnit,
  take,
  takeWord,
  tryNamedDay,
  type Cursor,
} from './units-read';
import {
  add,
  amount,
  atPrice,
  bitwise,
  calendarMonths,
  convert,
  finalize,
  isAmount,
  isMoney,
  isPlain,
  isTime,
  lakhFlag,
  multiply,
  none,
  percent,
  raise,
  rateFor,
  remainder,
  shape,
  share,
  subtractValues,
  type Amount,
  type Value,
} from './values';
import {
  ADD_WORD,
  CONVERT_WORD,
  factorial,
  isKnownWord,
  PCT_OFF,
  SUB_WORD,
  TOTAL_WORD,
  WORD_NUMBERS,
} from './words';

function addWithOp(op: string, left: Value, right: Value): Value {
  // `2000 + 20% discount` says two things at once; `2000 with 20% discount` takes it off.
  if (right.type === 'percent' && PCT_OFF.test(right.noun ?? '')) {
    return op === 'with' ? add(left, right, -1) : none();
  }

  return add(left, right, 1);
}

const dirSign = (w: string): 1 | -1 => (w[0] === 'i' || w.startsWith('ra') ? 1 : -1);

function statement(c: Cursor): Value {
  const whatPct = attempt(c, () => {
    if (!eatWord(c, 'what') || !eatPercent(c) || !eatWord(c, 'of')) return null;
    const whole = sum(c);

    return eatWord(c, 'is') ? share(sum(c), whole, 'of') : none();
  });

  if (whatPct !== null) return whatPct;

  // `120 is 20% on what`, the other way round from `20% on what is 120`.
  if (c.list.length > 1 && c.list[c.list.length - 1]?.text === 'what') {
    const part = sum(c);
    const share = eatWord(c, 'is') ? take(c, 'number').n : undefined;

    return share !== undefined && eatPercent(c) ? percentage(c, share, undefined, part) : none();
  }

  if (!eatSeq(c, 'what', 'is')) eatSeq(c, 'how', 'much', 'is');

  const howMany = eatSeq(c, 'how', 'many');
  const unitIn = tryUnitInAmount(c, howMany);

  if (unitIn !== null) return unitIn;
  if (howMany) {
    return UNITS.get(peek(c)?.text ?? '')?.kind === 'time' ? said(c) : none();
  }

  if (eatSeq(c, 'change', 'from') || eatSeq(c, '%', 'change', 'from')) {
    const fromValue = sum(c);

    return eatWord(c, 'to') ? share(sum(c), fromValue, 'on') : none();
  }

  if (eatWord(c, 'from')) {
    const start = c.at;
    const value = expression(c);

    return c.list.slice(start, c.at).some((token) => token.text === 'to') ? value : none();
  }

  const dir = matchRe(c, /^(?:(?:in|de)creas|rais|reduc)e$/u);

  if (dir !== null) {
    const base = sum(c);

    return eatWord(c, 'by') ? add(base, sum(c), dirSign(dir)) : none();
  }

  if (eatWord(c, 'subtract')) {
    const taken = sum(c);

    return eatWord(c, 'from') ? subtractValues(sum(c), taken) : none();
  }

  if (eatWord(c, 'ADD')) {
    const first = sum(c, false);

    if (eatWord(c, 'to')) return addWithOp('+', sum(c), first);

    return eatWord(c, 'and') ? addWithOp('+', first, sum(c)) : none();
  }

  const op = matchWord(c, 'multiply', 'divide');

  if (op !== null) {
    const first = power(c);

    if (!eatWord(c, 'by') && !(op === 'multiply' && eatWord(c, 'and'))) return none();

    return multiply(first, power(c), op === 'multiply' ? 1 : -1);
  }

  return eatWord(c, 'split') ? readSplit(c, sum(c)) : expression(c);
}

export function expression(c: Cursor): Value {
  enter(c);

  try {
    let left = sum(c);

    for (;;) {
      if (c.of || eatWord(c, 'এর')) {
        c.of = false;
        const right = banglaOfRight(c);

        if (right === null) return none();
        left = multiply(left, right, 1);
        continue;
      }

      const banglaIn = c.in;

      c.in = false;
      const bCase = banglaCase(c);

      if (bCase?.kind === 'in' && isAmount(left)) {
        const target = 'code' in bCase ? moneyByCode(c, bCase.code) : bCase.unit;

        if (target === null) return none();
        takeWord(c);
        left = convert(left, one(target), true);
        continue;
      }

      if (
        eatSeq(c, 'out', 'of') ||
        (eatSeq(c, 'is', 'what') && (eatPercent(c) && eatWord(c, 'of') ? true : none()))
      ) {
        left = share(left, sum(c), 'of');
        continue;
      }

      // `85 of 100 in %` -> 85%.
      if (isPlain(left) && isWord(c, 'of')) {
        const ratio = attempt(c, () => {
          takeWord(c);
          const whole = sum(c);

          return eatWord(c, 'in', 'as') && eatPercent(c) ? share(left, whole, 'of') : null;
        });

        if (ratio !== null) {
          left = ratio;
          continue;
        }
      }

      const verb = matchRe(c, CONVERT_WORD);

      if (verb !== null) {
        left = afterConversionWord(c, left, verb);
        continue;
      }

      const adj = matchRe(c, /^(?:(?:in|de)creas|rais|reduc)ed$/u);

      if (adj !== null) {
        if (!eatWord(c, 'by')) return none();
        left = add(left, sum(c), dirSign(adj));
        continue;
      }

      if (eatWord(c, 'split')) {
        left = readSplit(c, left);
        continue;
      }

      if (isWord(c, 'for')) {
        if (!isAmount(left) || (left.each !== true && !left.terms.some((term) => term.power < 0))) {
          return left;
        }

        takeWord(c);
        left = rateFor(left, product(c));
        continue;
      }

      if (isWord(c, 'ago', 'later') && isTime(left)) {
        left = shiftRelative(c, left, takeWord(c).text === 'ago' ? -1 : 1, null);
        continue;
      }

      if (isWord(c, 'from', 'after', 'before')) {
        // Bangla `আজ থেকে ৩০ দিন পর` and `১ মার্চ থেকে ২৬ মার্চ`, whose `from` follows its day.
        if ((left.type === 'day' || left.type === 'moment') && eatWord(c, 'from')) {
          const other = sum(c);

          left =
            other.type === 'day'
              ? subtractValues(other, left)
              : shiftRelative(c, other, matchWord(c, 'ago', 'later') === 'ago' ? -1 : 1, left);
          continue;
        }

        if (!isTime(left)) return left;
        const prep = takeWord(c).text;

        left = shiftRelative(
          c,
          left,
          prep === 'before' ? -1 : 1,
          prep === 'from' && eatWord(c, 'now') ? null : primary(c),
        );
        continue;
      }

      // Percentage with `off`/discount or after Bangla locative (`Shirt 1200 20% off`, `১০০০ টাকায় ১৫% ভ্যাট`).
      if (isAmount(left) && (peek(c)?.type === 'number' || isWord(c, 'discount'))) {
        const applied = attempt(c, () => {
          const pct = primary(c);

          if (pct.type !== 'percent') return null;
          const off = PCT_OFF.test(pct.noun ?? '');

          return off || banglaIn ? add(left, pct, off ? -1 : 1) : null;
        });

        if (applied !== null) {
          left = applied;
          continue;
        }
      }

      const addOp = matchRe(c, ADD_WORD);

      if (addOp !== null) {
        left = addWithOp(addOp, left, product(c));
        continue;
      }

      if (eatRe(c, SUB_WORD)) {
        left = subtractValues(left, product(c));
        continue;
      }

      const bitOp = matchWord(c, '&', '|', 'xor', '<<', '>>');

      if (bitOp !== null) {
        left = bitwise(bitOp, left, sum(c));
        continue;
      }

      return left;
    }
  } finally {
    leave(c);
  }
}

export function sum(c: Cursor, allowAnd = true): Value {
  const leftStart = c.at;
  let left = product(c);
  let leftSimple = c.at - leftStart === 1 && c.list[leftStart]?.type === 'number';
  let leftMoney = isMoney(left) && c.at - leftStart <= 2;

  for (;;) {
    const addOp = allowAnd ? matchRe(c, ADD_WORD) : matchWord(c, '+', 'plus', 'with');

    if (addOp !== null) {
      left = addWithOp(addOp, left, product(c));
    } else {
      const op = peek(c);
      const sub = matchRe(c, SUB_WORD);

      if (sub === null || op === undefined) return left;
      const rightStart = c.at;
      const right = product(c);

      if (sub === '-' && isAmount(left) && left.n > 0) {
        const tight =
          c.list[rightStart - 2]?.end === op.start && op.end === c.list[rightStart]?.start;
        const bare = leftSimple && left.terms.length === 0;

        if (
          (bare &&
            isAmount(right) &&
            right.terms.length > 0 &&
            shape(right.terms) !== 'money1' &&
            right.n > left.n) ||
          (tight && bare && right.type === 'percent' && right.n > left.n) ||
          (tight && leftMoney && isPlain(right) && right.n > left.n)
        ) {
          return none();
        }
      }

      left = subtractValues(left, right);
    }

    leftSimple = false;
    leftMoney = false;
  }
}

function finishAmount(
  c: Cursor,
  n: number,
  terms: readonly Term[],
  extra: Partial<Extract<Value, { readonly type: 'amount' }>>,
  asUnit?: Unit,
): Value {
  const under = readUnder(c, terms);
  const each = eatWord(c, 'each');

  return amount(n, under.terms, {
    ...extra,
    asUnit: !extra.spoken && under.terms === terms ? asUnit : undefined,
    each: under.perItem || each,
  });
}

function isSpacedModulo(c: Cursor): boolean {
  const sign = peek(c);
  const prev = c.list[c.at - 1];
  const next = peek(c, 1);

  return (
    sign?.type === 'mark' &&
    sign.text === '%' &&
    prev !== undefined &&
    next !== undefined &&
    prev.end < sign.start &&
    sign.end < next.start &&
    (isFigureStart(c.list, c.at + 1) || (next.type === 'mark' && next.text === '-'))
  );
}

function isTightNamed(c: Cursor): boolean {
  const next = peek(c);
  const prev = c.list[c.at - 1];

  return next?.type === 'named' && prev !== undefined && prev.end === next.start;
}

const isLinearLength = (value: Value): value is Extract<Value, { readonly type: 'amount' }> =>
  isAmount(value) &&
  value.terms.length === 1 &&
  value.terms[0]?.unit.kind === 'length' &&
  value.terms[0].unit.span === 1 &&
  value.terms[0].power === 1;

const dimMul = (left: Extract<Value, { readonly type: 'amount' }>, right: Value): Value | null =>
  isLinearLength(right) ? multiply(amount(left.n, right.terms, lakhFlag(left)), right, 1) : null;

function product(c: Cursor): Value {
  let left = power(c);

  for (;;) {
    const opToken = peek(c);
    const prevToken = c.list[c.at - 1];

    if (eatWord(c, '*', 'times', 'mul', 'x')) {
      const nextToken = peek(c);
      const tightX =
        opToken?.text === 'x' &&
        prevToken !== undefined &&
        nextToken !== undefined &&
        prevToken.end === opToken.start &&
        opToken.end === nextToken.start;
      const right = power(c);

      left = (tightX && isPlain(left) ? dimMul(left, right) : null) ?? multiply(left, right, 1);
    } else if (isWord(c, 'by') && isPlain(left)) {
      // Two numbers joined with `by` before one unit of length are a size (`10 by 12 ft`).
      const lhs = left;
      const area = attempt(c, () => (takeWord(c), dimMul(lhs, power(c))));

      if (area === null) return left;
      left = area;
    } else if (
      isWord(c, '(') ||
      (isPlain(left) && (left.frac === true || Math.abs(left.n) < 1) && eatWord(c, 'of'))
    ) {
      left = multiply(left, power(c), 1);
    } else if (eatWord(c, 'at')) {
      left = atPrice(left, power(c));
    } else if (isWord(c, 'multiply', 'multiplied', 'divided', 'divide')) {
      const way: 1 | -1 = takeWord(c).text.startsWith('mul') ? 1 : -1;

      eatWord(c, 'by');
      left = multiply(left, power(c), way);
    } else if (isWord(c, '/', 'over', 'per')) {
      const isPer = take(c, peek(c)?.type === 'word' ? 'word' : undefined).text === 'per';
      const unitTerms = peek(c)?.type === 'word' ? readUnit(c) : null;

      left = multiply(
        left,
        unitTerms !== null ? amount(1, unitTerms) : isPer ? none() : power(c),
        -1,
      );
    } else if (eatWord(c, 'mod') || isSpacedModulo(c)) {
      if (isWord(c, '%')) take(c);
      const right = power(c);

      if (!isAmount(left) || !isAmount(right) || right.n === 0) return none();
      const dividend = right.terms.length === 0 ? left : convert(left, right.terms);

      left = amount(remainder(dividend.n, right.n), dividend.terms, {
        ...lakhFlag(left, right),
        exact: true,
      });
    } else if (prevToken?.type === 'number' && isPlain(left) && isWord(c, 'pi')) {
      left = multiply(left, power(c), 1);
    } else if (isTightNamed(c)) {
      left = multiply(left, power(c), 1);
    } else if (
      isAmount(left) &&
      !isMoney(left) &&
      (opToken?.type === 'number' ||
        opToken?.type === 'sign' ||
        (opToken?.type === 'word' && CURRENCY.has(opToken.text)))
    ) {
      // Count straight before an `each`/`করে` price (`3 shirts 450 each`, `৩টি শার্ট ৪৫০ টাকা করে`).
      const total = attempt(c, () => {
        const right = power(c);

        return isAmount(right) && right.each === true ? atPrice(left, right) : null;
      });

      if (total === null) return left;
      left = total;
    } else {
      return left;
    }
  }
}

export function power(c: Cursor): Value {
  enter(c);

  try {
    if (eatWord(c, '-', 'NEGATIVE')) {
      const inner = power(c);

      return inner.type === 'percent'
        ? percent(-inner.n, inner.noun)
        : isAmount(inner)
          ? amount(-inner.n, inner.terms, {
              ...inner,
              between: undefined,
              months: inner.months === undefined ? undefined : -inner.months,
            })
          : none();
    }

    if (eatWord(c, '+')) return power(c);

    if (eatWord(c, '√')) {
      const inner = power(c);

      return isAmount(inner) && inner.n >= 0 ? amount(Math.sqrt(inner.n)) : none();
    }

    let base = primary(c);

    for (;;) {
      if (eatWord(c, '²', 'squared', 'square')) base = raise(base, amount(2));
      else if (eatWord(c, '³', 'cubed', 'cube')) base = raise(base, amount(3));
      else if (eatWord(c, '!', 'factorial'))
        base = isPlain(base) ? amount(factorial(base.n)) : none();
      else break;
    }

    if (eatWord(c, '^') || (eatSeq(c, 'to', 'the', 'power') && (eatWord(c, 'of'), true))) {
      return raise(base, power(c));
    }

    return base;
  } finally {
    leave(c);
  }
}

export function primary(c: Cursor): Value {
  enter(c);

  try {
    const token = peek(c) ?? none();

    if (token.type === 'mark' && token.text === '(') {
      take(c);
      const inside = expression(c);

      return eatWord(c, ')') || c.at === c.list.length ? inside : none();
    }

    if (token.type === 'named') {
      const named = take(c);

      if (c.list.length === 1 && TOTAL_WORD.test(named.text) && !c.page.block.has(named.text)) {
        named.part = 'word';

        return gather(c.page, false, true);
      }

      const val = named.value ?? none();

      return val.type === 'percent' && isWord(c, 'of', 'on', 'off')
        ? percentage(c, val.n, named.text)
        : val;
    }

    if (token.type === 'day') return take(c).value ?? none();
    if (token.type === 'ordinal') return tryNamedDay(c, null) ?? none();
    if (token.type === 'clock') return readClock(c);

    if (
      token.type === 'sign' ||
      (token.type === 'word' &&
        CURRENCY.has(token.text) &&
        (peek(c, 1)?.type === 'number' || (isWordAt(c, 1, '-') && peek(c, 2)?.type === 'number')))
    ) {
      const money = readCurrency(c) ?? none();
      const negative = eatWord(c, '-');
      const num = readNumber(c);
      const finalMoney = readCurrency(c, true) ?? money;

      return moneyAmount(c, num, finalMoney, negative);
    }

    if (token.type === 'number') return quantity(c);

    if (
      token.type === 'word' &&
      (token.text === 'discount' || (!isKnownWord(token) && !WORD_NUMBERS.has(token.text))) &&
      peek(c, 1)?.type === 'number'
    ) {
      const pct = attempt(c, () => {
        const noun = takeWord(c).text;
        const n = readNumber(c).n;

        return eatPercent(c) ? percentage(c, n, noun) : null;
      });

      if (pct !== null) return pct;
    }

    return token.type === 'word' ? said(c) : none();
  } finally {
    leave(c);
  }
}

function moneyAmount(c: Cursor, num: Amount, unit: Unit, negative = false): Value {
  const more = peek(c);
  const word = peek(c, 1);
  let n = num.n;

  if (
    more?.type === 'number' &&
    more.apart !== true &&
    word?.type === 'word' &&
    HUNDREDTHS.get(word.text)?.includes(unit.id)
  ) {
    n += (take(c).n ?? 0) / 100;
    takeWord(c);
  }

  return finishAmount(c, negative ? -n : n, one(unit), lakhFlag(num));
}

function quantity(c: Cursor): Value {
  const namedDay = tryNamedDay(c, null);

  if (namedDay !== null) return namedDay;

  const num = readNumber(c);

  if (!isSpacedModulo(c) && eatPercent(c)) return percentage(c, num.n);

  const bCase = banglaCase(c);

  if (bCase !== null && 'code' in bCase) {
    const unit = moneyByCode(c, bCase.code);

    if (unit !== null) {
      takeWord(c);
      if (bCase.kind === 'of') c.of = true;
      else c.in = true;

      return amount(num.n, one(unit), lakhFlag(num));
    }
  }

  const small = HUNDREDTHS.get(peek(c)?.text ?? '')?.[0];

  if (small !== undefined) {
    takeWord(c);

    return finishAmount(c, num.n / 100, one(moneyByCode(c, small) ?? none()), lakhFlag(num));
  }

  // Pence make a pound money. With ounces it is still a weight.
  const money =
    isWord(c, 'pound', 'pounds') &&
    peek(c, 1)?.type === 'number' &&
    HUNDREDTHS.has(peek(c, 2)?.text ?? '')
      ? (takeWord(c), moneyByCode(c, 'GBP'))
      : readCurrency(c, true);

  if (money !== null) return moneyAmount(c, num, money);
  if (isTightNamed(c)) return num;

  const terms = readUnit(c);

  if (terms === null) return finishAmount(c, num.n, [], { lakh: num.lakh, frac: num.frac });

  const singleUnit = (ts: readonly Term[] | null): Unit | undefined =>
    ts?.length === 1 && ts[0]?.power === 1 ? ts[0].unit : undefined;
  const firstUnit = singleUnit(terms);
  let total = num.n;
  let compoundTime = false;
  let months = calendarMonths(num.n, firstUnit);
  let displayUnit: Unit | undefined;

  if (firstUnit !== undefined) {
    let currentUnit = firstUnit;

    while (peek(c)?.type === 'number' && peek(c)?.apart !== true) {
      const saved = c.at;
      const more = readNumber(c);
      let nextTerms =
        currentUnit.kind === 'time' &&
        currentUnit.size > 60 &&
        peek(c)?.type === 'word' &&
        peek(c)?.text === 'm'
          ? (takeWord(c), one(known('min')))
          : readUnit(c);

      // After feet, a bare number under 12 ending the line or before `in`/`to` is inches (`5 ft 7`, `5'7 in cm`).
      if (
        nextTerms === null &&
        currentUnit.id === 'ft' &&
        more.n >= 0 &&
        more.n < 12 &&
        (peek(c) === undefined ||
          (peek(c)?.type === 'word' && CONVERT_WORD.test(peek(c)?.text ?? '')))
      ) {
        nextTerms = one(known('inch'));
      }

      const nextUnit = singleUnit(nextTerms);

      if (
        nextUnit === undefined ||
        nextUnit.kind !== firstUnit.kind ||
        nextUnit.span !== firstUnit.span ||
        nextUnit.size >= currentUnit.size
      ) {
        c.at = saved;
        break;
      }

      if (firstUnit.kind === 'time') {
        compoundTime = true;
        months += calendarMonths(more.n, nextUnit);
      }
      total += (more.n * nextUnit.size) / firstUnit.size;
      currentUnit = nextUnit;
      displayUnit = nextUnit;
    }
  }

  return finishAmount(
    c,
    total,
    terms,
    { ...lakhFlag(num, undefined, compoundTime), months: compoundTime ? months : undefined },
    displayUnit,
  );
}

/** Reads a line whole. A long number by itself is an account's or a phone's, unless something says that it `counts`. */
export function readLine(tokens: readonly Token[], page: Page, counts = false): Value | null {
  if (tokens.length === 0 || (!counts && tokens.length === 1 && tokens[0]?.id === true)) {
    return null;
  }

  const c = createCursor(tokens, page);

  try {
    const value = statement(c);

    if (c.at !== tokens.length || (value.type === 'moment' && value.active !== true)) return null;

    return finalize(value);
  } catch {
    return null;
  }
}

export function readFragment(
  tokens: readonly Token[],
  from: number,
  page: Page,
): { readonly value: Value; readonly end: number } | null {
  // No one argument of a failed calculation can stand for the answer.
  if (
    (tokens[0]?.text === 'product' && tokens[1]?.text === '(') ||
    (tokens[0]?.text === 'log' && tokens[2]?.text === '(')
  ) {
    return null;
  }

  const c = createCursor(tokens, page, from);

  try {
    const value = primary(c);

    return value.type === 'moment' && value.active !== true ? null : { value, end: c.at };
  } catch {
    return null;
  }
}
