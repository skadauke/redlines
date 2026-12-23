// A tracked edit beside a grid table, or from the text beside it into the table's edge (format §9.7,
// #2289): a replacement never takes another person's pending change into its old text, which
// accepting it would decide. It is written around their mark, and where it can't be, the editor asks
// to make the edit without tracking (GRID_TRACK). The shapes: one and two of Bo's marks, around the
// table, beside it, and with the table in the old text of his change.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedFormat } from './formatting.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';

const FRUIT = [
  '+---------+---------+',
  '| Fruit   | Notes   |',
  '+=========+=========+',
  '| Apples  | - red   |',
  '|         | - green |',
  '+---------+---------+',
  '| Pears   | soft    |',
  '+---------+---------+',
].join('\n');

const IDS = ['kmr5', 'd43v', 'ws9s', 'dg8j', 'mps5', 'nf2s'];
const pandoc = () => context(ada, [...IDS], { dialect: 'pandoc' });

/** The table written as the old text of a mark: escaped as a payload is (format §2.5). */
const payload = (text: string) =>
  text.replace(/\|/g, '\\|').replace(/\n/g, '\\n').replace(/--/g, '-\\-');

const SHAPES: Record<string, string> = {
  'Bo’s insertion around the table': file(
    `Before.\n\n<!--ins qbrb-->\n\n${FRUIT}\n<!--/qbrb-->\nAfter.`,
    { qbrb: 'bo' },
  ),
  'Bo’s comment around the table': file(
    `Before.\n\n<!--cmt fqrt-->\n\n${FRUIT}\n<!--/fqrt-->\nAfter.`,
    {},
    thread('fqrt', 'bo', 'Which?'),
  ),
  'Bo’s highlight around the table': file(
    `Before.\n\n<!--hl p23t-->\n\n${FRUIT}\n<!--/p23t-->\nAfter.`,
    { p23t: 'bo' },
  ),
  'two of Bo’s changes beside the table': file(
    `Before<!--ins xnvb--> more<!--/xnvb-->.\n\n${FRUIT}\n\n<!--sub ck53 After-->\n\nLater<!--/ck53-->.`,
    { xnvb: 'bo', ck53: 'bo' },
  ),
  'Bo’s deletion of the table': file(
    `Before.\n\n<!--del dq3f ${payload(FRUIT)}\\n\\n-->\n\nAfter.`,
    { dq3f: 'bo' },
  ),
  'Bo’s replacement of the table': file(
    `Before.\n\n<!--sub w72q ${payload(FRUIT)}\\n-->\n\n${FRUIT}\n<!--/w72q-->\n\nAfter.`,
    { w72q: 'bo' },
  ),
};

/** Bo's marks of a file, by id. */
const bosMarks = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.entry.by === 'bo' || mark.kind === 'cmt')
    .map((mark) => mark.id);

/** The ids of the marks in the old text of the file's replacements. */
const held = (text: string) => payloadMarksOf(parse(text)).map((found) => found.mark.id);

/** Edits in the text around the table: every offset of the first and last lines, and selections
 * from them into the table's first and last lines. */
function editsOf(text: string): TextChange[] {
  const body = bodyOf(text);
  // Where the table is only in the old text of a change, the lines around that change.
  const shown = body.indexOf('+---') >= 0;
  const top = shown ? body.indexOf('+---') : body.indexOf('<!--');
  const bottom = shown
    ? body.lastIndexOf('+---') + FRUIT.split('\n').at(-1)!.length
    : body.lastIndexOf('-->') + 3;
  const edits: TextChange[] = [];
  const near = [
    ...Array.from({ length: Math.min(top, 40) }, (_, i) => i),
    ...Array.from({ length: Math.min(body.length - bottom, 40) }, (_, i) => body.length - i),
  ];
  for (const at of near) {
    for (const insert of [' ', '\t', 'x', '\n', '\n\n']) edits.push({ from: at, to: at, insert });
    if (at < body.length) edits.push({ from: at, to: at + 1, insert: '' });
  }
  for (const from of [0, 3, top - 2, top - 1]) {
    if (from < 0 || from > top) continue;
    edits.push({ from, to: top + 3, insert: '' }, { from, to: top + 3, insert: 'z' });
  }
  for (const to of [bottom + 1, bottom + 3, body.length]) {
    if (to > body.length) continue;
    edits.push({ from: bottom - 3, to, insert: '' }, { from: bottom - 3, to, insert: 'z' });
  }
  return edits;
}

const BOLD = { kind: 'inline', format: 'bold', on: true } as const;

/** Bo's marks stay marks of the body, in no old text, and accepting every change of Ada's leaves
 * each of them. */
function keepsBos(out: string, bo: readonly string[], what: string): void {
  const kept = parse(out).marks.map((mark) => mark.id);
  for (const id of bo) {
    expect(kept, `${what}: ${id} stays a mark of the body`).toContain(id);
    expect(held(out), `${what}: ${id} is in no old text`).not.toContain(id);
  }
  const ours = parse(out)
    .marks.filter((mark) => mark.entry.by === 'ada')
    .map((mark) => mark.id);
  let accepted: string;
  try {
    accepted = applyChanges(
      out,
      acceptAll(out, (mark) => ours.includes(mark.id), 'pandoc'),
    );
  } catch (error) {
    // A decision that would join Bo's change to the block beside it waits for his.
    if (!(error instanceof EditError)) throw error;
    return;
  }
  const left = parse(accepted).marks.map((mark) => mark.id);
  for (const id of bo) expect(left, `${what}: accepting Ada’s keeps ${id}`).toContain(id);
}

describe('a tracked edit beside a grid table leaves other people’s changes theirs (#2289)', () => {
  for (const [name, text] of Object.entries(SHAPES)) {
    it(`${name}: no replacement takes them in, and accepting hers leaves them`, () => {
      const bo = bosMarks(text);
      expect(bo.length).toBeGreaterThan(0);
      let written = 0;
      for (const edit of editsOf(text)) {
        const what = `${JSON.stringify(edit)}`;
        let out: string;
        try {
          out = applyChanges(text, trackedEdits(text, [edit], pandoc()).changes);
        } catch (error) {
          // Where it can't be written around them, the editor asks (GRID_TRACK), or the edit has
          // no write at all.
          if (!(error instanceof EditError)) throw error;
          continue;
        }
        written++;
        keepsBos(out, bo, what);
      }
      expect(written).toBeGreaterThan(0);
    });

    it(`${name}: a format change beside the table leaves them too`, () => {
      const bo = bosMarks(text);
      const body = bodyOf(text);
      const line = body.indexOf('\n');
      let written = 0;
      for (let from = 0; from < line; from++) {
        for (const to of [from + 1, line]) {
          const what = `bold ${from}..${to}`;
          let out: string;
          try {
            out = applyChanges(text, trackedFormat(text, { from, to }, BOLD, pandoc()).changes);
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            continue;
          }
          written++;
          keepsBos(out, bo, what);
        }
      }
      expect(written).toBeGreaterThan(0);
    });
  }

  it('a tab typed on the line of Bo’s opener is written inside his insertion', () => {
    const text = SHAPES['Bo’s insertion around the table']!;
    const at = text.indexOf('<!--ins');
    const out = applyChanges(
      text,
      trackedEdits(text, [{ from: at, to: at, insert: '\t' }], pandoc()).changes,
    );
    // The ids the first write drew are drawn again for this one.
    const id = /^Before\.\n\n<!--ins qbrb-->\n\n<!--sub (\w{4}) /.exec(bodyOf(out))?.[1];
    expect(id).toBeDefined();
    expect(held(out)).toEqual([]);
    const accepted = applyChanges(out, accept(out, id!, 'pandoc'));
    expect(parse(accepted).marks.map((mark) => mark.id)).toEqual(['qbrb']);
  });
});
