// A tracked move of blocks on random documents (format §3.14): where the format writes it, the
// move is one group, rejecting it gives the original, the newest view is the plain move's, and
// every order of decisions reads alike, judged by micromark; where not even the widened write can
// be made it throws Untrackable and writes nothing.

import { describe, expect, it, vi } from 'vitest';
import { blockRunAt, moveBlockEdits, trackedBlockMove } from './block-move.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectEveryOrderRead, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { fuzzCount, listDocument, randomDocument, seeded } from './random-docs.ts';
import { ada, context } from './test-helpers.ts';
import { Untrackable } from './widen.ts';
import { newestView, originalView } from './views.ts';

vi.setConfig({ testTimeout: 60_000 });

/** The text with ordered-list numbers as written (known gap: they are not renumbered), and with
 * blank lines collapsed: a replacement's closer stands alone on the line after a fence, indented
 * code or other line it can't join (format §3.12), so the newest view keeps a blank line there
 * that the plain move has not. Markdown reads both alike (the every-order check judges that). */
const numberless = (text: string) =>
  text
    .trimEnd()
    .replace(/^(\s*(?:>\s*)*)\d{1,9}([.)])/gm, '$1N$2')
    .replace(/\n(?:[ \t]*\n)+/g, '\n');

/** The marks of a file, and those inside the payloads of its substitutions. */
const marksIn = (text: string) => parse(text).marks.length + payloadMarksOf(parse(text)).length;

describe('the tracked move of blocks on random documents', () => {
  const runs = fuzzCount(40);
  for (const [index, make] of [randomDocument, listDocument].entries()) {
    it(`${make.name}: sound where written (${runs} documents)`, () => {
      let written = 0;
      for (let seed = 1; seed <= runs; seed++) {
        const random = seeded(seed * 7 + index);
        const text = make(random);
        if (parse(text).warnings.length > 0) continue;
        const view = newestView(text);
        const at = Math.floor(random() * (view.text.length + 1));
        const run = blockRunAt(text, {
          from: view.map.toSource(at, 1),
          to: view.map.toSource(at, 1),
        });
        if (!run || run.gaps.length === 0) continue;
        const gap = run.gaps[Math.floor(random() * run.gaps.length)]!;
        const label = `seed ${seed} gap ${gap.index} ${JSON.stringify(text.slice(0, 80))}`;
        let after: string;
        try {
          const result = trackedBlockMove(text, run, gap, {
            ...context(ada),
            random: (n) => Uint8Array.from({ length: n }, () => Math.floor(random() * 19)),
          });
          if (!result || result.changes.length === 0) continue;
          after = applyChanges(text, result.changes);
        } catch (error) {
          if (error instanceof EditError || error instanceof Untrackable) continue;
          throw error;
        }
        written++;
        expect(parse(after).warnings, label).toEqual([]);
        // A blank line above a list (written where a move would leave an empty item, or a number
        // other than 1, first under a line of text, #1103) is no text of either view.
        const blanks = (view: string) => view.replace(/\n{2,}/g, '\n');
        expect(blanks(originalView(after).text), label).toBe(blanks(originalView(text).text));
        // The newest view is what the plain move makes (in a file with no marks: the plain edits
        // don't carry others' marks).
        const plain = moveBlockEdits(text, run, gap);
        if (plain && parse(text).marks.length === 0) {
          expect(numberless(newestView(after).text), label).toBe(
            numberless(newestView(applyChanges(text, plain.edits)).text),
          );
        }
        if (readsAsNewest(text) && marksIn(after) <= 3) {
          expectEveryOrderRead(label, after);
        }
      }
      expect(written, 'documents written').toBeGreaterThan(0);
    }, 600_000);
  }

  // A table that holds another person's pending change, among paragraphs, headings and HTML blocks
  // (some with their changes too), moved to any gap (#1373, #1463): where written, the table's row
  // with Bo's change is as he left it once the move is accepted (the copy carries it, #1569), and
  // every order of decisions reads alike.
  it(`a table that holds another person's change: sound where written (${runs} documents)`, () => {
    const marks = [
      (id: string) => `Bo<!--ins ${id}--> and Ada<!--/${id}-->`,
      (id: string) => `Bo<!--del ${id}  and Ada-->`,
      (id: string) => `<!--sub ${id} Ada-->Bo<!--/${id}-->`,
    ];
    const blocks = [
      () => 'A paragraph.',
      () => '## A heading',
      () => 'Two <!--ins m2bd-->new<!--/m2bd--> words.',
      () => '- an item\n- another',
      // The mover's own pending changes (#1052: a move of them asks).
      () => 'Her <!--ins q6rs-->own<!--/q6rs--> words.',
      () => 'Her <!--del r7st gone -->words.',
      // An HTML block, which takes the next line as its own (#1463).
      () => '<img src="a.png" alt="A picture">',
    ];
    let written = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed * 13 + 5);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
      const row = `| Q3 | Quarto | ${pick(marks)('k3x9')} |`;
      const table = `| Quarter | Theme | Lead |\n| --- | --- | --- |\n| Q1 | Review | Ada |\n${row}`;
      const parts = Array.from({ length: 2 + Math.floor(random() * 3) }, () => pick(blocks)());
      parts.splice(Math.floor(random() * (parts.length + 1)), 0, table);
      const body = parts.join('\n\n');
      const ids: Record<string, string> = { k3x9: 'bo' };
      if (body.includes('m2bd')) ids['m2bd'] = 'bo';
      if (body.includes('q6rs')) ids['q6rs'] = 'ada';
      if (body.includes('r7st')) ids['r7st'] = 'ada';
      const text = `${body}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n${Object.entries(
        ids,
      )
        .map(([id, by]) => `  ${id}: {by: ${by}, at: 2026-11-19T14:05Z}\n`)
        .join('')}-->\n`;
      if (parse(text).warnings.length > 0) continue;
      const view = newestView(text);
      const at = view.text.indexOf('| Quarter');
      const run = blockRunAt(text, {
        from: view.map.toSource(at, 1),
        to: view.map.toSource(at, 1),
      });
      if (!run || run.kind !== 'table' || run.gaps.length === 0) continue;
      const label = `seed ${seed} ${JSON.stringify(body)}`;
      /** The table moved to a random gap by Ada, or undefined where she is asked. */
      const moveOnce = (from: string): string | undefined => {
        const v = newestView(from);
        const t = v.text.indexOf('| Quarter');
        const r = blockRunAt(from, { from: v.map.toSource(t, 1), to: v.map.toSource(t, 1) });
        if (!r || r.kind !== 'table' || r.gaps.length === 0) return undefined;
        const g = r.gaps[Math.floor(random() * r.gaps.length)]!;
        try {
          const result = trackedBlockMove(from, r, g, {
            ...context(ada),
            random: (n) => Uint8Array.from({ length: n }, () => Math.floor(random() * 19)),
          });
          if (!result || result.changes.length === 0) return undefined;
          return applyChanges(from, result.changes);
        } catch (error) {
          if (error instanceof EditError || error instanceof Untrackable) return undefined;
          throw error;
        }
      };
      const after = moveOnce(text);
      if (after === undefined) continue;
      written++;
      expect(parse(after).warnings, label).toEqual([]);
      expect(originalView(after).text, label).toBe(originalView(text).text);
      // The move's card rejects it byte for byte: Ada's own changes are as they were.
      const card = (from: string, to: string) => {
        const made = parse(to).marks.find((m) => !parse(from).marks.some((o) => o.id === m.id));
        return parse(to)
          .marks.filter(
            (m) => made?.entry.group !== undefined && m.entry.group === made.entry.group,
          )
          .map((m) => m.id);
      };
      // Accepted from its card, the move leaves Bo's row as he left it, markers and all.
      expect(
        applyChanges(after, acceptMarks(after, card(text, after))),
        `${label}: Bo's row`,
      ).toContain(row);
      const bodyOf = (t: string) => t.slice(0, parse(t).ledgerRange?.from ?? t.length);
      expect(bodyOf(applyChanges(after, rejectMarks(after, card(text, after)))), label).toBe(
        bodyOf(text),
      );
      // A second move, of the table again, is one change of its own too, or asks.
      const again = moveOnce(after);
      if (again !== undefined) {
        // A second move of a copy that carries Bo's change is one move from the old place, the
        // first taken back (format §3.14): its card gives the file before both back. Any other is a
        // move of its own, whose card gives the first move's file back.
        const first = card(text, after);
        const rewritten = !parse(again).marks.some((m) => first.includes(m.id));
        const ids = card(after, again);
        if (ids.length > 0) {
          expect(bodyOf(applyChanges(again, rejectMarks(again, ids))), `${label} again`).toBe(
            bodyOf(rewritten ? text : after),
          );
        } else expect(bodyOf(again), `${label} again: moved back`).toBe(bodyOf(text));
        if (readsAsNewest(text) && marksIn(again) <= 5)
          expectEveryOrderRead(`${label} again`, again);
        const adas = parse(again)
          .marks.filter((m) => m.entry.by === 'ada')
          .map((m) => m.id);
        expect(applyChanges(again, acceptMarks(again, adas)), `${label} again: Bo's row`).toContain(
          row,
        );
      }
      // Every order, where the decisions are few enough to try them all here (a deeper draw on
      // GitHub's runners tries more documents).
      if (readsAsNewest(text) && marksIn(after) <= 5) expectEveryOrderRead(label, after);
    }
    expect(written, 'documents written').toBeGreaterThan(0);
  }, 600_000);
});
