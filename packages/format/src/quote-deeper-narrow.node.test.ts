import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { recordIds, theirsKeptOut } from './edits-widen.ts';
import { foldsOwn } from './table-widen.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedWhat } from './formatting.ts';
import { TAKES_IN } from './format-blocks.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { expectEveryOrderRead, readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { quoteLevel } from './quote-level.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, expectEachLineOldOrNew, file } from './test-helpers.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';
import { widen } from './widen.ts';

/**
 * A quote one level deeper is written as the replacement of its own blocks where that holds nobody
 * else's change (#2388), and else as the Epic writes the quote (§3.12, and #2425's write that
 * leaves another person's change out). The differential: on
 * random quotes with other people's changes in their blocks, each draw is written both ways, and no
 * draw that the quote's write keeps sound is made unsound by the blocks' own write.
 */

/** Ids enough for a write that tries several forms, each drawing its own. */
const IDS = Array.from({ length: 60 }, (_, i) => `q${(i + 10).toString(36)}x`.slice(0, 4));
const LEDGER = { m2bd: 'bo', w5tq: 'bo', h8rc: 'ada' };

const WORDS = ['wick', 'lamp', 'harbor', 'oil', 'glass', 'tide', 'keeper', 'light'];

function quoteDocument(random: () => number): string {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const words = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
  const ids = ['m2bd', 'w5tq', 'h8rc'];
  const used: Record<string, string> = {};
  const marked = (text: string): string => {
    const id = ids.shift();
    if (!id || random() < 0.4) return text;
    used[id] = LEDGER[id as keyof typeof LEDGER];
    const parts = text.split(' ');
    // (Never the first word: a marker does not start a line that has text, format §3.3.)
    const at = 1 + Math.floor(random() * (parts.length - 1));
    const word = parts[at] ?? 'x';
    const kind = pick(['ins', 'del', 'sub']);
    parts[at] =
      kind === 'ins'
        ? `<!--ins ${id}-->${word}<!--/${id}-->`
        : kind === 'del'
          ? `${word} <!--del ${id} ${pick(WORDS)}-->`
          : `<!--sub ${id} ${pick(WORDS)}-->${word}<!--/${id}-->`;
    return parts.join(' ');
  };
  const block = (): string[] => {
    switch (pick(['p', 'p', 'p', 'lines', 'list', 'heading', 'deep', 'code'])) {
      case 'lines':
        return [`> ${marked(words(3))}`, `> ${words(2)}`];
      case 'list':
        return [`> - ${marked(words(3))}`, `> - ${words(2)}`];
      case 'heading':
        return [`> ## ${marked(words(3))}`];
      case 'deep':
        return [`> > ${marked(words(3))}`];
      case 'code':
        return ['> ```', `> ${words(2)}`, '> ```'];
      default:
        return [`> ${marked(words(4))}`];
    }
  };
  const lines: string[] = [];
  if (random() < 0.3) lines.push(marked(words(3)), '');
  const count = 2 + Math.floor(random() * 3);
  for (let i = 0; i < count; i++) {
    if (i > 0 && random() < 0.8) lines.push('>');
    lines.push(...block());
  }
  if (random() < 0.3) lines.push('', marked(words(3)));
  return file(`${lines.join('\n')}\n`, used);
}

/** Whether `after`, written over `before`, is sound: no warnings, it reads as its newest view in
 * every order of deciding its marks, and rejecting what was added gives `before` back. */
function sound(before: string, changes: TextChange[]): boolean {
  try {
    const after = applyChanges(before, changes);
    if (parse(after).warnings.length > 0) return false;
    let soundBefore = true;
    try {
      expectEveryOrderRead('before', before);
    } catch {
      soundBefore = false;
    }
    if (soundBefore) {
      expectEveryOrderRead('after', after);
      // Each new mark decided alone, then the rest: every line its old or its new text (#2423).
      expectEachLineOldOrNew('after', before, after);
    } else if (readAs(bodyOf(after)) !== readAs(newestView(after).text)) return false;
    const known = new Set(Object.keys(parse(before).ledger.marks));
    let back = after;
    for (const mark of parse(after).marks) {
      if (known.has(mark.id) || mark.kind === 'cmt') continue;
      if (!parse(back).marks.some((m) => m.id === mark.id)) continue;
      back = applyChanges(back, reject(back, mark.id));
    }
    return bodyOf(back).trimEnd() === bodyOf(before).trimEnd();
  } catch {
    return false;
  }
}

type Class = 'sound' | 'wrong' | 'fold' | 'refused' | 'asked' | 'nothing';

/** What a write of a quote's level is: `fold` where another person's mark goes into a payload. */
function classOf(doc: string, write: () => TextChange[]): Class {
  let changes: TextChange[];
  try {
    changes = write();
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return untrackedWhat(error.message) === undefined ? 'refused' : 'asked';
  }
  if (changes.length === 0) return 'nothing';
  const after = applyChanges(doc, changes);
  const theirs = new Set(
    parse(doc)
      .marks.filter((mark) => mark.entry.by !== ada.handle)
      .map((mark) => mark.id),
  );
  if (payloadMarksOf(parse(after)).some((found) => theirs.has(found.mark.id))) return 'fold';
  return sound(doc, changes) ? 'sound' : 'wrong';
}

describe('a quote one level deeper, or its level taken off, by Tab and Shift-Tab (#2388, #2423)', () => {
  it(
    'never folds another person’s mark, and is sound wherever the Epic’s quote write is',
    () => {
      const tally: Record<string, number> = {};
      const worse: string[] = [];
      const folds: string[] = [];
      for (let seed = 1; seed <= fuzzCount(60); seed++) {
        const random = seeded(seed * 41 + 7);
        const doc = quoteDocument(random);
        if (parse(doc).warnings.length > 0) continue;
        const view = newestView(doc);
        // The start of each line's text in the quote: the places a caret is put.
        const places = [...view.text.matchAll(/^(?:> ?)+(?:- |## )?/gm)].map(
          (m) => (m.index ?? 0) + m[0].length,
        );
        for (const seen of places) {
          const range = { from: view.map.toSource(seen, 1), to: view.map.toSource(seen, 1) };
          for (const key of ['Tab', 'Shift-Tab'] as const) {
            const level = quoteLevel(
              view.text,
              parse(view.text),
              { from: seen, to: seen },
              key === 'Tab',
              key === 'Tab',
            );
            if (!level) continue;
            // The base: the Epic's quote write of the same level (§3.12, and the write that
            // leaves another person's change out, #2411, #2425), which Quote makes.
            const base = classOf(doc, () => {
              if (key === 'Shift-Tab') {
                return trackedFormat(doc, range, { kind: 'quote', on: false }, context(ada, IDS))
                  .changes;
              }
              const drawing = recordIds(context(ada, IDS));
              const done = widen(doc, level.changes, drawing.ctx, true, level.lines);
              if (done.touchingOthers.length > 0 || done.folded.length > 0) {
                throw new EditError(TAKES_IN, 'no-legal-placement');
              }
              const kept = theirsKeptOut(
                doc,
                level.changes,
                drawing.replay(true),
                done,
                level.lines,
              );
              const keep = kept && !foldsOwn(parse(doc), kept.changes, context(ada, IDS));
              return keep ? kept.changes : done.changes;
            });
            const op =
              key === 'Tab'
                ? ({ kind: 'quote', on: true, deeper: true } as const)
                : ({ kind: 'quote', on: false } as const);
            const head = classOf(
              doc,
              () => trackedFormat(doc, range, op, context(ada, IDS)).changes,
            );
            const pair = `${key} ${base}→${head}`;
            tally[pair] = (tally[pair] ?? 0) + 1;
            const label = `seed ${seed} at ${seen} ${key}: ${JSON.stringify(bodyOf(doc))}`;
            if (base === 'sound' && head !== 'sound') worse.push(`${pair} ${label}`);
            if (head === 'fold') folds.push(label);
          }
        }
      }
      expect(folds, 'another person’s mark folded into a payload').toEqual([]);
      expect(worse, 'sound → anything else').toEqual([]);
      const out = process.env['REDLINES_TALLY'];
      if (out) appendFileSync(out, `${JSON.stringify(tally)}\n`);
    },
    fuzzTimeout(600_000, 60),
  );
});
