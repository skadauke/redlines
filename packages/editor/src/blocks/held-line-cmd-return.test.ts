// @vitest-environment happy-dom
// ⌘↩ on the line Shift-Return holds open at a block's end (#2446): the held line, a no-break space
// the file never gets, is taken back, as Return takes it back, and ⌘↩ does from the end of the
// text what it does there alone, in one step to undo: never written into the file, and never a key
// that does nothing (#2449's review). Every row holds the script invariants, Undo's included.
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

// [shape, the document, whose marks are there, why the render invariant is skipped]
const HTML = 'a text that a marker starts is read as HTML, before the keys too';
const SHAPES: [string, string, string?, string?][] = [
  ['an item', '- One‸⏎- Next'],
  ['a nested item', '- Top⏎  - One‸⏎  - Next'],
  ['a task', '- [ ] One‸⏎- [ ] Next'],
  ['an item in a quote', '> - One‸⏎> - Next'],
  ['the last item of the file', '- Zero⏎- One‸'],
  ['the last item of the file, a final line break', '- Zero⏎- One‸⏎'],
  ['a paragraph', 'One‸⏎⏎After.'],
  ['a quote', '> One‸⏎⏎After.'],
  ['the last paragraph of the file', 'Before.⏎⏎One‸'],
  ["an item, Bo's insertion on the line", '- O<ins>n</ins>e‸⏎- Next', 'bo'],
  ["an item, Bo's deletion on the line", '- On<del e>‸⏎- Next', 'bo'],
  // A text that ends in a marker: the take-back puts the caret past the hard break, and ⌘↩ is made
  // from where the file has it (#2449's second review).
  ["a paragraph, Bo's insertion at its end", 'Before.⏎⏎O<ins>ne</ins>‸⏎⏎After.', 'bo'],
  ['a paragraph, your own insertion at its end', 'Before.⏎⏎O<ins>ne</ins>‸⏎⏎After.'],
  ["a quote, Bo's insertion at its end", '> O<ins>ne</ins>‸⏎⏎After.', 'bo'],
  ["an item, all Bo's insertion", '- <ins>One</ins>‸⏎- Next', 'bo'],
  // A paragraph that a marker starts is read as HTML by micromark, at the Epic too.
  ["a paragraph, all Bo's insertion", 'Before.⏎⏎<ins>One</ins>‸⏎⏎After.', 'bo', HTML],
  ['a paragraph, all your own insertion', 'Before.⏎⏎<ins>One</ins>‸⏎⏎After.', undefined, HTML],
  ["a quote, all Bo's insertion", '> <ins>One</ins>‸⏎⏎After.', 'bo', HTML],
];

const TAILS: Step[][] = [[], [{ type: 'x' }], ['Enter'], ['Mod-z'], ['Backspace']];

describe('⌘↩ on the line Shift-Return holds open (#2446)', () => {
  for (const [shape, doc, others, html] of SHAPES)
    for (const tc of [false, true])
      for (const crlf of [false, true])
        for (const breaks of [1, 2]) {
          const name = `${shape}, ${breaks} Shift-Return, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
          it(
            name,
            () => {
              const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
              const shift: Step[] = Array.from({ length: breaks }, () => 'Shift-Enter');
              const run = (keys: Step[]) =>
                runScript({
                  name,
                  doc: start,
                  keys,
                  tc,
                  expect: {},
                  ...(others ? { others } : {}),
                  ...(html ? { skip: { render: html } } : {}),
                });
              for (const tail of TAILS) {
                const held = run([...shift, 'Mod-Enter', ...tail]);
                const alone = run(['Mod-Enter', ...tail]);
                checkInvariants(held);
                if (tail[0] === 'Mod-z') {
                  // One step to undo: back on the held line, as the person saw it.
                  expect(held.caret).toBe(run(shift).caret);
                  continue;
                }
                // What ⌘↩ makes there alone, the held line gone: the view, the caret and the words.
                expect(held.caret).toBe(alone.caret);
                expect(held.refusals).toEqual(alone.refusals);
                if (tail.length === 0) expect(held.caret).not.toBe(run(shift).caret);
              }
              // (Sixteen scripts a row: room for a busy machine.)
            },
            60_000,
          );
        }
});
