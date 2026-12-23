// A list command on the item with no text that the author's own pending Return made (#2209): the
// item changes type as one change with that Return, its split, written at once; every order of
// deciding reads as a document, and another person's change in the list stays theirs.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat } from './formatting.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file, thread } from './test-helpers.ts';
import { reject } from './decide.ts';
import { trackedEdit } from './track.ts';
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

// Where the new item's line holds any other mark, or the change is more than the Return's split,
// the command takes the Epic's path (the review of #2312): an item another person changed is never
// written as the author's Return's.
describe('a list command where the new item is not the Return’s alone (#2312 review)', () => {
  const ROWS: [string, string, Record<string, string>, string[]][] = [
    // Bo deleted the new item, which joins it to gamma in the newest view (E).
    [
      '- alpha<!--split q75f-->⏎- <!--del b7c8 \\n- -->⏎  gamma',
      'E',
      { q75f: 'ada', b7c8: 'bo' },
      [],
    ],
    // Return inside alpha, then Bo deleted pha with the new item's marker (A).
    [
      '- al<!--split q75f-->⏎- <!--del b7c8 pha\\n- -->⏎  gamma',
      'A',
      { q75f: 'ada', b7c8: 'bo' },
      [],
    ],
    // The same, Ada's own deletion (B).
    [
      '- al<!--split q75f-->⏎- <!--del b7c8 pha\\n- -->⏎  gamma',
      'B',
      { q75f: 'ada', b7c8: 'ada' },
      [],
    ],
    // Bo's comment on the new item (C).
    ['- alpha<!--split q75f-->⏎- <!--cmt b7c8-->⏎- gamma', 'C', { q75f: 'ada' }, ['b7c8']],
    // Two Returns: the first new item ends in another split of Ada's.
    [
      '- alpha<!--split q75f-->⏎- <!--split k2p8-->⏎- ⏎- gamma',
      'twice',
      { q75f: 'ada', k2p8: 'ada' },
      [],
    ],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [notated, name, marks, comments] of ROWS)
      for (const to of ['task', 'ol'] as const)
        it(`${to}, ${name}, ${eol === '\n' ? 'LF' : 'CRLF'}: refused, or written without the exception`, () => {
          const lf = file(
            notated.replaceAll('⏎', '\n'),
            marks,
            comments.flatMap((id) => thread(id, 'bo')),
          );
          const doc = eol === '\n' ? lf : lf.replaceAll('\n', '\r\n');
          // The caret at the end of the first line after Ada's Return.
          const at = doc.indexOf(eol, doc.indexOf('<!--split q75f-->') + 17 + eol.length);
          let after: string;
          try {
            after = applyChanges(
              doc,
              trackedFormat(doc, { from: at, to: at }, { kind: 'block', to }, context(ada, SPARE))
                .changes,
            );
          } catch {
            return;
          }
          // Never one new split of Ada's in place of her Return's, with the other marks moved.
          const label = JSON.stringify(after);
          expect(
            parse(after).marks.some((m) => m.id === 'q75f'),
            label,
          ).toBe(true);
        });
});

describe('Return at the end of a list the author is inserting whole, then a list command (#2312 review)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const to of ['task', 'ol'] as const)
      it(`${to}, ${eol === '\n' ? 'LF' : 'CRLF'}: the earlier insertion's split is never taken in`, () => {
        const shell = file('Intro.\n\nAfter.\n', {});
        const at = shell.indexOf('After.');
        let text = applyChanges(
          shell,
          trackedEdit(
            shell,
            { from: at, to: at, insert: '- alpha\n- gamma\n\n' },
            context(ada, SPARE),
          ),
        );
        const end = text.indexOf('gamma') + 5;
        text = applyChanges(
          text,
          trackedEdit(text, { from: end, to: end, insert: '\n- ' }, context(ada, SPARE.slice(4))),
        );
        const before = parse(text).marks.map((m) => m.id);
        const doc = eol === '\n' ? text : text.replaceAll('\n', '\r\n');
        const line = doc.indexOf(eol, doc.indexOf('gamma')) + eol.length;
        const caret = doc.indexOf(eol, line);
        let after: string;
        try {
          after = applyChanges(
            doc,
            trackedFormat(
              doc,
              { from: caret, to: caret },
              { kind: 'block', to },
              context(ada, ['p4q8', 'r5s6', 'd7f8', 'j2k3', 'n4m5', 'y6t7']),
            ).changes,
          );
        } catch {
          return;
        }
        // Every mark of the insertion before the Return is still there.
        const now = parse(after).marks.map((m) => m.id);
        expect(
          before.filter((id) => !now.includes(id)).length,
          JSON.stringify(after),
        ).toBeLessThanOrEqual(1);
      });
});
