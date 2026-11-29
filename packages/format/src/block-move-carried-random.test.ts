// Moves of blocks that another person then edits in the copy, on random documents (format §3.14,
// #1463): where the edit is written, every order of the decisions reads alike, judged by micromark;
// where the move carries the edit (it stands in the copy), rejecting the move takes the copy back
// with the edit in it, pending, and the original view is the file before the move.

import { describe, expect, it, vi } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { reject } from './decide.ts';
import { EditError } from './errors.ts';
import { carriedMoves } from './moved-blocks.ts';
import { readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import { ada, bo, context, expectEveryOrderAlike } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView } from './views.ts';
import { Untrackable } from './widen.ts';

vi.setConfig({ testTimeout: 60_000 });

/** The marks of a file, and those inside the payloads of its substitutions. */
const marksIn = (text: string) => parse(text).marks.length + payloadMarksOf(parse(text)).length;

describe('the move of blocks edited in its copy, on random documents', () => {
  const runs = fuzzCount(40);
  // A move that Bo then edits in its copy (#1463): his insertion, deletion or replacement of a word
  // of the moved blocks, in documents of paragraphs, headings, tables, lists and quotes, some with
  // his pending changes elsewhere. Where it is written, every order of the decisions reads alike;
  // where the move carries his change (it stands in the copy), rejecting Ada's move takes the copy
  // back with his change in it, pending, and the original view is the file before the move.
  it(`a move edited in its copy, by another person or the mover: sound where written (${runs} documents)`, () => {
    const words = ['alpha', 'beta', 'gamma', 'delta', 'kappa'];
    const blocks: ((pick: <T>(list: readonly T[]) => T) => string)[] = [
      (pick) => `${pick(words)} ${pick(words)} ${pick(words)}.`,
      (pick) => `## ${pick(words)} ${pick(words)}`,
      (pick) =>
        `| ${pick(words)} | ${pick(words)} |\n| --- | --- |\n| ${pick(words)} | ${pick(words)} |`,
      (pick) => `- ${pick(words)} ${pick(words)}\n- ${pick(words)}`,
      (pick) => `> ${pick(words)} ${pick(words)} ${pick(words)}.`,
      (pick) => `${pick(words)} <!--ins BOID-->${pick(words)}<!--/BOID--> ${pick(words)}.`,
    ];
    const boIds = ['m2bd', 'n3cf', 'p4dg', 'q5fh', 'r6gj', 's7hk'];
    let written = 0;
    let carried = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed * 17 + 3);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
      const parts = Array.from({ length: 3 + Math.floor(random() * 3) }, () => pick(blocks)(pick));
      let used = 0;
      const body = parts.join('\n\n').replace(/BOID(-->[a-z]+<!--\/)BOID/g, (_, mid: string) => {
        const id = boIds[used++]!;
        return `${id}${mid}${id}`;
      });
      const marks = boIds
        .slice(0, used)
        .map((id) => `  ${id}: {by: bo, at: 2026-11-19T14:05Z}\n`)
        .join('');
      const text = `${body}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n${marks}-->\n`;
      if (parse(text).warnings.length > 0 || !readsAsNewest(text)) continue;
      const view = newestView(text);
      const at = Math.floor(random() * (view.text.length + 1));
      const run = blockRunAt(text, {
        from: view.map.toSource(at, 1),
        to: view.map.toSource(at, 1),
      });
      if (!run || run.gaps.length === 0) continue;
      const gap = run.gaps[Math.floor(random() * run.gaps.length)]!;
      const ids = (n: number) => Uint8Array.from({ length: n }, () => Math.floor(random() * 19));
      let moved: string;
      try {
        const result = trackedBlockMove(text, run, gap, { ...context(ada), random: ids });
        if (!result || result.changes.length === 0) continue;
        moved = applyChanges(text, result.changes);
      } catch (error) {
        if (error instanceof EditError || error instanceof Untrackable) continue;
        throw error;
      }
      // Only a fine move has a copy to edit: a word in its insertion's text.
      const copy = parse(moved).marks.find((mark) => mark.kind === 'ins' && mark.entry.move);
      if (!copy) continue;
      const inCopy = copy.segments.flatMap((segment) =>
        [
          ...moved
            .slice(segment.content.from, segment.content.to)
            .matchAll(/(?<![\w-])[a-z]{4,}(?![\w-])/g),
        ].map((found) => ({ from: segment.content.from + found.index, word: found[0] })),
      );
      if (inCopy.length === 0) continue;
      const { from, word } = pick(inCopy);
      const kind = Math.floor(random() * 3);
      const edit =
        kind === 0
          ? { from: from + word.length, to: from + word.length, insert: ' zest' }
          : { from, to: from + word.length, insert: kind === 1 ? '' : 'zest' };
      // Bo's edit, or Ada's own in her copy, which is a change of its own too.
      const editor = random() < 0.5 ? bo : ada;
      const label = `seed ${seed} gap ${gap.index} edit ${kind} by ${editor.handle} ${JSON.stringify(body)}`;
      const cy = { handle: 'cy', name: 'Cy Park', email: 'cy@example.org' };
      let after: string;
      try {
        after = applyChanges(moved, trackedEdit(moved, edit, { ...context(editor), random: ids }));
      } catch (error) {
        if (error instanceof EditError || error instanceof Untrackable) continue;
        throw error;
      }
      // Now and then a second edit, nested in or over the first: Cy's comment, deletion or insertion
      // on a word of the copy as it reads now (Bo's own word, where he typed one).
      const second = Math.floor(random() * 4);
      if (second < 3) {
        const now = newestView(after);
        const zest = now.text.lastIndexOf('zest');
        const at = zest !== -1 ? zest : now.text.lastIndexOf(word);
        if (at !== -1) {
          const ctx = { ...context(cy), random: ids };
          const whole = { from: now.map.toSource(at, 1), to: now.map.toSource(at + 4, -1) };
          try {
            const changes =
              second === 0
                ? addComment(after, whole, 'A note.', ctx).changes
                : second === 1
                  ? trackedEdit(after, { ...whole, insert: '' }, ctx)
                  : trackedEdit(
                      after,
                      {
                        from: now.map.toSource(at + 2, 1),
                        to: now.map.toSource(at + 2, 1),
                        insert: 'vy',
                      },
                      ctx,
                    );
            after = applyChanges(after, changes);
          } catch (error) {
            if (!(error instanceof EditError) && !(error instanceof Untrackable)) throw error;
          }
        }
      }
      written++;
      expect(parse(after).warnings, label).toEqual([]);
      expect(originalView(after).text, label).toBe(originalView(moved).text);
      const group = copy.entry.group;
      if (editor === ada && parse(after).marks.some((mark) => mark.id === copy.id)) {
        // Her edit is no part of the move: where the move stands (an edit that no fine form holds is
        // widened, and the replacement takes her move in), its marks are the ones it wrote.
        const ofMove = (t: string) =>
          parse(t)
            .marks.filter((mark) => mark.entry.group === group)
            .map((mark) => mark.id);
        expect(ofMove(after), `${label}: the move's marks`).toEqual(ofMove(moved));
      }
      const carriedMove = carriedMoves(after, parse(after)).find((move) => move.group === group);
      if (carriedMove) {
        carried++;
        // Rejecting the move alone takes the copy back with the edit in it, pending.
        const rejected = applyChanges(after, reject(after, carriedMove.insertion.id));
        for (const mark of parse(after).marks.filter((m) => m.entry.group !== group)) {
          expect(
            parse(rejected).marks.map((m) => m.id),
            `${label}: ${mark.id} kept`,
          ).toContain(mark.id);
        }
        expect(originalView(rejected).text, label).toBe(originalView(text).text);
      }
      if (marksIn(after) <= 6) expectEveryOrderAlike(label, after);
    }
    expect(written, 'documents written').toBeGreaterThan(0);
    expect(carried, 'moves that carry the edit').toBeGreaterThan(0);
  }, 600_000);
});
