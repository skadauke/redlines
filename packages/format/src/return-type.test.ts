// A list command on the item with no text that the author's own pending Return made (#2209): the
// item changes type as one change with that Return, its split, written at once; every order of
// deciding reads as a document, and another person's change in the list stays theirs.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat } from './formatting.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { reject } from './decide.ts';
import { newestView } from './views.ts';

const SPARE = ['m7w2', 'h3k9', 'z5x8', 'q6r4', 't8v3', 'w2n6', 'g9s4', 'c3d7'];

const CASES: [string, BlockType, string][] = [
  ['- alpha<!--split q75f-->⏎- ⏎- gamma', 'task', '- [ ] '],
  ['- alpha<!--split q75f-->⏎- ⏎- gamma', 'ol', '1. '],
  ['- alpha<!--split q75f-->⏎⏎- ⏎⏎- gamma', 'task', '- [ ] '],
  ['1. alpha<!--split q75f-->⏎2. ⏎2. gamma', 'ul', '- '],
  ['- [ ] alpha<!--split q75f-->⏎- [ ] ⏎- [ ] gamma', 'ol', '1. '],
  ['Intro.⏎⏎- alpha<!--split q75f-->⏎- ⏎⏎After.', 'task', '- [ ] '],
  ['- alpha<!--split q75f-->⏎- ⏎- ga<!--ins b7c8-->Z<!--/b7c8-->mma', 'task', '- [ ] '],
];

describe('a list command on the empty item of your own Return (#2209)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [notated, to, item] of CASES)
      it(`${to} on ${JSON.stringify(notated)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const doc = file(notated.replaceAll('⏎', eol), { q75f: 'ada', b7c8: 'bo' });
        const empty = doc.search(/^(?:- (?:\[ \] )?|2\. )\r?$/m);
        const at = doc.indexOf(eol, empty);
        const after = applyChanges(
          doc,
          trackedFormat(doc, { from: at, to: at }, { kind: 'block', to }, context(ada, SPARE))
            .changes,
        );
        const label = JSON.stringify(after);
        const marks = parse(after).marks;
        expect(
          marks.filter((m) => m.entry.by === 'ada').map((m) => m.kind),
          label,
        ).toEqual(['split']);
        if (notated.includes('b7c8')) {
          expect(
            marks.some((m) => m.id === 'b7c8' && m.entry.by === 'bo'),
            label,
          ).toBe(true);
        }
        expect(newestView(after).text.replaceAll('\r\n', '\n').split('\n'), label).toContain(item);
        expectSound(label, after);
        expectEveryOrderRead(label, after);
        // Rejected, the Return and its new item are gone, as before the Return.
        const split = marks.find((m) => m.kind === 'split')!;
        const back = applyChanges(after, reject(after, split.id));
        expect(newestView(back).text, label).toBe(
          newestView(applyChanges(doc, reject(doc, 'q75f'))).text,
        );
      });
});
