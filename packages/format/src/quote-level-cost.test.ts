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

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { PARTED_MOST_LINES, trackedFormat, untrackedFormat } from './formatting.ts';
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

/** Tab, the median of five in ms, and the file it writes (null where it asks). */
function timed(lines: number, crlf: boolean, bo = true): { ms: number; after: string | null } {
  const text = quote(lines, crlf, bo);
  const times: number[] = [];
  let after: string | null = null;
  for (let n = 0; n < 5; n++) {
    const start = performance.now();
    try {
      const done = trackedFormat(
        text,
        { from: 3, to: 3 },
        { kind: 'quote', on: true, deeper: true },
        context(ada, [], { random }),
      );
      after = applyChanges(text, done.changes);
    } catch {
      after = null;
    }
    times.push(performance.now() - start);
  }
  return { ms: times.sort((a, b) => a - b)[2]!, after };
}

const F = 'bcdfghjkmnpqrstvwxz';
const R = 'bcdfghjkmnpqrstvwxz23456789';
const idOf = (k: number) =>
  `${F[k % 19]}${R[Math.floor(k / 19) % 27]}${R[Math.floor(k / 513) % 27]}${R[Math.floor(k / 13851) % 27]}`;

/** A file of 0.5 MB: sections of a heading, a paragraph, a three-line quote and a list, Bo's
 * insertion in the quote and in the list of each, every id its own. */
function longFile(crlf: boolean): { text: string; at: number } {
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
  const at = text.indexOf('> Quote line one', text.indexOf('## Section', text.length / 2)) + 3;
  return { text, at };
}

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
          it(`${name}, Track Changes ${tracking ? 'on' : 'off'}: under 300 ms${crlf ? ', CRLF' : ''}`, () => {
            const { text, at } = longFile(crlf);
            const times: number[] = [];
            for (let n = 0; n < 5; n++) {
              const start = performance.now();
              try {
                if (tracking) {
                  trackedFormat(text, { from: at, to: at }, op, context(ada, [], { random }));
                } else untrackedFormat(text, { from: at, to: at }, op, { author: ada });
              } catch {
                // Asked: what it costs to know is the cost.
              }
              times.push(performance.now() - start);
            }
            expect(times.sort((a, b) => a - b)[2]!).toBeLessThan(300);
          }, 120_000);
  },
);

describe.skipIf(!process.env['REDLINES_COST'])('a quote one level deeper, its cost', () => {
  for (const crlf of [false, true]) {
    const eol = crlf ? ', CRLF' : '';
    it(`a quote of ${PARTED_MOST_LINES} lines: parted around Bo's insertion, under 300 ms${eol}`, () => {
      const { ms, after } = timed(PARTED_MOST_LINES - 1, crlf);
      expect(after).not.toBeNull();
      expect(payloadMarksOf(parse(after!)).map((found) => found.mark.id)).not.toContain('m2bd');
      expect(ms).toBeLessThan(300);
    }, 120_000);
    // One quote of 2,000 lines is one block, which no excerpt makes shorter: Bo's mark costs the
    // Epic's own write of the unit and its tries to keep his mark out (#2411), four of them, before
    // the key asks; 2.1× the same quote with no mark in the slot run (#2194 has the Epic's cost).
    it(`a quote of 2,000 lines: asked, nothing folded, at most 3× the quote with no mark${eol}`, () => {
      const { ms, after } = timed(2000, crlf);
      expect(after).toBeNull();
      const none = timed(2000, crlf, false);
      expect(none.after).not.toBeNull();
      expect(ms).toBeLessThan(none.ms * 3 + 20);
    }, 120_000);
  }
});
