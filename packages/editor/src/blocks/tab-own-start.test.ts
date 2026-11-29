// @vitest-environment happy-dom
// Tab and Shift-Tab at the very start of an item's text, with Track Changes on, after a letter was
// typed there (#1444): the letter's insertion starts the item, after the indent change's opener, and
// every later Tab or Shift-Tab is written as an indent change that keeps the insertion where it is
// (format §2.6, "Your own pending changes don't count"), not widened to a replacement of the list
// written inside the last one. Every script is held to the suite's invariants: micromark reads the
// file as it reads the newest view, every order of decisions agrees, and Undo gives back each step.

import { expect, it } from 'vitest';
import { checkInvariants, runScript, type Script, type Step } from './script.ts';

const KEYS: [string, Step[]][] = [
  [
    'Tab, a letter, Shift-Tab, a letter, Tab',
    ['Tab', { type: 'a' }, 'Shift-Tab', { type: 'n' }, 'Tab'],
  ],
  [
    'Tab, a letter, then Shift-Tab and Tab twice',
    ['Tab', { type: 'a' }, 'Shift-Tab', 'Tab', 'Shift-Tab', 'Tab'],
  ],
  ['a letter, then Tab and Shift-Tab', [{ type: 'a' }, 'Tab', 'Shift-Tab', 'Tab']],
  [
    'the keys three times, quickly',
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
  ],
];

const LISTS: [string, string][] = [
  ['bullets', '- one⏎- ‸two⏎- three⏎'],
  ['a sublist', '- one⏎  - a⏎  - ‸b⏎- two⏎'],
  ['tasks', '- [ ] one⏎- [ ] ‸two⏎'],
];

for (const [list, doc] of LISTS) {
  for (const [keys, steps] of KEYS) {
    it(`${keys}, at the start of an item of ${list}: one indent change, never a replacement`, () => {
      const script: Script = { name: `${list}: ${keys}`, doc, keys: steps, tc: true, expect: {} };
      const result = runScript(script);
      checkInvariants(result);
      const body = result.file.replace(/<!-- redlines[^]*$/, '');
      expect(body, script.name).not.toContain('<!--sub');
      expect(body.match(/<!--fmt /g)?.length ?? 0, script.name).toBeLessThanOrEqual(1);
      // Every letter is in the item it was typed in.
      const typed = steps.filter((step) => typeof step === 'object' && 'type' in step);
      for (const step of typed)
        expect(result.caret, script.name).toContain((step as { type: string }).type);
    }, 60_000);
  }
}
