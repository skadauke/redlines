// @vitest-environment happy-dom
// Shift-Return in the empty paragraph that Return or ⌘↩ just opened does what Return does there
// (#2552): a hard break has nothing to break after in an empty paragraph, and Markdown can't write
// one there, so the key took nothing and said nothing, and a key typed is never a silent no-op. In
// each container, with Track Changes off and on, LF and CRLF: the file's bytes and the caret are
// Return's, and the script holds the suite's invariants (Undo all the way back gives the file).
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

// [where, the document, the key that opens the empty paragraph]
const places: [string, string, Step][] = [
  ['a paragraph at the top level, between two', 'Before.⏎⏎One two‸⏎⏎After.', 'Enter'],
  ['a paragraph at the end of the file', 'One two‸', 'Enter'],
  ['a paragraph, opened by ⌘↩', 'Before.⏎⏎One two‸⏎⏎After.', 'Mod-Enter'],
  ['a quote, with a paragraph after', '> One two‸⏎>⏎> After.', 'Enter'],
  ['a quote, opened by ⌘↩', '> One two‸', 'Mod-Enter'],
  ['a quote in a list item', '- > One two‸', 'Enter'],
  ['a callout', '> [!NOTE]⏎> One two‸', 'Enter'],
];

const R2 = '\r';
const both = (lf: string) =>
  [
    ['LF', lf],
    ['CRLF', lf.replaceAll('⏎', `${R2}⏎`)],
  ] as const;

describe('Shift-Return in the empty paragraph Return just opened: what Return does', () => {
  for (const [where, lf, opener] of places) {
    for (const [ending, doc] of both(lf)) {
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

// Two open paragraphs where Return itself writes wrong, and Shift-Return does nothing, as before
// (#2564's review): reaching Return there turned a harmless no-op into a wrong file.
describe('Shift-Return where Return writes wrong: nothing, as before', () => {
  // The paragraph ⌘↩ opened in a list item: Return there takes the ⌘↩ back and makes an item, and
  // Undo of that step leaves the open paragraph's line in the file (#2584).
  const items: [string, string][] = [
    ['a bullet item', '- One two‸⏎- After.'],
    ['the last item', '- One two‸'],
    ['a numbered item', '1. One two‸⏎2. After.'],
    ['a task item', '- [ ] One two‸⏎- [ ] After.'],
    ['a nested item', '- one⏎  - two‸'],
    ['a quoted item', '> - One two‸⏎> - After.'],
  ];
  for (const [where, lf] of items)
    for (const [ending, doc] of both(lf))
      for (const tc of [false, true]) {
        it(`⌘↩ in ${where}, then Shift-Return and Undo: the file as it was, ${ending}, Track Changes ${tc ? 'on' : 'off'}`, () => {
          const run = (keys: Step[], light = true) =>
            runScript({ name: where, doc, keys, tc, expect: {} }, { light });
          const opened = run(['Mod-Enter']);
          expect(run(['Mod-Enter', 'Shift-Enter']).caret).toBe(opened.caret);
          const undone = run(['Mod-Enter', 'Shift-Enter', 'Mod-z'], false);
          expect(undone.file).toBe(run([]).file);
          checkInvariants(undone);
        });
      }
  // The paragraph Shift-Return opens under a callout's head (#2018): a second Shift-Return as Return
  // would leave the callout and take its text out into a plain quote (#2585).
  for (const [ending, doc] of both('> [!NOTE]⏎> ‸One two⏎⏎After.'))
    for (const tc of [false, true]) {
      it(`Shift-Return twice at a callout's text start, then x: the text stays in the callout, ${ending}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const run = (keys: Step[], light = true) =>
          runScript({ name: 'callout', doc, keys, tc, expect: {} }, { light });
        const twice = run(['Shift-Enter', 'Shift-Enter', { type: 'x' }], false);
        // In the callout: the paragraph under its head, as one Shift-Return then x writes.
        expect(twice.file).toBe(run(['Shift-Enter', { type: 'x' }]).file);
        checkInvariants(twice);
      });
    }
});
