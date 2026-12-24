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
