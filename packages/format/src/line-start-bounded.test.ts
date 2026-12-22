// The searches back for a line's start that a closer and an opener make, bounded (#1973's cost): a
// ranged delete with Track Changes on writes the old text as one long line, and a search back over
// the whole line from each of its markers costs the square of its length. The bounded forms answer
// what the whole-line ones do, over generated lines with every kind of prefix before the marker.
import { describe, expect, it } from 'vitest';
import { LineIndex, carrierEnd, lineStart, prefixLineStart } from './blocks.ts';
import { seeded } from './random-docs.ts';

/** The whole-line form that `prefixLineStart` replaced (`closerLineRange` before #2159). */
function wholeLine(text: string, from: number): number {
  const start = lineStart(text, from);
  return start === 0 || !/^[ \t>]+$/.test(text.slice(start, from)) ? -1 : start;
}

// What may stand before a marker on its line: white space of every kind, quote markers, list
// markers, task boxes, a callout's fence, a CR, text, and other markers.
const PIECES = [
  ' ',
  '  ',
  '\t',
  '>',
  '> ',
  ' > ',
  '- ',
  '* ',
  '+ ',
  '1. ',
  '12) ',
  '[ ] ',
  '[x] ',
  '::: ',
  ':::',
  '\r',
  '\u00a0',
  '\u2003',
  '\u3000',
  '\u200b',
  'word ',
  '#',
  '## ',
  '<!--ins k3x9-->',
  '<!--/k3x9-->',
  '<!--del w8nn gone-->',
  '\\',
  '`',
  '|',
];
const LINES = [
  '',
  'text',
  '- item',
  '> quote',
  '::: {.callout-note}',
  ':::',
  '   ',
  'x'.repeat(300),
];

function generated(random: () => number): { text: string; marker: number; length: number } {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const above = Array.from({ length: Math.floor(random() * 3) }, () => pick(LINES));
  const eol = random() < 0.3 ? '\r\n' : '\n';
  let prefix = Array.from({ length: Math.floor(random() * 5) }, () => pick(PIECES)).join('');
  // A long line before the marker, now and then: the index's path.
  if (random() < 0.2) prefix = 'y'.repeat(300 + Math.floor(random() * 300)) + prefix;
  const marker = random() < 0.5 ? '<!--/c9qf-->' : '<!--cmt c9qf-->';
  const after = pick(['', ' tail', '\t', ...LINES.map((line) => eol + line)]);
  const below = Array.from({ length: Math.floor(random() * 3) }, () => pick(LINES));
  const head = above.length > 0 && random() < 0.8 ? above.join(eol) + eol : above.join(eol);
  const text = `${head}${prefix}${marker}${after}${below.map((line) => eol + line).join('')}`;
  return { text, marker: head.length + prefix.length, length: marker.length };
}

describe('the bounded searches back for a line’s start', () => {
  it('give what the whole-line ones gave, for a closer and for an opener', () => {
    const random = seeded(2159);
    let carried = 0;
    for (let n = 0; n < 20_000; n++) {
      const { text, marker, length } = generated(random);
      const label = JSON.stringify(text);
      expect(prefixLineStart(text, marker), label).toBe(wholeLine(text, marker));
      const end = carrierEnd(text, marker, marker + length);
      expect(carrierEnd(text, marker, marker + length, new LineIndex(text)), label).toBe(end);
      if (end > marker + length) carried++;
    }
    // The opener had a carrier in some of them: the shapes reach the carrier's own reading.
    expect(carried).toBeGreaterThan(100);
  }, 60_000);
});

// Lines of markers alone, longer than the near search, after a list item's, a quote's and a
// callout's prefix: the opener's line start comes from the index, and its carrier is read from it.
describe('an opener after a long line of markers', () => {
  const closers = (count: number) =>
    Array.from({ length: count }, (_, n) => `<!--/k${String(n).padStart(3, '0')}-->`).join('');
  const shapes = [
    // A list item, a nested one, an ordered one, a quote, a list in a quote, a list in a callout,
    // and a callout's own line.
    { head: 'Above.\n\n- one\n- ', below: '\n  two' },
    { head: '- one\n  - ', below: '\n    two' },
    { head: '1. one\n2. ', below: '\n   two' },
    { head: '> Above.\n>\n> ', below: '\n> two' },
    { head: '> - one\n> - ', below: '\n>   two' },
    { head: '::: {.callout-note}\n- one\n- ', below: '\n  two\n:::' },
    { head: '::: {.callout-note}\n', below: '\ntwo\n:::' },
  ];
  for (const eol of ['\n', '\r\n']) {
    for (const { head, below } of shapes) {
      for (const count of [30, 60]) {
        it(`${JSON.stringify(head + below)}, ${count} closers, ${JSON.stringify(eol)}`, () => {
          const text = `${head}${closers(count)}<!--ins c9qf-->${below}`.replaceAll('\n', eol);
          const marker = text.indexOf('<!--ins c9qf-->');
          const to = marker + '<!--ins c9qf-->'.length;
          const end = carrierEnd(text, marker, to);
          expect(carrierEnd(text, marker, to, new LineIndex(text))).toBe(end);
          // The carrier is the block below, at its prefix's end: the line start was read right.
          expect(text.slice(end)).toBe(text.slice(text.lastIndexOf('two')));
        });
      }
    }
  }
});
