// What #2629 changes in what is written, and what it keeps (review of #2633).
//
// Return under a comment over nested items (#1570) reads a marker to its first `-->` now. Read to
// any later one, it took a line whose comment's opener was followed by a deletion and the
// deletion's text for "openers at the end of the line", and moved the opener past its own closer:
// a file whose comment closes before it opens, which rejecting doesn't take back.
//
// The other regexes #2629 changed keep their old reading, in one pass: a move's copy, for one, is
// found by reading the old place's deletion and the next block as one run of markers, and a line
// break deleted before it is written as one substitution of the whole stretch.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { rejectMarks } from './decide.ts';
import { openerPastNewItem } from './opener-nested.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { Person, TextChange } from './types.ts';
import { newestView } from './views.ts';

const cy: Person = { handle: 'cy', name: 'Cy Park', email: 'cy@example.org' };

/** A deterministic stand-in for `crypto.getRandomValues`. */
function bytes(seed: number): (n: number) => Uint8Array {
  let s = seed >>> 0;
  return (n) =>
    Uint8Array.from(
      { length: n },
      () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), s >>> 24),
    );
}
const ctx = (person: Person, seed: number) => ({ ...context(person), random: bytes(seed) });

/** Bo's tracked edit: written, sound, and taken back byte for byte by rejecting Bo's marks. */
function bosEdit(label: string, text: string, edit: TextChange): string {
  const after = applyChanges(text, trackedEdits(text, [edit], ctx(bo, 11)).changes);
  expectSound(label, after);
  const mine = parse(after)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map((mark) => mark.id);
  expect(mine.length, `${label}: Bo's marks`).toBeGreaterThan(0);
  expect(bodyOf(applyChanges(after, rejectMarks(after, mine))), `${label}: rejected`).toBe(
    bodyOf(text),
  );
  return after;
}

describe("Return under a comment over a deletion keeps the comment's opener before its closer", () => {
  const C = thread('c3c3', 'cy', 'Why?');
  const cases: [string, string][] = [
    [
      'a comment over a deletion',
      file(
        '- one <!--cmt c3c3--><!--del b2zz old-->two<!--/c3c3-->\n  - nested\n\nEnd.',
        { b2zz: 'ada' },
        C,
      ),
    ],
    [
      'a highlight over a replacement',
      file(
        '- one <!--hl h4kz--><!--sub k2m3 old-->new<!--/k2m3--><!--/h4kz-->\n  - nested\n\nEnd.',
        {
          h4kz: 'cy',
          k2m3: 'ada',
        },
      ),
    ],
    [
      'a task item',
      file(
        '- [ ] one <!--cmt c3c3--><!--del b2zz old-->two<!--/c3c3-->\n  - [ ] nested',
        { b2zz: 'ada' },
        C,
      ),
    ],
    [
      'a numbered item',
      file(
        '1. one <!--cmt c3c3--><!--del b2zz old-->two<!--/c3c3-->\n   1. nested',
        { b2zz: 'ada' },
        C,
      ),
    ],
  ];
  cases.push(['a comment over a deletion, CRLF', cases[0]![1].replace(/\n/g, '\r\n')]);
  for (const [label, text] of cases) {
    it(label, () => {
      const read = parse(text);
      expect(read.warnings).toEqual([]);
      const range = read.marks.find((mark) => mark.kind === 'cmt' || mark.kind === 'hl')!;
      const word = text.indexOf(/two|new/.exec(text.slice(range.segments[0]!.open.to))![0]);
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const end = text.indexOf(eol);
      // Return anywhere from after the word to the line's end.
      for (let at = word + 3; at <= end; at++) {
        const after = bosEdit(`${label} at ${at}`, text, { from: at, to: at, insert: `${eol}- ` });
        const segment = parse(after).marks.find((mark) => mark.id === range.id)!.segments[0]!;
        expect(segment.close, `${label} at ${at}: closed`).toBeDefined();
        expect(segment.open.to, `${label} at ${at}: opened before closed`).toBeLessThanOrEqual(
          segment.close!.from,
        );
      }
    });
  }

  it('a line of openers that never close costs at most about four times for twice as many', () => {
    // The new reading's worst line: openers whose `-->` never comes, each read up to the line's end.
    const cost = (n: number) => {
      const text = `- one <!--cmt c3c3-->${'<!--del b2zz x'.repeat(n)}\n  - nested\n`;
      const changes = [{ from: text.indexOf('\n'), to: text.indexOf('\n'), insert: '\n- ' }];
      let best = Infinity;
      for (let r = 0; r < 5; r++) {
        const t = performance.now();
        expect(openerPastNewItem(text, changes)).toEqual(changes);
        best = Math.min(best, performance.now() - t);
      }
      return best;
    };
    // Each opener is read to the line's end: quadratic, four times for twice as many, and small at
    // the sizes of a line (2,000 openers took 66 ms in the review). Under 12 leaves a noisy runner
    // room; a reading that splits the line every way is thousands.
    expect(cost(2000) / Math.max(cost(1000), 0.5)).toBeLessThan(12);
  });
});

describe("a line break deleted before a moved block's copy is one substitution, as before (#2629)", () => {
  /** Ada's move of the second block below the third, after Cy's comment on `commentOn`. */
  function moved(body: string, block: string, commentOn: string | null): string {
    let text = file(body);
    if (commentOn) {
      const from = text.indexOf(commentOn);
      const range = { from, to: from + commentOn.length };
      text = applyChanges(text, addComment(text, range, 'Why?', ctx(cy, 3)).changes);
    }
    const view = newestView(text);
    const start = view.map.toSource(view.text.indexOf(block), 1);
    const run = blockRunAt(text, { from: start, to: start })!;
    const gap = run.gaps.find((g) => g.index === run.last + 2)!;
    return applyChanges(text, trackedBlockMove(text, run, gap, ctx(ada, 5))!.changes);
  }
  const paragraphs = 'Intro.\n\nAlpha one.\n\nBeta two.\n\nGamma three.\n\nLast.';
  const list = 'Intro.\n\n- alpha one\n- beta two\n- gamma three\n\nLast.';
  // Bo, with Track Changes on, deletes from the end of the first block's line: its line break, or
  // (in the list) the line break and the next item's bullet.
  const cases: [string, string, string, number][] = [
    [
      "Cy's comment on the moved paragraph",
      moved(paragraphs, 'Beta', 'Beta two.'),
      'Alpha one.',
      1,
    ],
    ['the move alone', moved(paragraphs, 'Beta', null), 'Alpha one.', 1],
    [
      "Cy's comment on the next item, in a list",
      moved(list, 'beta', 'gamma three'),
      'alpha one',
      3,
    ],
  ];
  for (const [label, text, line, length] of cases) {
    it(label, () => {
      expect(parse(text).warnings).toEqual([]);
      const at = text.indexOf(line) + line.length;
      const view = newestView(text);
      const meant =
        view.text.slice(0, view.map.fromSource(at)) +
        view.text.slice(view.map.fromSource(at + length));
      const after = bosEdit(label, text, { from: at, to: at + length, insert: '' });
      const mine = parse(after).marks.filter((mark) => mark.entry.by === 'bo');
      expect(mine.map((mark) => mark.kind)).toEqual(['sub']);
      expect(newestView(after).text).toBe(meant);
    });
  }
});
