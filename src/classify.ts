/**
 * Single-pass token classifier, half-typed trimmer, and strict note resolver.
 *
 * Marks every token as a value, operator, label, thing counted, or unknown word once, then reads
 * the expression whole or falls back to a strict note only when no operator or action word blocks it.
 */

import { monthOf, weekdayOf, zoneNamed } from './calendar';
import type { Page } from './context';
import { readFragment, readLine } from './reader';
import type { Token, TokenRole } from './tokens';
import { CURRENCY, currencyNamed, isKnownTarget, isTargetPrefix, SCALES } from './units';
import {
  exchangeRate,
  isFigureStart,
  isNamedDayStart,
  isTargetAt,
  unitOfTwo,
  zoneSpan,
} from './units-read';
import { isAmount, isMoney, isPlain, type Amount, type Value } from './values';
import {
  CONVERT_WORD,
  COUNT_WORD,
  FRACTION_WORDS,
  AGGREGATE,
  isActionWord,
  isFunction,
  isKnownWord,
  isStructural,
  isTrailingOpWord,
  isUnitOrMoney,
  isValueStarter,
  LABEL_TIE_WORD,
  MATH_FN,
  MULTIPLIERS,
  NOW_WORD,
  NUMBERING_WORD,
  OPERATOR_WORD,
  OTHER_FN,
  PCT_WORD,
  TOTAL_WORD,
  UNTIL_WORD,
  WORD_NUMBERS,
} from './words';

const TRAILING_OP_MARKS = /^(?:[-+*/^(&|]|<<|>>)$/u;
const BINARY_OP = /^(?:[-+*/x]|plus|minus|times|and|at|for)$/u;

const isValueWord = (raw: string, text: string): boolean =>
  isValueStarter(text) || isUnitOrMoney(raw, text) || monthOf(text) >= 0 || weekdayOf(text) >= 0;

const spaced = (a: Token, b: Token | undefined): boolean => b !== undefined && b.start > a.end;

const markQuiet = (token: Token | undefined, role: TokenRole): void => {
  if (token !== undefined) {
    token.role = role;
    token.part = 'quiet';
  }
};

/** What is paid or kept in: `500 in cash`, `200 in the bank`. A pipe is `12 in long`. */
const NOT_INCHES =
  /^(?:cash|advance|instal?lments|total|all|full|hand|bank|part|person|stock|store|savings)$/u;

/** Mark baseline role, leading labels, mid-sum labels after binary operators, and counted words. */
function classifyTokens(tokens: readonly Token[]): void {
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token === undefined || token.role === 'value') continue;

    if (token.type !== 'word' && token.type !== 'mark' && token.type !== 'ordinal') {
      token.role = 'value';
    } else if (token.type === 'ordinal') {
      token.role =
        monthOf(tokens[i - 1]?.text ?? '') < 0 && monthOf(tokens[i + 1]?.text ?? '') < 0
          ? 'unknown'
          : 'value';
    } else if (token.type === 'mark') {
      token.role = 'op';
    } else {
      const t = token.text;
      const next = tokens[i + 1];
      const multiZone = zoneSpan(tokens, i, [3, 2]);

      if (multiZone !== null) {
        for (let j = 0; j < multiZone.count; j += 1) {
          const w = tokens[i + j];

          if (w !== undefined) w.role = 'value';
        }

        continue;
      }

      if (next !== undefined && unitOfTwo(tokens, i) !== undefined) {
        token.role = 'value';
        next.role = 'value';
        continue;
      }

      const pct = tokens[i + 2];
      const pctNoun =
        (t === 'discount' || (!isKnownWord(token) && !WORD_NUMBERS.has(t))) &&
        next?.type === 'number' &&
        (PCT_WORD.test(pct?.text ?? '') || (pct?.text === 'per' && tokens[i + 3]?.text === 'cent'));
      const offAmount =
        t === 'discount' &&
        pct?.text !== '%' &&
        (tokens[i - 1]?.type === 'number' ||
          (next?.type === 'number' && BINARY_OP.test(tokens[i - 1]?.text ?? '')));
      const fnOrPhrase =
        (isFunction(token, next) && (isFigureStart(tokens, i + 1) || next?.text === 'of')) ||
        ((t === 'square' || t === 'cube') && /^(?:root|of|\()$/u.test(next?.text ?? '')) ||
        (t === 'cube' && next === undefined && tokens[i - 1]?.type === 'number') ||
        (t === 'change' && next?.text === 'from') ||
        (t === 'e' && (next?.text === '^' || tokens[i - 1]?.type === 'mark')) ||
        (WORD_NUMBERS.has(t) && next?.type === 'word' && FRACTION_WORDS.has(next.text));

      token.role =
        pctNoun ||
        fnOrPhrase ||
        isValueWord(token.raw, t) ||
        isKnownTarget(token.raw, t) ||
        SCALES.has(t) ||
        zoneNamed(t) !== undefined ||
        FRACTION_WORDS.has(t) ||
        MULTIPLIERS.has(t)
          ? 'value'
          : isStructural(t) && !offAmount
            ? 'op'
            : 'unknown';
    }
  }

  // 1. Leading label before the first figure or sum.
  let lastFigure = -1;

  tokens.forEach((token, at) => {
    if (token.type === 'number') {
      token.counts = tokens[at + 1]?.role === 'unknown';
      token.apart = tokens[at - 1]?.role === 'unknown';
    }
    if (token.type === 'number' || token.type === 'sign' || token.type === 'named') lastFigure = at;
  });

  let i = 0;
  let abort = false;

  while (i < tokens.length) {
    const token = tokens[i];

    if (token === undefined) break;
    const next = tokens[i + 1];
    const after = tokens[i + 2];

    if (
      (token.type === 'word' || token.type === 'named') &&
      NUMBERING_WORD.test(token.text) &&
      next?.type === 'number' &&
      next.int === true &&
      lastFigure >= i + 2 &&
      (after?.role === 'unknown' ||
        isFigureStart(tokens, i + 2) ||
        after?.text === ',' ||
        (after?.text === '-' && spaced(after, tokens[i + 3])))
    ) {
      i += 2;
      continue;
    }

    if (token.type === 'word' && TOTAL_WORD.test(token.text) && next?.type === 'number') {
      i += 1;
      break;
    }

    if (
      token.role === 'unknown' ||
      (token.text === 'for' && i > 0 && isFigureStart(tokens, i + 1)) ||
      (token.type === 'mark' &&
        i > 0 &&
        (token.text === ',' || ('+&/'.includes(token.text) && next?.role === 'unknown')))
    ) {
      i += 1;
      continue;
    }

    if (
      token.type === 'mark' &&
      token.text === '-' &&
      i > 0 &&
      spaced(token, next) &&
      isFigureStart(tokens, i + 1)
    ) {
      i += 1;
      break;
    }

    if (
      i > 0 &&
      (LABEL_TIE_WORD.test(token.text) || (token.type === 'mark' && '+-*/'.includes(token.text)))
    ) {
      abort = true;
    }

    break;
  }

  const labelEnd = !abort && i > 0 && i < tokens.length ? i : 0;

  for (let k = 0; k < labelEnd; k += 1) markQuiet(tokens[k], 'label');

  // 2. Mid-sum labels (after a binary operator) and counted words (after a figure, percentage, or total phrase).
  const plainTotalPhrase = tokens.every((t) => t.type === 'word' && t.role !== 'op');
  let prev: Token | undefined;

  for (let k = labelEnd; k < tokens.length; k += 1) {
    const token = tokens[k];

    if (token === undefined) continue;

    // `Paid 500 in cash` gives a way of paying, not a length in inches.
    const following = tokens[k + 1];

    if (
      token.text === 'in' &&
      prev?.type === 'number' &&
      following?.type === 'word' &&
      (NOT_INCHES.test(following.text) ||
        OTHER_MEASURE.test(following.text) ||
        monthOf(following.text) >= 0 ||
        (following.role === 'unknown' && (prev.n ?? 0) >= 100))
    ) {
      markQuiet(token, 'counted');
      markQuiet(following, 'counted');
      prev = following;
      k += 1;
      continue;
    }

    // A bracket that opens a sum, not one beside a figure: `(tea 20 + cake 45) x 3`, never `8000 (paid 5000)`.
    const before = tokens[k - 2];
    const opens =
      prev?.text === '(' &&
      (before === undefined || before.role === 'label' || BINARY_OP.test(before.text));

    if (token.role === 'unknown' && prev !== undefined && (opens || BINARY_OP.test(prev.text))) {
      let end = k;

      while (tokens[end]?.role === 'unknown') end += 1;
      if (isFigureStart(tokens, end)) {
        for (let m = k; m < end; m += 1) markQuiet(tokens[m], 'label');
        k = end - 1;
        continue;
      }
    }

    if (
      token.role === 'unknown' &&
      prev !== undefined &&
      (prev.type === 'number' ||
        prev.type === 'named' ||
        prev.text === '%' ||
        prev.role === 'counted' ||
        (plainTotalPhrase && TOTAL_WORD.test(prev.text)) ||
        (prev.type === 'word' &&
          !CONVERT_WORD.test(prev.text) &&
          (isUnitOrMoney(prev.raw, prev.text) ||
            SCALES.has(prev.text) ||
            PCT_WORD.test(prev.text))))
    ) {
      const next = tokens[k + 1];

      if (
        !(
          prev.type === 'number' &&
          next?.type === 'word' &&
          CONVERT_WORD.test(next.text) &&
          tokens.slice(labelEnd, k - 1).every((t) => t.text === '-')
        ) &&
        !(PCT_WORD.test(prev.text) && next?.type === 'word' && /^(?:of|off|on)$/u.test(next.text))
      ) {
        markQuiet(token, 'counted');
        prev = token;
        continue;
      }
    }

    prev = token;
  }
}

/** Trim trailing half-typed endings (`5 km +`, `5 + (`, `20% o`, `5000 in dol`, `Budget in`). */
function trimHalfTyped(tokens: readonly Token[]): Token[] {
  const trimmed = [...tokens];

  while (trimmed.length >= 2) {
    const last = trimmed[trimmed.length - 1];
    const before = trimmed[trimmed.length - 2];

    if (last === undefined || before === undefined) break;

    if (
      before.type === 'word' &&
      CONVERT_WORD.test(before.text) &&
      last.type === 'word' &&
      !isKnownTarget(last.raw, last.text) &&
      zoneNamed(last.text) === undefined &&
      isTargetPrefix(last.text)
    ) {
      trimmed.length -= 2;
      continue;
    }

    if (
      (trimmed.length === 3 && before.text === '%' && /^(?:o|of|on)$/u.test(last.text)) ||
      (last.type === 'mark' && TRAILING_OP_MARKS.test(last.text)) ||
      (last.type === 'word' &&
        isTrailingOpWord(last.text) &&
        !(last.text === 'in' && before.type === 'number') &&
        !(last.text === 'off' && before.text === '%'))
    ) {
      trimmed.pop();
      continue;
    }

    break;
  }

  return trimmed;
}

interface NoteItem {
  readonly v: Value;
  readonly paren: boolean;
  readonly num: boolean;
  readonly before: boolean;
  readonly count: boolean;
}

/** Measures that would otherwise be read as the words of a note, or the start of another unit. */
const OTHER_MEASURE =
  /^(?:k?cal(?:orie)?s?|[kmgt]?j|(?:kilo|mega)?joules?|[kmgt]?wh|btu|[kmgt]?w|(?:kilo|mega)?watts?|hp|horsepower|psi|m?bars?|[khm]?pa|(?:kilo|mega)?pascals?|atm|torr|mmhg|[mk]?ah?|(?:milli)?amp(?:ere)?s?|[mk]?v|(?:milli|kilo)?volts?|ohms?|[kmgt]?hz|(?:kilo|mega|giga)?hertz|k?n|(?:kilo)?newtons?|lbf|kgf|dynes?)$/u;

function missingMeasure(left: Token | undefined, right: Token | undefined): boolean {
  if (left?.type !== 'word' || right?.type !== 'word') return false;
  const from = OTHER_MEASURE.test(left.text);
  const to = OTHER_MEASURE.test(right.text);

  return (
    (from && (to || isUnitOrMoney(right.raw, right.text))) ||
    (to && isUnitOrMoney(left.raw, left.text))
  );
}

/** An unsupported operation must not leave its arguments behind as the answer. */
const isBeyond = (tokens: readonly Token[]): boolean =>
  tokens.some((token, at) => {
    if (token.type !== 'word') return false;
    const before = tokens[at - 1];
    const next = tokens[at + 1];
    const t = token.text;

    if (CONVERT_WORD.test(t) && missingMeasure(before, next)) {
      return !(next?.text === 'a' && tokens[at + 2]?.type === 'word');
    }
    if (/^(?:halved|doubled|tripled)$/u.test(t)) {
      return (
        before?.type === 'number' ||
        (before?.type === 'word' && isUnitOrMoney(before.raw, before.text))
      );
    }

    if (before?.type === 'number' || before?.type === 'named') {
      if (t === 'e' || (/^(?:choose|p|c)$/u.test(t) && isFigureStart(tokens, at + 1))) return true;
    }
    if (t === 'square' || t === 'cube') return next?.type === 'number' || next?.type === 'named';
    if (
      OTHER_FN.test(t) &&
      (next?.text === '(' ||
        (isFigureStart(tokens, at + 1) &&
          (/^(?:gcd|hcf|lcm|hypot|ratio)$/u.test(t) ||
            /^(?:and|by|,)$/u.test(tokens[at + 2]?.text ?? ''))))
    ) {
      return true;
    }
    if (next?.text !== '(' || next.start !== token.end || isFunction(token, next) || isStructural(t)) {
      return false;
    }

    // `2 * foo(5)` and `10-foo(5)` ask for a function, `Tea 20 + cake(2)` has a remark.
    if (before?.type === 'mark' && (before.end === token.start || '*/^'.includes(before.text))) {
      return true;
    }
    if (!/^(?:\p{L}|.*\d)$/u.test(t)) return false;

    // `Lunch(5) 500` and `Delivery(3 boxes) 100` have a price of their own.
    let end = at + 2;

    while (tokens[end]?.type === 'number' || tokens[end]?.type === 'word') end += 1;
    const after = tokens[end + 1];

    return (
      tokens[end]?.text !== ')' ||
      after === undefined ||
      after.type === 'mark' ||
      (after.text !== 'at' && OPERATOR_WORD.test(after.text))
    );
  });

/** Words that ask for a sum which the reader could not do, so that no figure beside them is the answer. */
const asksForMore = (tokens: readonly Token[]): boolean =>
  tokens.some(({ text, type }, at) => {
    if (type !== 'word') return false;

    const before = tokens[at - 1];
    const after = tokens[at + 1];

    return (
      (AGGREGATE(text) &&
        (after?.text === '(' || (after?.type === 'number' && tokens[at + 2]?.type === 'number'))) ||
      (text === 'what' && /^(?:of|off|on)$/u.test(before?.text ?? '')) ||
      (MATH_FN.test(text) && isFigureStart(tokens, at + 1)) ||
      (text === 'log' && after?.text === '(') ||
      (text === 'and' &&
        before?.type === 'number' &&
        /^(?:a|an|one)$/u.test(after?.text ?? '') &&
        FRACTION_WORDS.has(tokens[at + 2]?.text ?? ''))
    );
  });

/** `5 lakh rent 20 thousand` has two amounts, where `2 dozen eggs 240` has a count and a price. */
const isThousands = (token: Token): boolean => (SCALES.get(token.text)?.size ?? 0) >= 1000;

/** A note's answer: the one figure on a line of words that can be its amount, or none where two could be. */
function resolveNote(tokens: readonly Token[], page: Page): Value | null {
  const items: NoteItem[] = [];
  let depth = 0;
  let hasOtherValue = false;

  for (let i = 0; i < tokens.length;) {
    const token = tokens[i];

    if (token === undefined) break;
    if (token.type === 'mark' && (token.text === '(' || token.text === ')')) {
      depth = Math.max(0, depth + (token.text === '(' ? 1 : -1));
      i += 1;
      continue;
    }

    if (
      token.type === 'day' ||
      token.type === 'clock' ||
      token.type === 'named' ||
      (token.type === 'word' && NOW_WORD.test(token.text))
    ) {
      hasOtherValue = true;
    }

    const isDayStart = isNamedDayStart(tokens, i);

    if (
      isDayStart ||
      token.type === 'number' ||
      token.type === 'sign' ||
      (token.type === 'word' && CURRENCY.has(token.text))
    ) {
      const found = readFragment(tokens, i, page);

      if (found === null || found.end === i) {
        if (isDayStart) return null;
        i += 1;
        continue;
      }

      const endIdx = found.end;

      if (found.value.type !== 'day' && !(endIdx === i + 1 && token.id === true)) {
        const prev = tokens[i - 1];
        const next = tokens[endIdx];
        let afterWords = endIdx;

        if (next?.type === 'word' && (next.role === 'counted' || next.role === 'unknown')) {
          while (
            tokens[afterWords]?.type === 'word' &&
            tokens[afterWords]?.role !== 'op' &&
            tokens[afterWords]?.text !== 'in'
          ) {
            afterWords += 1;
          }
        }

        items.push({
          v: found.value,
          paren: depth > 0,
          num: prev?.type === 'word' && NUMBERING_WORD.test(prev.text),
          before: next?.type === 'number',
          count:
            isPlain(found.value) &&
            Number.isInteger(found.value.n) &&
            found.value.n > 0 &&
            afterWords > endIdx &&
            (tokens[afterWords]?.type !== 'number' ||
              (i === 0 && !tokens.slice(i, endIdx).some(isThousands)) ||
              COUNT_WORD.test(next?.text ?? '') ||
              (prev?.type === 'word' && prev.text === 'for')),
        });
      }

      i = endIdx;
      continue;
    }

    i += 1;
  }

  if (
    items.length > 1 &&
    (items.some((item) => item.v.type === 'percent') || tokens.every((t) => t.type !== 'word'))
  ) {
    return null;
  }

  // Two currencies are one asked for in the other, which takes the rate of each: `how many taka is $50`.
  const currencies = new Set(tokens.flatMap(({ text }) => currencyNamed(text) ?? []));

  if (
    currencies.size > 1 &&
    [...currencies].some((code) => exchangeRate(page, code) === undefined)
  ) {
    return null;
  }

  // A line that asks for something the reader could not do is not a note, and has no answer.
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token === undefined || token.role === 'label') continue;
    if (token.type === 'mark') {
      if (!'()%,?'.includes(token.text)) return null;
      continue;
    }

    if (token.type !== 'word') continue;
    const t = token.text;
    const nextIsFig = isFigureStart(tokens, i + 1) && !isNamedDayStart(tokens, i + 1);
    const blocked =
      (t === 'at' ? nextIsFig : OPERATOR_WORD.test(t)) ||
      (CONVERT_WORD.test(t) &&
        (isTargetAt(tokens, i + 1) || (t === 'to' && i > 0 && nextIsFig))) ||
      (LABEL_TIE_WORD.test(t) && (nextIsFig || t === 'of' || t === 'than')) ||
      ((t === 'on' || UNTIL_WORD.test(t)) && nextIsFig) ||
      ((items.length !== 1 || hasOtherValue) && (t === 'off' || isActionWord(t)));

    if (blocked) return null;
  }

  // Money first, then a plain number that counts nothing, then a quantity.
  const only = (list: readonly NoteItem[]): Value | null =>
    list.length === 1 ? (list[0]?.v ?? null) : null;

  if (items.length <= 1) return items[0]?.v ?? null;

  const monies = items.filter((item) => isMoney(item.v));

  if (monies.length > 0) return only(monies);

  const plains = items.filter((item): item is NoteItem & { readonly v: Amount } => isPlain(item.v));

  if (plains.length > 0) {
    const outer = plains.filter((item) => !item.paren);
    const pool = outer.length > 0 ? outer : plains;
    const last = pool[pool.length - 1];

    return only(
      pool.filter(
        (item, idx) =>
          !item.count &&
          !(pool.length > 1 && item.before) &&
          (idx === pool.length - 1 ||
            (!item.num &&
              !(last !== undefined && item.v.n > 0 && last.v.n > 0 && item.v.n < last.v.n / 100))),
      ),
    );
  }

  return only(items.filter((item) => isAmount(item.v) && item.v.terms.length > 0));
}

/** Two whole numbers joined by a hyphen, the smaller first: `20-25`. */
const isRange = (tokens: readonly Token[]): boolean =>
  tokens.some((mark, at) => {
    const from = tokens[at - 1];
    const to = tokens[at + 1];

    return (
      mark.type === 'mark' &&
      mark.text === '-' &&
      from?.int === true &&
      to?.int === true &&
      from.end === mark.start &&
      mark.end === to.start &&
      (from.n ?? 0) < (to.n ?? 0)
    );
  });

/** `Room 203, floor 2` gives a location. A ticket after a seat number can still be its price. */
function onlyAddress(tokens: readonly Token[]): boolean {
  if (tokens.length < 4) return false;
  let at = 0;

  while (at < tokens.length) {
    if (!/^(?:room|floor|flat|house|road|plot|sector|block)$/u.test(tokens[at]?.text ?? '')) {
      return false;
    }
    if (!tokens[at + 1]?.int) return false;
    at += tokens[at + 2]?.text === ',' ? 3 : 2;
  }

  return true;
}

/** Only after the usual readings fail, try a count, unit or place as the label of a sum. */
function readLabelledSum(tokens: readonly Token[], expr: readonly Token[], page: Page): Value | null {
  const [first, unit] = expr;
  let at = 0;

  if (first?.type === 'number') {
    // A price after `Buy 5 eggs` or `12-month plan`. An `each` price was already tried above.
    if (
      first === tokens[1] &&
      /^(?:buy|bought|get|got)$/u.test(tokens[0]?.text ?? '') &&
      first.int && (first.n ?? 0) < 100 &&
      tokens[2]?.role === 'counted'
    ) {
      at = 1;
    } else if (
      unit?.type === 'word' &&
      isUnitOrMoney(unit.raw, unit.text) &&
      !CURRENCY.has(unit.text) &&
      tokens[tokens.indexOf(unit) + 1]?.role === 'counted'
    ) {
      at = 2;
    }
  }

  while (expr[at]?.type === 'word' && !isFigureStart(expr, at)) {
    const word = expr[at];

    if (word === undefined || isNamedDayStart(expr, at)) return null;
    const zone = zoneSpan(expr, at);

    if (zone !== null) {
      at += zone.count;
      continue;
    }

    if (isStructural(word.text) || CURRENCY.has(word.text)) return null;
    at += 1;
  }

  const last = expr[at - 1];

  // `Dhaka - 500` is an item and its price, as `Rent - 500` is.
  if (last?.type === 'word' && expr[at]?.text === '-' && spaced(expr[at] ?? last, expr[at + 1])) at += 1;

  const figure = expr[at];

  if (at === 0 || !isFigureStart(expr, at) || isNamedDayStart(expr, at) || isRange(expr)) return null;

  // The 1 of `Year 1 + 10%` says which year.
  if (NUMBERING_WORD.test(last?.text ?? '') && figure?.int && (figure.n ?? 0) < 100) return null;
  const result = readLine(expr.slice(at), page);

  // A second measure is no clearer a price than the first.
  if (result === null || (first?.type === 'number' && !isPlain(result) && !isMoney(result))) return null;
  for (let i = 0; i < at; i += 1) markQuiet(expr[i], 'label');

  return result;
}

/**
 * Classify every word once, try reading the line as one sum whole, or resolve it as a strict note.
 * Beside words, or after a `label:`, a range (`20-25 people`) is not a sum. `counts` says that a long number by itself
 * is a figure here, and no account's.
 */
export function evaluateTokens(
  tokens: readonly Token[],
  page: Page,
  labelled = false,
  counts = false,
): Value | null {
  if (
    tokens.length === 0 ||
    !tokens.some(
      (t) =>
        (t.type !== 'word' && t.type !== 'mark' && t.type !== 'ordinal') ||
        (t.type === 'word' && (t.text === 'e' || isValueWord(t.raw, t.text))),
    )
  ) {
    return null;
  }

  if (isBeyond(tokens) || onlyAddress(tokens)) return null;

  classifyTokens(tokens);

  if (
    isRange(tokens) &&
    (labelled || tokens.some((t) => /^(?:label|counted|unknown)$/u.test(t.role ?? '')))
  ) {
    return null;
  }

  const expr = tokens.filter((token) => token.role !== 'label' && token.role !== 'counted');

  if (expr.some((token) => token.type === 'named' && token.value === undefined)) return null;
  const direct = readLine(expr, page, counts);

  if (direct !== null) return direct;

  const trimmed = trimHalfTyped(expr);

  if (trimmed.length !== expr.length && trimmed.length > 0) {
    const half = readLine(trimmed, page);

    if (half !== null) return half;
  }

  if (asksForMore(tokens)) return null;
  const note = resolveNote(tokens, page);

  return note ?? readLabelledSum(tokens, expr, page);
}
