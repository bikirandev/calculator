/**
 * The names that a page's lines have. The longest one that stands at a place is found by walking the letters there
 * once, however many names there are: a page may have thousands, and somebody else may have written it.
 */

/** One step from a letter: the letters that every name below it goes on with, and the name that ends here, if any. */
interface Step {
  label: string;
  name: string | undefined;
  next: Map<string, Step>;
}

const step = (label: string, name?: string): Step => ({ label, name, next: new Map() });

export class Names {
  readonly #root = step('');

  get isEmpty(): boolean {
    return this.#root.next.size === 0;
  }

  /** Adds a name, which is found however its letters are written. */
  add(name: string): void {
    const letters = inSmallLetters(name);
    let here = this.#root;
    let at = 0;

    while (at < letters.length) {
      const below = here.next.get(letters.charAt(at));

      if (below === undefined) {
        here.next.set(letters.charAt(at), step(letters.slice(at), name));

        return;
      }

      let same = 1;

      while (
        same < below.label.length &&
        below.label.charCodeAt(same) === letters.charCodeAt(at + same)
      ) {
        same += 1;
      }

      if (same < below.label.length) {
        // The two names part within the step, which is cut in two there.
        const rest: Step = { label: below.label.slice(same), name: below.name, next: below.next };

        below.label = below.label.slice(0, same);
        below.name = undefined;
        below.next = new Map([[rest.label.charAt(0), rest]]);
      }

      here = below;
      at += same;
    }

    here.name = name;
  }

  /** The longest name that `text`, `inSmallLetters`, goes on with from `at`, and that `fits` there. */
  longest(
    text: string,
    at: number,
    fits: (name: string, end: number) => boolean,
  ): string | undefined {
    let here = this.#root;
    let end = at;
    let found: string | undefined;

    for (;;) {
      const below = here.next.get(text.charAt(end));

      if (below === undefined || !text.startsWith(below.label, end)) return found;
      here = below;
      end += below.label.length;
      if (here.name !== undefined && fits(here.name, end)) found = here.name;
    }
  }
}

/**
 * A text in small letters, each where it was: one that would become two, as İ does, stays as it is. Greek's sigma has
 * one small letter here, where it has another at the end of a word.
 */
export function inSmallLetters(text: string): string {
  const small = text.toLowerCase();
  const inPlace =
    small.length === text.length
      ? small
      : Array.from(text, (letter) => {
          const one = letter.toLowerCase();

          return one.length === letter.length ? one : letter;
        }).join('');

  return inPlace.replace(/ς/gu, 'σ');
}
