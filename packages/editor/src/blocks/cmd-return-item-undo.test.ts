// @vitest-environment happy-dom
// Undo after Return in the paragraph ⌘↩ opened in a list item gives that paragraph back, open
// (#2584): Return there takes the ⌘↩ back and makes a new item in one step, and Undo of that step
// gave the paragraph's line back as the file's, a stray blank line that made the list loose
// (`- One two⏎⏎  ⏎- After.`), and the next key wrote an empty paragraph. Every kind of item, LF and
// CRLF, Track Changes off and on; each script holds the suite's invariants.
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

const R = '\r';
const both = (lf: string) =>
  [
    ['LF', lf],
    ['CRLF', lf.replaceAll('⏎', `${R}⏎`)],
  ] as const;

const items: [string, string][] = [
  ['a bullet item', '- One two‸⏎- After.'],
  ['the last item', '- One two‸'],
  ['a numbered item', '1. One two‸⏎2. After.'],
  ['a task item', '- [ ] One two‸⏎- [ ] After.'],
  ['a nested item', '- one⏎  - two‸'],
  ['a quoted item', '> - One two‸⏎> - After.'],
];

describe('Undo after Return in the paragraph ⌘↩ opened in an item (#2584)', () => {
  for (const [where, lf] of items)
    for (const [ending, doc] of both(lf))
      for (const tc of [false, true]) {
        const name = `${where}, ${ending}, Track Changes ${tc ? 'on' : 'off'}`;
        const run = (keys: Step[], light = true) =>
          runScript({ name, doc, keys, tc, expect: {} }, { light });
        it(`${name}: ⌘↩ ↩ ⌘Z is ⌘↩, the paragraph open`, () => {
          const undone = run(['Mod-Enter', 'Enter', 'Mod-z'], false);
          const opened = run(['Mod-Enter']);
          expect(undone.file).toBe(opened.file);
          expect(undone.caret).toBe(opened.caret);
          checkInvariants(undone);
        });
        it(`${name}: a key after the Undo acts in the open paragraph`, () => {
          for (const key of ['Enter', 'Backspace', { type: 'x' }] as Step[]) {
            const after = run(['Mod-Enter', 'Enter', 'Mod-z', key]);
            expect(after.file, JSON.stringify(key)).toBe(run(['Mod-Enter', key]).file);
            expect(after.caret, JSON.stringify(key)).toBe(run(['Mod-Enter', key]).caret);
          }
        });
        it(`${name}: Redo gives the new item back`, () => {
          const redone = run(['Mod-Enter', 'Enter', 'Mod-z', 'Mod-Shift-z'], false);
          expect(redone.file).toBe(run(['Mod-Enter', 'Enter']).file);
          checkInvariants(redone);
        });
      }
});
