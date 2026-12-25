// The cost of a quote one level deeper beside another person's mark (#2423's round 3): Tab in a
// one-paragraph quote of n lines, Bo's insertion on the middle line, the caret on the first. The
// writer parted around his mark accepted its splits one at a time, a reading of the file for each
// line, and took 177 s at 2,000 lines. They are taken out at once now, and the parted write is
// tried only for blocks of up to PARTED_MOST_LINES lines: checking every order of its marks reads
// the blocks a few dozen times. A longer quote is asked about, as before the parted write, and Bo's
// insertion is never folded into Ada's replacement (the Epic's Tab there writes the whole quote as
// one replacement with his insertion in its old text). In a long file the write is made on the
// blocks around the caret alone (`excerptOf`): a key in a file of 0.5 MB costs what it does in a
// short one.
//
// Each row is a ratio against a control timed in the same run, the two in turn, never an absolute
// time, which a slower machine fails (the 300 ms the body of #2423 gives is measured, not asserted
// here). Each bound is the ratio measured in a slot run with about twice that as headroom, and a
// row with a planted slowdown shows it red.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import {
  PARTED_MOST_LINES,
  trackedFormat,
  untrackedFormat,
  withoutQuoteExcerpts,
} from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { parse } from './parse.ts';
import { ada, context } from './test-helpers.ts';

const AT = '2026-10-31T09:00Z';
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function quote(lines: number, crlf: boolean, bo = true): string {
  const body = Array.from(
    { length: lines },
    (_, k) =>
      `> line ${k} words here${bo && k === lines >> 1 ? ' <!--ins m2bd-->bo<!--/m2bd-->' : ''}`,
  ).join('\n');
  const ledger = `\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n  m2bd: {by: bo, at: ${AT}}\n-->\n`;
  const text = body + ledger;
  return crlf ? text.replaceAll('\n', '\r\n') : text;
}

/** The median of five times of each of `key` and `control`, run in turn, and their ratio. */
function ratioOf(
  key: () => unknown,
  control: () => unknown,
): { key: number; control: number; ratio: number } {
  const keys: number[] = [];
  const controls: number[] = [];
  const time = (run: () => unknown) => {
    const start = performance.now();
    try {
      run();
    } catch {
      // Asked: what it costs to know is the cost.
    }
    return performance.now() - start;
  };
  // Each sample runs both as many times as the control needs to take 10 ms: a ratio of times
  // under a millisecond is the timer's.
  time(key);
  const once = Math.max(time(control), 0.01);
  const times = Math.max(1, Math.ceil(10 / once));
  const many = (run: () => unknown) => () => {
    for (let n = 0; n < times; n++) run();
  };
  for (let n = 0; n < 5; n++) {
    keys.push(time(many(key)));
    controls.push(time(many(control)));
  }
  const median = (times: number[]) => times.sort((a, b) => a - b)[2]!;
  const result = { key: median(keys), control: median(controls), ratio: 0 };
  result.ratio = result.key / Math.max(result.control, 1);
  if (process.env['REDLINES_COST_PRINT']) console.log('COST', JSON.stringify(result));
  return result;
}

/** A key at `at` in `text`, tracked or not. */
const press = (text: string, at: number, op: FormatOp, tracking: boolean) => () =>
  tracking
    ? trackedFormat(text, { from: at, to: at }, op, context(ada, [], { random }))
    : untrackedFormat(text, { from: at, to: at }, op, { author: ada });

/** Tab at a quote's first line, tracked. */
const tab = (text: string) => () =>
  trackedFormat(
    text,
    { from: 3, to: 3 },
    { kind: 'quote', on: true, deeper: true },
    context(ada, [], { random }),
  );

const F = 'bcdfghjkmnpqrstvwxz';
const R = 'bcdfghjkmnpqrstvwxz23456789';
const idOf = (k: number) =>
  `${F[k % 19]}${R[Math.floor(k / 19) % 27]}${R[Math.floor(k / 513) % 27]}${R[Math.floor(k / 13851) % 27]}`;

/** A file of 0.5 MB: sections of a heading, a paragraph, a three-line quote and a list, Bo's
 * insertion in the quote and in the list of each, every id its own. */
function longFile(crlf: boolean): { text: string; at: number; short: string; shortAt: number } {
  let body = '';
  const ids: string[] = [];
  for (let k = 0; body.length < 500_000; k++) {
    const a = idOf(2 * k);
    const b = idOf(2 * k + 1);
    ids.push(a, b);
    body += `## Section ${k}\n\nIntro words for this part of the file.\n\n> Quote line one here.\n> Quote line <!--ins ${a}-->bo<!--/${a}--> two.\n> Quote line three.\n\n- item one\n- item <!--ins ${b}-->bo<!--/${b}--> two\n  - nested item\n\n`;
  }
  const entries = ids.map((id) => `  ${id}: {by: bo, at: ${AT}}\n`).join('');
  let text = `${body}<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n${entries}-->\n`;
  if (crlf) text = text.replaceAll('\n', '\r\n');
  const from = text.indexOf('## Section', text.length / 2);
  const at = text.indexOf('> Quote line one', from) + 3;
  // The control: the same section in a file of its own, which the excerpt makes of the long one.
  const to = text.indexOf('## Section', from + 1);
  const section = text.slice(from, to);
  const own = ids.filter((id) => section.includes(id));
  const eol = crlf ? '\r\n' : '\n';
  const short =
    `${section}<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n${own.map((id) => `  ${id}: {by: bo, at: ${AT}}\n`).join('')}-->\n`
      .replaceAll('\n', eol)
      .replaceAll('\r\r', '\r');
  return { text, at, short, shortAt: short.indexOf('> Quote line one') + 3 };
}

// The bounds: about twice the ratio measured in a slot run.
const LONG_BOUND = { on: 5, off: 15 };
const PARTED_BOUND = 30;
const ASKED_BOUND = 4.5;

describe.skipIf(!process.env['REDLINES_COST'])(
  'a quote level in a file of 0.5 MB, its cost',
  () => {
    const OPS = [
      ['Tab', { kind: 'quote', on: true, deeper: true }],
      ['Shift-Tab', { kind: 'quote', on: false }],
    ] as const;
    for (const crlf of [false, true])
      for (const tracking of [true, false])
        for (const [name, op] of OPS)
          it(`${name}, Track Changes ${tracking ? 'on' : 'off'}${crlf ? ', CRLF' : ''}: at most ${LONG_BOUND[tracking ? 'on' : 'off']}× the same section in a file of its own`, () => {
            const { text, at, short, shortAt } = longFile(crlf);
            const { ratio } = ratioOf(
              press(text, at, op, tracking),
              press(short, shortAt, op, tracking),
            );
            expect(ratio).toBeLessThan(LONG_BOUND[tracking ? 'on' : 'off']);
          }, 120_000);
    // Planted: the same key on the whole file (the excerpt switched off), as before round 3.
    it(`planted: Tab on the whole file of 0.5 MB is over ${LONG_BOUND.off}× the section alone`, () => {
      const { text, at, short, shortAt } = longFile(false);
      const op = { kind: 'quote', on: true, deeper: true } as const;
      const { ratio } = ratioOf(
        () => withoutQuoteExcerpts(press(text, at, op, false)),
        press(short, shortAt, op, false),
      );
      expect(ratio).toBeGreaterThan(LONG_BOUND.off);
    }, 300_000);
  },
);

describe.skipIf(!process.env['REDLINES_COST'])('a quote one level deeper, its cost', () => {
  const lines = PARTED_MOST_LINES - 1;
  for (const crlf of [false, true]) {
    const eol = crlf ? ', CRLF' : '';
    it(`a quote of ${lines} lines: parted around Bo's insertion, at most ${PARTED_BOUND}× the quote with no mark${eol}`, () => {
      const text = quote(lines, crlf);
      const after = applyChanges(text, tab(text)().changes);
      expect(payloadMarksOf(parse(after)).map((found) => found.mark.id)).not.toContain('m2bd');
      const { ratio } = ratioOf(tab(text), tab(quote(lines, crlf, false)));
      expect(ratio).toBeLessThan(PARTED_BOUND);
    }, 120_000);
    // One quote of 2,000 lines is one block, which no excerpt makes shorter: Bo's mark costs the
    // Epic's own write of the unit and its tries to keep his mark out (#2411), four of them, before
    // the key asks (#2194). The review's bar for this row is 2.5×, held in the slot run (1.9× to
    // 2.2×); the bound here is twice that, as for the others.
    it(`a quote of 2,000 lines: asked, nothing folded, at most ${ASKED_BOUND}× the quote with no mark${eol}`, () => {
      const text = quote(2000, crlf);
      expect(() => tab(text)()).toThrow();
      const none = quote(2000, crlf, false);
      expect(() => tab(none)()).not.toThrow();
      const { ratio } = ratioOf(tab(text), tab(none));
      expect(ratio).toBeLessThan(ASKED_BOUND);
    }, 300_000);
  }
  // Planted: the parted key run four times over is a slowdown the bound shows.
  it(`planted: the parted key four times over is over ${PARTED_BOUND}× the quote with no mark`, () => {
    const text = quote(lines, false);
    const key = tab(text);
    const { ratio } = ratioOf(
      () => {
        for (let n = 0; n < 4; n++) key();
      },
      tab(quote(lines, false, false)),
    );
    expect(ratio).toBeGreaterThan(PARTED_BOUND);
  }, 120_000);
  // Planted: the asked key four times over is a slowdown the bound shows.
  it(`planted: the asked key of 2,000 lines four times over is over ${ASKED_BOUND}× the quote with no mark`, () => {
    const key = tab(quote(2000, false));
    const { ratio } = ratioOf(
      () => {
        // Each press asks (throws): caught one by one, so that all four are timed.
        for (let n = 0; n < 4; n++) {
          try {
            key();
          } catch {
            // Asked, as the row above.
          }
        }
      },
      tab(quote(2000, false, false)),
    );
    expect(ratio).toBeGreaterThan(ASKED_BOUND);
  }, 300_000);
});
