// A differential of #2406 against the writes before it (`withoutBeforeTheirs`): random lists with
// another person's pending marks at the start of items' text and elsewhere, and Ada's Return
// (a new item's break, as the editor sends it) at random places in the items, Track Changes on.
// Each write is sound (every mark of Bo's is a mark of the file still, unescaped; rejecting Ada's
// changes gives the file back; and where the file read alike in every order, it still does),
// wrong, or refused. A write sound before is sound now, and none is refused now that was written.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, everyOrder, exactly, file } from './test-helpers.ts';
import { trackedEdits, withoutBeforeTheirs } from './track.ts';
import { newestView } from './views.ts';

type Verdict = 'sound' | 'wrong' | 'refused';

const BULLETS = ['- ', '* ', '+ ', '1. ', '- [ ] ', '> - ', '  - '];
const BO: ((w: string, id: string) => string)[] = [
  (w: string, id: string) => `<!--ins ${id}-->${w}<!--/${id}--> text`,
  (w: string, id: string) => `<!--sub ${id} old="was"-->${w}<!--/${id}--> text`,
  (w: string, id: string) => `<!--del ${id} gone -->${w} text`,
  (w: string, id: string) => `${w} <!--ins ${id}-->more<!--/${id}--> text`,
  (w: string) => `${w} text`,
];

function readsAlike(text: string): boolean {
  if (readAs(bodyOf(text)) !== readAs(newestView(text).text)) return false;
  try {
    const { outcomes, stuck } = everyOrder(text, exactly);
    return stuck.length === 0 && [...outcomes.values()].every((results) => results.size === 1);
  } catch (error) {
    // A decision refused in some order: that order doesn't read alike.
    if (error instanceof EditError) return false;
    throw error;
  }
}

function verdict(doc: string, at: number, insert: string, seed: number): Verdict {
  let after: string;
  try {
    const { changes } = trackedEdits(
      doc,
      [{ from: at, to: at, insert }],
      context(ada, [], {
        random: (
          (draw) => (n: number) =>
            Uint8Array.from({ length: n }, () => draw() * 256)
        )(seeded(seed)),
      }),
    );
    after = applyChanges(doc, changes);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'refused';
  }
  const ids = parse(doc).marks.map((mark) => mark.id);
  const now = new Set(parse(after).marks.map((mark) => mark.id));
  if (ids.some((id) => !now.has(id))) return 'wrong';
  try {
    const back = applyChanges(
      after,
      rejectAll(after, (mark) => mark.entry.by === 'ada'),
    );
    if (bodyOf(back).replace(/\n+$/, '') !== bodyOf(doc).replace(/\n+$/, '')) return 'wrong';
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'wrong';
  }
  if (readsAlike(doc) && !readsAlike(after)) return 'wrong';
  return 'sound';
}

describe('Return at an item’s text beside another person’s marks (#2406), against before', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random Returns`,
    () => {
      const random = seeded(2406);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      const counts = { before: {} as Record<string, number>, now: {} as Record<string, number> };
      const failures: string[] = [];
      for (let n = 0; n < draws; n++) {
        const bullet = pick(BULLETS);
        const head = bullet.startsWith('  ') ? '- top\n' : '';
        const items = 2 + Math.floor(random() * 2);
        const lines = Array.from(
          { length: items },
          (_, i) => `${bullet}${pick(BO)(`w${i}`, `b7c${i}`)}`,
        );
        const doc = file(
          `${head}${lines.join(random() < 0.3 ? `\n${bullet.startsWith('>') ? '>' : ''}\n` : '\n')}\n`,
          {
            b7c0: 'bo',
            b7c1: 'bo',
            b7c2: 'bo',
          },
        );
        // A place in an item's line past its bullet: its text's start, either side of a marker, or
        // inside the text.
        // An item's line after the first (not the parent's, nor a blank line).
        const starts = [...doc.matchAll(/^.*$/gm)].filter((m) => m[0].startsWith(bullet));
        const chosen = starts[1 + Math.floor(random() * (starts.length - 1))]!;
        const lineAt = chosen.index;
        const text = chosen[0];
        const after = lineAt + bullet.length;
        const choices = [
          after,
          after + (text.slice(bullet.length).match(/^<!--[^]*?-->/)?.[0].length ?? 0),
          after + 2,
        ];
        const at = pick(choices);
        const quote = bullet.startsWith('>') ? '> ' : '';
        const insert = `\n${quote}${bullet.replace(/^> /, '')}`;
        const before = withoutBeforeTheirs(() => verdict(doc, at, insert, n));
        const now = verdict(doc, at, insert, n);
        counts.before[before] = (counts.before[before] ?? 0) + 1;
        counts.now[now] = (counts.now[now] ?? 0) + 1;
        const where = `${JSON.stringify(bodyOf(doc))} at ${at}`;
        if (before === 'sound' && now !== 'sound')
          failures.push(`sound before, ${now} now: ${where}`);
        if (now === 'refused' && before !== 'refused') failures.push(`refused now: ${where}`);
      }
      console.log(`#2406 differential: ${JSON.stringify(counts)}`);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(120_000, 40),
  );
});
