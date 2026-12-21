// An opener that starts an item's text with the text after it on its line (`- <!--ins b2cd-->bob`,
// an older form that line-start-marker warns of), once an edit makes its list loose (#1974): the
// item's text is a paragraph then, and a line that starts with a marker is an HTML block, so the file
// read `<li>bob</li>` where its newest view has `<li><p>bob</p></li>`. In a tight list too, a line
// that starts with a marker is an HTML block: `**bob**` stays as it is written, and plain text keeps
// a line break (`<li>bob\n</li>`). The placement gives the opener its line (format §3.3), with Track
// Changes on and off, on an edit in its list where the list reads otherwise; an edit elsewhere
// leaves it.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { expectSound, readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

/** Bo's mark at the start of the item's text, in the old form. */
const MARKS: [string, string, Record<string, string>, string[]][] = [
  ['an insertion', '<!--ins b2cd-->**bob**<!--/b2cd-->', { b2cd: 'bo' }, []],
  ['a replacement', '<!--sub b2cd old-->**bob**<!--/b2cd-->', { b2cd: 'bo' }, []],
  ['a deletion', '<!--del b2cd old -->**bob**', { b2cd: 'bo' }, []],
  ['a comment', '<!--cmt b2cd-->**bob**<!--/b2cd-->', {}, thread('b2cd', 'bo')],
];
/** Lists whose second item starts with the mark (`BOB`), with what is typed after `one` to make
 * them loose: an item with a second paragraph pasted, and a blank line. */
const LISTS: [string, string, string, string][] = [
  ['a list', '- one\n- BOB\n- three', '\n- pqa\n\n  pqb', '\n'],
  ['the last item', '- one\n- BOB', '\n- pqa\n\n  pqb', '\n'],
  ['a numbered list', '1. one\n2. BOB\n3. three', '\n2. pqa\n\n   pqb', '\n'],
  ['a nested list', '- a\n  - one\n  - BOB\n  - three', '\n  - pqa\n\n    pqb', '\n'],
  ['a list in a quote', '> - one\n> - BOB\n> - three', '\n> - pqa\n>\n>   pqb', '\n>'],
  ['a task list', '- [ ] one\n- [ ] BOB\n- [ ] three', '\n- [ ] pqa\n\n  pqb', '\n'],
];
const EDITS = [
  'an item with a second paragraph pasted',
  'a blank line typed',
  'a letter typed',
] as const;

const IDS = ['k3x9', 'w8nn', 'p5qm', 'q6rs'];
const reads = (text: string) => readAs(bodyOf(text)) === readAs(newestView(text).text);

describe('an old opener at the start of an item, once its list is loose (#1974)', () => {
  for (const [list, shape, paste, blank] of LISTS)
    for (const [mark, marked, marks, threads] of MARKS)
      for (const edit of EDITS)
        for (const eol of ['\n', '\r\n'])
          for (const tracked of [true, false]) {
            const label = `${list}, ${mark}, ${edit}, ${eol === '\n' ? 'LF' : 'CRLF'}, Track Changes ${tracked ? 'on' : 'off'}`;
            it(
              label,
              () => {
                const before = file(
                  `${shape.replace('BOB', marked)}\n\nAfter.`,
                  marks,
                  threads,
                ).replaceAll('\n', eol);
                const typed = (
                  edit === EDITS[0] ? paste : edit === EDITS[1] ? blank : 'x'
                ).replaceAll('\n', eol);
                const at = before.indexOf('one') + 3;
                const change: TextChange = { from: at, to: at, insert: typed };
                const changes = tracked
                  ? trackedEdits(before, [change], context(ada, IDS)).changes
                  : untrackedEdit(before, change, {});
                const after = applyChanges(before, changes);
                const shown = JSON.stringify(bodyOf(after));
                expect(reads(after), shown).toBe(true);
                expectSound(shown, after);
                // Bo's mark is still pending: in the file, or in the old text of a replacement.
                expect(bodyOf(after), shown).toContain('b2cd');
                if (!tracked) return;
                // Rejecting the edit gives the list back, read as its newest view.
                let back = after;
                for (const id of IDS) {
                  if (parse(back).marks.some((m) => m.id === id)) {
                    back = applyChanges(back, reject(back, id));
                  }
                }
                expect(readAs(bodyOf(back)), shown).toBe(readAs(newestView(before).text));
              },
              60_000,
            );
          }

  const tight = '- one\n- <!--ins b2cd-->bob<!--/b2cd-->\n- three\n\nAfter.';
  const typed = (before: string, at: number, tracked: boolean) => {
    const change: TextChange = { from: at, to: at, insert: 'X' };
    return applyChanges(
      before,
      tracked
        ? trackedEdits(before, [change], context(ada, IDS)).changes
        : untrackedEdit(before, change, {}),
    );
  };

  it('a keystroke in its list gives the old opener its line, in a tight list too', () => {
    const before = file(tight, { b2cd: 'bo' });
    const at = before.indexOf('three') + 5;
    for (const tracked of [true, false]) {
      const after = typed(before, at, tracked);
      expect(bodyOf(after).trimEnd()).toBe(
        tracked
          ? '- one\n- <!--ins b2cd-->\n  bob<!--/b2cd-->\n- three<!--ins k3x9-->X<!--/k3x9-->\n\nAfter.'
          : '- one\n- <!--ins b2cd-->\n  bob<!--/b2cd-->\n- threeX\n\nAfter.',
      );
      expectSound(JSON.stringify(after), after);
    }
  });

  it('a keystroke outside its list leaves the old opener byte for byte', () => {
    const before = file(tight, { b2cd: 'bo' });
    const at = before.indexOf('After') + 5;
    for (const tracked of [true, false]) {
      expect(bodyOf(typed(before, at, tracked)).trimEnd()).toBe(
        tracked
          ? '- one\n- <!--ins b2cd-->bob<!--/b2cd-->\n- three\n\nAfter<!--ins k3x9-->X<!--/k3x9-->.'
          : '- one\n- <!--ins b2cd-->bob<!--/b2cd-->\n- three\n\nAfterX.',
      );
    }
  });

  it('an opener after a task box stands: the box is the text start', () => {
    const before = file('- [ ] one\n- [ ] <!--ins b2cd-->**bob**<!--/b2cd-->\n\nAfter.', {
      b2cd: 'bo',
    });
    const at = before.indexOf('one') + 3;
    const after = applyChanges(
      before,
      untrackedEdit(before, { from: at, to: at, insert: 'X' }, {}),
    );
    expect(bodyOf(after).trimEnd()).toBe(
      '- [ ] oneX\n- [ ] <!--ins b2cd-->**bob**<!--/b2cd-->\n\nAfter.',
    );
  });
});
