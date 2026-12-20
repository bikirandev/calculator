/**
 * What the answers of a block come to, kept as they come, so that a page with a `total` under every line reads none of
 * them twice.
 */

import type { Entry } from './context';
import { add, amount, isAmount, lakhFlag, none, shape, type Amount, type Value } from './values';

/** Amounts in their order, and their sum as far as somebody asked for it. */
class Sum {
  readonly #items: Amount[] = [];
  #head: Amount | undefined;
  #total: Value | null = null;
  #added = 0;

  get length(): number {
    return this.#items.length;
  }

  push(item: Amount): void {
    this.#items.push(item);

    // A sum is shown as its first amount with a unit is, so the figures before that are added to it again.
    if (this.#head === undefined || (this.#head.terms.length === 0 && item.terms.length > 0)) {
      this.#head = item;
      this.#total = null;
      this.#added = 0;
    }
  }

  /** The sum of them, and of one more. */
  with(more: Amount | null): Value {
    if (more !== null && (this.#head === undefined || (this.#head.terms.length === 0 && more.terms.length > 0))) {
      return add(this.#items.reduce<Value>((sum, item) => add(sum, item, 1), begin(more)), more, 1);
    }

    let total = this.#total ?? begin(this.#head ?? none());

    for (; this.#added < this.#items.length; this.#added += 1) {
      total = add(total, this.#items[this.#added] ?? none(), 1);
      this.#total = total;
    }

    return more === null ? total : add(total, more, 1);
  }
}

const begin = (head: Amount): Value =>
  amount(0, head.terms, lakhFlag(head, undefined, head.spoken === true));

const counted = (entry: Entry | undefined): Amount | null =>
  entry !== undefined && !entry.total && !entry.used && isAmount(entry.value) ? entry.value : null;

export class Tally {
  readonly #all = new Sum();
  readonly #money = new Sum();
  readonly #plain = new Sum();
  readonly #kinds = new Set<string>();
  #seen = 0;

  /**
   * The sum of a block's answers and how many they are, money or plain numbers alone where kinds differ. The last one
   * is never taken in for good, because the next line may go on from it and stand in its place.
   */
  of(entries: readonly Entry[]): { readonly total: Value; readonly count: number } {
    for (; this.#seen < entries.length - 1; this.#seen += 1) {
      const item = counted(entries[this.#seen]);

      if (item !== null) this.#take(item);
    }

    const last = counted(entries[entries.length - 1]);
    const kind = last === null ? '' : shape(last.terms);
    const isPlain = last !== null && kind === '';
    const isMoney = kind === 'money1';
    const kinds = this.#kinds.size + (kind === '' || this.#kinds.has(kind) ? 0 : 1);
    const money = this.#money.length + (isMoney ? 1 : 0);
    const plain = this.#plain.length + (isPlain ? 1 : 0);

    if (this.#all.length === 0 && last === null) return none();
    if (kinds === 0 || (kinds === 1 && (money > 0 || plain === 0))) {
      return { total: this.#all.with(last), count: this.#all.length + (last === null ? 0 : 1) };
    }

    if (money > 0) return { total: this.#money.with(isMoney ? last : null), count: money };
    if (plain > 0) return { total: this.#plain.with(isPlain ? last : null), count: plain };

    return none();
  }

  #take(item: Amount): void {
    const kind = shape(item.terms);

    this.#all.push(item);
    if (kind === '') this.#plain.push(item);
    else this.#kinds.add(kind);
    if (kind === 'money1') this.#money.push(item);
  }
}
