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
  #count = 0;

  /** How many amounts it is the sum of. */
  get count(): number {
    return this.#count;
  }

  push(item: Amount, stands: number): void {
    this.#items.push(item);
    this.#count += stands;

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

/** The kind of unit that a plain number was packed in (`25 x 50 kg`), or `''`. */
const packedKind = ({ packs }: Amount): string => (packs === undefined ? '' : shape(packs));

/** A packed amount with its unit: the 1,250 of `25 x 50 kg` is 1,250 kg. */
const unpacked = (item: Amount): Amount =>
  item.packs === undefined ? item : amount(item.n, item.packs, lakhFlag(item));

export class Tally {
  incomplete = false;
  readonly #all = new Sum();
  readonly #money = new Sum();
  readonly #plain = new Sum();

  /** All of them, the packed ones with their units. */
  readonly #unpacked = new Sum();
  readonly #kinds = new Set<string>();

  /** What the plain numbers were packed in. */
  readonly #packed = new Set<string>();
  #seen = 0;

  /**
   * The sum of a block's answers and how many they are, money or plain numbers alone where kinds differ. The last one
   * is never taken in for good, because the next line may go on from it and stand in its place.
   */
  of(entries: readonly Entry[]): { readonly total: Value; readonly count: number } {
    if (this.incomplete) return none();
    for (; this.#seen < entries.length - 1; this.#seen += 1) {
      const entry = entries[this.#seen];
      const item = counted(entry);

      if (entry !== undefined && item !== null) this.#take(item, entry.stands);
    }

    const entry = entries[entries.length - 1];
    const last = counted(entry);
    const stands = entry === undefined || last === null ? 0 : entry.stands;
    const kind = last === null ? '' : shape(last.terms);
    const isPlain = last !== null && kind === '';
    const isMoney = kind === 'money1';
    const kinds = this.#kinds.size + (kind === '' || this.#kinds.has(kind) ? 0 : 1);
    const all = this.#all.count + stands;
    const money = this.#money.count + (isMoney ? stands : 0);
    const plain = this.#plain.count + (isPlain ? stands : 0);

    if (all === 0) return none();
    if (kinds === 0 || (kinds === 1 && (money > 0 || plain === 0))) {
      return { total: this.#all.with(last), count: all };
    }

    if (money > 0) return { total: this.#money.with(isMoney ? last : null), count: money };
    if (plain === 0) return none();

    const packed = isPlain ? new Set([...this.#packed, packedKind(last)]) : this.#packed;

    if (packed.size === 1 && packed.has('')) {
      return { total: this.#plain.with(isPlain ? last : null), count: plain };
    }

    // `25 x 50 kg` beside `150 kg` is more of the same. A price for some days beside days, or a packed amount beside
    // what it isn't packed in, can be read in two ways.
    const [only = ''] = kind === '' ? this.#kinds : [kind];

    return kinds === 1 && packed.size === 1 && packed.has(only) && only !== 'time1'
      ? { total: this.#unpacked.with(last === null ? null : unpacked(last)), count: all }
      : none();
  }

  #take(item: Amount, stands: number): void {
    const kind = shape(item.terms);

    this.#all.push(item, stands);
    this.#unpacked.push(unpacked(item), stands);
    if (kind === '') {
      this.#plain.push(item, stands);
      this.#packed.add(packedKind(item));
    } else {
      this.#kinds.add(kind);
    }

    if (kind === 'money1') this.#money.push(item, stands);
  }
}
