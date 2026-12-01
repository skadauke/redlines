// A deletion from inside a moved list item's copy past its end, into the paragraph after the list
// (format §3.14, #1831). A paragraph's copy ends past its break, which the mover inserted, so its
// fine form was always refused and the deletion was a replacement of the whole move (#1517). A list
// item's copy ends at its text's end: the fine form, one half in the copy and one after it, was
// written, and once another person's change was in the copy, which the move then carries, some
// orders of the decisions read otherwise (rejecting the move took the half in the copy back with
// the copy, and left the half after it to join what stood there). It is the replacement of the
// unit that holds the whole move now, as for a paragraph.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { reject, rejectMarks } from './decide.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, bo, bodyOf, context, exactly, expectEveryOrderAlike, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import type { Person, TextChange } from './types.ts';
import { newestView } from './views.ts';

/** A random source that never runs out, for the ids. */
function source(seed: number): (n: number) => Uint8Array {
  let state = seed;
  return (n) => {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      bytes[i] = state >> 16;
    }
    return bytes;
  };
}

/** The source range of the newest view from the `at`th character of the last `find` on, `length`
 * long. */
function rangeOf(text: string, find: string, at: number, length: number) {
  const view = newestView(text);
  const from = view.text.lastIndexOf(find) + at;
  return { from: view.map.toSource(from, 1), to: view.map.toSource(from + length, -1) };
}

/** `who` replaces the range with `insert`. */
const edit = (text: string, range: { from: number; to: number }, insert: string, who: Person) =>
  applyChanges(
    text,
    trackedEdit(text, { ...range, insert }, { ...context(who), random: source(5) }),
  );

/** Ada's move of `- beta old two` down past `- gamma three` (or up past `- alpha one`), and Bo's
 * change in the copy first. */
function moved(dir: 'down' | 'up', pre: 'none' | 'typed' | 'deleted', eol: string): string {
  let before = file('Intro.\n\n- alpha one\n- beta old two\n- gamma three\n\nLast.\n', {});
  before = before.replace(/\n/g, eol);
  const view = newestView(before);
  const at = view.map.toSource(view.text.indexOf('beta'), 1);
  const run = blockRunAt(before, { from: at, to: at })!;
  const gap = run.gaps.find((g) => g.index === (dir === 'down' ? run.last + 2 : run.first - 1))!;
  let text = applyChanges(
    before,
    trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  if (pre === 'typed') text = edit(text, rangeOf(text, 'old', 0, 0), 'new ', bo);
  if (pre === 'deleted') text = edit(text, rangeOf(text, 'old ', 0, 4), '', bo);
  return text;
}

describe('a deletion from a moved list item’s copy past its end replaces the whole move (#1831)', () => {
  for (const eol of ['\n', '\r\n']) {
    for (const dir of ['down', 'up'] as const) {
      for (const pre of ['none', 'typed', 'deleted'] as const) {
        for (const who of [bo, ada]) {
          const label = `${dir}, ${pre}, ${who.handle}'s deletion, ${eol === '\n' ? 'LF' : 'CRLF'}`;
          it(
            label,
            () => {
              const text = moved(dir, pre, eol);
              // From inside the copy's last word to inside the text after it: `Last.` below the
              // list, or `alpha` right under the copy moved up.
              const view = newestView(text);
              const end = view.text.lastIndexOf('two') + 3;
              const next = view.text.indexOf(dir === 'down' ? 'Last' : 'alpha', end);
              const range = {
                from: view.map.toSource(end - 2, 1),
                to: view.map.toSource(next + 2, -1),
              };
              const changes: TextChange[] = trackedEdit(
                text,
                { ...range, insert: '' },
                { ...context(who), random: source(9) },
              );
              const after = applyChanges(text, changes);
              expectEveryOrderRead(label, after);
              expectEveryOrderAlike(label, after, exactly);
              const read = parse(after);
              expect(read.warnings).toEqual([]);
              // The deleter's replacement is the one change at the top. Another person's move is in
              // its old text, both halves, each naming the other; the deleter's own changes fold
              // into it (the mover's move, Bo's typing), as she rejects them.
              expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual([
                `sub ${who.handle}`,
              ]);
              const own = parse(text)
                .marks.filter((mark) => mark.entry.by === who.handle)
                .map((mark) => mark.id);
              const back = applyChanges(after, reject(after, read.marks[0]!.id));
              expect(bodyOf(back).trimEnd()).toBe(
                bodyOf(applyChanges(text, rejectMarks(text, own))).trimEnd(),
              );
              if (who === bo) {
                const held = payloadMarksOf(read).map((found) => found.mark);
                const del = held.find(
                  (mark) => mark.kind === 'del' && mark.entry.move !== undefined,
                );
                const ins = held.find(
                  (mark) => mark.kind === 'ins' && mark.entry.move !== undefined,
                );
                expect(del?.entry.move, 'the kept copy names the copy').toBe(ins?.id);
                expect(ins?.entry.move, 'the copy names the kept copy').toBe(del?.id);
              }
            },
            60_000,
          );
        }
      }
    }
  }
});
