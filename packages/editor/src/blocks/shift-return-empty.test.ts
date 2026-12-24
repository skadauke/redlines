// @vitest-environment happy-dom
// Shift-Return in the empty paragraph that Return or ⌘↩ just opened does what Return does there
// (#2552): a hard break has nothing to break after in an empty paragraph, and Markdown can't write
// one there, so the key took nothing and said nothing, and a key typed is never a silent no-op. In
// each container, with Track Changes off and on, LF and CRLF: the file's bytes and the caret are
// Return's, and the script holds the suite's invariants (Undo all the way back gives the file).
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

const R = '\r';
const crlf = (doc: string) => doc.replaceAll('⏎', `${R}⏎`);

// [where, the document, the key that opens the empty paragraph]
const places: [string, string, Step][] = [
  ['a paragraph at the top level, between two', 'Before.⏎⏎One two‸⏎⏎After.', 'Enter'],
  ['a paragraph at the end of the file', 'One two‸', 'Enter'],
  ['a paragraph, opened by ⌘↩', 'Before.⏎⏎One two‸⏎⏎After.', 'Mod-Enter'],
  ['an item, opened by ⌘↩', '- One two‸⏎- After.', 'Mod-Enter'],
  ['the last item, opened by ⌘↩', '- One two‸', 'Mod-Enter'],
  ['a nested item, opened by ⌘↩', '- one⏎  - two‸', 'Mod-Enter'],
  ['a quote, with a paragraph after', '> One two‸⏎>⏎> After.', 'Enter'],
  ['a quote, opened by ⌘↩', '> One two‸', 'Mod-Enter'],
  ['a quoted item, opened by ⌘↩', '> - One two‸⏎> - After.', 'Mod-Enter'],
  ['a callout', '> [!NOTE]⏎> One two‸', 'Enter'],
];

describe('Shift-Return in the empty paragraph Return just opened: what Return does', () => {
  for (const [where, lf, opener] of places) {
    for (const [ending, doc] of [
      ['LF', lf],
      ['CRLF', crlf(lf)],
    ] as const) {
      for (const tc of [false, true]) {
        it(`${where}, ${ending}, Track Changes ${tc ? 'on' : 'off'}`, () => {
          const run = (key: Step) =>
            runScript({ name: where, doc, keys: [opener, key], tc, expect: {} });
          const opened = runScript(
            { name: where, doc, keys: [opener], tc, expect: {} },
            { light: true },
          );
          const shifted = run('Shift-Enter');
          const returned = runScript(
            { name: where, doc, keys: [opener, 'Enter'], tc, expect: {} },
            {
              light: true,
            },
          );
          // Not a no-op: the key took the file or the caret somewhere.
          expect(shifted.caret).not.toBe(opened.caret);
          expect(shifted.file).toBe(returned.file);
          expect(shifted.caret).toBe(returned.caret);
          expect(shifted.refusals).toEqual(returned.refusals);
          checkInvariants(shifted);
        });
      }
    }
  }
});
