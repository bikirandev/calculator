/**
 * Shared keyword predicates and small word tables used by the expression reader and classifier.
 */

import { monthOf, weekdayOf } from './calendar';
import type { Token } from './tokens';
import { banglaCaseOf, CURRENCY, lookupUnit, RATES, SCALES } from './units';
import { clean, none, PCT_OFF } from './values';

export { PCT_OFF };

export function factorial(x: number): number {
  if (!Number.isInteger(x) || x < 0 || x > 170) return none();
  let product = 1;

  for (let i = 2; i <= x; i += 1) product *= i;

  return product;
}

/** Half a turn is only nearly pi to a computer, so its sine is a leftover, and nothing. */
const turned =
  (fn: (x: number) => number) =>
  (x: number): number => {
    const value = fn(x);

    return Math.abs(value) < Math.abs(x) * 1e-15 ? 0 : value;
  };
const cosine = turned(Math.cos);

export const FUNCTIONS: ReadonlyMap<string, (x: number) => number> = new Map<
  string,
  (x: number) => number
>([
  ...'sqrt cbrt abs exp sinh cosh tanh asin acos atan asinh acosh atanh log2 log10'
    .split(' ')
    .map((name): [string, (x: number) => number] => [name, Math[name as 'sin']]),
  ...'sin cos tan'
    .split(' ')
    .map((name): [string, (x: number) => number] => [`arc${name}`, Math[`a${name}` as 'asin']]),
  ['ceil', (x) => Math.ceil(clean(x))],
  ['floor', (x) => Math.floor(clean(x))],
  ['trunc', (x) => Math.trunc(clean(x))],
  ['round', (x) => Math.sign(x) * Math.round(Math.abs(clean(x)))],
  ['sin', turned(Math.sin)],
  ['cos', cosine],
  ['tan', (x) => (cosine(x) === 0 ? none() : turned(Math.tan)(x))],
  ['ln', Math.log],
  ['log', Math.log10],
  ['fact', factorial],
  ['factorial', factorial],
  ['root', Math.sqrt],
]);

export const KEEPS_UNIT = /^(?:abs|round|ceil|floor|trunc)$/u;

/** Functions that are also a word of a note (`Exp 500`), so they are one only right before a bracket. */
const BRACKETED_FN = /^(?:exp|trunc)$/u;

export const isFunction = (token: Token, next: Token | undefined): boolean =>
  FUNCTIONS.has(token.text) &&
  (!BRACKETED_FN.test(token.text) || (next?.text === '(' && next.start === token.end));

/** Functions that no note has as a word of its own, unlike `log`, `round` and `floor`: `tan 90 deg` has no answer. */
export const MATH_FN =
  /^(?:(?:a|arc)?(?:sin|cos|tan)h?|sqrt|cbrt|ln|log2|log10|factorial)$/u;

/** Functions of other calculators, which this one doesn't work out: `gcd(12, 18)`, `sec(1)`. */
export const OTHER_FN =
  /^(?:a?(?:sec|csc|cosec|cot|cotan)h?|sqr|sgn|sign|int|frac|fix|gcd|hcf|lcm|pow|power|hypot|ratio|mode|var|variance|std|stdev|stddev|n[cp]r|comb|perm|gamma|rand|random)$/u;

export const WORD_NUMBERS: ReadonlyMap<string, number> = new Map(
  'a an one two three four five six seven eight nine ten'
    .split(' ')
    .map((word, index) => [word, Math.max(1, index - 1)]),
);

export const FRACTION_WORDS = new Map<string, number>([['halves', 0.5]]);

for (const pair of 'half:2 quarter:4 third:3 fourth:4 fifth:5 sixth:6 eighth:8 tenth:10'.split(
  ' ',
)) {
  const [word, den] = pair.split(':') as [string, string];
  const value = 1 / Number(den);

  FRACTION_WORDS.set(word, value);
  FRACTION_WORDS.set(`${word}s`, value);
}

export const MULTIPLIERS: ReadonlyMap<string, number> = new Map(
  'double:2 twice:2 triple:3 thrice:3 quadruple:4 দ্বিগুণ:2 তিনগুণ:3'.split(' ').map((pair) => {
    const [word, value] = pair.split(':') as [string, string];

    return [word, Number(value)];
  }),
);

export const CONVERT_WORD = /^(?:in|into|to|as|কত)$/u;
export const PCT_WORD = /^(?:%|percent(?:age)?)$/u;
export const PCT_ON = /^(?:increase|markup|raise)$/u;
export const ADD_WORD = /^(?:\+|plus|and|with)$/u;
export const SUB_WORD = /^(?:-|minus|subtract|without|less)$/u;
export const TOTAL_WORD = /^(?:sum|total|subtotal|মোট)$/u;
export const MEAN_WORD = /^(?:average|avg|গড়)$/u;
export const AGGREGATE = (t: string): boolean =>
  TOTAL_WORD.test(t) || MEAN_WORD.test(t) || /^(?:median|max|min|product)$/u.test(t);

/** Words that name a sequence or identifier number (`Room 101`, `Order 55`, `Flat 12`). */
export const NUMBERING_WORD =
  /^(?:room|flat|floor|day|week|month|year|page|order|invoice|item|line|seat|no|step|part|box|unit|house|road|plot|sector|block|size|model|ticket|table|batch)$/u;

/** Words that tie a preceding label word to a figure so it cannot be stripped as a plain label. */
export const LABEL_TIE_WORD = /^(?:of|from|than|by)$/u;

/** Words that say the number before them is how many, whatever comes next (`Eggs 12 pcs 150`). */
export const COUNT_WORD = /^(?:pcs?|pieces?|nos|people|persons?|টি|টা|জন|পিস)$/u;

/** Words that tie the figure after them to a day or a time (`member since 2019`, `open until 9`). */
export const UNTIL_WORD = /^(?:until|till|since|between)$/u;

/** Words that alter the meaning of nearby figures and prevent note fallback when a sum fails. */
const SPAN_OP = /^(?:until|till|since|between|ago|each)$/u;
const ACTION_WORD =
  /^(?:(?:in|ex)cl(?:ud(?:ing|ed))?|(?:in|ex)c|after|before|than|more|fewer|vs|versus|compar(?:e|ed)|diff(?:erence)?|remainder|(?:in|de)creas(?:e|ed|ing)|reduc(?:e|ed|ing|tion)|rais(?:e|ed|ing)|split|working|business|(?:work|week)days?|compound(?:ed)?|apr|emi|loan|mortgage|squared|cubed|factorial|power|out)$/u;

export const isActionWord = (text: string): boolean =>
  ACTION_WORD.test(text) || SPAN_OP.test(text) || FRACTION_WORDS.has(text) || MULTIPLIERS.has(text);

/** Words that act as explicit math operators and prevent note fallback even with one figure. */
export const OPERATOR_WORD =
  /^(?:plus|minus|times|over|mod|xor|divided?|multipl(?:y|ied)|x|at|per|এর|কত)$/u;

export const isOperator = (token: Token | undefined): boolean =>
  (token?.type === 'mark' && /^(?:[-+*/^&|]|<<|>>)$/u.test(token.text)) ||
  (token?.type === 'word' &&
    (OPERATOR_WORD.test(token.text) ||
      ADD_WORD.test(token.text) ||
      SUB_WORD.test(token.text) ||
      token.text === 'mul'));

export const isTrailingOpWord = (text: string): boolean =>
  CONVERT_WORD.test(text) ||
  ADD_WORD.test(text) ||
  SUB_WORD.test(text) ||
  OPERATOR_WORD.test(text) ||
  /^(?:of|off|on|is|by)$/u.test(text);

export const NOW_WORD = /^(?:today|tomorrow|yesterday|now)$/u;
const RESERVED_EXTRA = /^(?:mul|for|from|ADD|NEGATIVE)$/u;

/** Core operators that neither `=` nor `:` may redefine. */
export const isReservedOperator = (text: string): boolean =>
  text !== 'x' &&
  (isTrailingOpWord(text) ||
    NOW_WORD.test(text) ||
    SPAN_OP.test(text) ||
    RESERVED_EXTRA.test(text));

const STARTER_WORD = /^(?:what|how|time|next|last|prev(?:ious)?|pi|fromunix|difference)$/u;

export const isValueStarter = (text: string): boolean =>
  NOW_WORD.test(text) || STARTER_WORD.test(text) || AGGREGATE(text);

export const isStructural = (text: string): boolean =>
  isActionWord(text) ||
  isTrailingOpWord(text) ||
  RESERVED_EXTRA.test(text) ||
  isValueStarter(text) ||
  PCT_WORD.test(text) ||
  PCT_OFF.test(text) ||
  /^(?:a|an|later)$/u.test(text);

export const isUnitOrMoney = (raw: string, text: string): boolean =>
  lookupUnit(raw, text, 16, 96) !== undefined ||
  RATES.has(text) ||
  CURRENCY.has(text) ||
  banglaCaseOf(text) !== null;

/** Whether a word token has a known calculator meaning rather than being a plain note noun. */
export const isKnownWord = (token: Token): boolean =>
  isStructural(token.text) ||
  isUnitOrMoney(token.raw, token.text) ||
  SCALES.has(token.text) ||
  (FUNCTIONS.has(token.text) && !BRACKETED_FN.test(token.text)) ||
  monthOf(token.text) >= 0 ||
  weekdayOf(token.text) >= 0;
