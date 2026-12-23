import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { calculate, suggest, type Setting } from './index';
import { readPage, tryLine } from './page';
import { OFFERED } from './suggest';

const setting: Setting = {
  now: new Date('2026-12-04T06:00:00Z'),
  zone: 'Asia/Dhaka',
  rates: {
    USD: 1,
    BDT: 125,
    EUR: 0.9,
    GBP: 0.8,
    INR: 90,
    AUD: 1.5,
    CAD: 1.25,
    SGD: 1.3,
    JPY: 150,
    CNY: 7.2,
    MYR: 4.4,
    AED: 3.67,
    SAR: 3.75,
    KWD: 0.31,
  },
};

/** The pages written down in a file: the lines between two ---, or a line by itself. */
function pagesOf(name: string): string[][] {
  const file = readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
  const pages: string[][] = [];
  let block: string[] | null = null;

  for (const row of file.split(/\r?\n/u)) {
    if (row === '---') {
      if (block !== null) pages.push(block);
      block = block === null ? [] : null;
    } else if (!row.startsWith('==') && (row !== '' || block !== null)) {
      if (block === null) pages.push([row]);
      else block.push(row);
    }
  }

  if (block !== null) throw new Error(`The last page of ${name} is missing its closing ---`);

  return pages;
}

interface Example {
  text: string;
  answer: string | null;
}

function examples(): Example[][] {
  return pagesOf('examples.txt').map((page) =>
    page.map((row) => {
      const [text, answer] = row.split('→').map((part) => part.trim());

      if (row !== '' && !answer) throw new Error(row);

      return { text: text ?? '', answer: !answer || answer === '·' ? null : answer };
    }),
  );
}

/** What is typed, the lines above it, and what it is offered to go on with. */
function offers(): { above: string; typed: string; offered: string | null }[] {
  return pagesOf('suggestions.txt').flatMap((page) => {
    const above = page.filter((row) => !row.endsWith(']')).map((row) => `${row}\n`);

    return page
      .filter((row) => row.endsWith(']'))
      .map((row) => {
        const [typed = '', offered = ''] = row.slice(0, -1).split('[');

        return { above: above.join(''), typed, offered: offered === '' ? null : offered };
      });
  });
}

function seeded(seed: number) {
  return (limit: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };
}

describe('notepad calculator', () => {
  for (const page of examples()) {
    it(page.map((entry) => entry.text).join(' / '), () => {
      const lines = calculate(page.map((entry) => entry.text).join('\n'), setting);
      expect(lines.map((line) => line.answer)).toEqual(page.map((entry) => entry.answer));
      expect(lines.map((line) => line.spans.map((span) => span.text).join(''))).toEqual(
        page.map((entry) => entry.text),
      );
    });
  }

  it('prints 4,000 sums to the last place shown', () => {
    const pick = seeded(0xdec4);
    const number = () => {
      const power = pick(3) ? pick(43) - 12 : 0;
      const digits = power === 30 || pick(4) === 0 ? 1 : 1 + pick(900) / 100;

      return Number(`${pick(2) ? '-' : ''}${digits}e${power}`);
    };

    for (let printed = 0; printed < 4000;) {
      let n = number();
      let text = String(n);

      for (let steps = 1 + pick(4); steps > 0; steps -= 1) {
        const op = '+-*/^'[pick(5)];
        const right = op === '^' ? (pick(2) ? 2 : -3) : number();

        text = `(${text}) ${op} ${right}`;
        if (op === '+') n += right;
        else if (op === '-') n -= right;
        else if (op === '*') n *= right;
        else if (op === '/') n /= right;
        else n **= right;
      }

      const answer = calculate(text, setting)[0]?.answer;
      const actual = Number(answer?.replace(/,/gu, ''));
      const size = Math.abs(n);

      if (!Number.isFinite(n)) {
        expect(answer, text).toBeNull();
        continue;
      }
      printed += 1;

      if (size !== 0 && (size < 1e-6 || size >= 1e15)) {
        expect(actual, text).toBe(Number(n.toPrecision(6)));
      } else {
        const places =
          size >= 1000 ? 2 : size >= 1 ? 4 : Math.min(10, 4 - Math.floor(Math.log10(size)));

        // Allow half the last place, and the error in the last digit of the sum itself.
        const tolerance = 0.5 * 10 ** -places + size * Number.EPSILON;

        expect(Math.abs(actual - n), text).toBeLessThanOrEqual(tolerance);
      }
    }
  }, 2000);

  it('keeps every character and gives a finite answer or none on unfinished and arbitrary pages', () => {
    const pick = seeded(0xb172);

    const pieces = [
      'Rent',
      ' = ',
      ':',
      '  ',
      '\t',
      'আজ',
      '০.৫',
      'in',
      'e300',
      '0',
      '2',
      '99%',
      ' kg',
      ' / ',
      '৳',
      'on',
      '+',
      '(',
      ')',
      'to',
      'sum',
      'today',
      'x',
      '\r',
      '\u0000',
      '∞',
      '💡',
    ];
    const pages = Array.from({ length: 70 }, () =>
      Array.from({ length: 1 + pick(8) }, () =>
        Array.from({ length: pick(25) }, () =>
          pick(4) === 0 ? String.fromCharCode(pick(65536)) : pieces[pick(pieces.length)],
        ).join(''),
      ).join('\n'),
    );
    pages.push(
      '('.repeat(5000) + '9',
      '2 << 1e100',
      '9e999%',
      'today + 1e100 days',
      'constructor = 7\nconstructor + 2',
      '1 / 0\n+ 30',
    );
    for (const page of pages) {
      const lines = calculate(page, setting);
      expect(lines.map((line) => line.spans.map((span) => span.text).join(''))).toEqual(
        page.split('\n'),
      );
      for (const line of lines) {
        if (line.answer !== null) expect(line.answer).not.toMatch(/NaN|Infinity|undefined|null|∞/u);
      }

      // Whatever it is offered to go on with is more than a letter, and can be drawn by itself.
      for (let end = page.length; end > 0; end = page.lastIndexOf('\n', end - 1)) {
        const offered = suggest(page, end, setting) ?? 'nothing';

        expect(offered.trim().length).toBeGreaterThan(1);
        expect(offered).not.toMatch(/^\p{M}/u);
      }
    }
  }, 1000);
});

describe('what a line being typed is offered', () => {
  for (const { above, typed, offered } of offers()) {
    it(`${typed}[${offered ?? ''}]`, () => {
      const text = above + typed;

      expect(suggest(text, text.length, setting)).toBe(offered);
    });
  }

  it('is offered only where the line ends, and on any line of the page', () => {
    expect(suggest('500 ri more', 6, setting)).toBeNull();
    expect(suggest('500 ri  \n10 + 20', 6, setting)).toBe('yal');
  });

  it('turns somebody else’s clock into the reader’s own', () => {
    const line = '10 am New York ';

    expect(suggest(line, line.length, { ...setting, zone: 'Europe/London' })).toBe('in London');
  });

  it('is tried without changing the page', () => {
    const page = readPage('Cost = 500\nVAT = 5% of Cost\n+ 20', setting);
    const before = structuredClone(page);

    expect(tryLine('Cost = 900', page).answer).toBe('900');
    expect(tryLine('+ 5', page).answer).toBe('50');
    expect(page).toEqual(before);
  });

  it('holds no word the calculator cannot read', () => {
    const amounts = ['$500', '3 katha', '9 cm', '9 km', '2 kg', '5 L', '3 days', '30 C', '16 px'];

    // What a percentage is can be any word, so those are not here.
    const lines: Record<
      Exclude<keyof typeof OFFERED, 'ofAPercentage'>,
      (word: string) => string[]
    > = {
      into: (word) => [...amounts, '8 Mbps', '255'].map((amount) => `${amount} in ${word}`),
      ofAFigure: (word) => [`2 ${word}`],
      ofMoney: (word) => [`৳2 ${word}`],
      ofAPrice: (word) => [`৳800/${word}`],
      bangla: (word) => [`৫ ${word}`],
      months: (word) => [`2 ${word}`],
      cities: (word) => [`time in ${word}`],
      otherCities: (word) => [`time in ${word}`],
      openings: (word) => [`10\n${word}`, `${word}London`],
      longOpenings: (word) => [`${word}16 Dec`, `${word}1 Jan and 4 Jan`, `${word}16`],
    };
    const answers = (page: string[]) =>
      page.map((line) => calculate(line, setting).at(-1)?.answer ?? null);

    for (const [table, using] of Object.entries(lines)) {
      for (const word of OFFERED[table as keyof typeof lines]) {
        expect(answers(using(word)), word).not.toEqual(answers(using('zzz')));
      }
    }
  });
});

describe('with less said of the reader', () => {
  it('takes a dollar to be worth one unless given another rate', () => {
    const rates = { EUR: 0.92 };

    expect(calculate('$500 in euros', { rates })[0]?.answer).toBe('€460');
    expect(calculate('500 euros in dollars', { rates })[0]?.answer).toBe('$543.48');
    expect(calculate('$500 in euros', { rates: { ...rates, USD: 2 } })[0]?.answer).toBe('€230');
  });

  it.each(['missing', 'throwing'])('reads a page with a %s Intl.supportedValuesOf', async (how) => {
    const original = Object.getOwnPropertyDescriptor(Intl, 'supportedValuesOf');
    const fails = () => {
      throw new RangeError();
    };

    vi.resetModules();
    try {
      Object.defineProperty(Intl, 'supportedValuesOf', {
        configurable: true,
        value: how === 'missing' ? undefined : fails,
      });
      const { calculate } = await import('./index');
      const page = calculate('Lunch 200 + 50\ntime in London', setting);

      expect(page.map((line) => line.answer)).toEqual(['250', '6:00 am']);
    } finally {
      if (original !== undefined) Object.defineProperty(Intl, 'supportedValuesOf', original);
      else Reflect.deleteProperty(Intl, 'supportedValuesOf');
      vi.resetModules();
    }
  });

  it('answers, and says how a line goes on, with nothing said at all', () => {
    expect(calculate('$20 + $5').map((line) => line.answer)).toEqual(['$25']);
    expect(calculate('today')[0]?.answer).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/u);
    expect(suggest('500 ri', 6)).toBe('yal');

    // Without exchange rates, turning one currency into another has no answer and is not offered.
    expect(suggest('500 riyal ', 10)).toBeNull();
  });

  it('keeps to what is said', () => {
    const fixed = new Date('2026-12-04T06:00:00Z');

    expect(calculate('today + 1 day', { now: fixed, zone: 'UTC' })[0]?.answer).toBe('5 Dec 2026');
    expect(calculate('500 riyal in taka', { rates: setting.rates })[0]?.answer).toBe('৳16,666.67');
  });

  it('adds up money that has no exchange rate, and turns none of it into another currency', () => {
    const cases: readonly (readonly [string, string | null])[] = [
      ['$20 + $5', '$25'],
      ['5 kg at $3/kg', '$15'],
      ['450 taka is what % of 600 taka', '75%'],
      ['৳800/hour × 36 hours', '৳28,800'],
      ['৳800/hour + ৳200/hour', '৳1,000/h'],
      ['$10 / $2', '5'],
      ['500 riyal in taka', null],
      ['৳500 + $20', null],
      ['$10 / ৳500', null],
      ['how many taka is $50', null],
      ['how many taka is 50 cents', null],
      ['৫০০ ডলার টাকায়', null],
      ['১০০০০ টাকা ডলারে', null],
    ];

    for (const [typed, want] of cases) {
      expect(calculate(typed, { now: setting.now, zone: setting.zone })[0]?.answer, typed).toBe(
        want,
      );
    }
  });
});

describe('a line of any length', () => {
  // A pasted picture, or a line that somebody sent to stop whoever opens it. Each took seconds, or hours.
  const letters = 20_000;

  it.each([
    'a',
    'a+',
    '1+',
    'a1-',
    'on13-',
    'a  ',
    'a.a@',
    '11,',
    '111 ',
    '1.1.',
    '#1-',
    '5% of ',
    '(',
    '৳',
    'ক',
  ])('is done with at once, as one made of %j is', (part) => {
    const line = part.repeat(Math.ceil(letters / part.length)).slice(0, letters);
    const began = performance.now();

    for (const page of [line, `${line}:`, `x${line}- =`, `${line} = 5`]) {
      const [answered] = calculate(page, setting);

      expect(answered?.spans.map((span) => span.text).join('')).toBe(page);
    }

    expect(performance.now() - began).toBeLessThan(8_000);
  });

  it('costs a page of names and totals no more for each line the longer it gets', () => {
    const page = (lines: number) =>
      Array.from({ length: lines }, (_, at) => (at % 2 === 0 ? `n${at} = ${at}` : 'total')).join('\n');
    const began = performance.now();
    const lines = calculate(page(20_000), setting);

    expect(lines[19_999]?.answer).toBe('99,990,000');
    expect(performance.now() - began).toBeLessThan(8_000);
  });

  it('finds the longest name that a line has, in either case and whatever comes after it', () => {
    const page = [
      'Rent = 100',
      'Rent total = 250',
      'ΟΡΟΣ = 3',
      'rent total + 1',
      'RENT + 1',
      'rental 5',
      'ορος * 2',
    ].join('\n');

    expect(calculate(page, setting).map((line) => line.answer)).toEqual(
      ['100', '250', '3', '251', '101', '5', '6'],
    );
  });
});
