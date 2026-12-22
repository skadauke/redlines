// Whether old text is whole blocks (#2187): `wholeBlocks` against micromark, which reads the
// document whole and in three pieces (before the cut, the cut, after it). The rule is the block
// reader's; the oracle is micromark's HTML, its leaves (paragraphs, headings, rules, code, tables
// and HTML) with the kinds of containers they are in. Old text that the rule calls whole blocks
// must be whole to micromark too, or a view would draw blocks that never were (#2201's reviews).
import { describe, expect, it } from 'vitest';
import { readBlocks } from './block-read.ts';
import { wholeBlocks } from './deleted-blocks.ts';
import { readHtml } from './micromark-read.ts';
import { fuzzCount, randomDocument, listDocument, seeded } from './random-docs.ts';

/** The 23 document shapes of #2201's third review, each a whole document. */
const SHAPES: Readonly<Record<string, string>> = {
  'before an ATX heading': 'Intro line.\nOld text here.\n\n## Heading\n\nAfter.\n',
  'an ATX heading with no blank line': 'Old text here.\n## Heading\nAfter.\n',
  'before a setext heading': 'Intro.\n\nOld text here.\n\nHeading\n-------\n\nAfter.\n',
  'a setext heading with no blank line': 'Intro.\nHeading\n=======\nAfter.\n',
  'a bullet list': 'Intro.\n\n- one\n- two\n- three\n\nAfter.\n',
  'an ordered list': 'Intro.\n\n1. one\n2. two\n3. three\n\nAfter.\n',
  'a fence': 'Intro.\n\n```js\nlet a = 1;\nlet b = 2;\n```\n\nAfter.\n',
  'a table': 'Intro.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n\nAfter.\n',
  'a thematic break': 'Intro.\n\n***\n\nAfter one.\nAfter two.\n',
  'the start of a quote': 'Intro.\n> A quoted remark here.\n> More of it.\n\nAfter.\n',
  'the end of a quote': 'Intro.\n\n> A quoted remark here.\n\nMy reply to it.\n\nAfter.\n',
  'a lazy quote line': 'Intro.\n\n> q one\nlazy line\n> q two\n\nAfter.\n',
  'an HTML block': 'Intro.\n\n<div>\n<p>inside</p>\n</div>\n\nAfter.\n',
  'the end of the file, with its line break': 'One.\n\nTwo.\n\nLast.\n',
  'the end of the file, without one': 'One.\n\nTwo.\n\nLast.',
  'a start in an item': '- item one goes\n  on here\n- item two\n\nAfter.\n',
  'a start in a quote': '> q one\n>\n> q two\n> q three\n\nAfter.\n',
  'nested lists': '- one\n  - one a\n  - one b\n- two\n\nAfter.\n',
  'an item with a paragraph of its own': '- item one\n\n  item para\n- item two\n\nAfter.\n',
  'a hard break of two spaces': 'Intro.\n\nFirst line  \nsecond line\n\nAfter.\n',
  'a backslash break': 'Intro.\n\nFirst line\\\nsecond line\n\nAfter.\n',
  tabs: 'Intro.\n\n-\tone\n-\ttwo\n\n\tcode\n\nAfter.\n',
  'a five-line paragraph':
    'Intro.\n\nOne line\ntwo line\nthree line\nfour line\nfive line.\n\nAfter.\n',
};

/** A leaf of micromark's HTML: the containers it is in, its kind and its HTML. */
function leaves(html: string): string[] {
  const found: string[] = [];
  const stack: string[] = [];
  let loose = '';
  const flush = () => {
    if (loose.trim()) found.push(`${stack.join('')}|p|${loose.trim()}`);
    loose = '';
  };
  const tokens = html.match(/<[^>]*>|[^<]+/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const tag = /^<(\/?)([a-z0-9]+)/i.exec(token);
    const name = tag?.[2]?.toLowerCase();
    if (name === 'blockquote' || name === 'li') {
      flush();
      if (tag![1]) stack.pop();
      else stack.push(name === 'li' ? 'i' : 'q');
      continue;
    }
    if (name === 'ul' || name === 'ol') {
      flush();
      continue;
    }
    if (name && !tag![1] && /^(p|h[1-6]|pre|table|hr|div)$/.test(name)) {
      flush();
      if (name === 'hr') {
        found.push(`${stack.join('')}|hr|`);
        continue;
      }
      // The leaf runs to its closing tag, at the same depth of its own name.
      let depth = 1;
      let inner = '';
      for (i++; i < tokens.length; i++) {
        const t = tokens[i]!;
        if (new RegExp(`^<${name}[\\s>]`, 'i').test(t)) depth++;
        if (new RegExp(`^</${name}>`, 'i').test(t) && --depth === 0) break;
        inner += t;
      }
      found.push(`${stack.join('')}|${name === 'p' ? 'p' : name}|${inner.trim()}`);
      continue;
    }
    loose += token;
  }
  flush();
  return found;
}

/** The cut on whole lines: from the start of `from`'s line, after only quote marks and spaces,
 * to the end of `to`'s line, after only spaces; undefined for any other cut. */
function cutLines(text: string, from: number, to: number): [number, number] | undefined {
  if (from >= to) return undefined;
  const start = text.lastIndexOf('\n', from - 1) + 1;
  if (!/^[ >]*$/.test(text.slice(start, from))) return undefined;
  if (text[to - 1] === '\n') return [start, to];
  const lineEnd = text.indexOf('\n', to);
  if (!/^[ \r]*$/.test(text.slice(to, lineEnd < 0 ? undefined : lineEnd))) return undefined;
  return [start, lineEnd < 0 ? text.length : lineEnd + 1];
}

/** Whether micromark reads the cut as whole blocks: the document's leaves are the pieces'. */
function oracle(text: string, from: number, to: number, read = leaves(readHtml(text))): boolean {
  const cut = cutLines(text, from, to);
  if (!cut) return false;
  const [start, end] = cut;
  const own = leaves(readHtml(text.slice(start, end)));
  if (own.length === 0) return false;
  const pieces = [
    ...leaves(readHtml(text.slice(0, start))),
    ...own,
    ...leaves(readHtml(text.slice(end))),
  ];
  return read.length === pieces.length && read.every((leaf, i) => leaf === pieces[i]);
}

/** Every line's start, its end and its middle: the places a cut may start or end. */
function places(text: string): number[] {
  const found = new Set<number>([0, text.length]);
  let from = 0;
  for (const line of text.split('\n')) {
    const content = line.endsWith('\r') ? line.length - 1 : line.length;
    found
      .add(from)
      .add(from + content)
      .add(from + Math.floor(content / 2));
    // After a line's quote marks, where a replacement in a quote starts.
    found.add(from + /^[ >]*/.exec(line)![0].length);
    from += line.length + 1;
  }
  return [...found].filter((at) => at <= text.length).sort((a, b) => a - b);
}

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
