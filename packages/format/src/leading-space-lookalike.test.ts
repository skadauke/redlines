// A space typed at the start of a paragraph's, a quote's or a task's text that only looks like the
// start of another block (`1.5 liters`, `#tag`, `*em* x`, `_x_`, `+1`, `<3`, `-word`), beside
// another person's pending mark, Track Changes on (#2407). Markdown reads no space there, as in
// front of any plain text, so it is written as nothing (#2302), and their mark stays theirs.
// Before, the test for another block's start took any of those characters, and the write as typed
// took the mark into a replacement of the paragraph. In front of a real start (a marker followed
// by a space, a heading's `#`s, a fence, a tag), where a space can be read, the write is as before.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { withoutLookalikes } from './item-spaces.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

const LOOKALIKES = [
  '1.5 liters',
  '#tag',
  '*em* x',
  '_x_',
  '+1',
  '<3',
  '-word',
  '2)x',
  '##x',
  '~x',
  '`x`',
  '--x',
  '=y',
  '---x',
  '***x',
  ':::',
];
const REAL = [
  '1. x',
  '1) x',
  '- x',
  '+ x',
  '* x',
  '# x',
  '## x',
  '```',
  '~~~',
  '<div>',
  '<!-- x -->',
];
const BLOCKS: [string, string][] = [
  ['paragraph', ''],
  ['quote', '> '],
  ['task', '- [ ] '],
];

const shown = (view: string) => readAs(view).replace(/ +/g, ' ');

const typed = (doc: string, at: number, insert: string) =>
  applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, context(ada, ['k3x9', 'm7w2'])));

describe('a space in front of text that only looks like a block’s start (#2407)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [block, prefix] of BLOCKS)
      for (const start of LOOKALIKES) {
        const label = `${block}, ${JSON.stringify(start)}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
        it(`writes nothing: ${label}`, () => {
          const body = `Intro.${eol}${eol}${prefix}${start}<!--ins b7c8-->Z<!--/b7c8--> more${eol}${eol}After.`;
          const doc = file(body, { b7c8: 'bo' });
          const at = doc.indexOf(start);
          expect(typed(doc, at, ' '), label).toBe(doc);
          expect(typed(doc, at, '  '), label).toBe(doc);
          // Typed with Track Changes off, the space changes nothing a reader sees (HTML shows a run
          // of spaces as one: micromark here has no task boxes, and reads the spaces after one as
          // the item's text).
          const off = applyChanges(doc, untrackedEdit(doc, { from: at, to: at, insert: ' ' }, {}));
          expect(shown(newestView(off).text), label).toBe(shown(newestView(doc).text));
        });
      }
  for (const start of REAL) {
    it(`writes as before in front of a real start: ${JSON.stringify(start)}`, () => {
      const doc = file(`Intro.\n\n${start}<!--ins b7c8-->Z<!--/b7c8--> more\n\nAfter.`, {
        b7c8: 'bo',
      });
      const at = doc.indexOf(start);
      const now = attempt(() => typed(doc, at, ' '));
      expect(now).toBe(withoutLookalikes(() => attempt(() => typed(doc, at, ' '))));
    });
  }
});

function attempt(run: () => string): string {
  try {
    return run();
  } catch (error) {
    if (error instanceof EditError) return `refused: ${error.message}`;
    throw error;
  }
}

type Verdict = 'sound' | 'wrong' | 'refused';

/** A write is sound where it is nothing and the space typed with Track Changes off changes no
 * reading, or where it is something and every mark of Bo's is still a mark of the file. */
function verdict(doc: string, at: number, insert: string): Verdict {
  let after: string;
  try {
    after = typed(doc, at, insert);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'refused';
  }
  if (after === doc) {
    const off = applyChanges(doc, untrackedEdit(doc, { from: at, to: at, insert }, {}));
    return shown(newestView(off).text) === shown(newestView(doc).text) ? 'sound' : 'wrong';
  }
  const now = new Set(parse(after).marks.map((mark) => mark.id));
  const escaped = /<!-\\-(?:ins|del|sub) b7c8/.test(bodyOf(after));
  return now.has('b7c8') && !escaped ? 'sound' : 'wrong';
}

describe('a space at a block’s text start, against before #2407', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random starts`,
    () => {
      const random = seeded(2407);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      const counts = { before: {} as Record<string, number>, now: {} as Record<string, number> };
      const failures: string[] = [];
      const CHARS = ['-', '+', '*', '_', '=', '#', '<', '`', '~', ':', '1.', '2)', '>', 'a', '|'];
      for (let n = 0; n < draws; n++) {
        const [, prefix] = pick(BLOCKS);
        // A start of one to three marker-ish characters, then a letter, a space, a digit or nothing.
        let start = '';
        for (let k = 1 + Math.floor(random() * 3); k > 0; k--) start += pick(CHARS);
        start += pick(['x', ' x', '5', '', ' ']);
        const above = pick(['Intro.\n\n', '', '- a\n\n']);
        const doc = file(`${above}${prefix}${start}<!--ins b7c8-->Z<!--/b7c8--> more\n`, {
          b7c8: 'bo',
        });
        if (parse(doc).warnings.length > 0) continue;
        const at = doc.indexOf(`${prefix}${start}<!--`) + prefix.length;
        const insert = ' '.repeat(1 + Math.floor(random() * 3));
        const before = withoutLookalikes(() => verdict(doc, at, insert));
        const now = verdict(doc, at, insert);
        counts.before[before] = (counts.before[before] ?? 0) + 1;
        counts.now[now] = (counts.now[now] ?? 0) + 1;
        const where = `${JSON.stringify(bodyOf(doc))} ${JSON.stringify(insert)}`;
        if (before === 'sound' && now !== 'sound')
          failures.push(`sound before, ${now} now: ${where}`);
        if (now === 'refused' && before !== 'refused') failures.push(`refused now: ${where}`);
      }
      console.log(`#2407 differential: ${JSON.stringify(counts)}`);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(120_000, 40),
  );
});
