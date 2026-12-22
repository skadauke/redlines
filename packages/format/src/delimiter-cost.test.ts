// The extra read that a delimiter key makes in a paragraph that holds a marker (`readsOtherMicromark`,
// #1016) costs time in the paragraph, not in the file: it reads the paragraphs the key is in, and the
// whole file only where a fence or a raw HTML block could run past a blank line. The timing tests
// run with REDLINES_COST=check, as the other cost tests do: the bounds are ratios to a plain key of
// the same file, which follow the machine.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { readHtml } from './micromark-read.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { readsOtherMicromark } from './widen.ts';

const L = 'bcdfghjkmnpqrstvwxz';
const idOf = (i: number) =>
  `${L[Math.floor(i / 361) % 19]}${L[Math.floor(i / 19) % 19]}${L[i % 19]}x`;
const FRESH = Array.from({ length: 12 }, (_, i) => `z${L[i]}${L[i + 1]}${L[i + 2]}`);

/** A paragraph of about 5,000 characters with 50 of Bo's insertions in it, and `more` plain ones. */
function documentOf(more: number): { before: string; at: number } {
  const marks: Record<string, string> = {};
  const words: string[] = [];
  for (let i = 0; i < 850; i++) {
    if (i % 17 === 0) {
      const id = idOf(i / 17);
      marks[id] = 'bo';
      words.push(`<!--ins ${id}-->new<!--/${id}-->`);
    } else words.push('word');
  }
  const plain = Array.from({ length: more }, () => Array(100).fill('word').join(' '));
  const text = [`${words.join(' ')} tail`, ...plain].join('\n\n');
  return { before: file(text, marks), at: text.indexOf(' tail') + 5 };
}

function press(before: string, at: number, key: string): string {
  const done = trackedEdits(before, [{ from: at, to: at, insert: key }], context(ada, [...FRESH]));
  return applyChanges(before, done.changes);
}

/** The fastest of `runs`: what a busy machine adds is never negative, so the minimum is the cost. */
function time(fn: () => void, runs = 9): number {
  fn();
  let fastest = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

/**
 * How many times `unit` the cost of `fn` is: the median of interleaved rounds, after both are warm,
 * with `unit` run in a batch that takes at least `floor` ms, so that the timer's grain and a pause
 * of the machine weigh alike on both. The fastest of a few runs of each, taken apart, read 10 to 13
 * on one machine and 12 to 15 on CI's (#2195).
 */
function times(fn: () => void, unit: () => void, rounds = 21, floor = 10): number {
  for (let i = 0; i < 3; i++) {
    fn();
    unit();
  }
  const once = performance.now();
  unit();
  const batch = Math.max(1, Math.ceil(floor / Math.max(performance.now() - once, 0.01)));
  const ratios: number[] = [];
  for (let round = 0; round < rounds; round++) {
    let slow = 0;
    let fast = 0;
    const timeFn = () => {
      const start = performance.now();
      fn();
      slow = performance.now() - start;
    };
    const timeUnit = () => {
      const start = performance.now();
      for (let i = 0; i < batch; i++) unit();
      fast = (performance.now() - start) / batch;
    };
    if (round % 2) {
      timeFn();
      timeUnit();
    } else {
      timeUnit();
      timeFn();
    }
    ratios.push(slow / fast);
  }
  return ratios.sort((a, b) => a - b)[rounds >> 1]!;
}

const timed = it.skipIf(!process.env['REDLINES_COST']);

describe('a delimiter key at the end of a paragraph that holds marks (#1092)', () => {
  it('is the narrowest write whether or not blocks follow the paragraph', () => {
    for (const more of [0, 5]) {
      const { before, at } = documentOf(more);
      const done = trackedEdits(
        before,
        [{ from: at, to: at, insert: '*' }],
        context(ada, [...FRESH]),
      );
      const after = applyChanges(before, done.changes);
      expect(after.length - before.length, `${more} blocks follow`).toBeLessThan(200);
    }
  });
});

describe('a delimiter key in a paragraph that holds marks', () => {
  it('is written in a long paragraph, alone and in a long file', () => {
    for (const { before, at } of [documentOf(0), documentOf(60)]) {
      for (const key of ['*', '_']) {
        expect(press(before, at, key)).toContain(key);
      }
    }
  });

  it('is read as the whole file reads it: a key at every 101st place, beside each kind of block', () => {
    const filler = Array.from({ length: 14 }, () => 'plain words '.repeat(12).trim());
    const specials = [
      'A *starred <!--ins m2bd-->word<!--/m2bd--> and _more_ text.',
      '```ts\nconst a = 1;\n\nconst b = *2;\n```',
      '- item one <!--ins m2bd-->new<!--/m2bd-->\n\n  continued *item*\n- item two',
      '> quoted _text_\n>\n> more <!--del m2bd old *words-->',
      '| a | b |\n| - | - |\n| *x | y<!--ins m2bd-->z<!--/m2bd--> |',
      '<!-- an ordinary comment\n\nthat spans a blank line -->',
      '<pre>\nraw\n\n*text*\n</pre>',
      '<!--ins m2bd-->first\n\nsecond *paragraph<!--/m2bd-->',
    ];
    let checked = 0;
    for (const special of specials) {
      const before = file([...filler, special, ...filler].join('\n\n'), { m2bd: 'bo' });
      // Only where the file as it stands reads alike: elsewhere the whole read answers for the file.
      if (readsOtherMicromark(before, [], true)) continue;
      for (let at = 3; at < before.indexOf('<!-- redlines'); at += 101) {
        for (const insert of ['*', '_', 'x']) {
          const changes = [{ from: at, to: at, insert }];
          expect(readsOtherMicromark(before, changes), `${insert} at ${at} by ${special}`).toBe(
            readsOtherMicromark(before, changes, true),
          );
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
    // Slow, not timed: some 2,000 reads of a whole file, 9 s here and 18 s on CI with the rest of
    // the file; the limit is for a loaded runner, and a wrong read fails it whatever the time.
  }, 120_000);

  // Counted in micromark's reads of the paragraph, the work that the key adds: a plain key was the
  // unit before, but it is other work, which machines do at another pace than micromark's (the key
  // was 12 plain keys here and 15 on CI's runners). Here it is 24 to 25 reads, the same on a busy
  // machine; reading the paragraph a few more times, or the file, is far more.
  timed('costs at most 32 reads of its paragraph by micromark (24 to 25 here)', () => {
    const { before, at } = documentOf(0);
    const body = before.slice(0, parse(before).ledgerRange!.from);
    expect(
      times(
        () => press(before, at, '*'),
        () => readHtml(body),
      ),
    ).toBeLessThan(32);
  });

  timed('costs the same in a file of 100 KB as in one of 3 KB more: at most 3 times', () => {
    const short = documentOf(5);
    const long = documentOf(200);
    const small = time(() => press(short.before, short.at, '*'));
    expect(time(() => press(long.before, long.at, '*'))).toBeLessThan(small * 3 + 5);
  });
});
