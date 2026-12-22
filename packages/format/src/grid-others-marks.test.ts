// A tracked edit in a grid table, written as a replacement of the table (format §9.7, §3.12), next
// to another person's pending marks (#2278): an insertion, a comment or a highlight around the
// table stays around it, whole and theirs, and a replacement in the paragraph under it is not
// reached for. Where neither can be, the editor asks (GRID_TRACK). In no case does the old text of
// the new replacement hold another person's change, which accepting it would decide.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { GRID_TRACK } from './grid-table.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, bodyOf, context, expectEveryOrderAlike, file, thread } from './test-helpers.ts';
import { trackedFormat } from './formatting.ts';
import { trackedEdits } from './track.ts';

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

/** The table inside one of Bo's marks, its opener and closer on lines of their own. */
const around = (kind: 'ins' | 'cmt' | 'hl', id: string) =>
  file(
    `Before.\n\n<!--${kind} ${id}-->\n\n${FRUIT}\n<!--/${id}-->\nAfter.`,
    kind === 'cmt' ? {} : { [id]: 'bo' },
    kind === 'cmt' ? thread(id, 'bo', 'Which?') : [],
  );

/** Bo's insertion in the paragraph above, and his replacement of the paragraph under the table. */
const BESIDE = file(
  `Before<!--ins xnvb--> more<!--/xnvb-->.\n\n${FRUIT}\n\n<!--sub ck53 After-->\n\nLater<!--/ck53-->.`,
  { xnvb: 'bo', ck53: 'bo' },
);

/** One letter typed after "Apples", with Track Changes on. */
function typed(text: string): string {
  const at = text.indexOf('Apples') + 'Apples'.length;
  return applyChanges(
    text,
    trackedEdits(text, [{ from: at, to: at, insert: 'x' }], pandoc()).changes,
  );
}

/** The ids of the marks in the old text of the file's replacements. */
const held = (text: string) => payloadMarksOf(parse(text)).map((found) => found.mark.id);

const decided = (text: string, id: string, how: typeof accept) =>
  applyChanges(text, how(text, id, 'pandoc'));

describe('a tracked edit in a grid table leaves other people’s marks theirs (#2278)', () => {
  for (const [kind, id, name] of [
    ['ins', 'qbrb', 'insertion'],
    ['cmt', 'fqrt', 'comment'],
    ['hl', 'p23t', 'highlight'],
  ] as const) {
    it(`inside Bo’s ${name}: the replacement is written inside it`, () => {
      const text = around(kind, id);
      const out = typed(text);
      expect(held(out)).toEqual([]);
      const body = bodyOf(out);
      expect(body.startsWith(`Before.\n\n<!--${kind} ${id}-->\n\n<!--sub kmr5 `)).toBe(true);
      expect(body).toContain('| Applesx | - red   |');
      expect(body.endsWith(`+---------+---------+\n<!--/kmr5-->\n<!--/${id}-->\nAfter.`)).toBe(
        true,
      );
      expectEveryOrderAlike(name, out);
      // Accepting Ada's change leaves Bo's mark where it was.
      const accepted = decided(out, 'kmr5', accept);
      expect(parse(accepted).marks.map((mark) => mark.id)).toEqual([id]);
      expect(bodyOf(decided(out, 'kmr5', reject))).toBe(bodyOf(text));
    });
  }

  it('with Bo’s replacement in the paragraph under it: the table alone is replaced', () => {
    const out = typed(BESIDE);
    expect(held(out)).toEqual([]);
    expect(bodyOf(out)).toContain('<!--/kmr5-->\n<!--sub ck53 After-->\n\nLater<!--/ck53-->.');
    expectEveryOrderAlike('beside', out);
    const read = (text: string) => bodyOf(text).slice(bodyOf(text).indexOf('soft'));
    const pears = '+---------+---------+\n\n';
    for (const [first, second, ends] of [
      [accept, accept, 'Later.'],
      [accept, reject, 'After.'],
      [reject, accept, 'Later.'],
      [reject, reject, 'After.'],
    ] as const) {
      const done = decided(decided(out, 'kmr5', first), 'ck53', second);
      expect(read(done)).toBe(`soft    |\n${pears}${ends}`);
    }
  });

  it('the same with CRLF line breaks', () => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    for (const text of [crlf(around('ins', 'qbrb')), crlf(BESIDE)]) {
      const out = typed(text);
      expect(held(out)).toEqual([]);
      expect(parse(decided(out, 'kmr5', accept)).marks.length).toBe(parse(text).marks.length);
    }
  });

  it('in a quote inside Bo’s insertion: asked, never taken in', () => {
    const quoted = file(
      `Before.\n\n> <!--ins qbrb-->\n>\n${FRUIT.split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}\n> <!--/qbrb-->\n\nAfter.`,
      { qbrb: 'bo' },
    );
    let error: unknown;
    try {
      typed(quoted);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(EditError);
    expect((error as EditError).message).toBe(GRID_TRACK);
  });

  it('tracked Bold in a cell, with Bo’s replacement under the table: the table alone', () => {
    const from = BESIDE.indexOf('Pears');
    const out = applyChanges(
      BESIDE,
      trackedFormat(
        BESIDE,
        { from, to: from + 'Pears'.length },
        { kind: 'inline', format: 'bold', on: true },
        pandoc(),
      ).changes,
    );
    expect(held(out)).toEqual([]);
    expect(bodyOf(out)).toContain('<!--sub ck53 After-->\n\nLater<!--/ck53-->.');
    expect(parse(decided(out, 'kmr5', accept)).marks.map((mark) => mark.id)).toEqual([
      'xnvb',
      'ck53',
    ]);
  });

  for (const [kind, id, name] of [
    ['cmt', 'p23t', 'comment'],
    ['hl', 'h5kq', 'highlight'],
  ] as const) {
    it(`Bo’s ${name} from above the table to the end of the paragraph under it: kept or asked`, () => {
      const text = file(
        `Before.\n\n<!--${kind} ${id}-->\n\n${FRUIT}\n\nAfter.<!--/${id}-->`,
        kind === 'cmt' ? {} : { [id]: 'bo' },
        kind === 'cmt' ? thread(id, 'bo', 'Which?') : [],
      );
      let out: string | undefined;
      try {
        out = typed(text);
      } catch (thrown) {
        expect((thrown as EditError).message).toBe(GRID_TRACK);
      }
      if (out === undefined) return;
      expect(parse(decided(out, 'kmr5', accept)).marks.map((mark) => mark.id)).toContain(id);
    });
  }

  // Work in progress (#2281 round 1): this shape is asked today; the review's differential writes
  // its own form of it soundly, and the difference is not found yet.
  it.skip('Cy’s comment around Bo’s insertion around the table: both stay', () => {
    const text = file(
      `Before.\n\n<!--cmt c4yy--><!--ins qbrb-->\n\n${FRUIT}\n<!--/qbrb--><!--/c4yy-->\nAfter.`,
      { qbrb: 'bo' },
      thread('c4yy', 'cy', 'Why?'),
    ).replace('  bo: {name: Bo Chen}', '  bo: {name: Bo Chen}\n  cy: {name: Cy Park}');
    const out = typed(text);
    expect(held(out)).toEqual([]);
    expectEveryOrderAlike('two people', out);
    expect(
      parse(decided(out, 'kmr5', accept))
        .marks.map((mark) => mark.id)
        .sort(),
    ).toEqual(['c4yy', 'qbrb']);
  });

  it('an insertion with no entry in the ledger is not written into', () => {
    const text = file(`Before.\n\n<!--ins qbrb-->\n\n${FRUIT}\n<!--/qbrb-->\nAfter.`);
    let out: string | undefined;
    try {
      out = typed(text);
    } catch {
      return;
    }
    expect(bodyOf(out)).not.toContain('<!--ins qbrb-->\n\n<!--sub kmr5');
  });
});
