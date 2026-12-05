'use client';

import { useEffect, useMemo, useRef, useState, type ComponentPropsWithRef } from 'react';

import { calculate, suggest, type Line, type Setting } from './index';

export interface NotepadOptions {
  /** What is on the page to begin with. */
  readonly opening?: string;

  /** Units of each currency for one US dollar. One left out is added up, and never exchanged. */
  readonly rates?: Setting['rates'];
}

/** A page of sums: what is on it, and what can be done to it from outside the box. */
export interface NotepadPage {
  readonly text: string;

  /** Each line with its answer after it, a tab between them, as copying the whole page gives it. */
  readonly withAnswers: string;

  /** Adds a line at the foot of the page as if it had been typed, so undo takes it back. */
  readonly add: (line: string) => void;

  /** Empties the page as if it had been deleted, so undo brings it back. */
  readonly clear: () => void;

  /** What `Notepad` draws the page from. */
  readonly sheet: Sheet;
}

export interface Sheet {
  /** The page's lines. None has its answer until the browser's clock has been read. */
  readonly lines: readonly Line[];

  /** The line being typed, counted from 0, or null before anything is. */
  readonly typing: number | null;

  /** How that line goes on, or null where nothing is offered. */
  readonly offer: string | null;

  /** The line just added, while its answer is lit. */
  readonly added: number | null;

  /** What a screen reader is told. */
  readonly said: string;

  /** The text box: what is typed in it, and what each key and press there does. */
  readonly box: ComponentPropsWithRef<'textarea'>;

  /** Takes what is offered as if it had been typed, so undo takes it back and the next may follow. */
  readonly take: () => void;
}

/** The browser's clock and zone, read once the page is in the browser and never on the server. */
interface Here {
  readonly now: number;
  readonly zone: string;
}

/** Stands in until the browser's are read, while the words are drawn and their answers are not. */
const NOWHERE: Here = { now: 0, zone: 'UTC' };
const NO_RATES: Setting['rates'] = {};

const readHere = (): Here => ({
  now: Date.now(),
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

/** A browser made for tests may have no `matchMedia`. */
const onTouchScreen = (): boolean => window.matchMedia?.('(pointer: coarse)').matches === true;

/** What is written, what it comes to, and how the line being typed goes on. */
function useWriting(opening: string, rates: Setting['rates']) {
  const [text, setText] = useState(opening);
  const [here, setHere] = useState<Here | null>(null);
  const [typing, setTyping] = useState<number | null>(null);

  /** Where the letter just typed ends, and null once anything else has happened. */
  const [end, setEnd] = useState<number | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setHere(readHere()), 0);

    return () => window.clearTimeout(timer);
  }, []);

  const lines = useMemo(() => {
    const { now, zone } = here ?? NOWHERE;
    const read = calculate(text, { now: new Date(now), zone, rates });

    return here === null ? read.map((line) => ({ ...line, answer: null })) : read;
  }, [text, here, rates]);

  const offer = useMemo(
    () =>
      end === null || here === null
        ? null
        : suggest(text, end, { now: new Date(here.now), zone: here.zone, rates }),
    [text, end, here, rates],
  );

  /** The clock is read with every change, so `today` is right on a page left open overnight. */
  function change(value: string, caret: number, typed: boolean): void {
    setText(value);
    setHere(readHere());
    setTyping(value.slice(0, caret).split('\n').length - 1);
    setEnd(typed ? caret : null);
  }

  return {
    text,
    lines,
    typing,
    end,
    offer,
    change,
    readClock: () => setHere(readHere()),
    offerNothing: () => setEnd(null),
  };
}

type Writing = ReturnType<typeof useWriting>;

/**
 * What a screen reader is told once typing has stopped for a second: the line's answer and, where there is a Tab key
 * to press, what it adds, as whole words.
 */
function useSaid({ text, lines, typing, end, offer }: Writing): readonly [string, () => void] {
  const [said, setSaid] = useState('');

  useEffect(() => {
    if (typing === null) return undefined;

    const timer = window.setTimeout(() => {
      const answer = lines[typing]?.answer ?? '';
      const begun = /\S*$/u.exec(text.slice(0, end ?? 0))?.[0] ?? '';
      const tab =
        offer === null || onTouchScreen() ? '' : `Press Tab for ${`${begun}${offer}`.trim()}.`;

      setSaid(`${answer} ${tab}`.trim());
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [text, lines, typing, end, offer]);

  return [said, () => setSaid('')];
}

/** The line just added, for as long as its answer is lit. */
function useAdded(): readonly [number | null, (line: number) => void] {
  const [added, setAdded] = useState<number | null>(null);

  useEffect(() => {
    if (added === null) return undefined;
    const timer = window.setTimeout(() => setAdded(null), 1600);

    return () => window.clearTimeout(timer);
  }, [added]);

  return [added, setAdded];
}

/** Puts the caret in the box, or selects from one place in it to another. */
function select(field: HTMLTextAreaElement, from: number, to: number): void {
  field.focus({ preventScroll: true });
  field.setSelectionRange(from, to);
}

/** Writes at the caret as if it were typed, so undo takes it back. False where the browser cannot. */
const typeHere = (words: string): boolean =>
  Boolean(document.execCommand?.(words === '' ? 'delete' : 'insertText', false, words));

/**
 * A page for `Notepad` to draw, and for the buttons round it to act on.
 *
 * Its answers wait for the browser's clock and zone, so a server draws the words and no answers.
 */
export function useNotepad({ opening = '', rates = NO_RATES }: NotepadOptions = {}): NotepadPage {
  const writing = useWriting(opening, rates);
  const { text, lines, typing, end, offer, readClock, offerNothing } = writing;
  const [said, sayNothing] = useSaid(writing);
  const [added, light] = useAdded();
  const field = useRef<HTMLTextAreaElement>(null);

  /** Whether the last letter came from a keyboard that is still composing its word, as a phone's does. */
  const composing = useRef(false);

  function change(value: string, caret: number, typed = false): void {
    writing.change(value, caret, typed);
    sayNothing();
  }

  /** Writes from one place to the end of the page. A phone's keyboard is left where it is. */
  function write(from: number, words: string): void {
    if (field.current !== null && !onTouchScreen()) {
      select(field.current, from, text.length);
      if (typeHere(words)) return;
    }

    change(text.slice(0, from) + words, from + words.length);
  }

  function add(line: string): void {
    const kept = text.replace(/\s+$/u, '');

    write(kept.length, kept === '' ? line : `\n${line}`);
    light(kept === '' ? 0 : kept.split('\n').length);
  }

  function take(): void {
    if (offer === null || end === null || field.current === null) return;
    select(field.current, end, end);

    // Beside a word still being composed, only setRangeText ends it: after execCommand the next key writes over this.
    if (composing.current || !typeHere(offer)) {
      field.current.setRangeText(offer, end, end, 'end');
      field.current.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText', data: offer }),
      );
    }
  }

  const box: Sheet['box'] = {
    ref: field,
    value: text,
    onChange({ target, nativeEvent }) {
      const { inputType } = nativeEvent as InputEvent;

      composing.current = inputType === 'insertCompositionText';
      change(target.value, target.selectionStart, composing.current || inputType === 'insertText');
    },
    onKeyDown(event) {
      if (offer === null || event.nativeEvent.isComposing) return;

      if (event.key === 'Tab' && !event.shiftKey) {
        event.preventDefault();
        take();
      } else if (event.key === 'Escape') {
        offerNothing();
      }
    },
    onSelect({ currentTarget: { selectionStart, selectionEnd } }) {
      if (selectionStart !== end || selectionEnd !== end) offerNothing();
    },
    onMouseDown: offerNothing,
    onFocus: readClock,
    onBlur: offerNothing,
  };

  return {
    text,
    withAnswers: text
      .split('\n')
      .map((line, at) => (lines[at]?.answer ? `${line}\t${lines[at].answer}` : line))
      .join('\n'),
    add,
    clear: () => write(0, ''),
    sheet: { lines, typing, offer, added, said, box, take },
  };
}
