// @vitest-environment happy-dom
// Tab, a letter, Backspace, then Shift-Tab (or Tab) at an item's start, with Track Changes on
// (#1515). Backspace of the author's own letter leaves the caret right after the item's marker, in
// front of the hidden opener of the item's pending indent, where the view draws it at the item's
// text. The keys read the caret there as at the text, as they do right after it: Shift-Tab takes
// the pending indent back, and no key edits the marker's line as if the item were empty, which ran
// the next item into it. Every step's file is held to the format's oracle (`expectSound`: it reads
// as its newest view, in every order of decisions), and the script to the suite's invariants.
import { expect, it } from 'vitest';
import { expectSound } from '../../../format/src/oracle.ts';
import { checkInvariants, runScript, type Step } from './script.ts';

const rows: [doc: string, keys: Step[], newest: string][] = [
  // The issue's two orders.
  ['- one⏎- ‸two⏎- three', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], '- one⏎- two⏎- three'],
  ['- one⏎- ‸two⏎- three', [{ type: 'a' }, 'Tab', 'Backspace', 'Shift-Tab'], '- one⏎- two⏎- three'],
  // Tab again, from the same place.
  [
    '- one⏎  - a⏎- ‸two⏎- three',
    ['Tab', { type: 'x' }, 'Backspace', 'Tab'],
    '- one⏎  - a⏎    - two⏎- three',
  ],
  // A numbered list, and a list in a quote.
  ['1. one⏎2. ‸two⏎3. three', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], ''],
  ['> - one⏎> - ‸two⏎> - three', ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'], ''],
  // A word, not a letter, and the outdent of an item nested before the keys.
  [
    '- one⏎  - ‸two⏎- three',
    [{ type: 'ab' }, 'Backspace', 'Backspace', 'Shift-Tab'],
    '- one⏎- two⏎- three',
  ],
];

for (const [doc, keys, newest] of rows) {
  it(`${doc} ${JSON.stringify(keys)}`, () => {
    const result = runScript({
      name: doc,
      doc,
      keys,
      tc: true,
      expect: newest === '' ? {} : { newest },
    });
    checkInvariants(result);
    for (const step of result.steps) expectSound(`${doc} ${JSON.stringify(step.step)}`, step.after);
    expect(result.refusals).toEqual([]);
  });
}

it("beside another person's pending insertion in the item", () => {
  const doc = '- one⏎- ‸two<ins> more</ins>⏎- three';
  const keys: Step[] = ['Tab', { type: 'a' }, 'Backspace', 'Shift-Tab'];
  const result = runScript({ name: doc, doc, keys, tc: true, others: 'bo', expect: {} });
  checkInvariants(result);
  for (const step of result.steps) expectSound(`${doc} ${JSON.stringify(step.step)}`, step.after);
  expect(result.refusals).toEqual([]);
});
