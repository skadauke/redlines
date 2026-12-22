// `redlines accept <file> <id>` and `reject` decide the whole suggestion the mark is in (format
// §5.4, `group`; #2161): the marks of one edit only read right decided together, as a person
// decides them, on one card. Every kind of group the format writes is tried here: for each mark of
// it, accepting or rejecting that one id gives the bytes of deciding the group.
import { describe, expect, it } from 'vitest';
import {
  acceptMarks,
  applyChanges,
  blockRunAt,
  parse,
  rejectMarks,
  suggestionOf,
  suggestReplaceAsOne,
  tableEdit,
  trackedBlockMove,
  trackedEdits,
  trackedFormatRanges,
} from '@redlines/format';
import type { EditContext } from '@redlines/format';
import { redlines } from './test-helpers.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const claude = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };

/** Ids from a fixed source, so that each file is the same at every run. */
function ids(seed: number): (n: number) => Uint8Array {
  let state = seed;
  return (n) =>
    Uint8Array.from({ length: n }, () => {
      state = (state * 1103515245 + 12345) % 2 ** 31;
      return state >> 16;
    });
}

const ctx = (seed: number, more: Partial<EditContext> = {}): EditContext => ({
  author: ada,
  time: '2026-10-31T09:00Z',
  random: ids(seed),
  ...more,
});

const at = (text: string, find: string, offset = 0) => text.indexOf(find) + offset;

/** A ledger in which Ada's marks `ids` are one group, as the editor writes it. */
const ledgerOf = (ids: readonly string[]) =>
  [
    '',
    '',
    '<!-- redlines',
    "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    'marks:',
    ...ids.map((id) => `  ${id}: {by: ada, at: 2026-11-01T10:00Z, group: zbb9}`),
    '-->',
    '',
  ].join('\n');

/** The files #2146's Backspace at `- one⏎⏎  more⏎---` and `…⏎--` writes, Track Changes on. */
const BACKSPACE_RULE =
  '<!--del zdb9 - -->\n\none\n\n  more<!--ins zcb9-->\n<!--/zcb9-->\n---' +
  ledgerOf(['zdb9', 'zcb9']);
const BACKSPACE_LAZY =
  '<!--del zfb9 - -->\n\none\n\n  <!--sub zcb9 more\\n-\\x2d-->\n\n  more<!--split zdb9-->\n\\--<!--/zcb9-->' +
  ledgerOf(['zfb9', 'zcb9', 'zdb9']);

/** Files with a group of several marks, each written as the format writes it today. */
const GROUPS: [string, () => string][] = [
  [
    "an agent's replacement compared word by word, with a note",
    () => {
      const text = 'We will ship the importer in March, and the exporter in May.\n';
      return applyChanges(
        text,
        suggestReplaceAsOne(
          text,
          'We will ship the importer in March, and the exporter in May.',
          'We shall ship an importer in April, and the exporter in June.',
          ctx(2, { author: claude, note: 'Dates moved' }),
        ).changes,
      );
    },
  ],
  [
    "an agent's replacement of cells in a table",
    () => {
      const text = '| A | B |\n| --- | --- |\n| one | two |\n| three | four |\n';
      return applyChanges(
        text,
        suggestReplaceAsOne(
          text,
          '| one | two |\n| three | four |',
          '| uno | two |\n| three | cuatro |',
          ctx(3, { author: claude, note: 'Spanish' }),
        ).changes,
      );
    },
  ],
  // Backspace at a file's first item (#2146), as the editor writes it: the marker's deletion, and
  // a blank line or a backslash that keeps a line under the item's last paragraph no heading.
  ['the first item lifted out of its list, a blank line kept', () => BACKSPACE_RULE],
  ['the first item lifted out of its list, a lazy line escaped', () => BACKSPACE_LAZY],
  [
    'italic over the cells of a column',
    () => {
      const text = '| A | B |\n| --- | --- |\n| one | two |\n| three | four |\n';
      return applyChanges(
        text,
        trackedFormatRanges(
          text,
          ['one', 'three'].map((cell) => ({
            from: at(text, cell),
            to: at(text, cell) + cell.length,
          })),
          { kind: 'inline', format: 'italic', on: true } as never,
          ctx(5),
        ).changes,
      );
    },
  ],
  [
    'a paragraph moved below the next',
    () => {
      const text = 'First.\n\nSecond.\n\nThird.\n';
      const run = blockRunAt(text, { from: 0, to: 0 })!;
      const gap = run.gaps.find((one) => one.index === run.last + 2)!;
      return applyChanges(text, trackedBlockMove(text, run, gap, ctx(6))!.changes);
    },
  ],
  [
    "two of a table's rows moved",
    () => {
      const text = '| A | B |\n| --- | --- |\n| one | two |\n| three | four |\n| five | six |\n';
      return applyChanges(
        text,
        tableEdit(text, { kind: 'moveRows', table: 0, rows: [1, 2], to: 4 }, ctx(7)).changes,
      );
    },
  ],
];

describe('accept and reject by id decide the whole suggestion (#2161)', () => {
  for (const [name, make] of GROUPS) {
    it(name, async () => {
      const file = make();
      const parsed = parse(file);
      expect(parsed.warnings).toEqual([]);
      const changes = parsed.marks.filter((mark) => mark.kind !== 'cmt');
      const group = suggestionOf(parsed, changes[0]!.id);
      // The format writes it as one suggestion of several marks.
      expect(group.length, file).toBeGreaterThan(1);
      for (const [command, decide] of [
        ['accept', acceptMarks],
        ['reject', rejectMarks],
      ] as const) {
        const together = applyChanges(file, decide(file, group));
        for (const id of group) {
          const done = await redlines([command, 'plan.md', id], { 'plan.md': file });
          expect(done.code, `${command} ${id}: ${done.stderr}`).toBe(0);
          expect(done.files['plan.md'], `${command} ${id}`).toBe(together);
          const rest = group.filter((other) => other !== id).join(', ');
          expect(done.stdout).toBe(
            `${command === 'accept' ? 'Accepted' : 'Rejected'} ${id}, with ${rest} of the same suggestion\n`,
          );
        }
      }
    });
  }

  it('decides a mark of no group alone, as before', async () => {
    const text = 'One two.\n\nThree four.\n';
    const first = applyChanges(
      text,
      trackedEdits(text, [{ from: at(text, 'two'), to: at(text, 'two') + 3, insert: '2' }], ctx(8))
        .changes,
    );
    const file = applyChanges(
      first,
      trackedEdits(
        first,
        [{ from: at(first, 'four'), to: at(first, 'four'), insert: 'and ' }],
        ctx(9),
      ).changes,
    );
    const marks = parse(file).marks;
    expect(marks.length).toBe(2);
    for (const mark of marks) {
      expect(suggestionOf(parse(file), mark.id)).toEqual([mark.id]);
      const done = await redlines(['accept', 'plan.md', mark.id], { 'plan.md': file });
      expect(done.stdout).toBe(`Accepted ${mark.id}\n`);
      expect(parse(done.files['plan.md']!).marks.map((one) => one.id)).toEqual(
        marks.filter((one) => one.id !== mark.id).map((one) => one.id),
      );
    }
  });
});
