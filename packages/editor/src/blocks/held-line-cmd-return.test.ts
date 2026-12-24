// @vitest-environment happy-dom
// ⌘↩ on the line Shift-Return holds open at a block's end (#2446): the held line, a no-break space
// the file never gets, is never written into the file, nor an empty paragraph with it. ⌘↩ there
// makes what Return makes, as before #2230: the letter typed next goes on the held line.
import { describe, expect, it } from 'vitest';
import { runScript, type Step } from './script.ts';

const SHAPES: [string, string][] = [
  ['an item', '- One‸⏎- Next'],
  ['a quote', '> One‸⏎⏎After.'],
  ['an item in a quote', '> - One‸⏎> - Next'],
];

describe('⌘↩ on the line Shift-Return holds open (#2446)', () => {
  for (const [shape, doc] of SHAPES)
    for (const tc of [false, true])
      for (const crlf of [false, true])
        for (const breaks of [1, 2, 3]) {
          const name = `${shape}, ${breaks} Shift-Return, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
          it(name, () => {
            const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
            const shift: Step[] = Array.from({ length: breaks }, () => 'Shift-Enter');
            const run = (keys: Step[]) => runScript({ name, doc: start, keys, tc, expect: {} });
            const withCmd = run([...shift, 'Mod-Enter', { type: 'x' }]);
            const without = run([...shift, { type: 'x' }]);
            const body = withCmd.file.split(/\r?\n<!-- redlines/)[0]!;
            // No line of the file holds only a no-break space (and the containers' marks).
            expect(
              body.split(/\r?\n/).filter((line) => /^[ \t>]*\u00a0[ \t]*$/.test(line)),
            ).toEqual([]);
            // ⌘↩ on the held line adds nothing: the letter goes where it goes without it.
            expect(body).toBe(without.file.split(/\r?\n<!-- redlines/)[0]);
            expect(withCmd.refusals).toEqual([]);
          });
        }
});
