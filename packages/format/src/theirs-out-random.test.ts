// A differential against the writes before #2371 and #2383 (`withoutTheirsOut`): random edits of
// Ada's, with Track Changes on, in callouts in tight and loose items, one and two deep, beside Bo's
// pending marks. Each write is sound (Bo's marks are his own still, not held in a replacement's old
// text, and where the file read as its newest view, every order of decisions reads alike and as
// it), wrong (it holds his marks in a replacement's old text, which format §3.12 allows where no
// write keeps them out, #808), unread (it reads otherwise: never), refused, or asked (the editor
// asks for his change to be decided first). A write sound before is sound now, and none that was
// written is refused or asked now; fewer are wrong.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { EditError } from './errors.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, everyOrder, exactly, file } from './test-helpers.ts';
import { trackedEdits, withoutTheirsOut } from './track.ts';
import { newestView } from './views.ts';

type Verdict = 'sound' | 'wrong' | 'unread' | 'refused' | 'asked';

const BODIES: string[][] = [
  ['<!--ins b2cd-->', '', 'Hi<!--/b2cd--> there.'],
  ['Hi <!--ins b2cd-->there<!--/b2cd--> now.'],
  ['Hi <!--del b2cd-->old <!--/b2cd-->there.'],
  ['First line.', '', '<!--ins b2cd-->', '', 'Hi<!--/b2cd--> there.'],
  ['Hi <!--sub b2cd old="was"-->is<!--/b2cd--> there.'],
  ['First line.', '', 'Hi <!--ins b2cd-->there<!--/b2cd--> now.'],
];

/** Head, the callout's prefix, and tail, for each place. */
const PLACES: [string, string, string][] = [
  ['- Intro.\n', '  ', '- Next.\n'],
  ['- Intro.\n\n', '  ', '\n- Next.\n'],
  ['- Top.\n\n  - Intro.\n', '    ', '  - Next.\n\n- Last.\n'],
  ['- Top.\n  - Intro.\n', '    ', '  - Next.\n- Last.\n'],
  ['- Top.\n\n  - Intro.\n\n', '    ', '\n  - Next.\n\n- Last.\n'],
];

const document = ([head, prefix, tail]: [string, string, string], body: string[]): string =>
  file(
    head +
      ['::: {.callout-note}', ...body, ':::']
        .map((line) => (line ? prefix + line : line))
        .join('\n') +
      '\n' +
      tail,
    { b2cd: 'bo' },
  );

function readsAlike(text: string): boolean {
  if (readAs(bodyOf(text)) !== readAs(newestView(text).text)) return false;
  const { outcomes, stuck } = everyOrder(text, exactly);
  return stuck.length === 0 && [...outcomes.values()].every((results) => results.size === 1);
}

function verdict(doc: string, at: number, insert: string, del: number, seed: number): Verdict {
  let after: string;
  try {
    const { changes } = trackedEdits(
      doc,
      [{ from: at, to: at + del, insert }],
      context(ada, [], {
        dialect: 'pandoc',
        random: (
          (draw) => (n: number) =>
            Uint8Array.from({ length: n }, () => draw() * 256)
        )(seeded(seed)),
      }),
    );
    after = applyChanges(doc, changes);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return /Bo Chen/.test(error.message) ? 'asked' : 'refused';
  }
  if (!parse(after).marks.some((mark) => mark.id === 'b2cd')) return 'wrong';
  // A write that reads otherwise is never right, whatever it holds.
  if (readsAlike(doc) && !readsAlike(after)) return 'unread';
  return 'sound';
}

describe('keeping another person’s marks out of a replacement (#2371, #2383), against before', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random edits`,
    () => {
      const random = seeded(2383);
      const counts = { before: {} as Record<Verdict, number>, now: {} as Record<Verdict, number> };
      const failures: string[] = [];
      withDialect('pandoc', () => {
        for (let n = 0; n < draws; n++) {
          const place = PLACES[Math.floor(random() * PLACES.length)]!;
          const body = BODIES[Math.floor(random() * BODIES.length)]!;
          const doc = document(place, body);
          const from = doc.indexOf('\n', doc.indexOf('::: {.callout-note}')) + 1;
          const to = doc.lastIndexOf('\n', doc.lastIndexOf(':::')) + 1;
          const at = from + Math.floor(random() * (to - from));
          const opener = doc.lastIndexOf('<!--', at);
          if (opener >= 0 && opener < at && doc.indexOf('-->', opener) >= at) continue;
          // Not inside the line's container prefix, which the editor hides.
          const lineFrom = doc.lastIndexOf('\n', at - 1) + 1;
          if (at > lineFrom && at - lineFrom < place[1].length) continue;
          const kind = random();
          const [insert, del] =
            kind < 0.4
              ? ['\n', 0]
              : kind < 0.7
                ? [`\n${place[1]}`, 0]
                : kind < 0.9
                  ? ['Q', 0]
                  : ['', 1];
          if (del && /[<>\n-]/.test(doc[at] ?? '\n')) continue;
          const before = withoutTheirsOut(() => verdict(doc, at, insert, del, n));
          const now = verdict(doc, at, insert, del, n);
          counts.before[before] = (counts.before[before] ?? 0) + 1;
          counts.now[now] = (counts.now[now] ?? 0) + 1;
          const where = `${JSON.stringify(place[0])} ${JSON.stringify(insert)}${del ? ' (delete)' : ''} at ${JSON.stringify(doc.slice(at - 6, at))}‸${JSON.stringify(doc.slice(at, at + 6))}`;
          if (before === 'sound' && now !== 'sound')
            failures.push(`sound before, ${now} now: ${where}`);
          if (before === 'wrong' && (now === 'refused' || now === 'asked')) {
            failures.push(`written before, ${now} now: ${where}`);
          }
        }
      });
      console.log(`#2383 differential: ${JSON.stringify(counts)}`);
      expect(failures).toEqual([]);
      expect(counts.now.unread ?? 0, 'writes that read otherwise').toBe(0);
      expect(counts.now.wrong ?? 0).toBeLessThanOrEqual(counts.before.wrong ?? 0);
    },
    fuzzTimeout(180_000, 40),
  );
});
