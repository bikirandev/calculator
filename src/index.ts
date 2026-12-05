/**
 * The notepad calculator: a page of lines in, an answer for each line out.
 *
 * A line that cannot be read has no answer, so a half-typed sum, a phone number and a note in plain
 * words all stay quiet.
 */

import type { Line, Setting } from './context';
import { calculate as answerPage } from './page';
import { suggest as goOn } from './suggest';

export type { Line, Part, Setting, Span } from './context';
export { CURRENCIES } from './units';

/** What is not said of the reader is read from where this runs. There are no exchange rates but those given. */
const whole = ({ now, zone, rates }: Partial<Setting>): Setting => ({
  now: now ?? new Date(),
  zone: zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  rates: rates ?? {},
});

/** Every line of a page, each with its answer. */
export function calculate(text: string, setting: Partial<Setting> = {}): Line[] {
  return answerPage(text, whole(setting));
}

/** How the line being typed probably goes on, where the caret is at the end of it. */
export function suggest(
  text: string,
  caret: number,
  setting: Partial<Setting> = {},
): string | null {
  return goOn(text, caret, whole(setting));
}
