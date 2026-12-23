/**
 * Fast sticky-regex tokenizer for a calculator line.
 *
 * Every token keeps its exact `[start, end)` UTF-16 indices in the typed line so syntax spans
 * always reconstruct the original input character for character.
 */

import { calendarDay } from './calendar';
import type { Page, Part } from './context';
import { inSmallLetters } from './names';
import { banglaCaseOf, COUNTRY_MONEY, CURRENCY, lookupUnit, RATES, SCALES } from './units';
import { moment, type Value } from './values';
import {
  FRACTION_WORDS,
  FUNCTIONS,
  isOperator,
  isUnitOrMoney,
  isValueStarter,
  MULTIPLIERS,
} from './words';

export type TokenRole = 'value' | 'op' | 'label' | 'counted' | 'unknown';

export interface Token {
  readonly type:
    | 'number'
    | 'ordinal'
    | 'day'
    | 'clock'
    | 'word'
    | 'sign'
    | 'mark'
    | 'named'
    | 'aside'
    | 'invalid';
  readonly text: string;
  readonly raw: string;
  readonly start: number;
  readonly end: number;
  readonly n?: number | undefined;
  readonly lakh?: boolean | undefined;
  readonly value?: Value | undefined;
  readonly int?: boolean | undefined;
  readonly id?: boolean | undefined;
  readonly frac?: boolean | undefined;

  /** It says how many of a word there are, so it is no rest of the number before it: `1 lakh 5 people`. */
  counts?: boolean | undefined;

  /** A word of the note stands before it, so it goes with no figure further back: `rice 5 kg sugar 500 g`. */
  apart?: boolean | undefined;
  part: Part;
  role?: TokenRole | undefined;
}

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';

/** Replace Bangla digits and typographic math signs 1-for-1 so offsets match `source` verbatim. */
export const plain = (source: string): string =>
  source.replace(/[০-৯×✕÷−–—]|[^\S\n]/gu, (ch) => {
    const digit = BANGLA_DIGITS.indexOf(ch);

    return digit >= 0
      ? String(digit)
      : ch === '×' || ch === '✕'
        ? '*'
        : ch === '÷'
          ? '/'
          : ch === '−' || ch === '–' || ch === '—'
            ? '-'
            : ' ';
  });

const VULGAR_CHARS = '½¼¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞';

function vulgarAt(ch: string): number | undefined {
  const i = ch === '' ? -1 : VULGAR_CHARS.indexOf(ch);

  return i < 0 ? undefined : Number('113121234151357'[i]) / Number('244335555668888'[i]);
}

const BANGLA_WORDS = new Map<string, string>(
  'যোগ:plus বিয়োগ:minus গুণ:times গুন:times ভাগ:over আজ:today আগামীকাল:tomorrow গতকাল:yesterday এখন:now আগে:ago পর:later পরে:later থেকে:from করে:each শতাংশ:percent অর্ধেক:half ছাড়:discount ছাড়ে:discount π:pi'
    .split(' ')
    .map((item) => {
      const [word, meaning] = item.split(':') as [string, string];

      return [word.normalize('NFC'), meaning];
    }),
);

const ISO =
  /(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?(?![\dT])/iuy;
const DAY_DMY = /(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?![\d./])/uy;
const DIGIT_ASIDE =
  /0\d{2,}(?:[- ]\d{3,})+(?!\d)|0\d{5,}(?!\d)|\d{3}[- ]\d{3}[- ]\d{4}(?!\d)|\d+(?:\.\d+){2,}(?![\d.])|\d+:\d+(?::\d+)*/uy;
/** `24/7 support`, `Support 24/7`: beside a word it says always, and alone it is a sum. */
const ALWAYS_THEN_WORD = /24\/7(?=\s+\p{L})/uy;
const ALWAYS = /24\/7(?![\d/.])/uy;
const EURO_NUMBER = /\d{1,3}(?:\.\d{3})+,\d+(?!\d)/uy;
/**
 * Phone numbers, links, addresses, versions and codes. Each of these patterns reads a letter in one way alone, and goes
 * on from a place for no longer than such a thing can be: it is tried at every word of a line, however long that is.
 */
const TEXT_ASIDE =
  /\+\d{1,4}(?:[- ]\d{2,}){2,}(?![\d-])|\+\d{10,}(?!\d)|(?:https?:\/\/|www\.)\S+|[\w.+-]{1,64}@[\w.-]{1,255}\.[a-z]{2,63}(?![\p{L}\d])|v\d+(?:\.\d+)+(?![\p{L}\d.])|#\d[\w-]*(?![\p{L}\d-])|[\p{L}][\p{L}\d]*(?:-\p{L}*\d[\p{L}\d]*)+(?![\p{L}\d-])/iuy;
const CLOCK = /(?:(\d{1,2})(?:[:.](\d{2}))?\s?([ap]\.?m\.?)(?![\p{L}\d])|(\d{1,2}):(\d{2})(?![\d:]))/iuy;
const GROUPED = /[1-9]\d{0,2}(?: \d{3})+(?!\d)(?:\.\d+)?/uy;
/** The same where every later group is `000`, and no other follows. */
const ROUND_GROUPS = /[1-9]\d{0,2}(?: 000)+(?!\d| \d{3}(?!\d))(?:\.\d+)?/uy;
const NUMBER =
  /(?:0x[0-9a-f](?:_?[0-9a-f])*|0b[01](?:_?[01])*|0o[0-7](?:_?[0-7])*|(?:(?:\d{1,2}(?:,\d{2}){1,150},\d{3}(?!\d)|\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:_\d+)*)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+(?![\p{L}\d]))?)/iuy;
const SQUARED_UNIT = /(?:[ckm]?m|ft|yd)[23](?![\p{L}\d])/uy;
const TIGHT_ALPHA = /[\p{L}\p{M}]+/uy;
const ALNUM_WORD = /[\p{L}\p{M}\d_]+(?:-[\p{L}\p{M}\d_]+)*/uy;
const MONEY_SIGN = /(?:US|AU?|CA?|SG?|HK|NZ|R|NT|MX|TT|J|RD|AR|CL|BZ|FJ)?\$|(?:CN)?¥|E?£|[৳€₹]|(?:Tk|Rs)\./iuy;
const MONEY_NAME = /(?:hong +kong|new +zealand|sri +lankan|[\p{L}\p{M}]+) +[\p{L}\p{M}]+(?![\p{L}\p{M}\d_])/iuy;
const HEAT_TARGET = / *(?:in|to|into|as) +(?:°?[cf]|k|celsius|fahrenheit|kelvin)\b(?!\$)/iuy;
const BEFORE_MINUS = /(?:total|subtotal|sum|average|avg|prev(?:ious)?|pi|মোট|গড়)(?=-\d)/iuy;
const DOT_PRODUCT = /· *\.?\d/uy;
const WORD = /[\p{L}_°](?:[\p{L}\p{M}\d_°’]|'(?=\p{L}))*(?:-[\p{L}\d][\p{L}\p{M}\d_]*)*/uy;
const MARK = /\*\*|<<|>>|[-+*/^()&|%!,@?²³√]/uy;

const LETTER_OR_UNDERSCORE = /[\p{L}\p{M}_]/u;
const WORD_CHAR = /[\p{L}\p{M}\d_]/u;
const BANGLA_CLASSIFIER = /^(?:টি|টা|খানা|খানি|জন)$/u;
const SUFFIX_MULT: Record<string, number> = { k: 1e3, mn: 1e6, bn: 1e9, cr: 1e7 };

const DESCRIPTION =
  /^(?:(?:page|sheet|piece|pack|pc|seater|seat|bed|bedroom|room|star|pin|ply|way|door|floor|storey|story|person|man|watt|volt|amp|speed|core|count|port|channel|step|wheel|layer|colour|color)s?|পিস|পাতা|পাতার|পৃষ্ঠা|পৃষ্ঠার|পিন|জন|জনের|রুম|বেড|ওয়াট|ভোল্ট)$/u;

function sticky(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;

  return pattern.exec(text);
}

function tryDay(year: number, month: number, day: number): Value | null {
  try {
    return calendarDay(year, month, day);
  } catch {
    return null;
  }
}

/** The longest name of the page that stands at a place of a line in small letters, and goes no further there. */
function matchNamed(small: string, at: number, page: Page): string | undefined {
  return page.spelled.longest(
    small,
    at,
    (name, end) =>
      !WORD_CHAR.test(name.charAt(name.length - 1)) || !WORD_CHAR.test(small.charAt(end)),
  );
}

function isTightUnitOrCurrency(raw: string, low: string, page: Page): boolean {
  if (CURRENCY.has(low) || RATES.has(low)) return true;
  // Single uppercase letters joined to digits are codes (`3B`, `4G`, `5G`) except `L`, `C`, `F`, `K`.
  if (raw.length === 1 && raw >= 'A' && raw <= 'Z' && !'LCFK'.includes(raw)) return false;
  if (raw === 'b') return false;

  return lookupUnit(raw, low, page.em, page.ppi) !== undefined;
}

/** A tight hyphen can join a description, separate a unit, or take an amount away. */
function readHyphens(list: readonly Token[]): Token[] {
  const joined: Token[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const left = list[i];
    const dash = list[i + 1];
    const word = list[i + 2];
    const next = list[i + 3];

    if (left === undefined) continue;
    joined.push(left);

    if (
      dash?.text !== '-' ||
      (left.type !== 'number' && left.type !== 'named') ||
      left.end !== dash.start ||
      word?.start !== dash.end ||
      (word.type !== 'word' && !(word.type === 'aside' && /^\p{L}/u.test(word.raw))) ||
      next?.text === '(' ||
      (FUNCTIONS.has(word.text) && (next?.type !== 'word' || next.text === 'of')) ||
      FRACTION_WORDS.has(word.text) ||
      MULTIPLIERS.has(word.text) ||
      (isValueStarter(word.text) && word.text !== 'min') ||
      /^(?:e|square|cube)$/u.test(word.text)
    ) {
      continue;
    }

    if (left.type === 'number' && word.type === 'word') {
      if (isUnitOrMoney(word.raw, word.text) || SCALES.has(word.text)) {
        i += 1;
        continue;
      }

      // The runs of words after successive figures do not overlap.
      let at = i + 3;

      while (list[at]?.type === 'word') at += 1;
      if (list[at]?.type === 'sign') at += 1;
      const price = list[at];
      const n = price?.value?.type === 'amount' ? price.value.n : price?.n;

      if (n !== undefined && n < (left.n ?? 0)) {
        if ((left.n ?? 0) >= 1000 || isOperator(list[i - 1])) {
          // Even a word like `loan` names the deduction here.
          joined.push(dash, { ...word, type: 'aside', part: 'quiet' });
          i += 2;
          continue;
        }
        if (!DESCRIPTION.test(word.text)) {
          joined.push({ ...dash, type: 'invalid' });
          i += 1;
          continue;
        }
      }
    }

    const raw = `${left.raw}-${word.raw}`;

    joined[joined.length - 1] = {
      type: 'word',
      raw,
      text: raw.toLowerCase(),
      start: left.start,
      end: word.end,
      part: 'quiet',
    };
    i += 2;
  }

  return joined;
}

/**
 * `mean`, `negative` and `add` ask for something only right before what they ask it of. Anywhere else they are words of
 * a note: `Mean Girls DVD 500`, `Negative film 200`, `Add-ons`. What they ask for has a name in capitals, which nobody
 * can type, as every other word is kept in small letters.
 */
function readAsked(list: readonly Token[]): Token[] {
  return list.map((token, i): Token => {
    if (token.type !== 'word') return token;
    const next = list[i + 1];
    const begins = i === 0 || list[i - 1]?.type === 'mark' || isOperator(list[i - 1]);
    const isFigure =
      next?.type === 'number' ||
      next?.type === 'sign' ||
      next?.type === 'named' ||
      next?.text === '(' ||
      next?.text === '-';

    if (token.text === 'mean' && (next?.text === 'of' || next?.text === '(')) {
      return { ...token, text: 'average' };
    }

    return begins && isFigure && (token.text === 'negative' || token.text === 'add')
      ? { ...token, text: token.text.toUpperCase() }
      : token;
  });
}

export function tokenize(text: string, from: number, end: number, page: Page): Token[] {
  const list: Token[] = [];
  const body = end === text.length ? text : text.slice(0, end);
  const small = page.spelled.isEmpty ? '' : inSmallLetters(body);
  let at = from;

  const ch = (i: number): string => body.charAt(i);
  const match = (pattern: RegExp): RegExpExecArray | null => sticky(pattern, body, at);
  const push = (type: Token['type'], raw: string, part: Part, more: Partial<Token> = {}): void => {
    list.push({
      type,
      text: raw.toLowerCase(),
      raw,
      start: at,
      end: at + raw.length,
      part,
      ...more,
    });
    at += raw.length;
  };
  const pushAside = (raw: string): void => push('aside', raw, 'quiet');
  const pushDay = (raw: string, value: Value | null): void =>
    push(value !== null ? 'day' : 'invalid', raw, value !== null ? 'number' : 'quiet', {
      value: value ?? undefined,
    });
  const pushWord = (raw: string): void => {
    const key = raw.toLowerCase().normalize('NFC');

    push('word', raw, 'quiet', { text: BANGLA_WORDS.get(key) ?? key });
  };

  while (at < end) {
    const code = body.charCodeAt(at);

    if (code === 32 || code === 9 || code === 13) {
      at += 1;
      continue;
    }

    const char = ch(at);
    const nextChar = ch(at + 1);

    if (char === '/' && nextChar === '/') {
      pushAside(body.slice(at));
      break;
    }

    if (char === '/' && (nextChar === '-' || nextChar === '=') && !/[\p{L}\d]/u.test(ch(at + 2))) {
      pushAside(body.slice(at, at + 2));
      continue;
    }

    const prev = list[list.length - 1];
    const tightAfterNum = prev?.type === 'number' && prev.end === at;
    const tightTimes = (char === 'x' || char === 'X') && /\d/u.test(nextChar);

    if (char === '·' && prev?.type === 'number' && match(DOT_PRODUCT) !== null) {
      push('mark', char, 'plain', { text: '*' });
      continue;
    }

    // `10'x12'` is a size, as `10x12` is.
    if (tightAfterNum || (tightTimes && prev?.end === at && /^['′’"″”]$/u.test(prev.raw))) {
      const tight = "'′’".includes(char)
        ? 'ft'
        : '"″”'.includes(char)
          ? 'inch'
          : tightTimes
            ? 'x'
            : '';

      if (tight !== '') {
        push('word', char, 'word', { text: tight });
        continue;
      }

      if (body.startsWith('-এর', at) && !WORD_CHAR.test(ch(at + 3))) {
        push('word', body.slice(at, at + 3), 'word', { text: 'এর' });
        continue;
      }
    }

    if (char === '"') {
      const close = body.indexOf('"', at + 1);

      pushAside(body.slice(at, close < 0 ? end : close + 1));
      continue;
    }

    const sign = match(MONEY_SIGN);

    if (sign !== null) {
      const key = sign[0].toLowerCase().replace('.', '');

      push(CURRENCY.has(key) ? 'sign' : 'invalid', sign[0], 'number', { text: key });
      continue;
    }

    const money = match(MONEY_NAME);

    if (money !== null) {
      const key = money[0].toLowerCase().normalize('NFC').replace(/ +/gu, ' ');
      const currency = COUNTRY_MONEY.get(key.replace(/s$/u, '').replace(/ rial$/u, ' riyal'));
      const suffix = currency === undefined ? banglaCaseOf(key) : null;
      const code = currency ?? (suffix !== null && 'code' in suffix ? suffix.code : undefined);

      if (code !== undefined) {
        push(code === '' ? 'invalid' : 'word', money[0], 'word', { text: currency ?? key });
        continue;
      }
    }

    if (
      !page.spelled.isEmpty &&
      !(
        prev !== undefined &&
        prev.end < at &&
        (prev.type === 'number' || (prev.type === 'mark' && prev.text === '%'))
      ) &&
      !LETTER_OR_UNDERSCORE.test(at > from ? ch(at - 1) : '')
    ) {
      const matched = matchNamed(small, at, page);

      if (matched !== undefined) {
        const canonical = matched.normalize('NFC');

        push('named', body.slice(at, at + matched.length), 'name', {
          text: canonical,
          value: page.names.get(canonical),
        });
        continue;
      }
    }

    const isDigit = code >= 48 && code <= 57;

    if (isDigit) {
      const iso = match(ISO);

      if (iso !== null) {
        const validDay = tryDay(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
        const hasTime = iso[4] !== undefined;
        const parsed = hasTime ? Date.parse(iso[0]) : 0;
        const ok =
          validDay !== null &&
          (!hasTime ||
            (Number(iso[4]) < 24 &&
              Number(iso[5]) < 60 &&
              Number(iso[6] ?? 0) < 60 &&
              Number.isFinite(parsed)));

        pushDay(
          iso[0],
          ok ? (hasTime ? moment(parsed, page.setting.zone, true, 24) : validDay) : null,
        );
        continue;
      }

      const dayMatch = match(DAY_DMY);
      const four = dayMatch?.[4]?.length === 4;

      if (dayMatch !== null && !/^(?:v|version|next|ip)$/u.test(prev?.text ?? '')) {
        const dayNum = Number(dayMatch[1]);
        const monthNum = Number(dayMatch[3]);
        const yearNum = (four ? 0 : 2000) + Number(dayMatch[4]);
        const isRead = four || dayMatch[2] === '/';

        if (isRead && dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12) {
          pushDay(dayMatch[0], tryDay(yearNum, monthNum - 1, dayNum));
          continue;
        }

        // `03/15/2026` and `15-03-26` are dates, though not ones that are read here, and no sums of three figures.
        if (four ? yearNum >= 1900 && yearNum < 2200 : /(?:^|\D)0\d/u.test(dayMatch[0])) {
          pushDay(dayMatch[0], null);
          continue;
        }
      }

      const euro = match(EURO_NUMBER);

      if (euro !== null) {
        pushDay(euro[0], null);
        continue;
      }

      const clock = match(CLOCK);

      if (clock !== null) {
        const twelve = clock[3] !== undefined;
        const hour = Number(clock[1] ?? clock[4]);
        const minute = Number(clock[2] ?? clock[5] ?? 0);

        if (minute < 60 && (twelve ? hour >= 1 && hour <= 12 : hour < 24)) {
          const pm = clock[3]?.toLowerCase().startsWith('p');

          push('clock', clock[0], 'number', {
            n: ((twelve ? (hour % 12) + (pm ? 12 : 0) : hour) * 60 + minute) * 60_000,
            text: twelve ? '12' : '24',
          });
        } else {
          pushAside(clock[0]);
        }

        continue;
      }

      const aside = match(prev?.type === 'word' ? ALWAYS : ALWAYS_THEN_WORD) ?? match(DIGIT_ASIDE);

      if (aside !== null) {
        pushAside(aside[0]);
        continue;
      }
    }

    if (isDigit || char === '.') {
      // Spaces group digits only at the start of a sum, or where every later group is `000`.
      const numMatch =
        (isDigit ? match(list.length === 0 ? GROUPED : ROUND_GROUPS) : null) ?? match(NUMBER);

      if (numMatch !== null) {
        const typed = numMatch[0];
        let extra = 0;
        let mult = 1;
        let lakh = /,\d{2},/u.test(typed);
        let value = Number(typed.replace(/[,_ ]/gu, ''));
        const integer = /^\d+$/u.test(typed);
        const nextIndex = at + typed.length;
        const vulgar = integer ? vulgarAt(ch(nextIndex)) : undefined;

        if (vulgar !== undefined) {
          value += vulgar;
          extra = 1;
        } else {
          const attached = sticky(TIGHT_ALPHA, body, nextIndex);

          if (attached !== null) {
            const rawLetters = attached[0];
            const lowLetters = rawLetters.toLowerCase().normalize('NFC');
            const endLetters = nextIndex + rawLetters.length;
            const afterLetters = ch(endLetters);
            const endsWord = !WORD_CHAR.test(afterLetters);

            if (
              integer &&
              value >= 1 &&
              value <= 31 &&
              endsWord &&
              /^(?:st|nd|rd|th)$/u.test(lowLetters)
            ) {
              push('ordinal', body.slice(at, endLetters), 'quiet', { n: value });
              continue;
            }

            const kelvin = rawLetters === 'K' && sticky(HEAT_TARGET, body, endLetters) !== null;
            const sm =
              endsWord && !kelvin ? (rawLetters === 'M' ? 1e6 : SUFFIX_MULT[lowLetters]) : undefined;

            if (sm !== undefined) {
              mult = sm;
              extra = rawLetters.length;
              if (lowLetters === 'cr') lakh = true;
            } else if (!(
              (lowLetters === 'x' && /\d/u.test(afterLetters)) ||
              (endsWord && BANGLA_CLASSIFIER.test(lowLetters)) ||
              sticky(MONEY_SIGN, body, nextIndex) !== null ||
              SCALES.has(lowLetters) ||
              isTightUnitOrCurrency(rawLetters, lowLetters, page) ||
              matchNamed(small, nextIndex, page) !== undefined
            )) {
              push('word', match(ALNUM_WORD)?.[0] ?? body.slice(at, endLetters), 'quiet');
              continue;
            }
          }
        }

        push('number', body.slice(at, at + typed.length + extra), 'number', {
          n: value * mult,
          lakh,
          int: integer && extra === 0,
          id: integer && extra === 0 && typed.length >= 10 && !typed.endsWith('0000'),
          frac: vulgar !== undefined,
        });
        continue;
      }
    }

    const vulgar = vulgarAt(char);

    if (vulgar !== undefined) {
      push('number', char, 'number', { n: vulgar, lakh: false, frac: true });
      continue;
    }

    const beforeMinus = match(BEFORE_MINUS);

    if (beforeMinus !== null) {
      pushWord(beforeMinus[0]);
      continue;
    }

    const id = match(TEXT_ASIDE);

    if (id !== null) {
      pushAside(id[0]);
      continue;
    }

    // Split leading currency prefix (`USD200`, `BDT500`, `tk100`) or tight unit before digits (`1h30m`, `5m2`).
    const alpha = match(TIGHT_ALPHA);

    if (alpha !== null && /\d/u.test(ch(at + alpha[0].length))) {
      const lowLetters = alpha[0].toLowerCase().normalize('NFC');

      if (
        CURRENCY.has(lowLetters) ||
        (tightAfterNum && isTightUnitOrCurrency(alpha[0], lowLetters, page)) ||
        ((prev?.type === 'number' || /^(?:in|into|to)$/u.test(prev?.text ?? '')) &&
          match(SQUARED_UNIT) !== null)
      ) {
        pushWord(alpha[0]);
        continue;
      }
    }

    const word = match(WORD);

    if (word !== null) {
      pushWord(word[0]);
      continue;
    }

    const mark = match(MARK);

    if (mark !== null) {
      const raw = mark[0];

      push('mark', raw, 'plain', { text: raw === '**' ? '^' : raw === '@' ? 'at' : raw });
      continue;
    }

    push('aside', char, 'plain');
  }

  return readAsked(body.includes('-') ? readHyphens(list) : list);
}
