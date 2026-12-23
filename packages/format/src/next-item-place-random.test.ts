// A differential against the writes before #2311's place (`withoutNextItemPlace`): random lists
// whose first item is fenced code, closed or open, with Bo's pending marks in the items after it,
// and Ada's edits in the code, Track Changes on. Each write is sound (Bo's marks are his own, not
// held in a replacement's old text, and every order of decisions reads alike and as the newest
// view where the file did), held (his marks in her replacement's old text, as format §3.12
// allows), unread (it reads otherwise: never), refused, or asked. A write sound before is sound
// now, and none is refused or asked now that was written before.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, everyOrder, exactly, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';
import { withoutNextItemPlace } from './widen.ts';

type Verdict = 'sound' | 'held' | 'unread' | 'refused' | 'asked';

const MARKERS = ['- ', '* ', '1. ', '- [ ] '];
const WORDS = ['b', 'word', '日本', 'café', 'http://x.io', '*b*', '`b`', 'amp;', 'b_c'];
const BO = [
  (w: string) => `${w}<!--ins k3x9-->q<!--/k3x9-->`,
  (w: string) => `${w} <!--del k3x9-->old <!--/k3x9-->text`,
  (w: string) => `<!--ins k3x9-->${w}<!--/k3x9--> text`,
  (w: string) => `${w} <!--sub k3x9 old="was"-->is<!--/k3x9-->`,
];

function documentOf(random: () => number): string {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const marker = pick(MARKERS);
  const numbered = /\d/.test(marker);
  const nextMarker = (n: number) => (numbered ? `${n}. ` : marker);
  const pad = ' '.repeat(numbered ? 3 : 2);
  const open = random() < 0.3;
  const loose = random() < 0.25;
  const code = [`${numbered ? '1. ' : marker.replace('[ ] ', '')}\`\`\``, `${pad}let a = 1;`];
  if (!open) code.push(`${pad}\`\`\``);
  const items = [code.join('\n')];
  const count = 1 + Math.floor(random() * 3);
  for (let i = 0; i < count; i++) {
    const word = pick(WORDS);
    items.push(`${nextMarker(i + 2)}${random() < 0.6 ? pick(BO)(word) : `${word} text`}`);
  }
  let body = `${items.join(loose ? '\n\n' : '\n')}\n`;
  const depth = random();
  if (depth < 0.2) body = body.replace(/^(?=.)/gm, '> ');
  else if (depth < 0.4) body = `- top\n${body.replace(/^(?=.)/gm, '  ')}`;
  const doc = file(body, { k3x9: 'bo' });
  return random() < 0.2 ? doc.replaceAll('\n', '\r\n') : doc;
}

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
  if (!parse(doc).marks.some((mark) => mark.id === 'k3x9')) return 'sound';
  if (!parse(after).marks.some((mark) => mark.id === 'k3x9')) return 'held';
  if (readsAlike(doc) && !readsAlike(after)) return 'unread';
  return 'sound';
}

describe('the closer after the next item’s first word (#2311), against before', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random edits in an item's code`,
    () => {
      const random = seeded(2311);
      const counts = { before: {} as Record<Verdict, number>, now: {} as Record<Verdict, number> };
      const failures: string[] = [];
      const older: string[] = [];
      for (let n = 0; n < draws; n++) {
        const doc = documentOf(random);
        const code = doc.indexOf('let a = 1;');
        const at = code + Math.floor(random() * 10);
        const kind = random();
        const [insert, del] = kind < 0.6 ? ['x', 0] : kind < 0.8 ? ['', 1] : ['\n', 0];
        const before = withoutNextItemPlace(() => verdict(doc, at, insert, del, n));
        const now = verdict(doc, at, insert, del, n);
        counts.before[before] = (counts.before[before] ?? 0) + 1;
        counts.now[now] = (counts.now[now] ?? 0) + 1;
        const where = `${JSON.stringify(bodyOf(doc))} ${JSON.stringify(insert)}${del ? ' (delete)' : ''} at ${at}`;
        if (before === 'sound' && now !== 'sound')
          failures.push(`sound before, ${now} now: ${where}`);
        if ((now === 'refused' || now === 'asked') && before !== now) {
          failures.push(`${before} before, ${now} now: ${where}`);
        }
        // A write that read otherwise before reads otherwise now too, the older #2424: listed.
        if (now === 'unread' && before !== 'unread')
          failures.push(`unread now (${before} before): ${where}`);
        if (now === 'unread' && before === 'unread') older.push(where);
      }
      console.log(`#2311 differential: ${JSON.stringify(counts)}`, older);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(180_000, 40),
  );
});
