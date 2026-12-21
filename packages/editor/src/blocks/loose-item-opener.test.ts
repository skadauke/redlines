// @vitest-environment happy-dom
// An item that starts with another person's insertion, its opener on the item's line in front of
// the text (`- <!--ins x-->bob`, an older form), once a paste makes the list loose (#1974): in a loose
// list the item's text is a paragraph, and a line that starts with a marker is an HTML block, so the
// file read `<li>bob</li>` where the newest view has `<li><p>bob</p></li>`. The opener gets its own
// line, the form the format writes (§3.3), and the file reads as the newest view.
import { describe, expect, it } from 'vitest';
import { invariantProblems, notation, runScript, shorten } from './script.ts';
import type { Invariant } from './script.ts';

const TARGETS = [
  '- one⏎- ‸<ins>bob</ins>⏎',
  '- one⏎⏎- ‸<ins>bob</ins>⏎',
  '- one⏎- ‸<ins>bob</ins>⏎- three⏎',
  '1. one⏎2. ‸<ins>bob</ins>⏎',
  '- a⏎  - one⏎  - ‸<ins>bob</ins>⏎',
  '> - one⏎> - ‸<ins>bob</ins>⏎',
];
const PASTES = [
  ['a second paragraph', '- pqa\n\n  pqb'],
  ['code', '- pqa\n\n  ```\n  code\n  ```'],
  ['a quote', '- pqa\n\n  > pqb'],
  ['one item', '- pqa'],
] as const;
const HELD: Invariant[] = ['render', 'decisions', 'format', 'undo', 'file-text'];

describe('a paste that makes a list loose, before an item that starts with an insertion (#1974)', () => {
  for (const doc of TARGETS)
    for (const [what, paste] of PASTES)
      for (const tc of [true, false])
        it(`${doc}, ${what}, Track Changes ${tc ? 'on' : 'off'}`, () => {
          const result = runScript({
            name: doc,
            doc,
            keys: [{ paste }],
            tc,
            others: 'bo',
            expect: {},
          });
          const problems = invariantProblems(result);
          const file = notation(shorten(result.file.split('<!-- redlines')[0]!));
          for (const name of HELD) expect(problems[name], `${name}: ${file}`).toEqual([]);
          expect(result.refusals, file).toEqual([]);
        }, 60_000);
});
