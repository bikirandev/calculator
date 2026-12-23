# @bikiran/calculator

A notepad that does the sums. You write each one on a line of its own, in ordinary words, and its answer appears beside it.

```text
# New office
Desks = 6 × $140           $840
Chairs = 6 × $85           $510
Delivery = $60             $60
Cost = sum                 $1,410
VAT = 5% of Cost           $70.50
Total = Cost + VAT         $1,480.50
```

[Try it on bikiran.com](https://www.bikiran.com/calculator).

## Install

```sh
npm install @bikiran/calculator
```

## Draw the notepad in React

It needs React 18 or later and nothing else.

```jsx
import { Notepad, useNotepad } from '@bikiran/calculator/react';
import '@bikiran/calculator/notepad.css';

export function Calculator() {
  const page = useNotepad({ opening: 'Rent = $1,500\nFood = $300\ntotal' });

  return (
    <>
      <Notepad page={page} />
      <button onClick={page.clear}>Clear</button>
    </>
  );
}
```

`page` is what is on the notepad, and what your own buttons can do to it.

| | |
| --- | --- |
| `page.text` | What is written on it |
| `page.withAnswers` | Each line with its answer after it, ready to copy |
| `page.add(line)` | Adds a line at the end |
| `page.clear()` | Empties it |

Undo works on both. `Notepad` also takes a `label`, a `placeholder`, a `describedBy` and a `className`.

## Work out a page anywhere

The engine is plain JavaScript, so it also runs on a server or in a script.

It runs in Node 16.6 and later, and in Chrome and Edge 92, Firefox 90 and Safari 15.4 and later. The notepad's tints need Chrome and Edge 111, Firefox 113 or Safari 16.2. Without them it still works.

```js
import { calculate } from '@bikiran/calculator';

calculate('Rent = $1,500\nFood = $300\ntotal').map((line) => line.answer);
// ['$1,500', '$300', '$1,800']
```

Each line comes back with its `answer`, or `null` where there is none, and its `spans`, which are the line cut into numbers, names, words and headings for you to colour.

`suggest(text, caret)` says how the line being typed probably goes on, or `null`: after `time in Lon` it says `don`.

## What it reads

| You write | It answers |
| --- | --- |
| `20% off 3,500` | 2,800 |
| `450 is what % of 600` | 75% |
| `$12/hour × 36 hours` | $432 |
| `50 GB / 100 Mbps` | 1 h 6 min 40 s |
| `5 ft 7 in in cm` | 170.18 cm |
| `15:00 UTC in Dhaka` | 21:00 |
| `days between 1 Jan 2026 and 16 Dec 2026` | 349 days |
| `255 in hex` | 0xFF |
| `1.2 lakh taka + 5%` | ৳1,26,000 |
| `3 katha in sq ft` | 2,160 sq ft |
| `১,২০০ টাকা + ১৫%` | ৳১,৩৮০ |

- **Names.** `Rent = 1,500` gives the line a name, and the lines below can use it.
- **Totals.** `total` adds the lines above it, up to a blank line or a heading. Where one of them is a sum it can't work out, the total has no answer either.
- **Going on.** A line that starts with `+`, `-`, `×` or `/` goes on from the answer above. Under a `total`, it changes that total.
- **Notes.** A line it can't work out has no answer, so headings, reminders and phone numbers can stand between the sums.
- **Rounding.** An answer shows up to four decimals, or two from a thousand up. So `1000.001` shows as 1,000. Small fractions can show more places.
- **Angles.** `sin 30` takes radians. `sin 30 deg` takes degrees.
- **Comments.** It skips what follows `//` on a line. For whole division, write `floor(10 / 3)`.

[examples.txt](src/examples.txt) has about 1,300 lines with the answer to each. If it gets one of yours wrong, [open an issue](https://github.com/bikirandev/calculator/issues) with the line and the answer you expected.

## Exchange rates

The package has none, because they change every day. Give it yours, as units of each currency for one US dollar, and it turns one currency into another. You can leave out `USD`. Its rate is then 1.

```js
const rates = { EUR: 0.92, GBP: 0.77 };

calculate('$500 in euros', { rates });
useNotepad({ rates });
```

It reads the currencies in `CURRENCIES`: BDT, USD, EUR, GBP, INR, AUD, CAD, SGD, JPY, CNY, MYR, AED, SAR and KWD. One without a rate can still be added up. Money it has no code for, such as `HK$500` or `500 Pakistani rupees`, has no answer.

`calculate` takes two more settings beside `rates`: `now`, the moment that `today` means, and `zone`, the reader's time zone, such as `Europe/London`. Left out, they are the clock's and the machine's.

## Colours

The notepad takes the colour of the text around it, on a light page or a dark one. Set any of these on it, or on anything that holds it:

| Property | Colours |
| --- | --- |
| `--notepad-accent` | Answers and the caret |
| `--notepad-text` | Words |
| `--notepad-quiet` | Quieter words, and what is offered next |
| `--notepad-lit` | Behind an answer you point at |
| `--notepad-line` | The line beside the answers |
| `--notepad-ground` | Behind the answers |
| `--notepad-font` | The typeface |

## Licence

[MIT](LICENSE). Made by [Bikiran](https://www.bikiran.com).
