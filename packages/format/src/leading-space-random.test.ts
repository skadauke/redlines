// Spaces typed at the start of a block's text where Markdown reads none, beside another person's
// pending mark (format §3.2, #2302), on random documents: at every line's start and after every
// line's quote markers, list marker and task box, one to three spaces, in LF and CRLF. Where Ada's
// write is nothing, the spaces typed with Track Changes off would not change how the newest view
// reads; where it is something (no other person's mark in the block), the file still parses
// cleanly and its original view is the one it had.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { paragraphStartLead } from './item-spaces.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import {
  adjacentListsDocument,
  fuzzCount,
  listDocument,
  randomDocument,
  seeded,
} from './random-docs.ts';
import { ada, bodyOf, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView, originalView } from './views.ts';

/** Where a line's text starts in `body`, after its quote markers, list marker and task box, and
 * the line's start, for every line. */
function places(body: string): number[] {
  const out: number[] = [];
  const container = /^(?:[ \t]*>[ \t]?)*(?:[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;
  let at = 0;
  for (const line of body.split('\n')) {
    out.push(at);
    const prefix = container.exec(line)![0].length;
    if (prefix > 0) out.push(at + prefix);
    at += line.length + 1;
  }
  return out;
}

const FIRST = 'bcdfghjkmnpqrstvwxz';
const REST = `${FIRST}23456789`;

/** Forty ids of their own for the `k`th edit, so that a write that draws many (a widened one) never
 * runs out: 19 × 27³ ids in all, and 300 documents of six edits take 72,000. */
function idsFor(k: number): string[] {
  return Array.from({ length: 40 }, (_, i) => {
    const j = k * 40 + i;
    return `${FIRST[j % 19]}${REST[Math.floor(j / 19) % 27]}${REST[Math.floor(j / 513) % 27]}${REST[Math.floor(j / 13851) % 27]}`;
  });
}

describe('spaces at a block text’s start beside another person’s mark, on random documents', () => {
  const runs = fuzzCount(40);
  const makers = [randomDocument, listDocument, adjacentListsDocument] as const;
  for (const [index, make] of makers.entries()) {
    it(`${make.name}: nothing only where Markdown reads no spaces (${runs} documents)`, () => {
      let nothing = 0;
      for (let seed = 1; seed <= runs; seed++) {
        const random = seeded(seed * 7 + index);
        const lf = make(random);
        if (parse(lf).warnings.length > 0) continue;
        const crlf = random() < 0.3;
        const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
        const body = bodyOf(text);
        const spots = places(body.replaceAll('\r\n', '\n'));
        for (let n = 0; n < 6 && spots.length > 0; n++) {
          let at = spots[Math.floor(random() * spots.length)]!;
          if (crlf) at += body.replaceAll('\r\n', '\n').slice(0, at).split('\n').length - 1;
          const insert = ' '.repeat(1 + Math.floor(random() * 3));
          const edit = { from: at, to: at, insert };
          const label = `seed ${seed} at ${at} ${JSON.stringify(insert)} ${JSON.stringify(body.slice(Math.max(0, at - 40), at + 40))}`;
          let changes;
          try {
            changes = trackedEdits(text, [edit], context(ada, idsFor(seed * 6 + n))).changes;
          } catch (error) {
            if (error instanceof EditError) continue;
            throw error;
          }
          // The rule's own places only (an item's or a heading's text start, and a table's row,
          // have rules of their own).
          if (!paragraphStartLead(text, edit)) continue;
          if (changes.length === 0) {
            nothing++;
            // Markdown reads no spaces there: typed with Track Changes off, the newest view reads
            // as it did (HTML shows a run of spaces as one: micromark here has no task boxes, and
            // reads the spaces after one as the item's text).
            const off = applyChanges(text, untrackedEdit(text, edit, {}));
            const shown = (view: string) => readAs(view).replace(/ +/g, ' ');
            expect(shown(newestView(off).text), label).toBe(shown(newestView(text).text));
            continue;
          }
          const after = applyChanges(text, changes);
          expect(parse(after).warnings, label).toEqual([]);
          expect(originalView(after).text, label).toBe(originalView(text).text);
        }
      }
      expect(nothing, 'edits written as nothing').toBeGreaterThan(0);
    }, 600_000);
  }
});
