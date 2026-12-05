import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Notepad, useNotepad, type NotepadOptions } from './react';

// jsdom has no matchMedia for a test to answer.
window.matchMedia ??= () => ({ matches: false }) as MediaQueryList;

const RATES = { USD: 1, BDT: 125, SAR: 3.75 };

/** A notepad with the buttons a page has round it. */
function Sheet(options: NotepadOptions) {
  const page = useNotepad(options);

  return (
    <div>
      <button type="button" onClick={page.clear} disabled={page.text === ''}>
        Clear
      </button>
      <Notepad page={page} />
      <button type="button" onClick={() => void navigator.clipboard.writeText(page.withAnswers)}>
        Copy all
      </button>
      <button type="button" onClick={() => page.add('255 in hex')}>
        Add hex
      </button>
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('the notepad', () => {
  it('leaves answers out of the server’s render, and lights a line as it is added', async () => {
    const html = renderToString(<Sheet opening={'# Budget\n$20 + $5'} />);

    expect(html).toContain('# Budget');
    expect(html).toContain('data-part="heading"');
    expect(html).not.toContain('Copy $25, line 2');

    const user = userEvent.setup();

    render(<Sheet opening={'# Budget\n$20 + $5'} />);
    expect(await screen.findByRole('button', { name: 'Copy $25, line 2' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add hex' }));

    const added = screen.getByRole('button', { name: 'Copy 0xFF, line 3' });

    expect(added).toHaveAttribute('data-lit');
  });

  it('works out a line as it is typed, and reads it to a screen reader once typing pauses', () => {
    vi.useFakeTimers();

    try {
      render(<Sheet opening="" />);
      act(() => {
        vi.advanceTimersByTime(0);
      });

      const status = screen.getByRole('status');

      expect(status).toHaveTextContent('');

      const box = screen.getByLabelText('Your sums, one to a line');

      fireEvent.change(box, { target: { value: 'a = 100\na + 25%' } });

      expect(screen.getByRole('button', { name: 'Copy 100, line 1' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy 125, line 2' })).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(999);
      });
      expect(status).toHaveTextContent('');

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(status).toHaveTextContent('125');

      fireEvent.change(box, { target: { value: 'just a note' } });
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(status).toHaveTextContent('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('copies an answer in one press, and says when the clipboard refuses', async () => {
    const user = userEvent.setup();

    render(<Sheet opening={'৳45,000\n20% off 3,500'} />);

    const first = await screen.findByRole('button', { name: 'Copy ৳45,000, line 1' });

    await user.click(first);

    expect(await navigator.clipboard.readText()).toBe('৳45,000');

    const copied = screen.getByRole('button', { name: 'Copied ৳45,000, line 1' });

    expect(copied).toHaveAttribute('data-state', 'copied');

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('Denied.'));

    await user.click(screen.getByRole('button', { name: 'Copy 2,800, line 2' }));

    const failed = await screen.findByRole('button', { name: 'Not copied 2,800, line 2' });

    expect(failed).toHaveAttribute('data-state', 'failed');
  });
});

describe('how a line of the calculator goes on', () => {
  /** An empty sheet, and what the line being typed on it is offered. */
  async function emptySheet() {
    const user = userEvent.setup();
    const { container } = render(<Sheet opening="1 + 1" rates={RATES} />);

    await user.click(screen.getByRole('button', { name: 'Clear' }));

    return {
      user,
      container,
      box: screen.getByLabelText<HTMLTextAreaElement>('Your sums, one to a line'),
      offer: () => screen.queryByText('Tab')?.previousElementSibling ?? null,
    };
  }

  it('is offered in grey after the letter just typed, which is drawn dark', async () => {
    const { user, box, offer, container } = await emptySheet();

    await user.type(box, '500 ri');

    expect(offer()).toHaveTextContent('yal');
    expect(offer()?.parentElement).toHaveClass('bk-notepad-offer');
    expect(screen.getByText('ri')).toHaveAttribute('data-part', 'word');
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('is not offered on arrival, nor after a paste, a deletion, a moved caret, a click or leaving the box', async () => {
    const { user, box, offer } = await emptySheet();

    fireEvent.change(box, { target: { value: '500 ri' } });
    expect(offer()).toBeNull();

    await user.clear(box);
    await user.paste('500 ri');
    expect(box).toHaveValue('500 ri');
    expect(offer()).toBeNull();

    for (const otherwise of [
      () => user.keyboard('{Backspace}'),
      () => user.keyboard('{ArrowLeft}'),
      () => user.click(box),
      () => user.tab({ shift: true }),
    ]) {
      await user.clear(box);
      await user.type(box, '500 riy');
      expect(offer()).toHaveTextContent('al');

      await otherwise();
      expect(offer()).toBeNull();
    }
  });

  it('is taken with Tab, and Tab leaves the box where there is nothing to take', async () => {
    const { user, box, offer } = await emptySheet();

    await user.type(box, '500 ri');

    // The key belongs to a word that is still being composed.
    fireEvent.keyDown(box, { key: 'Tab', isComposing: true });
    expect(box).toHaveValue('500 ri');

    await user.tab();
    expect(box).toHaveValue('500 riyal');

    await user.keyboard(' ');
    expect(offer()).toHaveTextContent('in taka');

    await user.tab();
    expect(box).toHaveValue('500 riyal in taka');
    expect(box).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Copy ৳[\d,.]+, line 1$/ })).toBeInTheDocument();

    await user.tab();
    expect(box).not.toHaveFocus();
  });

  it('holds nobody in the box: Escape hides it for Tab, and Shift with Tab passes it by', async () => {
    const { user, box, offer } = await emptySheet();

    await user.type(box, '500 ri');
    await user.keyboard('{Escape}');
    expect(offer()).toBeNull();

    await user.tab();
    expect(box).not.toHaveFocus();

    await user.type(box, 'y');
    expect(offer()).toHaveTextContent('al');

    await user.tab({ shift: true });
    expect(box).not.toHaveFocus();
    expect(box).toHaveValue('500 riy');
  });

  it('is taken with a press, which leaves the caret in the box, and is not copied before that', async () => {
    const { user, box, offer } = await emptySheet();

    await user.type(box, '500 riyal ');
    await user.click(screen.getByRole('button', { name: 'Copy all' }));
    expect(await navigator.clipboard.readText()).toBe('500 riyal \tSAR 500');

    await user.type(box, 'i');

    const button = offer()?.parentElement as HTMLElement;

    // A press that is not stopped here would take the focus from the box.
    expect(fireEvent.mouseDown(button)).toBe(false);

    await user.click(button);
    expect(box).toHaveValue('500 riyal in taka');
    expect(box).toHaveFocus();
  });

  it('settles a word a phone’s keyboard is composing, in the middle of a page', async () => {
    const { user, box, offer } = await emptySheet();
    const typed = vi.fn(() => true);

    // It would leave the word open, for the next key to write over.
    Object.defineProperty(document, 'execCommand', { configurable: true, value: typed });

    try {
      fireEvent.input(box, {
        inputType: 'insertCompositionText',
        target: {
          value: 'Plot = 3 ka\n10 + 20',
          selectionStart: 'Plot = 3 ka'.length,
          selectionEnd: 'Plot = 3 ka'.length,
        },
      });
      await user.click(offer()?.parentElement as HTMLElement);

      expect(typed).not.toHaveBeenCalled();
      expect(box).toHaveValue('Plot = 3 katha\n10 + 20');
      expect(box.selectionStart).toBe('Plot = 3 katha'.length);
    } finally {
      Reflect.deleteProperty(document, 'execCommand');
    }
  });

  it('is said once typing stops, as whole words, and not where there is no Tab to press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      const { user, box } = await emptySheet();
      const touch = vi.spyOn(window, 'matchMedia');

      await user.type(box, 'Total = 100 taka{Enter}Total in do');
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('status')).toHaveTextContent('৳100 Press Tab for dollars.');

      touch.mockReturnValue({ matches: true } as MediaQueryList);
      await user.type(box, 'l');
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('status')).toHaveTextContent(/^৳100$/);
    } finally {
      vi.useRealTimers();
    }
  });
});
