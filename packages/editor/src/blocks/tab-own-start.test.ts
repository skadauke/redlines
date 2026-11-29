// @vitest-environment happy-dom
// Tab and Shift-Tab at the very start of an item's text, with Track Changes on, after a letter was
// typed there (#1444): the letter's insertion starts the item, after the indent change's opener, and
// every later Tab or Shift-Tab is written as an indent change that keeps the insertion where it is
// (format §2.6, "Your own pending changes don't count"), not widened to a replacement of the list
// written inside the last one. Every script is held to the suite's invariants: micromark reads the
// file as it reads the newest view, every order of decisions agrees, and Undo gives back each step.
// An item that is all your own text is still widened: rejecting the text would leave an empty
// nested item, which Markdown reads otherwise.

import { newestView } from '@redlines/format';
import { expectSound } from '../../../format/src/oracle.ts';
import { expect, it } from 'vitest';
import { checkInvariants, invariantProblems, runScript, type Script, type Step } from './script.ts';

/** The keys, and whether the item ends indented. */
const KEYS: [string, Step[], boolean][] = [
  [
    'Tab, a letter, Shift-Tab, a letter, Tab',
    ['Tab', { type: 'a' }, 'Shift-Tab', { type: 'n' }, 'Tab'],
    true,
  ],
  [
    'Tab, a letter, then Shift-Tab and Tab twice',
    ['Tab', { type: 'a' }, 'Shift-Tab', 'Tab', 'Shift-Tab', 'Tab'],
    true,
  ],
  ['a letter, then Tab, Shift-Tab and Tab', [{ type: 'a' }, 'Tab', 'Shift-Tab', 'Tab'], true],
  [
    'the keys twice, quickly',
    [
      'Tab',
      { type: 'a' },
      'Shift-Tab',
      { type: 'n' },
      'Tab',
      { type: 'd' },
      'Shift-Tab',
      { type: 'e' },
    ],
    false,
  ],
];

/** A list, with the text of the item the keys are pressed in. */
const LISTS: [string, string, string][] = [
  ['bullets', '- one⏎- ‸two⏎- three⏎', 'two'],
  ['a sublist', '- one⏎  - a⏎  - ‸b⏎- two⏎', 'b'],
  ['star bullets', '* one⏎* ‸two⏎', 'two'],
];

for (const [list, doc, text] of LISTS) {
  for (const [keys, steps, indented] of KEYS) {
    it(`${keys}, at the start of an item of ${list}: one indent change, never a replacement`, () => {
      const script: Script = { name: `${list}: ${keys}`, doc, keys: steps, tc: true, expect: {} };
      const result = runScript(script);
      checkInvariants(result);
      // Every state on the way, not only the last: each reads alike in every order of decisions,
      // and every state of them as its newest view.
      result.steps.forEach((step, i) => expectSound(`${script.name}, step ${i + 1}`, step.after));
      const body = result.file.replace(/<!-- redlines[^]*$/, '');
      expect(body, script.name).not.toContain('<!--sub');
      expect(body.match(/<!--fmt /g)?.length ?? 0, script.name).toBeLessThanOrEqual(1);
      // The item reads with every letter typed in front of its text, indented as the keys left it.
      const letters = steps.flatMap((step) =>
        typeof step === 'object' && 'type' in step ? [step.type] : [],
      );
      const line = newestView(result.file)
        .text.split('\n')
        .find((at) => at.endsWith(text));
      expect(line, script.name).toBeDefined();
      expect(line!.slice(0, -text.length).endsWith(letters.join('')), script.name).toBe(true);
      const start = doc.split('⏎').find((at) => at.includes('‸'))!;
      const lead = (at: string) => /^ */.exec(at)![0].length;
      expect(lead(line!) > lead(start), script.name).toBe(indented);
    }, 60_000);
  }
}

/**
 * A task's box and a number other than 1 read otherwise: those items are widened, as before, or
 * refused where they were (a key that can't go further), and every state reads alike.
 */
for (const [list, doc] of [
  ['tasks', '- [ ] one⏎- [ ] ‸two⏎'],
  ['numbers', '1. one⏎2. ‸two⏎3. three⏎'],
] as const) {
  for (const [keys, steps] of KEYS) {
    it(`${keys}, at the start of an item of ${list}: sound in every order`, () => {
      const name = `${list}: ${keys}`;
      const problems = invariantProblems(
        runScript({ name, doc, keys: steps, tc: true, expect: {} }),
      );
      for (const [invariant, found] of Object.entries(problems)) {
        expect(found, `${name}: ${invariant}`).toEqual([]);
      }
    }, 60_000);
  }
}

it('keeps a CRLF file CRLF', () => {
  const script: Script = {
    name: 'CRLF',
    doc: '- one\r⏎- ‸two\r⏎- three\r⏎',
    keys: ['Tab', { type: 'a' }, 'Shift-Tab', 'Tab'],
    tc: true,
    expect: {},
  };
  const result = runScript(script);
  checkInvariants(result);
  const body = result.file.replace(/<!-- redlines[^]*$/, '');
  expect(body).toContain('<!--fmt ');
  expect(/(^|[^\r])\n/.test(body.replace(/\n+$/, ''))).toBe(false);
}, 60_000);

/** An item that is all your own text: indenting it would leave an empty item where it's rejected. */
const OWN_ITEMS: [string, string, Step[]][] = [
  ['an empty item filled', '- one⏎- ‸⏎- three⏎', [{ type: 'new' }, 'Tab']],
  ['an empty numbered item filled', '1. one⏎2. ‸⏎3. three⏎', [{ type: 'new' }, 'Tab']],
  [
    'an item whose text you typed over',
    '- one⏎- ‸two⏎',
    [{ type: 'new ' }, 'Delete', 'Delete', 'Delete', 'Tab'],
  ],
];

for (const [name, doc, steps] of OWN_ITEMS) {
  it(`${name}, then Tab: written as a replacement, which reads alike in every order`, () => {
    const script: Script = { name, doc, keys: steps, tc: true, expect: {} };
    const result = runScript(script);
    checkInvariants(result);
    // (The states the typing makes before the Tab are typing's own.)
    expectSound(`${name}, after Tab`, result.file);
    expect(result.file).toContain('<!--sub');
  }, 60_000);
}
