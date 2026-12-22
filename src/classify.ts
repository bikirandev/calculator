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
import { isFigureStart, isNamedDayStart, isTargetToken, zoneSpan } from './units-read';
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
const BINARY_OP = /^(?:[-+*/x]|plus|minus|times|at|for)$/u;

const isValueWord = (raw: string, text: string): boolean =>
  isValueStarter(text) || isUnitOrMoney(raw, text) || monthOf(text) >= 0 || weekdayOf(text) >= 0;

const spaced = (a: Token, b: Token | undefined): boolean => b !== undefined && b.start > a.end;

const markQuiet = (token: Token | undefined, role: TokenRole): void => {
  if (token !== undefined) {
    token.role = role;
    token.part = 'quiet';
  }
};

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
        ((t === 'square' || t === 'cube') && /^(?:root|of)$/u.test(next?.text ?? '')) ||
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
  const lastFigure = tokens.findLastIndex(
    (t) => t.type === 'number' || t.type === 'sign' || t.type === 'named',
  );
  let i = 0;
  let abort = false;

  while (i < tokens.length) {
    const token = tokens[i];

    if (token === undefined) break;
    const next = tokens[i + 1];
    const after = tokens[i + 2];

    if (
      token.type === 'word' &&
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

/**
 * A line that asks for something this doesn't work out: `45 halved`, or `gcd(12, 18)`, a function that isn't one here
 * right before a bracket with only figures in it. Its words would go as a note's, and leave a figure that isn't the
 * answer.
 */
const isBeyond = (tokens: readonly Token[]): boolean =>
  tokens.some((token, at) => {
    if (token.type !== 'word') return false;
    if (/^(?:halved|doubled|tripled)$/u.test(token.text)) {
      const before = tokens[at - 1];

      return (
        before?.type === 'number' ||
        (before?.type === 'word' && isUnitOrMoney(before.raw, before.text))
      );
    }

    if (!OTHER_FN.test(token.text)) return false;
    if (tokens[at + 1]?.text !== '(' || tokens[at + 1]?.start !== token.end) return false;

    let end = at + 2;

    while (tokens[end]?.type === 'number' || /^[-+,]$/u.test(tokens[end]?.text ?? '')) end += 1;

    const after = tokens[end + 1];

    return tokens[end]?.text === ')' && (after === undefined || after.type === 'mark');
  });

/** Words that ask for a sum which the reader could not do, so that no figure beside them is the answer. */
const asksForMore = (tokens: readonly Token[]): boolean =>
  tokens.some(({ text, type }, at) => {
    if (type !== 'word') return false;

    const before = tokens[at - 1];
    const after = tokens[at + 1];

    return (
      (AGGREGATE(text) && after?.type === 'number' && tokens[at + 2]?.type === 'number') ||
      (text === 'what' && /^(?:of|off|on)$/u.test(before?.text ?? '')) ||
      (MATH_FN.test(text) && isFigureStart(tokens, at + 1)) ||
      (text === 'log' && after?.text === '(') ||
      (text === 'and' &&
        before?.type === 'number' &&
        /^(?:a|an|one)$/u.test(after?.text ?? '') &&
        FRACTION_WORDS.has(tokens[at + 2]?.text ?? ''))
    );
  });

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
              i === 0 ||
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
    [...currencies].some((code) => page.setting.rates[code] === undefined)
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
        (isTargetToken(tokens[i + 1]) || (t === 'to' && i > 0 && nextIsFig))) ||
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

  if (isBeyond(tokens)) return null;

  classifyTokens(tokens);

  if (
    isRange(tokens) &&
    (labelled || tokens.some((t) => /^(?:label|counted|unknown)$/u.test(t.role ?? '')))
  ) {
    return null;
  }

  const expr = tokens.filter((token) => token.role !== 'label' && token.role !== 'counted');
  const direct = readLine(expr, page, counts);

  if (direct !== null) return direct;

  const trimmed = trimHalfTyped(expr);

  if (trimmed.length !== expr.length && trimmed.length > 0) {
    const half = readLine(trimmed, page);

    if (half !== null) return half;
  }

  return asksForMore(tokens) ? null : resolveNote(tokens, page);
}
