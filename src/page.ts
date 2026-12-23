/**
 * Page-level orchestration for the notepad calculator.
 *
 * Processes each line in order: headings and comments, assignments and labels, list bullets and
 * running continuations, conversion questions (`= ? taka`), block totals, and full syntax spans.
 */

import { monthOf, wall, weekdayOf } from './calendar';
import { evaluateTokens } from './classify';
import type { Entry, Line, Page, Part, Setting, Span } from './context';
import { print } from './format';
import { Names } from './names';
import { Tally } from './tally';
import { plain, tokenize, type Token } from './tokens';
import { SCALES, UNITS } from './units';
import { isNamedDayStart, isTargetAt, unitOfTwo } from './units-read';
import { isAmount, type Value } from './values';
import {
  AGGREGATE,
  FRACTION_WORDS,
  FUNCTIONS,
  isActionWord,
  isOperator,
  isReservedOperator,
  isTrailingOpWord,
  isUnitOrMoney,
  isValueStarter,
  MULTIPLIERS,
  TOTAL_WORD,
  WORD_NUMBERS,
} from './words';

const ASSIGNED_NAME = /^[\p{L}_](?:[\p{L}\p{M}\d _'’().&%]|-(?=\p{L}))*$/u;
const LIST_PREFIX = /^(?:\s*\d+[.):]\s+|\s*[•·]\s+)(?=\S)/u;

/** What names a line, before its `=` or its `:`, and where the rest of the line begins. */
interface Named {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/**
 * What stands before the first `=` or `:` of a line. Found by going to that sign and back, and not by a pattern that
 * would look for it from every letter: a line may be a pasted picture, and as long as a page.
 */
function before(text: string, sign: '=' | ':'): Named | null {
  const at = text.search(/[=:]/u);

  if (at < 0 || text.charAt(at) !== sign) return null;
  const typed = text.slice(0, at);
  const name = typed.trim();
  const start = typed.length - typed.trimStart().length;

  return name === '' ? null : { name, start, end: at + 1 };
}

/** `Rent = …`: the name, where one can be, and something behind the sign. */
function assignmentOf(text: string): Named | null {
  const named = before(text, '=');

  if (named === null || !ASSIGNED_NAME.test(named.name)) return null;
  const worth = text.slice(named.end).trimStart();

  return worth === '' ? null : { ...named, end: text.length - worth.length };
}

/** `Rent: …`, with a letter in it, and a space or nothing behind the sign. */
function labelOf(text: string): Named | null {
  const named = before(text, ':');

  return named !== null && /\p{L}/u.test(named.name) && /^(?:\s|$)/u.test(text.charAt(named.end))
    ? named
    : null;
}

const normalizeName = (name: string): string => name.toLowerCase().replace(/\s+/gu, ' ').trim();

function isCalculationPhrase(candidate: string): boolean {
  const [first = '', second = ''] = candidate.toLowerCase().split(/\s+/u);

  if (second === '') return false;
  if (AGGREGATE(first)) return second === 'of';
  if (UNITS.has(first)) return /^(?:in|to|until|till|since|between)$/u.test(second);

  // `After discount = …` and `Loan 2 = …` name their lines; `sqrt 16 = 4` and `half of 500 = 250` are sums.
  if (!/\d/u.test(candidate)) return false;
  if (/^\S+\s+\d+$/u.test(candidate) && !FUNCTIONS.has(first) && !MULTIPLIERS.has(first)) {
    return false;
  }

  return (
    FUNCTIONS.has(first) ||
    isActionWord(first) ||
    isValueStarter(first) ||
    (WORD_NUMBERS.has(first) && FRACTION_WORDS.has(second))
  );
}

function registerName(page: Page, rawName: string, value: Value): void {
  const lowered = normalizeName(rawName);
  const canonical = lowered.normalize('NFC');

  page.names.set(canonical, value);
  page.block.add(canonical);
  page.written.delete(canonical);
  page.written.set(canonical, rawName.trim());

  page.spelled.add(lowered);
  page.spelled.add(canonical);
}

const isProtectedLabelName = (name: string): boolean =>
  isReservedOperator(name) ||
  isUnitOrMoney(name, name) ||
  SCALES.has(name) ||
  monthOf(name) >= 0 ||
  weekdayOf(name) >= 0;

/** Find a standalone `=` (ignoring `/=` money endings). */
function standaloneEquals(text: string, from: number): number {
  for (let i = text.indexOf('=', from); i >= 0; i = text.indexOf('=', i + 1)) {
    if (text.charAt(i - 1) !== '/') return i;
  }

  return -1;
}

const isDuration = (token: Token): boolean =>
  token.type === 'aside' && /^\d+:\d+:/u.test(token.text);

/** Signs and words that only a sum has. `and`, `at` and `per` stand between the figures of a note too. */
const isPlainOperator = (token: Token): boolean =>
  isOperator(token) &&
  (token.type === 'mark' || !/^(?:and|with|without|less|at|per|over|এর|কত)$/u.test(token.text));

/** An unanswered sum between figures would leave a hole in the block's total. Ranges are notes. */
function failedSum(tokens: readonly Token[]): boolean {
  let figure = false;
  let operator = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token === undefined || token.role === 'label') continue;
    if (isNamedDayStart(tokens, i)) {
      i += 1;
    } else if (token.type === 'number' || token.type === 'named' || isDuration(token)) {
      if (operator) return true;
      figure = true;
    } else if (figure && isPlainOperator(token)) {
      const left = tokens[i - 1];
      const right = tokens[i + 1];

      if (token.text === '-' && left?.int && right?.int && (left.n ?? 0) < (right.n ?? 0)) continue;
      operator = true;
    }
  }

  return false;
}

/** Remove quiet aside tokens and parenthetical remarks that carry no figures or names. */
function stripAsides(tokens: readonly Token[]): Token[] | null {
  if (tokens.some((t) => t.type === 'invalid') || (tokens.some(isDuration) && tokens.some(isOperator))) {
    return null;
  }
  const cleaned = tokens.filter((t) => t.type !== 'aside');
  const active: Token[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const token = cleaned[i];

    if (token?.type === 'mark' && token.text === '(') {
      let j = i + 1;

      while (cleaned[j]?.type === 'word') {
        const word = cleaned[j]?.text ?? '';

        if (word === 'e' || isValueStarter(word)) break;
        j += 1;
      }
      if (cleaned[j]?.type === 'mark' && cleaned[j]?.text === ')') {
        for (let k = i; k <= j; k += 1) {
          const item = cleaned[k];

          if (item !== undefined) item.part = 'quiet';
        }

        i = j;
        continue;
      }
    }

    if (token !== undefined) active.push(token);
  }

  return active;
}

/** Detect `100 dollar = ? taka` or `1 mile = km` where `=` asks for a target unit or currency. */
function tokenizeBody(text: string, from: number, plainLine: boolean, page: Page): Token[] {
  const eq = plainLine ? standaloneEquals(text, from) : -1;

  if (eq <= from) return tokenize(text, from, text.length, page);

  const leftTokens = tokenize(text, from, eq, page);
  const targetTokens = tokenize(text, eq + 1, text.length, page).filter(
    (t) =>
      t.type !== 'aside' &&
      !(t.type === 'mark' && t.text === '?') &&
      !(t.type === 'word' && t.text === 'কত'),
  );
  const asksTarget =
    targetTokens.length > 0 &&
    targetTokens.every(
      (t, i) =>
        isTargetAt(targetTokens, i) ||
        unitOfTwo(targetTokens, i - 1) !== undefined ||
        (t.type === 'word' && (t.text === 'and' || t.text === 'per')) ||
        t.text === '/',
    );

  if (asksTarget) {
    return [
      ...leftTokens,
      { type: 'word', text: 'in', raw: '=', start: eq, end: eq + 1, part: 'plain' },
      ...targetTokens,
    ];
  }

  // A sum has its own answer (`2 x 450 = 900`). Anything else is what the right side is worth (`10 GB = 3600`).
  const isSum = leftTokens.some(
    (t) =>
      (t.type === 'mark' && '+-*/^!²³√('.includes(t.text)) ||
      (t.type === 'word' &&
        (isActionWord(t.text) || isTrailingOpWord(t.text) || /^\d+[a-z]$/u.test(t.text))),
  );

  return isSum || !targetTokens.some((t) => t.type === 'number' || t.type === 'named')
    ? leftTokens
    : [...leftTokens.map((t): Token => ({ ...t, type: 'aside', part: 'name' })), ...targetTokens];
}

/** Assemble non-overlapping syntax spans that reconstruct `source` verbatim. */
function buildSpans(
  source: string,
  pieces: readonly { readonly start: number; readonly end: number; readonly part: Part }[],
): Span[] {
  const found: Span[] = [];
  let at = 0;

  for (const { start, end, part } of pieces) {
    if (end <= at || start < at) continue;
    if (start > at) found.push({ text: source.slice(at, start), part: 'plain' });
    found.push({ text: source.slice(start, end), part });
    at = end;
  }

  if (at < source.length) found.push({ text: source.slice(at), part: 'plain' });

  return found;
}

/** How many amounts the block's sum is made of. */
function amountsAbove(page: Page): number {
  try {
    return page.tally.of(page.entries).count;
  } catch {
    return 1;
  }
}

/** Works a line out. One that is only `tried` leaves nothing behind on what the page shares with its copy. */
function evaluateLine(source: string, page: Page, tried = false): Line {
  page.summed = false;
  const text = plain(source);
  const trimmed = text.trim();

  if (trimmed === '' || trimmed.startsWith('#')) {
    if (!tried) {
      page.entries.length = 0;
      page.tally = new Tally();
      page.block.clear();
    }

    page.total = null;
    page.prev = null;
    page.lost = false;
    page.dashed = false;

    return { spans: [{ text: source, part: trimmed === '' ? 'plain' : 'heading' }], answer: null };
  }

  if (trimmed.startsWith('//')) return { spans: [{ text: source, part: 'quiet' }], answer: null };

  const pieces: { start: number; end: number; part: Part }[] = [];
  let from = 0;
  let lineName: string | null = null;
  let isAssign = false;
  const leadingEquals = /^\s*=\s*/u.exec(text);

  if (leadingEquals !== null) {
    from = leadingEquals[0].length;
  } else {
    const assigned = assignmentOf(text);

    isAssign =
      assigned !== null &&
      text.slice(assigned.end).trim() !== '?' &&
      !isCalculationPhrase(assigned.name);
    const named = isAssign ? assigned : labelOf(text);

    if (named !== null) {
      lineName = named.name;
      pieces.push({ start: named.start, end: named.start + lineName.length, part: 'name' });
      from = named.end;
    }
  }

  const plainLine = lineName === null && leadingEquals === null;

  if (plainLine) {
    const prefix = LIST_PREFIX.exec(text);

    if (prefix !== null) {
      pieces.push({ start: 0, end: prefix[0].length, part: 'quiet' });
      from = prefix[0].length;
    }
  }

  const rawTokens = tokenizeBody(text, from, plainLine, page);
  const active = stripAsides(rawTokens);

  let value: Value | null = null;
  let continuedFrom: Entry | null = null;
  const first = active?.[0];
  const isBare = lineName === null && active?.length === 1 && first?.type === 'number';

  if (active !== null && first !== undefined) {
    const second = active[1];
    const prevBlock = page.prev;
    const unlabelled = lineName === null;

    const starBullet =
      unlabelled &&
      first.type === 'mark' &&
      first.text === '*' &&
      second?.type === 'word' &&
      !/^(?:prev(?:ious)?|pi|e)$/u.test(second.text) &&
      !TOTAL_WORD.test(second.text);
    const leadingDash =
      unlabelled &&
      first.type === 'mark' &&
      first.text === '-' &&
      second !== undefined &&
      second.start > first.end;
    const isDashItem = leadingDash && (page.dashed || prevBlock === null);
    const isContinuation =
      unlabelled &&
      prevBlock !== null &&
      !starBullet &&
      !isDashItem &&
      ((first.type === 'mark' && ('+*/^'.includes(first.text) || leadingDash)) ||
        (first.type === 'word' && first.text === 'x'));

    if (starBullet || isDashItem) {
      first.part = 'quiet';
      if (isDashItem) page.dashed = true;
      value = evaluateTokens(active.slice(1), page);
    } else if (isContinuation && prevBlock !== null) {
      const anchor: Token = {
        type: 'named',
        text: '',
        raw: '',
        start: 0,
        end: 0,
        part: 'name',
        value: prevBlock.value,
      };

      value = evaluateTokens([anchor, ...active], page);
      if (page.lost) value = null;
      if (value !== null) continuedFrom = prevBlock;
    } else {
      const isInColumn = isBare && page.prev?.bare === true;

      value = evaluateTokens(active, page, !unlabelled && !isAssign, isAssign || isInColumn);
    }
  }

  let answer: string | null = null;
  const bangla = /[\u0980-\u09FF]/u.test(source) && !/[0-9]/u.test(source);

  if (value !== null) {
    try {
      answer = print(value, bangla);
    } catch {
      answer = null;
    }

    if (answer !== null) {
      if (continuedFrom !== null) continuedFrom.used = true;

      if (lineName !== null) {
        const canonical = normalizeName(lineName).normalize('NFC');

        if (isAssign && canonical === 'em' && isAmount(value)) page.em = value.n;
        else if (isAssign && canonical === 'ppi' && isAmount(value)) page.ppi = value.n;
        else if (
          !tried &&
          (isAssign ? !isReservedOperator(canonical) : !isProtectedLabelName(canonical))
        ) {
          registerName(page, lineName, value);
        }
      }

      // A line that goes on from the sum of the lines above stands for all of them from here on.
      const isOnTotal = continuedFrom !== null && continuedFrom.value === page.total;
      const carries = isOnTotal && continuedFrom?.total === true;
      const entry: Entry = {
        value,
        total: !carries && (page.summed || continuedFrom?.total === true),
        stands: carries ? amountsAbove(page) : (continuedFrom?.stands ?? 1),
        bare: isBare,
        used: false,
      };

      if (isOnTotal) page.total = value;
      if (!tried) {
        if (carries) {
          page.entries.length = 0;
          page.tally = new Tally();
        }

        page.entries.push(entry);
      }

      page.prev = entry;
      page.last = value;
      page.lost = false;
    }
  }

  if (!tried && answer === null) {
    if (page.summed) page.lost = true;
    if (isAssign && lineName !== null) {
      // Keep the spelling so a later sum cannot mistake the missing name for a label.
      const name = normalizeName(lineName).normalize('NFC');

      page.names.delete(name);
      page.written.delete(name);
      page.block.delete(name);
    }

    if (failedSum(rawTokens)) {
      page.tally.incomplete = true;
      page.total = null;
    }
  }

  return { spans: buildSpans(source, [...pieces, ...rawTokens]), answer };
}

function blankPage(setting: Setting): Page {
  let today: number;

  try {
    today = wall(setting.now.getTime(), setting.zone).day;
  } catch {
    today = Date.UTC(
      setting.now.getUTCFullYear(),
      setting.now.getUTCMonth(),
      setting.now.getUTCDate(),
    );
  }

  return {
    setting,
    today,
    names: new Map(),
    spelled: new Names(),
    written: new Map(),
    block: new Set(),
    entries: [],
    tally: new Tally(),
    total: null,
    prev: null,
    last: null,
    lost: false,
    dashed: false,
    summed: false,
    em: 16,
    ppi: 96,
  };
}

/** A page as it stands below the lines of `text`. */
export function readPage(text: string, setting: Setting): Page {
  const page = blankPage(setting);

  for (const source of text.split('\n')) evaluateLine(source, page);

  return page;
}

/** What a line would be worth on a page it is not part of. */
export interface Tried {
  readonly answer: string | null;
  readonly value: Value | null;
}

/** Works a line out below a page, on a copy of what would change in it, so the page is as it was. */
export function tryLine(source: string, page: Page): Tried {
  const copy: Page = { ...page, prev: page.prev === null ? null : { ...page.prev } };
  const { answer } = evaluateLine(source, copy, true);

  return { answer, value: answer === null ? null : copy.last };
}

/** Every line of a page, each with its answer, worked out from the top. */
export function calculate(text: string, setting: Setting): Line[] {
  const page = blankPage(setting);

  return text.split('\n').map((source) => evaluateLine(source, page));
}
