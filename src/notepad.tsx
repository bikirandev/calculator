'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';

import type { Line } from './index';
import type { NotepadPage } from './use-notepad';

export interface NotepadProps {
  /** The page to draw, from `useNotepad`. */
  readonly page: NotepadPage;

  /** What a screen reader calls the text box. */
  readonly label?: string;

  /** What an empty page says. */
  readonly placeholder?: string;

  /** The id of an element that says how the notepad is used. */
  readonly describedBy?: string;
  readonly className?: string;
}

/**
 * The notepad calculator: sums written as notes, one to a line, each with its answer beside it.
 *
 * **The words are drawn twice.** What is typed in is a plain text box whose own letters are clear, so
 * typing, selecting and undo are the browser's. The same words are drawn beneath it in colour, each
 * line with its answer.
 *
 * **How the line goes on** is offered after the letter just typed, and is on the page only once it is
 * taken.
 */
export function Notepad({
  page: { sheet },
  label = 'Your sums, one to a line',
  placeholder = 'Type a sum',
  describedBy,
  className,
}: NotepadProps): ReactElement {
  return (
    <div className={className === undefined ? 'bk-notepad' : `bk-notepad ${className}`}>
      <div aria-hidden className="bk-notepad-ground" />

      {/* What is typed in: its own letters are clear, and the ones drawn beneath are read. */}
      <textarea
        {...sheet.box}
        onScroll={(event) => {
          event.currentTarget.scrollTop = 0;
        }}
        aria-autocomplete="inline"
        aria-label={label}
        aria-describedby={describedBy}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        className="bk-notepad-box"
      />

      <div className="bk-notepad-rows">
        {sheet.lines.map((line, at) => (
          <Row
            key={at}
            line={line}
            number={at + 1}
            offer={at === sheet.typing ? sheet.offer : null}
            lit={at === sheet.added}
            onTake={sheet.take}
          />
        ))}
      </div>

      <p role="status" className="bk-notepad-said">
        {sheet.said}
      </p>
    </div>
  );
}

/** A line as it is drawn: its words in colour, how it goes on while it is typed, and its answer. */
function Row({
  line,
  number,
  offer,
  lit,
  onTake,
}: {
  readonly line: Line;
  readonly number: number;
  readonly offer: string | null;
  readonly lit: boolean;
  readonly onTake: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);

  // The line just added is found with its answer lit, wherever the page has grown to.
  useEffect(() => {
    if (lit) row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [lit]);

  return (
    <div ref={row} className="bk-notepad-row">
      <div aria-hidden className="bk-notepad-words">
        {line.spans.map(({ text, part }, at) => {
          // What was just typed is drawn dark, so what is offered stands apart from it.
          const typed = offer !== null && at === line.spans.length - 1;

          return (
            <span key={at} data-part={typed ? 'word' : part}>
              {text}
            </span>
          );
        })}
        {offer === null ? null : <Offer words={offer} onTake={onTake} />}
      </div>
      {line.answer === null ? null : (
        <Answer key={line.answer} value={line.answer} line={number} lit={lit} />
      )}
    </div>
  );
}

/** How the line goes on, in grey with the key that takes it; on a touch screen, a pill to tap. */
function Offer({ words, onTake }: { readonly words: string; readonly onTake: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      // The box keeps the focus, and a phone its keyboard.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onTake}
      className="bk-notepad-offer"
    >
      <span>{words}</span>
      <kbd>Tab</kbd>
    </button>
  );
}

const SAYS = { idle: 'Copy', copied: 'Copied', failed: 'Not copied' } as const;

/** A line's answer, which is also the button that copies it. */
function Answer({
  value,
  line,
  lit,
}: {
  readonly value: string;
  readonly line: number;
  readonly lit: boolean;
}) {
  const [state, setState] = useState<keyof typeof SAYS>('idle');

  useEffect(() => {
    if (state === 'idle') return undefined;
    const timer = window.setTimeout(() => setState('idle'), 1500);

    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={`${SAYS[state]} ${value}, line ${line}`}
      data-state={state}
      data-lit={lit || undefined}
      className="bk-notepad-answer"
    >
      {state === 'idle' ? (
        value
      ) : (
        <>
          <svg aria-hidden viewBox="0 0 24 24">
            {state === 'copied' ? (
              <path d="M4 12l5 5L20 6" />
            ) : (
              <>
                <path d="M18 6L6 18" />
                <path d="M6 6l12 12" />
              </>
            )}
          </svg>
          {SAYS[state]}
        </>
      )}
    </button>
  );
}
