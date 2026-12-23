/**
 * Public shapes and per-page state shared across the notepad calculator modules.
 */

import type { Names } from './names';
import type { Tally } from './tally';
import type { Value } from './values';

export interface Setting {
  /** The moment `today` and `now` are read from. */
  readonly now: Date;

  /** The reader's zone, as Intl names it. */
  readonly zone: string;

  /** Units of each currency per one US dollar. */
  readonly rates: Readonly<Record<string, number>>;
}

/** How a piece of a line is drawn. */
export type Part = 'plain' | 'number' | 'word' | 'name' | 'quiet' | 'heading';

export interface Span {
  readonly text: string;
  readonly part: Part;
}

export interface Line {
  readonly spans: readonly Span[];
  readonly answer: string | null;
}

export interface Entry {
  readonly value: Value;
  readonly total: boolean;

  /** How many of the block's amounts it stands for: more than one where it goes on from their total. */
  readonly stands: number;

  /** Its line is a number and nothing else. */
  readonly bare: boolean;
  used: boolean;
}

export interface Page {
  readonly setting: Setting;

  /** Midnight UTC of `setting.now` in `setting.zone`, cached once per page. */
  readonly today: number;
  readonly names: Map<string, Value>;

  /** The same names in small letters, as they are looked for in a line. */
  readonly spelled: Names;

  /** Canonical name -> exact spelling as last written, in definition order. */
  readonly written: Map<string, string>;

  /** Canonical names defined in the current block, cleared on blank lines and headings. */
  readonly block: Set<string>;

  /** Answered lines in the current block, cleared on blank lines and headings. */
  readonly entries: Entry[];

  /** What those come to, as far as a line has asked. */
  tally: Tally;

  /** The last line in the current block that only adds the lines above, which `total` means in a sum below it. */
  total: Value | null;

  /** Most recent answered line in the current block, for continuations (`+ 5%`, `- Rent 1500`). */
  prev: Entry | null;

  /** Most recent answered line anywhere above, for `prev` / `previous`. */
  last: Value | null;

  /** The last total or average had no answer, so a line that goes on from it has none either. */
  lost: boolean;

  /** True when the current block began a `- item` bullet list before any amount appeared. */
  dashed: boolean;

  /** True when the line currently being read called `gather()` on the lines above. */
  summed: boolean;
  em: number;
  ppi: number;
}
