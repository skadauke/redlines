// Whether old text is whole blocks (#2187): `wholeBlocksOf` against micromark's own reading
// (whole-blocks-oracle.ts), which shares nothing with the block reader the rule asks. Old text that
// the rule calls whole blocks must be whole to micromark too, with the same leaves, the same items'
// numbers and the same looseness, or a view would draw blocks that never were (#2201's reviews,
// #2273's). The rule may miss whole blocks (they stay struck in the line), never the other way.
import { describe, expect, it } from 'vitest';
import { wholeBlocksOf } from './deleted-blocks.ts';
import { fuzzCount, listDocument, randomDocument, seeded } from './random-docs.ts';
import {
  differs,
  MORE,
  places,
  reading,
  SHAPES,
  variants,
  wholeLeaves,
} from './whole-blocks-oracle.ts';

/** The cuts the rule calls whole that micromark doesn't, or reads otherwise; `pairs` picks the
 * cuts, by their places' indexes. */
function wrong(
  text: string,
  pairs: (count: number) => Iterable<readonly [number, number]>,
): { wrong: string[]; whole: number } {
  const found: string[] = [];
  let whole = 0;
  const at = places(text);
  const read = reading(text);
  for (const [a, b] of pairs(at.length)) {
    const from = at[a]!;
    const to = at[b]!;
    const rule = wholeBlocksOf(text, from, to);
    if (!rule) continue;
    whole++;
    const held = wholeLeaves(read, rule.from, rule.to);
    const why = held ? differs(rule.blocks, held) : 'not whole';
    if (why) found.push(`${JSON.stringify(text.slice(from, to))}: ${why}`);
  }
  return { wrong: found, whole };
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
    return wholeBlocksOf(text, from, to)?.blocks.map((block) => `${block.kind}:${block.text}`);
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
    const blocks = wholeBlocksOf(
      SHAPES['the end of a quote']!,
      SHAPES['the end of a quote']!.indexOf('A quoted'),
      SHAPES['the end of a quote']!.indexOf('My reply to it.') + 'My reply to it.'.length,
    )?.blocks;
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

  // #2273's review: a table, which the block reader reads as a paragraph, with a line under it that
  // ends a table but would not end a paragraph.
  it('is no blocks where the text holds a table', () => {
    const quoted = '| a | b |\n|---|---|\n| 1 | 2 |\n2. > x\n   > y\n';
    expect(cut(quoted, '   > y\n')).toBeUndefined();
    const ruled = '| a | b |\n|---|---|\n| 1 | 2 |\n---\n';
    expect(wholeBlocksOf(ruled, 0, ruled.length)).toBeUndefined();
    expect(cut(SHAPES['a table']!, '| A |', '| 4 |')).toBeUndefined();
  });

  it('compares the blocks’ texts, not only their kinds', () => {
    // The cut alone is a paragraph, and the line after it indented code; in the text the indented
    // line goes on with the paragraph.
    expect(cut('para\n    not code\n', 'para\n')).toBeUndefined();
    expect(cut('Intro.\n\npara\n    more\n\nAfter.\n', 'para\n')).toBeUndefined();
    expect(cut('Old one.\nOld two.\n\nAfter.\n', 'Old one.')).toBeUndefined();
  });

  it('reads an agent’s old text, from the end of the line above, from its first block', () => {
    // `suggestReplaceAsOne` writes a block change from the end of the block above: `Intro.<!--sub
    // … \n\n- a\n- b-->`.
    const doc = 'Intro.\n\n- a\n- b\n\nAfter.\n';
    const read = wholeBlocksOf(doc, 'Intro.'.length, doc.indexOf('\n\nAfter.'));
    expect(read?.blocks.map((block) => `${block.kind}:${block.text}`)).toEqual([
      'item:-',
      'paragraph:a',
      'item:-',
      'paragraph:b',
    ]);
    // It says where the blocks start: the break before them is the line above's.
    expect(read?.from).toBe(doc.indexOf('- a'));
    expect(read?.blocks[0]?.first).toBe(2);
    // In a quote, its blank line has the quote's mark.
    const quoted = '> Intro.\n>\n> - a\n\nAfter.\n';
    expect(
      wholeBlocksOf(quoted, '> Intro.'.length, quoted.indexOf('\n\nAfter.'))?.blocks.map(
        (block) => block.kind,
      ),
    ).toEqual(['quote', 'item', 'paragraph']);
    // Text after the end of the line is no start.
    expect(wholeBlocksOf(doc, 'Intro'.length, doc.indexOf('\n\nAfter.'))).toBeUndefined();
    // Line breaks alone are no blocks.
    expect(wholeBlocksOf(doc, 'Intro.'.length, 'Intro.\n\n'.length)).toBeUndefined();
  });

  it('gives each item the number the page shows, and its list’s looseness', () => {
    const items = (text: string, first: string, last = first) =>
      wholeBlocksOf(text, text.indexOf(first), text.indexOf(last) + last.length)
        ?.blocks.filter((block) => block.kind === 'item')
        .map((block) => `${block.text}${block.loose ? ' loose' : ''}`);
    const ones = MORE['ordered all ones']!;
    expect(items(ones, '1. b')).toEqual(['2.']);
    expect(items(ones, '1. b', '1. c')).toEqual(['2.', '3.']);
    expect(items(MORE['ordered from 3']!, '4. four')).toEqual(['4.']);
    expect(items('1) a\n1) b\n', '1) b')).toEqual(['2)']);
    // A list that a blank line makes loose, the cut on either side of it.
    const loose = MORE['loose by the cut']!;
    expect(items(loose, '- a', '- b')).toEqual(['- loose', '- loose']);
    expect(items(MORE['item numbers loose']!, '3. c')).toEqual(['3. loose']);
    // A list in an item: the outer list's looseness is its own.
    const nested = '- a\n  - b\n\n  - c\n- d\n';
    expect(items(nested, '- d')).toEqual(['-']);
    expect(items(nested, '  - c')).toBeUndefined();
    // An ordered list after a bullet list is a list of its own, numbered from its first item.
    expect(items(MORE['paragraph then items']!, '1. z')).toEqual(['3.']);
  });

  it('counts the blocks’ lines from the text’s first line', () => {
    const doc = SHAPES['the end of a quote']!;
    const read = wholeBlocksOf(doc, doc.indexOf('My reply'), doc.indexOf('After.') - 2);
    expect(read?.blocks.map((block) => [block.first, block.last])).toEqual([[4, 4]]);
  });

  it('is no blocks in the front matter, which is drawn as a block of its own', () => {
    const doc = MORE['front matter']!;
    expect(wholeBlocksOf(doc, 0, doc.indexOf('# H'))).toBeUndefined();
    expect(cut(doc, 'title: x', 'author: y')).toBeUndefined();
    expect(cut(doc, '# H')).toEqual(['h1:H']);
  });

  // Every pair of places in each shape, LF, CRLF and the two mixed: a fifth of them in a default
  // run, all with REDLINES_FUZZ set. The shapes' counts of whole cuts hold the sweep to something.
  const step = process.env['REDLINES_FUZZ'] ? 1 : 5;
  const shapes = { ...SHAPES, ...MORE };
  let total = 0;
  for (const [name, doc] of Object.entries(shapes)) {
    it(`agrees with micromark on every cut it calls whole, in ${name}`, () => {
      for (const text of variants(doc)) {
        const found = wrong(text, (count) => everyPair(step, count));
        expect(found.wrong, JSON.stringify(text)).toEqual([]);
        total += found.whole;
      }
    });
  }
  it('called some cuts in the shapes whole', () => {
    expect(total).toBeGreaterThan(step === 1 ? 3000 : 600);
  });

  it('agrees with micromark in random documents', () => {
    const count = fuzzCount(15);
    const found: string[] = [];
    let whole = 0;
    for (let seed = 1; seed <= count; seed++) {
      const random = seeded(seed);
      const text = seed % 2 ? randomDocument(random) : listDocument(random);
      const result = wrong(text, (at) => nearPairs(random, 60, at));
      found.push(...result.wrong.map((shown) => `seed ${seed}: ${shown}`));
      whole += result.whole;
    }
    expect(found).toEqual([]);
    // Some cuts were whole blocks, or this holds nothing.
    expect(whole).toBeGreaterThan(count / 2);
  }, 120_000);

  // A timing test (REDLINES_COST): a call reads its text four times, so the drawing passes a window
  // of a few lines around the cut. 500 calls on such a window stay well under a frame each.
  it.runIf(process.env['REDLINES_COST'])('reads a window of lines quickly', () => {
    const doc = `${'Filler words.\n\n'.repeat(5)}Old one.\n\nOld two.\n\n${'More.\n\n'.repeat(5)}`;
    const from = doc.indexOf('Old one.');
    const to = doc.indexOf('Old two.') + 'Old two.'.length;
    const start = performance.now();
    for (let i = 0; i < 500; i++) wholeBlocksOf(doc, from, to);
    expect(performance.now() - start).toBeLessThan(250);
  });
});
