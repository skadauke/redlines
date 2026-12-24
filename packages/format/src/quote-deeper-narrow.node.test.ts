import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { recordIds, theirsKeptOut } from './edits-widen.ts';
import { foldsOwn } from './table-widen.ts';
import { EditError } from './errors.ts';
import { trackedFormat } from './formatting.ts';
import { expectEveryOrderRead, readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { quoteLevel } from './quote-level.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';
import { Untrackable, widen } from './widen.ts';

/**
 * A quote one level deeper is written as the replacement of its own blocks where that holds nobody
 * else's change (#2388), and else as the Epic writes the quote (§3.12, and #2425's write that
 * leaves another person's change out). The differential: on
 * random quotes with other people's changes in their blocks, each draw is written both ways, and no
 * draw that the quote's write keeps sound is made unsound by the blocks' own write.
 */

const IDS = ['k3x9', 'm2b4', 'p5q6', 'r7s8', 'v2pc'];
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
    if (soundBefore) expectEveryOrderRead('after', after);
    else if (readAs(bodyOf(after)) !== readAs(newestView(after).text)) return false;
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

describe('a quote one level deeper, its blocks alone or the quote (#2388)', () => {
  it(
    'the blocks’ own write is sound wherever the quote’s write is',
    () => {
      const tally = {
        draws: 0,
        narrow: 0,
        wideSound: 0,
        worse: 0,
        better: 0,
        noWide: 0,
        noNarrow: 0,
        unsoundBefore: 0,
        warned: 0,
        noLevel: 0,
      };
      const worse: string[] = [];
      for (let seed = 1; seed <= fuzzCount(60); seed++) {
        const random = seeded(seed * 41 + 7);
        const doc = quoteDocument(random);
        const read = parse(doc);
        if (read.warnings.length > 0) {
          tally.warned++;
          continue;
        }
        try {
          expectEveryOrderRead('doc', doc);
        } catch {
          tally.unsoundBefore++;
        }
        const view = newestView(doc);
        // The start of each line's text in the quote: the places a caret is put.
        const places = [...view.text.matchAll(/^(?:> ?)+(?:- |## )?/gm)].map(
          (m) => (m.index ?? 0) + m[0].length,
        );
        for (const seen of places) {
          const level = quoteLevel(
            view.text,
            parse(view.text),
            { from: seen, to: seen },
            true,
            true,
          );
          if (!level) {
            tally.noLevel++;
            continue;
          }
          const range = { from: view.map.toSource(seen, 1), to: view.map.toSource(seen, 1) };
          let narrow: TextChange[] | undefined;
          try {
            narrow = trackedFormat(
              doc,
              range,
              { kind: 'quote', on: true, deeper: true },
              context(ada, IDS),
            ).changes;
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
          }
          let wide: TextChange[] | undefined;
          try {
            // As the Epic writes the quote: refused where another person's change touches it at
            // its edge, or where it folds the author's own; and where it holds another person's
            // change, the write that leaves theirs out, where one reads right (#2411, #2425).
            const drawing = recordIds(context(ada, IDS));
            const done = widen(doc, level.changes, drawing.ctx, true, level.lines);
            if (done.touchingOthers.length === 0 && done.folded.length === 0) {
              const kept = theirsKeptOut(
                doc,
                level.changes,
                drawing.replay(true),
                done,
                level.lines,
              );
              const keep = kept && !foldsOwn(parse(doc), kept.changes, context(ada, IDS));
              wide = keep ? kept.changes : done.changes;
            }
          } catch (error) {
            if (!(error instanceof Untrackable) && !(error instanceof EditError)) throw error;
          }
          tally.draws++;
          const label = `seed ${seed} at ${seen}`;
          if (wide === undefined) tally.noWide++;
          if (narrow === undefined) tally.noNarrow++;
          const narrowed =
            narrow !== undefined &&
            (wide === undefined || applyChanges(doc, narrow) !== applyChanges(doc, wide));
          if (narrowed) tally.narrow++;
          const wideOk = wide !== undefined && sound(doc, wide);
          const narrowOk = narrow !== undefined && sound(doc, narrow);
          if (wideOk) tally.wideSound++;
          // (A draw the quote's write takes and the blocks' own refuses would be a new refusal.)
          if (wideOk && !narrowOk) {
            tally.worse++;
            worse.push(`${label}: ${JSON.stringify(bodyOf(doc))}`);
          }
          if (!wideOk && narrowOk) tally.better++;
        }
      }
      expect(worse, 'sound → anything else').toEqual([]);
      expect(tally.narrow, 'the blocks’ own write taken').toBeGreaterThan(0);
      const out = process.env['REDLINES_TALLY'];
      if (out) appendFileSync(out, `${JSON.stringify(tally)}\n`);
    },
    fuzzTimeout(600_000, 60),
  );
});
