// @vitest-environment happy-dom
// ⌘↩ on the line Shift-Return holds open at a block's end (#2446): the held line, a no-break space
// the file never gets, is taken back, as Return takes it back, and ⌘↩ does from the end of the
// text what it does there alone, in one step to undo: never written into the file, and never a key
// that does nothing (#2449's review). Every row holds the script invariants, Undo's included.
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

const SHAPES: [string, string, string?][] = [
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
];

const TAILS: Step[][] = [[], [{ type: 'x' }], ['Enter'], ['Mod-z'], ['Backspace']];

describe('⌘↩ on the line Shift-Return holds open (#2446)', () => {
  for (const [shape, doc, others] of SHAPES)
    for (const tc of [false, true])
      for (const crlf of [false, true])
        for (const breaks of [1, 2]) {
          const name = `${shape}, ${breaks} Shift-Return, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
          it(name, () => {
            const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
            const shift: Step[] = Array.from({ length: breaks }, () => 'Shift-Enter');
            const run = (keys: Step[]) =>
              runScript({ name, doc: start, keys, tc, expect: {}, ...(others ? { others } : {}) });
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
          });
        }
});
