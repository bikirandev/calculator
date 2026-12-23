/**
 * Units, rates, currencies and number scales for the notepad calculator.
 *
 * Every unit carries its kind, its power in that kind's base (2 for area, 3 for volume), and its
 * size in base units (metres, grams, seconds, bits, US dollars, radians).
 */

export type Kind = 'length' | 'mass' | 'time' | 'data' | 'money' | 'angle' | 'heat';

export interface Unit {
  readonly id: string;
  readonly kind: Kind;
  readonly span: 1 | 2 | 3;
  readonly size: number;
  readonly label: string;
  readonly many?: string;
  readonly bangla?: string;
}

export interface Term {
  readonly unit: Unit;
  readonly power: number;
}

export interface ScaleInfo {
  readonly size: number;
  readonly label?: string | undefined;
  readonly bangla?: string | undefined;
}

const FOOT = 0.3048;
export const INCH = 0.0254;
const SQ_FT = FOOT ** 2;
const GAL = 231 * INCH ** 3;
const LB = 453.59237;
const BHORI = 11.664;
export const DAY = 86_400;

/** [size, label, extraAliases?, banglaLabel?, pluralLabel?] */
type UnitSpec = readonly [number, string, string?, string?, string?];

const GROUPS: readonly (readonly [Kind, 1 | 2 | 3, readonly UnitSpec[]])[] = [
  [
    'length',
    1,
    [
      [0.001, 'mm', 'মিলিমিটার', 'মিমি'],
      [0.01, 'cm', 'সেন্টিমিটার', 'সেমি'],
      [1, 'm', 'meter metre', 'মিটার'],
      [1000, 'km', 'kms কিলোমিটার', 'কিমি'],
      [INCH, 'in', 'inch inches', 'ইঞ্চি'],
      [FOOT, 'ft', 'foot feet ফিট', 'ফুট'],
      [FOOT * 3, 'yd', 'yard', 'গজ'],
      [FOOT * 5280, 'mi', 'mile', 'মাইল'],
      [1852, 'nautical mile', '', '', 'nautical miles'],
    ],
  ],
  [
    'length',
    2,
    [
      [SQ_FT * 43_560, 'acre', '', 'একর', 'acres'],
      [10_000, 'ha', 'hectare', 'হেক্টর'],
      [SQ_FT * 720, 'katha', 'kata cottah', 'কাঠা'],
      [SQ_FT * 14_400, 'bigha', '', 'বিঘা'],
      [SQ_FT * 435.6, 'decimal', 'shotok shotangsho satak', 'শতক', 'decimals'],
      [SQ_FT, 'sq ft', 'sqft sft', 'বর্গফুট'],
      [1, 'm²', 'sqm'],
    ],
  ],
  [
    'length',
    3,
    [
      [1, 'm³', 'cbm'],
      [1e-6, 'ml', '', 'মিলি'],
      [1e-3, 'L', 'liter litre', 'লিটার'],
      [GAL, 'gal', 'gallon গ্যালন'],
      [0.00454609, 'UK gallon', '', '', 'UK gallons'],
      [GAL / 4, 'quart', '', '', 'quarts'],
      [GAL / 8, 'pint', '', '', 'pints'],
      [GAL / 128, 'fluid ounce', '', '', 'fluid ounces'],
      [GAL / 16, 'cup', 'কাপ', '', 'cups'],
      [GAL / 768, 'tsp', 'teaspoon'],
      [GAL / 256, 'tbsp', 'tablespoon'],
    ],
  ],
  [
    'mass',
    1,
    [
      [0.001, 'mg'],
      [1, 'g', 'gm gram', 'গ্রাম'],
      [1000, 'kg', 'kgs kilo কিলোগ্রাম', 'কেজি'],
      [1e6, 't', 'tonne ton', 'টন'],
      [LB * 2000, 'short ton', '', '', 'short tons'],
      [LB * 2240, 'long ton', '', '', 'long tons'],
      [LB, 'lb', 'lbs pound'],
      [LB / 16, 'oz', 'ounce আউন্স'],
      [31.1034768, 'troy ounce', '', '', 'troy ounces'],
      [BHORI, 'bhori', 'vori tola', 'ভরি'],
      [BHORI / 16, 'ana', '', 'আনা'],
      [BHORI / 96, 'roti', 'ratti', 'রতি'],
    ],
  ],
  [
    'time',
    1,
    [
      [0.001, 'ms'],
      [1, 's', 'sec second', 'সেকেন্ড'],
      [60, 'min', 'minute', 'মিনিট'],
      [3600, 'h', 'hr hrs hour ঘন্টা', 'ঘণ্টা'],
      [DAY, 'day', '', 'দিন', 'days'],
      [DAY * 7, 'week', '', 'সপ্তাহ', 'weeks'],
      [(DAY * 365) / 12, 'month', '', 'মাস', 'months'],
      [DAY * 365, 'year', 'yr yrs', 'বছর', 'years'],
    ],
  ],
  [
    'data',
    1,
    [
      [1, 'bit', '', '', 'bits'],
      [8, 'B', 'byte'],
      ...'KB MB GB TB PB'.split(' ').map((u, i): UnitSpec => [8 * 1000 ** (i + 1), u]),
      ...'KiB MiB GiB TiB'.split(' ').map((u, i): UnitSpec => [8 * 1024 ** (i + 1), u]),
    ],
  ],
  [
    'angle',
    1,
    [
      [Math.PI / 180, '°', 'deg degree'],
      [1, 'rad', 'radian'],
    ],
  ],
  [
    'heat',
    1,
    [
      [1, '°C', 'celsius centigrade'],
      [5 / 9, '°F', 'fahrenheit'],
      [1, 'K', 'kelvin'],
    ],
  ],
];

export const UNITS = new Map<string, Unit>();

function addWordForms(word: string, unit: Unit): void {
  const key = word.normalize('NFC');

  UNITS.set(key, unit);
  if (/^[a-z]{3,}$/u.test(key) && !key.endsWith('s') && key !== 'foot' && key !== 'inch') {
    UNITS.set(`${key}s`, unit);
  }
}

for (const [kind, span, rows] of GROUPS) {
  for (const [size, label, extra = '', bangla, many] of rows) {
    const unit: Unit = {
      id: label,
      kind,
      span,
      size,
      label,
      ...(many !== undefined ? { many } : {}),
      ...(bangla !== undefined && bangla !== '' ? { bangla } : {}),
    };

    if (label.includes(' ') && many !== undefined) {
      UNITS.set(label.toLowerCase(), unit);
      UNITS.set(many.toLowerCase(), unit);
    } else if (!label.includes(' ') && label !== 'B' && label !== 'K') {
      addWordForms(label.toLowerCase(), unit);
    }

    for (const word of extra.split(' ')) {
      if (word !== '') addWordForms(word, unit);
    }

    if (bangla !== undefined && bangla !== '') {
      UNITS.set(bangla.normalize('NFC'), unit);
    }
  }
}

export const known = (word: string): Unit => UNITS.get(word) as Unit;

for (const suffix of ['', 's']) {
  UNITS.set(`metric ton${suffix}`, known('ton'));
  UNITS.set(`us gallon${suffix}`, known('gal'));
  UNITS.set(`imperial gallon${suffix}`, known('uk gallon'));
}
UNITS.set('fl oz', known('fluid ounce'));

export const one = (unit: Unit, power = 1): readonly Term[] => [{ unit, power }];
const bits = (id: string, size: number): Unit => ({ id, kind: 'data', span: 1, size, label: id });
const perUnit = (over: Unit, under: Unit): readonly Term[] => [
  { unit: over, power: 1 },
  { unit: under, power: -1 },
];

/** Words whose capitals matter: a megabit and a megabyte, degrees, kelvin and bytes. */
export const EXACT = new Map<string, Unit>([
  ['b', known('bit')],
  ['B', known('byte')],
  ['Kb', bits('Kb', 1e3)],
  ['Mb', bits('Mb', 1e6)],
  ['Gb', bits('Gb', 1e9)],
  ['C', known('celsius')],
  ['F', known('fahrenheit')],
  ['K', known('kelvin')],
]);

const sec = known('s');
const hr = known('h');
const kmh = perUnit(known('km'), hr);

export const RATES = new Map<string, readonly Term[]>([
  ['kbps', perUnit(EXACT.get('Kb') as Unit, sec)],
  ['mbps', perUnit(EXACT.get('Mb') as Unit, sec)],
  ['gbps', perUnit(EXACT.get('Gb') as Unit, sec)],
  ['kmh', kmh],
  ['kph', kmh],
  ['mph', perUnit(known('mile'), hr)],
]);

export const PREFIXES: readonly (readonly [string, number])[] = [
  ...'pico:-12 nano:-9 micro:-6 milli:-3 centi:-2 deci:-1 hecto:2 kilo:3 mega:6 giga:9 tera:12 peta:15'
    .split(' ')
    .map((pair) => {
      const [word, exp] = pair.split(':') as [string, string];

      return [word, 10 ** Number(exp)] as const;
    }),
  ...'kibi mebi gibi tebi'.split(' ').map((word, i) => [word, 1024 ** (i + 1)] as const),
];

/** A currency's code, its sign, its words, and optional decimal places (defaults to 2). */
export type MoneyRow = readonly [string, string, string, number?];

const MONEY: readonly MoneyRow[] = [
  ['BDT', '৳', 'taka tk টাকা'],
  ['USD', '$', 'dollar us$ ডলার'],
  ['EUR', '€', 'euro ইউরো'],
  ['GBP', '£', 'sterling পাউন্ড'],
  ['INR', '₹', 'rupee rs রুপি'],
  ['AUD', 'A$', 'au$'],
  ['CAD', 'C$', 'ca$'],
  ['SGD', 'S$', 'sg$'],
  ['JPY', '¥', 'yen ইয়েন', 0],
  ['CNY', 'CN¥', 'yuan rmb'],
  ['MYR', 'RM', 'ringgit রিংগিত'],
  ['AED', 'AED ', 'dirham দিরহাম'],
  ['SAR', 'SAR ', 'riyal রিয়াল'],
  ['KWD', 'KWD ', 'dinar দিনার', 3],
];

/** The currencies it reads, whose rates the page is given. */
export const CURRENCIES: readonly string[] = MONEY.map(([code]) => code);

/** An empty code keeps another country's dollar, pound or rupee from being spent as one of ours. */
export const COUNTRY_MONEY = new Map<string, string>();

for (const [noun, bangla, code, countries] of [
  ['dollar', 'ডলার', 'usd', 'american|us|আমেরিকান|মার্কিন|ইউএস'],
  ['dollar', 'ডলার', 'aud', 'australian|aussie|অস্ট্রেলিয়ান|অস্ট্রেলীয়|অজি'],
  ['dollar', 'ডলার', 'cad', 'canadian|কানাডিয়ান|কানাডীয়'],
  ['dollar', 'ডলার', 'sgd', 'singapore|singaporean|সিঙ্গাপুর|সিঙ্গাপুরি'],
  ['pound', 'পাউন্ড', 'gbp', 'british|ব্রিটিশ'],
  ['rupee', 'রুপি', 'inr', 'indian|ভারতীয়'],
  ['riyal', 'রিয়াল', 'sar', 'saudi|সৌদি'],
  ['yen', 'ইয়েন', 'jpy', 'japanese|জাপানি'],
  ['yuan', 'ইউয়ান', 'cny', 'chinese|চীনা'],
  ['ringgit', 'রিংগিত', 'myr', 'malaysian|মালয়েশিয়ান'],
  ['dirham', 'দিরহাম', 'aed', 'uae|emirati|আমিরাতি|ইউএই'],
  ['dinar', 'দিনার', 'kwd', 'kuwaiti|কুয়েতি'],
  ['taka', 'টাকা', 'bdt', 'bangladeshi|বাংলাদেশি|বাংলাদেশী'],
  ['dollar', 'ডলার', '', 'new zealand|hong kong|taiwan|taiwanese|jamaican|fiji|fijian|namibian|bahamian|barbadian'],
  ['dollar', 'ডলার', '', 'নিউজিল্যান্ড|হংকং|তাইওয়ান|জ্যামাইকান|ফিজি|নামিবিয়ান|বাহামিয়ান|বার্বাডিয়ান'],
  ['pound', 'পাউন্ড', '', 'egyptian|lebanese|syrian|sudanese|মিশরীয়|লেবানিজ|সিরীয়|সুদানি'],
  ['rupee', 'রুপি', '', 'pakistani|sri lankan|nepali|nepalese|mauritian|পাকিস্তানি|পাকিস্তানী|শ্রীলঙ্কান|নেপালি|মরিশিয়ান'],
  ['riyal', 'রিয়াল', '', 'qatari|omani|iranian|yemeni|কাতারি|ওমানি|ইরানি|ইয়েমেনি'],
  ['dinar', 'দিনার', '', 'bahraini|jordanian|iraqi|tunisian|algerian|libyan|serbian'],
  ['dinar', 'দিনার', '', 'বাহরাইনি|জর্ডানিয়ান|ইরাকি|তিউনিসিয়ান|আলজেরিয়ান|লিবিয়ান|সার্বিয়ান'],
  ['dirham', 'দিরহাম', '', 'moroccan|মরোক্কান'],
] as const) {
  for (const country of countries.split('|')) {
    COUNTRY_MONEY.set(`${country} ${noun}`.normalize('NFC'), code);
    COUNTRY_MONEY.set(`${country} ${bangla}`.normalize('NFC'), code);
  }
}

export const CURRENCY = new Map<string, MoneyRow>();

for (const money of MONEY) {
  CURRENCY.set(money[0].toLowerCase(), money);
  if (/[$¥৳€£₹]/u.test(money[1])) CURRENCY.set(money[1].toLowerCase(), money);
  for (const word of money[2].split(' ')) {
    if (word === '') continue;
    const key = word.normalize('NFC');

    CURRENCY.set(key, money);
    if (/^[a-z]{4,}$/u.test(key) && key !== 'taka' && key !== 'yuan') {
      CURRENCY.set(`${key}s`, money);
    }
  }
}

/** Hundredths of a currency. The first is the one meant when no currency was named. */
export const HUNDREDTHS = new Map<string, readonly string[]>();

for (const [words, codes] of [
  ['cent cents', ['USD', 'EUR', 'AUD', 'CAD', 'SGD']],
  ['poisha paisa paysa পয়সা', ['BDT', 'INR']],
  ['penny pence', ['GBP']],
] as const) {
  for (const word of words.split(' ')) HUNDREDTHS.set(word.normalize('NFC'), codes);
}

export type BanglaCase =
  | { readonly kind: 'of' | 'in'; readonly code: string }
  | { readonly kind: 'in'; readonly unit: Unit };

/** Recognise Bangla genitive (`টাকার`, `ডলারের`) and locative (`টাকায়`, `ডলারে`, `গ্রামে`, `কেজিতে`) forms. */
export function banglaCaseOf(word: string): BanglaCase | null {
  if (word.length < 3 || word.charCodeAt(0) < 0x0980) return null;
  const normalized = word.normalize('NFC');

  for (const [suffix, kind] of [
    ['ের', 'of'],
    ['র', 'of'],
    ['য়', 'in'],
    ['তে', 'in'],
    ['ে', 'in'],
  ] as const) {
    if (!normalized.endsWith(suffix)) continue;
    const stem = normalized.slice(0, -suffix.length);
    const code = CURRENCY.get(stem)?.[0] ?? COUNTRY_MONEY.get(stem)?.toUpperCase();

    if (code !== undefined) return { kind, code };
    const unit = kind === 'in' ? UNITS.get(stem) : undefined;

    if (unit !== undefined) return { kind: 'in', unit };
  }

  return null;
}

/** The currency a word or a sign names: `taka`, `৳`, `টাকায়`. */
export function currencyNamed(word: string): string | undefined {
  const inBangla = banglaCaseOf(word);

  return (
    CURRENCY.get(word)?.[0] ??
    HUNDREDTHS.get(word)?.[0] ??
    (inBangla !== null && 'code' in inBangla ? inBangla.code : undefined)
  );
}

const SCALE_ROWS: readonly (readonly [number, string, string?])[] = [
  [12, 'dozen'],
  [100, 'hundred'],
  [1e3, 'thousand hazar হাজার', 'হাজার'],
  [1e5, 'lakh lac লাখ লক্ষ', 'লাখ'],
  [1e6, 'million mn'],
  [1e7, 'crore cr কোটি', 'কোটি'],
  [1e9, 'billion bn'],
  [1e12, 'trillion'],
];

export const SCALES = new Map<string, ScaleInfo>();

for (const [size, aliases, bangla] of SCALE_ROWS) {
  const words = aliases.split(' ');
  const info: ScaleInfo = size < 1000 ? { size } : { size, label: words[0], bangla };

  for (const word of words) {
    SCALES.set(word, info);
    if (/^[a-z]{3,}$/u.test(word)) SCALES.set(`${word}s`, info);
  }
}

export const LAKH_SCALE = /^(?:lakhs?|lacs?|crores?|cr|লাখ|লক্ষ|কোটি)$/u;

/** Look up a plain or SI-prefixed unit, including CSS screen units for the page's em/ppi. */
export function lookupUnit(raw: string, text: string, em: number, ppi: number): Unit | undefined {
  const screen =
    text === 'px' ? 1 : text === 'pt' ? ppi / 72 : text === 'em' || text === 'rem' ? em : 0;

  if (screen > 0) {
    return { id: text, kind: 'length', span: 1, size: (INCH / ppi) * screen, label: text };
  }

  const direct = EXACT.get(raw) ?? UNITS.get(text);

  if (direct !== undefined) return direct;

  for (const [word, factor] of PREFIXES) {
    if (text.startsWith(word)) {
      const base = UNITS.get(text.slice(word.length));

      if (base !== undefined) {
        const size = base.size * factor;

        for (const u of UNITS.values()) {
          if (
            u.kind === base.kind &&
            u.span === base.span &&
            Math.abs(u.size - size) <= size * 1e-9
          )
            return u;
        }

        return { ...base, id: text, size, label: text };
      }
    }
  }

  return undefined;
}

export const SCREEN_UNIT = /^(?:px|pt|em|rem)$/u;
export const BASE_TARGETS = new Set(
  'hex hexadecimal bin binary oct octal sci scientific'.split(' '),
);
const EXTRA_TARGETS = new Set([
  ...BASE_TARGETS,
  ...HUNDREDTHS.keys(),
  ...'sq square cu cb cubic date percent percentage dp'.split(' '),
]);

const TARGET_WORDS: readonly string[] = [
  ...UNITS.keys(),
  ...RATES.keys(),
  ...CURRENCY.keys(),
  ...SCALES.keys(),
  ...EXTRA_TARGETS,
  ...PREFIXES.map(([word]) => word),
];

export const isTargetPrefix = (word: string): boolean =>
  word.length >= 1 &&
  word.length <= 12 &&
  // `long` is a word of its own, and no beginning of `long ton`.
  TARGET_WORDS.some(
    (target) =>
      target.length > word.length && target.startsWith(word) && target.charAt(word.length) !== ' ',
  );

export const isKnownTarget = (raw: string, text: string): boolean =>
  lookupUnit(raw, text, 16, 96) !== undefined ||
  RATES.has(text) ||
  CURRENCY.has(text) ||
  SCALES.get(text)?.label !== undefined ||
  EXTRA_TARGETS.has(text) ||
  banglaCaseOf(text)?.kind === 'in';
