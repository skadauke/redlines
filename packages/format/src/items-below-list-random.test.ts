// Items written one blank line below a list (format §3.12, #2215), drawn at random: a list (tight
// or loose, `-` `*` `+` `1.` `1)`, in a quote or not), the items pasted (two or three, any marker,
// tasks), the block after it (a paragraph, a heading, a list, code or nothing), and Bo's pending
// insertion, deletion or comment in the list's first or last item, in the block above, or in the
// block after. Each write is held to the rules (hardening.md, step 2): Bo's marks as they were,
// after Ada's change is written, accepted and rejected; every order of decisions reads alike, by
// micromark (\`expectSound\`); rejected, the start.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { expectSound } from './oracle.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';
import {
  itemsFromListAbove,
  itemsJoinListAbove,
  markerAfterItems,
  readsOtherAsIs,
} from './widen.ts';

const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-10-31T09:00Z' };
const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:00Z}\n-->\n';
/** The ledger where Bo's mark is a comment: a thread, not a mark's entry. */
const THREAD_LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nthreads:\n  k3x9:\n    by: bo\n    at: 2026-12-22T09:00Z\n    text: |-\n      A note.\n-->\n';

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)]!;

/** Bo's mark around `word`, of a drawn kind. */
function bo(random: () => number, word: string): string {
  return pick(random, [
    `<!--ins k3x9-->${word}<!--/k3x9-->`,
    `<!--del k3x9 ${word}-->`,
    `<!--hl k3x9-->${word}<!--/k3x9-->`,
    `<!--cmt k3x9-->${word}<!--/k3x9-->`,
  ]);
}

function draw(random: () => number): { text: string; at: number; insert: string } {
  const quote = random() < 0.25 ? '> ' : '';
  const marker = pick(random, ['-', '*', '+', '1.', '1)']);
  const loose = random() < 0.3;
  const n = 2 + Math.floor(random() * 3);
  const where = pick(random, ['none', 'first', 'last', 'above', 'after', 'after']);
  const items = Array.from({ length: n }, (_, i) => {
    const m = /\d/.test(marker) ? `${i + 1}${marker.slice(-1)}` : marker;
    const word =
      (where === 'first' && i === 0) || (where === 'last' && i === n - 1)
        ? `item ${bo(random, 'bo')} words`
        : `item ${i} words`;
    return `${quote}${m} ${word}`;
  });
  const blank = quote.trimEnd();
  const above = where === 'above' ? `Above ${bo(random, 'bo')} text.` : 'Above text.';
  const afterWord = where === 'after' ? `para ${bo(random, 'bo')} after` : 'para after';
  const after = pick(random, [afterWord, `# ${afterWord}`, `- ${afterWord}`, '    code', '']);
  const pm = pick(random, ['-', '*', '1.', '- [ ]']);
  const count = 2 + Math.floor(random() * 2);
  const insert = Array.from({ length: count }, (_, i) =>
    pm === '1.' ? `${n + i + 1}. pq${i}` : `${pm} pq${i}`,
  ).join(`\n${quote}`);
  const lines = [above, ''];
  items.forEach((item, i) => {
    if (loose && i > 0) lines.push(blank);
    lines.push(item);
  });
  lines.push(blank);
  const caretLine = lines.length;
  lines.push(quote);
  if (after) lines.push(blank, `${quote}${after}`);
  const body = `${lines.join('\n')}\n`;
  const at = lines.slice(0, caretLine).join('\n').length + 1 + quote.length;
  const ledger = body.includes('<!--cmt k3x9') ? THREAD_LEDGER : LEDGER;
  const text = body + (body.includes('k3x9') ? ledger : '');
  return { text, at, insert };
}

const bos = (file: string) =>
  parse(file)
    .marks.filter((m) => m.entry.by === 'bo')
    .map(
      (m) =>
        `${m.id} ${m.kind} ${m.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
    )
    .join(',');

describe('items below a list, on random documents (#2215)', () => {
  const runs = fuzzCount(300);
  it(`${runs} documents`, () => {
    let written = 0;
    const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed * 13 + 5);
      const { text, at, insert } = draw(random);
      if (parse(text).warnings.length > 0) continue;
      // The rule's own shape only: elsewhere the write is the Epic's.
      const edits = [{ from: at, to: at, insert }];
      if (!itemsFromListAbove(text, edits) || !itemsJoinListAbove(text, edits)) continue;
      const label = `seed ${seed} ${JSON.stringify(text.split('\n<!--')[0])} ← ${JSON.stringify(insert)}`;
      let file: string;
      try {
        file = applyChanges(text, trackedEdits(text, [{ from: at, to: at, insert }], ctx).changes);
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      written++;
      const theirs = bos(text);
      expect(bos(file), `${label}: Bo's as they were`).toBe(theirs);
      expect(bos(applyChanges(file, acceptAll(file, mine))), `${label}: accepted`).toBe(theirs);
      const rejected = applyChanges(file, rejectAll(file, mine));
      expect(bos(rejected), `${label}: rejected`).toBe(theirs);
      expect(newestView(rejected).text, `${label}: rejected, the start`).toBe(
        newestView(text).text,
      );
      if (file.includes('<!--sub ')) {
        expect(readsOtherAsIs(file), `${label}: reads as its newest view`).toBe(false);
      }
      // Bo's change in the block after keeps the Epic's write, the insertion as typed, whose
      // opener alone on its line can part the items from the list in some order (#2215's lone
      // opener, as at the base): his marks are held, not the orders.
      if (!(markerAfterItems(text, edits) && !file.includes('<!--sub '))) expectSound(label, file);
    }
    expect(written, 'some written').toBeGreaterThan(runs / 10);
  }, 300_000);
});
