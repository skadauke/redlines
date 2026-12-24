// @vitest-environment happy-dom
// A space, Return and a word in an item of a list in a quote (#2534, #2331): the word goes where the
// caret is, at the start of the new item's text, in front of the space the Return carried down. The
// letter that #2429 moves past an item's marker is one typed in front of the marker, not after it.

import { newestView } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { runScript } from '../blocks/script.ts';

const KINDS: [string, string, string][] = [
  ['bullets', '- ', '- '],
  ['numbers', '1. ', '2. '],
  ['tasks', '- [ ] ', '- [ ] '],
];

describe('a word typed after a space and Return in an item in a quote (#2534)', () => {
  for (const [name, first, second] of KINDS)
    for (const tc of [false, true])
      it(`${name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const third = first === '1. ' ? '3. ' : first;
        const doc = `> ${first}one\n> ${second}two‸ words here\n> ${third}three\n`;
        const run = runScript(
          { name, doc, keys: [{ type: ' ' }, 'Enter', { type: 'Click' }], tc, expect: {} },
          { light: true },
        );
        const lines = newestView(run.file).text.split('\n');
        const next = second === '2. ' ? '3. ' : second;
        expect(lines, run.file).toContain(`> ${next}Click words here`);
      });
});

// Where the caret is in an item's markers or a task's box, the letter goes to the start of the
// item's text, as #2429 has it; past them and their one space, where the caret is (#2540's read).
describe('a letter typed in or after an item’s markers in a quote', () => {
  const ROWS: [string, string][] = [
    ['> - ‸[ ] task', '> - [ ] xtask'],
    ['> - [‸ ] task', '> - [ ] xtask'],
    ['> - [ ] ‸ words', '> - [ ] x words'],
    ['> - ‸- two', '> - - xtwo'],
    ['> - - ‸ two', '> - - x two'],
    ['>   - ‸ two', '>   - x two'],
    ['> 1) ‸ two', '> 1) x two'],
    ['> 1‸) two', '> 1) xtwo'],
    ['> -\t‸ two', '> -\tx two'],
    ['> ‸- two', '> - xtwo'],
  ];
  for (const [doc, want] of ROWS)
    for (const tc of [false, true])
      it(`\`${doc}\`, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const run = runScript(
          { name: doc, doc: `> - one\n${doc}\n`, keys: [{ type: 'x' }], tc, expect: {} },
          { light: true },
        );
        expect(newestView(run.file).text.split('\n'), run.file).toContain(want);
      });
});
