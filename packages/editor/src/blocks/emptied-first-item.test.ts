// @vitest-environment happy-dom
// The first item of a list right under a line of text, emptied with Track Changes on (#1509):
// Markdown has no empty item there (`- Alpha⏎  - ` is `<h2>Alpha</h2>`). The keys take the item
// with the line break in front of it, or write a replacement of the unit where a decision would
// leave it empty. Every step's file is held to the format's oracle (`expectSound`: micromark reads
// it as its newest view, in every order of decisions), and the script to the suite's invariants.
import { expect, it } from 'vitest';
import { expectSound } from '../../../format/src/oracle.ts';
import { checkInvariants, runScript, type Step } from './script.ts';

const rows: [doc: string, keys: Step[], newest: string][] = [
  ['## Outdent⏎⏎- Alpha⏎  - [Gamma]⏎⏎## Owners', ['Backspace'], '## Outdent⏎⏎- Alpha⏎⏎## Owners'],
  [
    '- Alpha⏎  - Gamma‸⏎⏎## Owners',
    ['Backspace', 'Backspace', 'Backspace', 'Backspace', 'Backspace'],
    '- Alpha⏎⏎## Owners',
  ],
  ['- Alpha⏎  - [Gamma]⏎- Beta', ['Backspace'], '- Alpha⏎- Beta'],
  ['1. Alpha⏎   1. [Gamma]⏎2. Beta', ['Delete'], '1. Alpha⏎2. Beta'],
  // The review of #1503: Tab, `new ` typed, then `two` deleted.
  ['- one⏎- ‸two⏎- three⏎', ['Tab', { type: 'new ' }, 'Delete', 'Delete', 'Delete'], ''],
  [
    '- one⏎- ‸two⏎- three⏎',
    [
      'Tab',
      { type: 'new ' },
      'Shift-ArrowRight',
      'Shift-ArrowRight',
      'Shift-ArrowRight',
      'Backspace',
    ],
    '',
  ],
  ['- one⏎- ‸two⏎- three⏎', ['Tab', 'Delete', 'Delete', 'Delete'], ''],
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
