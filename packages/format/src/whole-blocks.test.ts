// Whether old text is whole blocks (#2187): `wholeBlocks` against micromark, which reads the
// document whole and in three pieces (before the cut, the cut, after it). The rule is the block
// reader's; the oracle is micromark's HTML, its leaves (paragraphs, headings, rules, code, tables
// and HTML) with the kinds of containers they are in. Old text that the rule calls whole blocks
// must be whole to micromark too, or a view would draw blocks that never were (#2201's reviews).
import { describe, expect, it } from 'vitest';
import { readBlocks } from './block-read.ts';
import { wholeBlocks } from './deleted-blocks.ts';
import { readHtml } from './micromark-read.ts';
import { leaves, oracle, places, SHAPES } from './whole-blocks-oracle.ts';
import { fuzzCount, randomDocument, listDocument, seeded } from './random-docs.ts';

/** The cuts where the rule and micromark differ: `whole` where the rule calls whole blocks what
 * micromark doesn't, `missed` the other way; `pairs` picks the cuts, by their places' indexes. */
function disagreements(
  text: string,
  pairs: (count: number) => Iterable<readonly [number, number]>,
): { whole: string[]; missed: string[]; drawn: number } {
  const whole: string[] = [];
  const missed: string[] = [];
  let drawn = 0;
  const at = places(text);
  const read = leaves(readHtml(text));
  for (const [a, b] of pairs(at.length)) {
    const from = at[a]!;
    const to = at[b]!;
    const rule = wholeBlocks(text, from, to) !== undefined;
    const truth = oracle(text, from, to, read);
    if (rule) drawn++;
    const shown = JSON.stringify(text.slice(from, to));
    if (rule && !truth) whole.push(shown);
    if (!rule && truth) missed.push(shown);
  }
  return { whole, missed, drawn };
}

/** Every pair of places, or every `step`th. */
function* everyPair(step: number, count: number): Generator<readonly [number, number]> {
  let n = 0;
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) if (n++ % step === 0) yield [a, b];
  }
}

/** `n` pairs of places near each other (a cut of a few lines), drawn by `random`. */
function* nearPairs(random: () => number, n: number, count: number) {
  for (let k = 0; k < n && count > 1; k++) {
    const a = Math.floor(random() * (count - 1));
    yield [a, Math.min(count - 1, a + 1 + Math.floor(random() * 16))] as const;
  }
}

describe('old text that is whole blocks (#2187)', () => {
  const cut = (text: string, first: string, last = first) => {
    const from = text.indexOf(first);
    const to = text.indexOf(last, from) + last.length;
    expect(from, first).toBeGreaterThanOrEqual(0);
    return wholeBlocks(text, from, to)?.map((block) => `${block.kind}:${block.text}`);
  };

  it('reads whole paragraphs, headings and lists as their blocks', () => {
    const doc = SHAPES['the end of a quote']!;
    expect(cut(doc, 'Intro.')).toEqual(['paragraph:Intro.']);
    expect(cut(SHAPES['before an ATX heading']!, '## Heading')).toEqual(['h2:Heading']);
    expect(cut(SHAPES['a bullet list']!, '- one', '- three')).toEqual([
      'item:-',
      'paragraph:one',
      'item:-',
      'paragraph:two',
      'item:-',
      'paragraph:three',
    ]);
    // The issue's own: an item whose text is a setext heading.
    expect(cut('- Harbor log\n  ---\n\nAfter the log.\n', '- Harbor log', '---')).toEqual([
      'item:-',
      'h2:Harbor log',
    ]);
  });

  it('keeps each block at the container depth it has, from every line of the old text', () => {
    // From a quote's paragraph on into the paragraph after the quote: two blocks, the second at
    // the top level, not in the quote (#2201's third review).
    const blocks = wholeBlocks(
      SHAPES['the end of a quote']!,
      SHAPES['the end of a quote']!.indexOf('A quoted'),
      SHAPES['the end of a quote']!.indexOf('My reply to it.') + 'My reply to it.'.length,
    );
    expect(blocks?.map((block) => [block.kind, block.path.replace(/\d+/g, '')])).toEqual([
      ['quote', 'q'],
      ['paragraph', 'q'],
      ['paragraph', ''],
    ]);
  });

  it('is no blocks where a paragraph, an item or a quote goes on past either end', () => {
    // A paragraph's end inside a hard-wrapped paragraph (#2201's second review).
    expect(
      cut('Intro.\n\nOld one.\n\nOld two first\ntwo second.\n\nAfter.\n', 'Old one.', 'first'),
    ).toBeUndefined();
    // An item's paragraph of its own, without its item's marker, on into the next item.
    expect(
      cut(SHAPES['an item with a paragraph of its own']!, 'item para', 'After.'),
    ).toBeUndefined();
    // A quote's last line that its paragraph began above.
    expect(cut(SHAPES['a start in a quote']!, 'q three', 'After.')).toBeUndefined();
    // An item's marker line, whose item goes on under the cut.
    expect(cut(SHAPES['a start in an item']!, '- item one goes')).toBeUndefined();
    // A setext heading's text without its underline.
    expect(cut(SHAPES['a setext heading with no blank line']!, 'Heading')).toBeUndefined();
    // A lazy line, which is the quote's paragraph.
    expect(cut(SHAPES['a lazy quote line']!, 'lazy line')).toBeUndefined();
    // Text after an item's marker, without it.
    expect(cut(SHAPES['a bullet list']!, 'one')).toBeUndefined();
    // Text that starts or ends inside a line.
    expect(cut(SHAPES['a five-line paragraph']!, 'line\ntwo', 'five line.')).toBeUndefined();
    expect(cut(SHAPES['the end of the file, with its line break']!, 'Two')).toBeUndefined();
  });

  it('reads a CRLF file as its LF twin, and no text the reader does not read', () => {
    const lf = 'Intro.\n\nOld one.\n\nOld two.\n\nAfter.\n';
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(cut(crlf, 'Old one.', 'Old two.')).toEqual(cut(lf, 'Old one.', 'Old two.'));
    expect(cut(crlf, 'Old one.', 'Old two.')).toHaveLength(2);
    // A tab: the reader gives nothing, so the old text stays struck in the line.
    expect(cut(SHAPES.tabs!, 'Intro.')).toBeUndefined();
  });

  // Every pair of places in each shape, LF and CRLF: a fifth of them in a default run, all with
  // REDLINES_FUZZ set.
  const step = process.env['REDLINES_FUZZ'] ? 1 : 5;
  for (const [name, doc] of Object.entries(SHAPES)) {
    it(`agrees with micromark on every cut it calls whole, in ${name}`, () => {
      for (const text of [doc, doc.replace(/\n/g, '\r\n')]) {
        const found = disagreements(text, (count) => everyPair(step, count));
        expect(found.whole, JSON.stringify(text)).toEqual([]);
        // And none the other way, but where the reader gives nothing (a tab), and the old text
        // stays struck in the line.
        if (readBlocks(text)) expect(found.missed, JSON.stringify(text)).toEqual([]);
      }
    });
  }

  it('agrees with micromark in random documents', () => {
    const count = fuzzCount(15);
    const whole: string[] = [];
    const missed: string[] = [];
    let drawn = 0;
    for (let seed = 1; seed <= count; seed++) {
      const random = seeded(seed);
      const text = seed % 2 ? randomDocument(random) : listDocument(random);
      const found = disagreements(text, (places) => nearPairs(random, 60, places));
      whole.push(...found.whole.map((shown) => `seed ${seed}: ${shown}`));
      if (readBlocks(text)) missed.push(...found.missed.map((shown) => `seed ${seed}: ${shown}`));
      drawn += found.drawn;
    }
    expect(whole).toEqual([]);
    expect(missed).toEqual([]);
    // Some cuts were whole blocks, or this holds nothing.
    expect(drawn).toBeGreaterThan(count / 2);
  }, 60_000);
});
