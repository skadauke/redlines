// A quote put around blocks, or taken off them (format §2.6, "Quote levels", #1882): the lines of
// the blocks get `> ` or lose the `>` of the quote they are in, and the blocks stay what they were.
// With Track Changes off the lines are written; tracked, the change is the mark of a change of type
// for one paragraph and a replacement of the unit that holds the blocks for anything else, which
// every order of decisions reads alike (micromark), and whose rejection gives the text back.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedFormat, untrackedWhat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { QUOTE_PENDING, TAKES_IN } from './format-blocks.ts';
import {
  expectEveryOrderRead,
  expectSound as expectSharedSound,
  expectWidened as expectSharedWidened,
  readAs,
} from './oracle.ts';
import { parse } from './parse.ts';
import { indentedCodeBlocks } from './indented-code.ts';
import { readHtml } from './micromark-read.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { quoteLevelChange, quoteLevelEdits } from './quote-level.ts';
import { scan } from './scan.ts';
import { fuzzCount, fuzzTimeout, listDocument, randomDocument, seeded } from './random-docs.ts';
import {
  ada,
  bodyOf,
  context,
  expectEachLineOldOrNew,
  file,
  problemsOf,
  thread,
} from './test-helpers.ts';
import type { Range, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

/** The marks of `text` that read as nobody's: their ledger entry is gone (#2598). */
const entriesLost = (text: string) =>
  problemsOf(parse(text)).filter((problem) => problem.startsWith('missing-entry'));

/** Sound (the shared oracle), and no mark of the file without its ledger entry, which the oracle
 * doesn't read yet (#2598). */
function expectSound(label: string, text: string): void {
  expectSharedSound(label, text);
  expect(entriesLost(text), `${label}: every mark keeps its ledger entry`).toEqual([]);
}

/** Widened (the shared oracle), and no mark loses its ledger entry in the write (#2598). */
function expectWidened(...args: Parameters<typeof expectSharedWidened>): string {
  const [label, before] = args;
  const after = expectSharedWidened(...args);
  const lost = entriesLost(after).filter((problem) => !entriesLost(before).includes(problem));
  expect(lost, `${label}: every mark keeps its ledger entry`).toEqual([]);
  return after;
}

/** Ids enough for a write that tries several forms (#2423): a level deeper parted around three marks
 * of a paragraph tries its parts as the edits reach, then to the lines' ends, then the unit, and
 * draws twelve before it asks (seed of the 300-draw run, a callout with three marks in one block). */
const IDS = [
  ...['k3x9', 'm2b4', 'p5q6', 'r7s8', 'v2pc', 'q4wn', 'z8tk', 'f3hm', 'j6ry', 'b9dx'],
  ...Array.from(
    { length: 30 },
    (_, i) => `w${'bcdfghjkmn'[i % 10]}${'23456789'[Math.floor(i / 10)]}t`,
  ),
];
const ON: FormatOp = { kind: 'quote', on: true };
const OFF: FormatOp = { kind: 'quote', on: false };

/** A caret in the first `from` of `doc`, or the selection from there to the end of the first `to`. */
function at(doc: string, from: string, to?: string): Range {
  const start = doc.indexOf(from);
  if (start < 0) throw new Error(`no ${JSON.stringify(from)} in ${JSON.stringify(doc)}`);
  if (to === undefined) return { from: start + 1, to: start + 1 };
  const end = doc.indexOf(to, start);
  if (end < 0) throw new Error(`no ${JSON.stringify(to)} in ${JSON.stringify(doc)}`);
  return { from: start, to: end + to.length };
}

/** A shape: its name, the document, where the caret or the selection is, and what is wanted. */
type Shape = [name: string, doc: string, from: string, to: string | undefined, wanted: string];

const QUOTED: Shape[] = [
  ['a paragraph', 'One.\n\nTwo.\n', 'One', undefined, '> One.\n\nTwo.\n'],
  [
    'two paragraphs, as one quote',
    'One.\n\nTwo.\n\nThree.\n',
    'One',
    'Two',
    '> One.\n>\n> Two.\n\nThree.\n',
  ],
  ['a heading, which stays one', '## Head\n\nTwo.\n', 'Head', undefined, '> ## Head\n\nTwo.\n'],
  [
    'a heading right over text: a blank line parts them',
    '## Head\nTwo.\n',
    'Head',
    undefined,
    '> ## Head\n\nTwo.\n',
  ],
  ['the first item of a list', '- a\n- b\n', 'a', undefined, '> - a\n\n- b\n'],
  ['an item in the middle', '- a\n- b\n- c\n', 'b', undefined, '- a\n\n> - b\n\n- c\n'],
  [
    'a numbered item keeps its number',
    '1. a\n2. b\n3. c\n',
    'b',
    undefined,
    '1. a\n\n> 2. b\n\n3. c\n',
  ],
  ['a whole list', 'x\n\n- a\n- b\n\ny\n', '- a', '- b', 'x\n\n> - a\n> - b\n\ny\n'],
  ['an item with the list under it', '- a\n  - b\n', 'b', undefined, '> - a\n>   - b\n'],
  [
    'a fenced block, its blank line and its tab',
    'x\n\n```js\na\n\n\tb\n```\n',
    'a\n',
    undefined,
    'x\n\n> ```js\n> a\n>\n> \tb\n> ```\n',
  ],
  ['code indented with a tab', 'x\n\n\tcode\n', 'code', undefined, 'x\n\n>     code\n'],
  [
    'a quote and a paragraph: a quote in the quote',
    '> q\n\npara\n',
    '> q',
    'para',
    '> > q\n>\n> para\n',
  ],
  [
    'a table',
    'x\n\n| a | b |\n| - | - |\n| c | d |\n',
    'c',
    undefined,
    'x\n\n> | a | b |\n> | - | - |\n> | c | d |\n',
  ],
  [
    'a paragraph between two: the blank lines stay',
    'One.\n\nTwo.\n\nThree.\n',
    'Two',
    undefined,
    'One.\n\n> Two.\n\nThree.\n',
  ],
];

const LIFTED: Shape[] = [
  ['a quote of one paragraph', '> One.\n\nTwo.\n', 'One', undefined, 'One.\n\nTwo.\n'],
  [
    'a lazy line of `=`, which would underline the text as a heading: escaped',
    '> One\n===\n\nTwo.\n',
    'One',
    undefined,
    'One\n\\===\n\nTwo.\n',
  ],
  ['a lazy line of `-`: escaped', '> One\n--\n\nTwo.\n', 'One', undefined, 'One\n\\--\n\nTwo.\n'],
  ['a quote of two lines', '> One\n> more.\n\nTwo.\n', 'One', undefined, 'One\nmore.\n\nTwo.\n'],
  [
    'the second paragraph of a quote: the first stays a quote',
    '> One.\n>\n> Two.\n',
    'Two',
    undefined,
    '> One.\n\nTwo.\n',
  ],
  [
    'the middle paragraph of a quote: the quote is parted',
    '> One.\n>\n> Two.\n>\n> Three.\n',
    'Two',
    undefined,
    '> One.\n\nTwo.\n\n> Three.\n',
  ],
  [
    'an item of a list in a quote',
    '> - a\n> - b\n> - c\n',
    'b',
    undefined,
    '> - a\n\n- b\n\n> - c\n',
  ],
  ['a heading in a quote', '> ## H\n> text\n', 'H', undefined, '## H\n\n> text\n'],
  [
    'a quote in a quote: one level, the outer stays',
    '> > a\n> > b\n>\n> c\n',
    'a',
    undefined,
    '> a\n> b\n>\n> c\n',
  ],
  ['a quote in a list item', '- > a\n  > b\n- c\n', 'a', undefined, '- a\n  b\n- c\n'],
  [
    "a quote that is an item's second block",
    '- x\n\n  > a\n\n  > q\n',
    'a',
    undefined,
    '- x\n\n  a\n\n  > q\n',
  ],
  ['a quote with a lazy line', '> One\nmore.\n', 'One', undefined, 'One\nmore.\n'],
  ['a quote with no space after its >', '>One.\n', 'One', undefined, 'One.\n'],
  [
    'an alert: its type line goes with the quote',
    '> [!NOTE]\n> Body.\n\nx\n',
    'Body',
    undefined,
    'Body.\n\nx\n',
  ],
  [
    'an alert of two paragraphs, both selected',
    '> [!NOTE]\n> Body.\n>\n> More.\n',
    '> [',
    'More',
    'Body.\n\nMore.\n',
  ],
  [
    'a quote right under text and over a lazy line',
    'para\n> q\nnext\n',
    'q',
    undefined,
    'para\n\nq\nnext\n',
  ],
  [
    'the blank line of a quote: it is parted there',
    '> a\n>\n> b\n',
    '>\n',
    undefined,
    '> a\n\n> b\n',
  ],
  [
    'a whole quote of two paragraphs',
    '> One.\n>\n> Two.\n\nx\n',
    '> One',
    'Two',
    'One.\n\nTwo.\n\nx\n',
  ],
];

/** Whether `at` lies in code: a fenced block or raw text (`scan`'s verbatim ranges), or indented
 * code, where a line of spaces is the code's own. */
const inCode = (text: string): ((at: number) => boolean) => {
  const code: Range[] = [...scan(text).verbatim, ...indentedCodeBlocks(text)];
  return (at) => code.some((range) => range.from <= at && at < range.to);
};

/** A text without the line breaks that show nowhere: those at its end, and the one after a closer
 * that stands alone under code or a table (on a line of its own, its container's indent before it,
 * a line of spaces outside code: a blank line, as a line of white space is). */
const shown = (text: string): string => {
  const code = inCode(text);
  return text
    .replace(/^[ \t]+$/gm, (spaces, at: number) => (code(at) ? spaces : ''))
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
};

/**
 * A tracked change of `before` holds: the file reads as its newest view in every order of decisions
 * (where `before` did), and rejecting what the change added gives `before` back, with the author's
 * own pending changes that the write took in rejected, as rejecting them leaves them.
 */
function expectHolds(label: string, before: string, changes: TextChange[]): void {
  const after = applyChanges(before, changes);
  expect(parse(after).warnings, label).toEqual([]);
  let soundBefore = true;
  try {
    expectEveryOrderRead(label, before);
  } catch {
    soundBefore = false;
  }
  if (soundBefore) expectEveryOrderRead(label, after);
  else expect(readAs(bodyOf(after)), label).toBe(readAs(newestView(after).text));
  // Each new mark decided alone, then the rest: every line its old or its new text (#2423).
  if (soundBefore) expectEachLineOldOrNew(label, before, after);
  const read = parse(before);
  const known = new Set(Object.keys(read.ledger.marks));
  const live = new Set(parse(after).marks.map((mark) => mark.id));
  let back = after;
  for (const mark of parse(after).marks) {
    if (known.has(mark.id) || mark.kind === 'cmt') continue;
    if (!parse(back).marks.some((m) => m.id === mark.id)) continue;
    back = applyChanges(back, reject(back, mark.id));
  }
  let want = before;
  for (const mark of read.marks) {
    if (mark.kind === 'cmt' || live.has(mark.id) || read.ledger.marks[mark.id]?.by !== 'ada') {
      continue;
    }
    if (!parse(want).marks.some((m) => m.id === mark.id)) continue;
    want = applyChanges(want, reject(want, mark.id));
  }
  expect(bodyOf(back).trimEnd(), `${label}: rejects back`).toBe(bodyOf(want).trimEnd());
}

/** The file a tracked change of `doc` leaves. */
function tracked(doc: string, range: Range, op: FormatOp): string {
  return applyChanges(doc, trackedFormat(doc, range, op, context(ada, IDS)).changes);
}

/** The words an edit is refused in, or none. */
function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error.message;
    throw error;
  }
  return '';
}

describe('a quote level, with Track Changes off', () => {
  it.each(QUOTED)('puts %s in a quote', (_name, doc, from, to, wanted) => {
    expect(applyChanges(doc, untrackedFormat(doc, at(doc, from, to), ON, { author: ada }))).toBe(
      wanted,
    );
  });

  it.each(LIFTED)('takes the quote off %s', (_name, doc, from, to, wanted) => {
    expect(applyChanges(doc, untrackedFormat(doc, at(doc, from, to), OFF, { author: ada }))).toBe(
      wanted,
    );
  });

  it('does nothing where no quote holds the caret, or no block is there', () => {
    expect(untrackedFormat('para\n', { from: 2, to: 2 }, OFF, { author: ada })).toEqual([]);
    expect(untrackedFormat('', { from: 0, to: 0 }, ON, { author: ada })).toEqual([]);
    expect(trackedFormat('para\n', { from: 2, to: 2 }, OFF, context(ada, IDS)).changes).toEqual([]);
  });

  it('what is put in a quote comes out as it was', () => {
    for (const [name, doc, from, to, wanted] of QUOTED) {
      // The blank line written between the blocks and their neighbours stays: it reads the same.
      const all = { from: wanted.indexOf('>'), to: wanted.lastIndexOf('\n> ') + 3 };
      const back = applyChanges(wanted, untrackedFormat(wanted, all, OFF, { author: ada }));
      // (A list parted around a quote stays parted by the blank lines: its items read loose.)
      const words = (text: string) => readAs(text).replace(/<\/?p>|\n/g, '');
      expect(words(back), `${name} (${from}${to ?? ''})`).toBe(words(doc));
    }
  });

  it('keeps Windows line breaks, and the ledger after the blocks', () => {
    const doc = 'One.\r\nmore\r\n\r\nTwo.\r\n';
    expect(applyChanges(doc, untrackedFormat(doc, { from: 1, to: 1 }, ON, { author: ada }))).toBe(
      '> One.\r\n> more\r\n\r\nTwo.\r\n',
    );
    const last = file('One.\n\nTwo.');
    const done = applyChanges(last, untrackedFormat(last, at(last, 'Two'), ON, { author: ada }));
    expect(bodyOf(done)).toBe('One.\n\n> Two.');
    expect(parse(done).warnings).toEqual([]);
  });
});

/** The shapes of plain paragraphs that a change of kind on each writes, tracked: each paragraph a
 * quote of its own, where Track Changes off makes one quote of them. */
const APART: Record<string, string> = {
  'two paragraphs, as one quote': '> One.\n\n> Two.\n\nThree.\n',
};

describe('a quote level, with Track Changes off, over a block that starts with a marker', () => {
  // A comment on the first word, another person's change at the block's start, or both (review of
  // #1958): the lines are put in the quote as they are, and every decision reads as it would out of
  // it.
  it.each([
    [
      'a comment on the first word',
      file('<!--cmt c8d2-->\n\nOne<!--/c8d2--> two.\n\nNext.\n', {}, thread('c8d2', 'bo')),
    ],
    ['an insertion', file('<!--ins m2bd-->\n\nNew<!--/m2bd--> two.\n\nNext.\n', { m2bd: 'bo' })],
    [
      'a substitution',
      file('<!--sub s3kd Old-->\n\nNew<!--/s3kd--> two.\n\nNext.\n', { s3kd: 'bo' }),
    ],
    [
      'stacked marks',
      file(
        '<!--cmt c8d2--><!--ins m2bd-->\n\nNew<!--/m2bd--> two.<!--/c8d2-->\n\nNext.\n',
        { m2bd: 'bo' },
        thread('c8d2', 'bo'),
      ),
    ],
  ])('%s', (name, doc) => {
    const at = doc.indexOf('two');
    const written = applyChanges(
      doc,
      untrackedFormat(doc, { from: at, to: at }, ON, { author: ada }),
    );
    const body = bodyOf(written);
    expect(
      body
        .split('\n\nNext.')[0]!
        .split('\n')
        .every((line) => line.startsWith('>')),
      body,
    ).toBe(true);
    expect(body).toContain('\n\nNext.');
    expect(parse(written).warnings).toEqual([]);
    expectSound(name, written);
    // And off again: the file as it was.
    const back = applyChanges(
      written,
      untrackedFormat(written, { from: written.indexOf('two'), to: written.indexOf('two') }, OFF, {
        author: ada,
      }),
    );
    expect(back, `${name}: off again`).toBe(doc);
  });

  it('another person’s pending change of kind: deciding it would take the block out of the quote, so it is refused', () => {
    // `was=h2` reads the quote mark as the block's kind: rejected in the quote, the block would be a
    // heading out of it, where rejected first and quoted it is a heading in it.
    const doc = file('<!--fmt f4kd was=h2-->\n\nOne two.<!--/f4kd-->\n', { f4kd: 'bo' });
    const at = doc.indexOf('two');
    // Both ways out it names hold: tracked, the quote is written; and once Bo's change is accepted
    // or rejected, it is made with Track Changes off (#2286's words for this check).
    expect(refusal(() => untrackedFormat(doc, { from: at, to: at }, ON, { author: ada }))).toMatch(
      /Turn on Track Changes, or accept or reject any changes next to it first/,
    );
  });
});

describe('a quote level, as a tracked change', () => {
  it.each([
    ...QUOTED.map((shape) => [...shape, ON] as const),
    ...LIFTED.map((s) => [...s, OFF] as const),
  ])(
    '%s: the newest view is the text with Track Changes off, and every order reads alike',
    (name, doc, from, to, wanted, op) => {
      const range = at(doc, from, to);
      const changes = trackedFormat(doc, range, op, context(ada, IDS)).changes;
      const written = applyChanges(doc, changes);
      // What it shows is what Track Changes off writes, but for plain paragraphs, which are a
      // change of kind each, and a quote each (format §2.6).
      // (And for the line break after a closer that stands alone under code or a table.)
      const shows = APART[name] ?? wanted;
      expect(shown(newestView(written).text), name).toBe(shown(shows));
      // Every state on the way reads as its newest view, and rejecting gives the text back.
      expectWidened(name, doc, changes, 'ada');
      expectSound(name, written);
      // Accepted, it reads as the text wanted.
      let accepted = written;
      for (const mark of parse(written).marks) {
        accepted = applyChanges(accepted, accept(accepted, mark.id));
      }
      expect(readAs(bodyOf(accepted)), `${name}: accepted`).toBe(readAs(shows));
    },
    60_000,
  );

  it('one paragraph is the mark of a change of type, anything else one replacement', () => {
    expect(bodyOf(tracked('One.\n\nTwo.\n', { from: 1, to: 1 }, ON))).toBe(
      '> <!--fmt k3x9 was=p-->\n>\n> One.<!--/k3x9-->\n\nTwo.',
    );
    expect(bodyOf(tracked('> One.\n\nTwo.\n', { from: 3, to: 3 }, OFF))).toBe(
      '<!--fmt k3x9 was=quote-->\n\nOne.<!--/k3x9-->\n\nTwo.',
    );
    // Which is which: the paragraphs that a change of type writes, one mark each, and every other
    // shape.
    const typed: Record<string, number> = {
      'a paragraph': 1,
      'two paragraphs, as one quote': 2,
      'a paragraph between two: the blank lines stay': 1,
      'a quote of one paragraph': 1,
      'a quote of two lines': 1,
    };
    for (const [shapes, op] of [
      [QUOTED, ON],
      [LIFTED, OFF],
    ] as const) {
      for (const [name, doc, from, to] of shapes) {
        const marks = parse(tracked(doc, at(doc, from, to), op)).marks;
        expect(
          marks.map((mark) => mark.kind),
          name,
        ).toEqual(typed[name] ? Array.from({ length: typed[name] }, () => 'fmt') : ['sub']);
      }
    }
  });

  // A change of kind wherever the format can say it that way: the text isn't touched, so a comment
  // or another person's change on the paragraphs stays where it is (review of #1958). The file is
  // what Paragraph › Quote wrote before Quote was a command of its own, byte for byte.
  it.each([
    ['two paragraphs', file('One two.\n\nThree.\n'), 2],
    ['three paragraphs', file('One.\n\nTwo.\n\nThree.\n'), 3],
    [
      'a comment on a paragraph',
      file('One <!--cmt c8d2-->two<!--/c8d2-->.\n\nThree.\n', {}, thread('c8d2', 'bo')),
      2,
    ],
    [
      'another person’s highlight',
      file('One <!--hl h4mw-->two<!--/h4mw-->.\n\nThree.\n', { h4mw: 'bo' }),
      2,
    ],
  ] as const)('plain paragraphs: %s', (name, doc, kinds) => {
    const all = { from: 0, to: bodyOf(doc).trimEnd().length };
    const written = applyChanges(doc, trackedFormat(doc, all, ON, context(ada, IDS)).changes);
    const before = applyChanges(
      doc,
      trackedFormat(doc, all, { kind: 'block', to: 'quote' }, context(ada, IDS)).changes,
    );
    expect(written, name).toBe(before);
    const marks = parse(written).marks.filter((mark) => !parse(doc).ledger.marks[mark.id]);
    expect(
      marks.filter((mark) => mark.kind === 'fmt'),
      name,
    ).toHaveLength(kinds);
    // What was on the text is where it was: live, and not in any old text.
    for (const mark of parse(doc).marks) {
      expect(
        parse(written).marks.some((one) => one.id === mark.id),
        `${name}: ${mark.id} live`,
      ).toBe(kinds > 0);
    }
    expectSound(name, written);
  });

  // Where another person's insertion leaves no place for the mark, Quote writes the replacement
  // parted around it, their insertion left live between the parts, never in an old text (#2289):
  // Paragraph › Quote wrote it with theirs in the old text.
  it("plain paragraphs: another person's insertion, which only a replacement holds, parted around it", () => {
    const doc = file('One <!--ins m2bd-->new <!--/m2bd-->two.\n\nThree.\n', { m2bd: 'bo' });
    const all = { from: 0, to: bodyOf(doc).trimEnd().length };
    const changes = trackedFormat(doc, all, ON, context(ada, IDS)).changes;
    const written = applyChanges(doc, changes);
    expect(bodyOf(written)).toBe(
      '<!--sub k3x9 One -->\n\n> One <!--/k3x9--><!--ins m2bd-->new <!--/m2bd-->' +
        '<!--sub r7s8 two.\\n\\nThree.-->two.\n>\n> Three.<!--/r7s8-->\n',
    );
    expect(payloadMarksOf(parse(written)).map((found) => found.mark.id)).toEqual([]);
    expect(newestView(written).text).toContain('> One new two.\n>\n> Three.');
    expectEachLineOldOrNew('parted around their insertion', doc, written);
    expectHolds('parted around their insertion', doc, changes);
  });

  it('a change of kind on each paragraph reads, accepted, as quotes of their own', () => {
    const doc = file('One <!--cmt c8d2-->two<!--/c8d2-->.\n\nThree.\n', {}, thread('c8d2', 'bo'));
    const written = tracked(doc, { from: 0, to: bodyOf(doc).trimEnd().length }, ON);
    expect(bodyOf(written).trimEnd()).toBe(
      '> <!--fmt k3x9 was=p-->\n>\n> One <!--cmt c8d2-->two<!--/c8d2-->.<!--/k3x9-->\n\n' +
        '> <!--fmt m2b4 was=p-->\n>\n> Three.<!--/m2b4-->',
    );
    expect(readAs(newestView(written).text)).toBe(readAs('> One two.\n\n> Three.\n'));
  });

  it('a replacement that holds a comment is still read as a quote level, and none holds another person’s change', () => {
    const quoteOf = (doc: string) => {
      const written = tracked(doc, { from: 0, to: bodyOf(doc).trimEnd().length }, ON);
      const read = parse(written);
      const sub = read.marks.find((mark) => mark.kind === 'sub');
      if (!sub) throw new Error(`no replacement in ${JSON.stringify(bodyOf(written))}`);
      return quoteLevelChange(read, sub);
    };
    expect(
      quoteOf(file('- a <!--cmt c8d2-->two<!--/c8d2-->\n- b\n', {}, thread('c8d2', 'bo'))),
    ).toBe('on');
    // Another person's highlight is not taken in (#2289): accepting the replacement would lose it.
    expect(
      refusal(() => quoteOf(file('- a <!--hl h4mw-->two<!--/h4mw-->\n- b\n', { h4mw: 'bo' }))),
    ).toMatch(/can't be put in a quote as a tracked change here/);
    // The author's own pending insertion is never taken in: rejecting Quote alone would lose it
    // (#2186). Asked about instead.
    expect(
      refusal(() => quoteOf(file('- a <!--ins n5pd-->two<!--/n5pd-->\n- b\n', { n5pd: 'ada' }))),
    ).toBe(TAKES_IN);
    // Another person's insertion is never taken in either (#2289): where no parting around it reads
    // right, asked about.
    expect(
      refusal(() => quoteOf(file('- a <!--ins m2bd-->two<!--/m2bd-->\n- b\n', { m2bd: 'bo' }))),
    ).toMatch(/can't be put in a quote as a tracked change here/);
  });

  it("another person's change in the blocks stays theirs, in the old text", () => {
    const doc = file('One <!--ins m2bd-->new <!--/m2bd-->word.\n\n- a\n- b', { m2bd: 'bo' });
    const range = { from: doc.indexOf('One'), to: doc.indexOf('- b') + 3 };
    const changes = trackedFormat(doc, range, ON, context(ada, IDS)).changes;
    const written = applyChanges(doc, changes);
    expect(newestView(written).text.trimEnd()).toBe('> One new word.\n>\n> - a\n> - b');
    expectWidened('with their insertion', doc, changes, 'ada');
  });

  it('more blocks than a unit holds: the words of the question, and nothing written', () => {
    // Headings, which no change of kind keeps (plain paragraphs are a change of kind each).
    const doc = `${Array.from({ length: 10 }, (_, n) => `## P${n}.`).join('\n\n')}\n`;
    const all = { from: 0, to: doc.length - 1 };
    const words = refusal(() => trackedFormat(doc, all, ON, context(ada, IDS)));
    expect(words).toMatch(/can't be put in a quote as a tracked change here/);
    expect(untrackedWhat(words)).toBe("This quote can't be tracked here.");
    // Asked, the editor makes it without tracking.
    const plain = applyChanges(doc, untrackedFormat(doc, all, ON, { author: ada }));
    expect(plain.startsWith('> ## P0.\n>\n> ## P1.\n>\n')).toBe(true);
    // The quote of them all is one block: taken off them, it is one replacement.
    const off = tracked(plain, { from: 0, to: plain.length - 1 }, OFF);
    expect(parse(off).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(newestView(off).text.trimEnd()).toBe(doc.trimEnd());
  });
});

describe('a quote level off over quotes side by side (#1958)', () => {
  // Quote with Track Changes on puts two paragraphs in a quote each; Quote again takes each off.
  for (const doc of ['> One.\n\n> Two.\n', 'Intro.\n\n> One.\n>\n> More.\n\n> Two.\n\nEnd.\n']) {
    it(`${JSON.stringify(doc)}, untracked: each quote off`, () => {
      const range = at(doc, 'One', 'Two.');
      const want = doc.replace(/^> ?/gm, '').replace(/^>$/gm, '');
      expect(applyChanges(doc, untrackedFormat(doc, range, OFF))).toBe(want);
    });
    it(`${JSON.stringify(doc)}, tracked: each quote off, and it holds`, () => {
      const range = at(doc, 'One', 'Two.');
      const after = tracked(doc, range, OFF);
      expect(newestView(after).text).toBe(doc.replace(/^> ?/gm, ''));
      expectHolds(doc, doc, trackedFormat(doc, range, OFF, context(ada, IDS)).changes);
    });
  }
  it('a quote beside a paragraph is not all quotes: Quote puts them in one', () => {
    const doc = '> One.\n\nTwo.\n';
    expect(quoteLevelEdits(doc, parse(doc), at(doc, 'One', 'Two.'), false)).toEqual([]);
  });
});

/** The starts of the first words of the lines of a view. */
const starts = (view: string) =>
  [...view.matchAll(/^[ \t>#*+\-0-9.)]*(?=\S)/gm)].map((found) => found.index + found[0].length);

/** The six draws of one seed of the random test: a document of lists, quotes and code, and a quote
 * put on or taken off at a caret or over a selection in it. */
function* quoteDraws(
  seed: number,
): Generator<{ doc: string; range: Range; op: FormatOp; label: string }> {
  const random = seeded(seed * 17 + 3);
  const doc = listDocument(random);
  const below = (n: number) => Math.floor(random() * n);
  const places = starts(doc);
  for (let step = 0; step < 6; step++) {
    const a = places[below(places.length)] ?? 0;
    const b = below(3) === 0 ? (places[below(places.length)] ?? a) : a;
    const range = { from: Math.min(a, b), to: Math.max(a, b) };
    const op = below(2) === 0 ? ON : OFF;
    const label = `seed ${seed} step ${step} ${JSON.stringify(range)} ${op === ON ? 'on' : 'off'}`;
    yield { doc, range, op, label };
  }
}

/** The first line of a plain paragraph at the top level: no indent of code, and no marker of a
 * quote, a list, a heading, a fence, a table or HTML. */
const PLAIN_FIRST_LINE = /^ {0,3}(?![>#|`~<]|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))\S/;

/**
 * Where Track Changes on writes a quote over plain paragraphs as a change of kind on each (format
 * §2.6, "Tracked, a change of kind wherever one can say it"), each paragraph is a quote of its own,
 * where Track Changes off makes one quote of them: the newest view the spec asks for, which is
 * Track Changes off's text without the `>` lines it writes between the paragraphs. Undefined for
 * every other write, which reads as Track Changes off's text itself. Narrow on purpose: the write
 * is a change of kind from a paragraph (`was=p`) on each block, or, where another person's change
 * leaves no place for one, the one replacement that Paragraph › Quote writes in its place (the
 * spec's "byte for byte"); every block Track Changes off quoted is a plain paragraph at the top
 * level, and there are two or more. `doc` is the text the changes `untracked` are made in: `source`
 * itself, or its newest view where it holds marks.
 */
/**
 * Whether the one mark `written` adds is a quote's `> ` put on a line's prefix alone (§3.3, "A
 * line's prefix, substituted alone"), by its shape: one substitution, its opener alone on its line,
 * its old text on one line, its new text that old text with `> ` in front, and its closer at the
 * end of the line or right before a marker of a mark that was there.
 */
function quotePrefixed(source: string, written: string): boolean {
  const before = new Set(parse(source).marks.map((mark) => mark.id));
  const read = parse(written);
  const added = read.marks.filter((mark) => !before.has(mark.id));
  const [mark, ...more] = added;
  const segment = mark?.segments[0];
  if (!mark || more.length > 0 || mark.kind !== 'sub' || mark.segments.length !== 1) return false;
  if (!segment?.carrier || segment.payload === undefined || /[\r\n]/.test(segment.payload)) {
    return false;
  }
  const lineStart = written.lastIndexOf('\n', segment.open.from - 1) + 1;
  if (!/^[> \t]*$/.test(written.slice(lineStart, segment.open.from))) return false;
  if (written.slice(segment.carrier.to, segment.content.to) !== `> ${segment.payload}`) {
    return false;
  }
  const rest = written.slice(segment.close?.to ?? segment.content.to);
  const theirs = read.marks.filter((one) => before.has(one.id));
  const at = segment.close?.to ?? -1;
  return (
    /^\r?\n|^$/.test(rest) ||
    theirs.some((one) => one.segments.some((part) => part.open.from === at))
  );
}

/**
 * For a write in a line prefix's form (`quotePrefixed`), whose later lines are lazy lines of the
 * quote: the newest view reads (micromark) as `wanted`, the plain edit's newest view, and its bytes
 * are `wanted`'s but for lazy lines without their `> `; the old view reads as the file's did. Where
 * no line is lazy this is the text comparison and more.
 */
function expectPrefixReadsAlike(label: string, doc: string, after: string, wanted: string): void {
  const newest = newestView(after).text;
  expect(readHtml(newest), `${label}: newest`).toBe(readHtml(wanted));
  // Line by line, the bytes are the plain edit's, but for a lazy line, which lacks the `> ` the
  // plain edit put after its container's prefix.
  const got = shown(newest).split('\n');
  const plain = shown(wanted).split('\n');
  expect(got.length, `${label}: lines`).toBe(plain.length);
  for (const [n, line] of got.entries()) {
    const want = plain[n] ?? '';
    if (line === want) continue;
    const lead = /^(?:> ?)*/.exec(line)?.[0] ?? '';
    const rest = line.slice(lead.length);
    expect(want, `${label}: line ${n + 1}`).toBe(rest === '' ? `${lead}>` : `${lead}> ${rest}`);
  }
  expect(readHtml(originalView(after).text), `${label}: old`).toBe(
    readHtml(originalView(doc).text),
  );
}

function quotesApart(
  source: string,
  doc: string,
  untracked: readonly TextChange[],
  written: string,
): string | undefined {
  const before = new Set(parse(source).marks.map((mark) => mark.id));
  const added = parse(written).marks.filter((mark) => !before.has(mark.id));
  const fromParagraph = (id: string) => written.includes(`<!--fmt ${id} was=p-->`);
  const kinds = added.length >= 2 && added.every((m) => m.kind === 'fmt' && fromParagraph(m.id));
  // The replacement only where another person's change was there to leave no place for the kinds.
  const replaced = before.size > 0 && added.length === 1 && added[0]?.kind === 'sub';
  if (!kinds && !replaced) return undefined;
  const lineAt = (at: number) =>
    doc.slice(at, doc.indexOf('\n', at) < 0 ? doc.length : doc.indexOf('\n', at));
  const blank = (change: TextChange) => lineAt(change.from).trim() === '';
  // Every quoted line is put a `>` at its start (its indent kept after the marker's space), and the
  // first line of each block is plain.
  let blocks = 0;
  for (const [i, change] of untracked.entries()) {
    const indent = doc.slice(change.from, change.to);
    if (indent.trim() !== '' || !/^>[ \t]*$/.test(change.insert)) return undefined;
    if (change.from > 0 && doc[change.from - 1] !== '\n') return undefined;
    const previous = untracked[i - 1];
    const first = !blank(change) && (!previous || blank(previous));
    if (first && !PLAIN_FIRST_LINE.test(lineAt(change.from))) return undefined;
    if (first) blocks++;
  }
  if (blocks < 2) return undefined;
  return applyChanges(
    doc,
    untracked.filter((change) => !blank(change)),
  );
}

/** One draw of the random test, written both ways: Track Changes off's text is the quote level's,
 * and Track Changes on's newest view reads as it (or as `quotesApart` says), and holds. */
function quoteDraw({
  doc,
  range,
  op,
  label,
}: {
  doc: string;
  range: Range;
  op: FormatOp;
  label: string;
}): 'none' | 'written' | 'asked' {
  if (op.kind !== 'quote') throw new TypeError('A quote level is drawn.');
  const wanted = applyChanges(doc, quoteLevelEdits(doc, parse(doc), range, op.on, op.deeper));
  // Track Changes off writes the lines.
  const untracked = untrackedFormat(doc, range, op, { author: ada });
  expect(applyChanges(doc, untracked), label).toBe(wanted);
  if (wanted === doc) return 'none';
  // The blocks stay what they were: taken off again, the quote leaves the words as they read.
  let changes;
  try {
    changes = trackedFormat(doc, range, op, context(ada, IDS)).changes;
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    expect(untrackedWhat(error.message), `${label}: ${error.message}`).toBeDefined();
    return 'asked';
  }
  const after = applyChanges(doc, changes);
  const apart = op.on && !op.deeper ? quotesApart(doc, doc, untracked, after) : undefined;
  expect(shown(newestView(after).text), label).toBe(shown(apart ?? wanted));
  expectHolds(label, doc, changes);
  return 'written';
}

describe('a quote level over random documents', () => {
  const runs = fuzzCount(60);

  it(
    'plain documents of lists, quotes and code: written both ways, and the two agree',
    () => {
      let written = 0;
      let asked = 0;
      for (let seed = 1; seed <= runs; seed++) {
        for (const draw of quoteDraws(seed)) {
          const done = quoteDraw(draw);
          if (done === 'written') written++;
          if (done === 'asked') asked++;
        }
      }
      expect(written, 'tracked changes written').toBeGreaterThan(runs);
      // What no unit holds is asked about (more than eight blocks): few of the draws.
      expect(asked, 'asked instead').toBeLessThan(written / 4 + 1);
    },
    fuzzTimeout(600_000, 60),
  );

  // Seed 208 of the deep run (REDLINES_FUZZ=300), at its step 2: Quote over two plain paragraphs,
  // the second with lines indented under it, is a change of kind on each with Track Changes on, and
  // so two quotes where Track Changes off writes one (format §2.6). The oracle reads it as the spec
  // says, and nothing else as that.
  it('seed 208: two plain paragraphs, tracked, are a quote each, and untracked one quote', () => {
    const draws = [...quoteDraws(208)];
    for (const draw of draws) quoteDraw(draw);
    const { doc, range, op } = draws[2]!;
    expect(range).toEqual({ from: 250, to: 361 });
    expect(op).toBe(ON);
    const untracked = untrackedFormat(doc, range, op, { author: ada });
    const after = applyChanges(doc, trackedFormat(doc, range, op, context(ada, IDS)).changes);
    expect(applyChanges(doc, untracked)).toContain(
      '>   alpha note note review\n>\n> alpha alpha text',
    );
    expect(newestView(after).text).toContain('>   alpha note note review\n\n> alpha alpha text');
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['fmt', 'fmt']);
    expect(quotesApart(doc, doc, untracked, after)).toBe(newestView(after).text);
  });

  // Seed 987 of the second random test at 1,000 draws: another person's insertion leaves no place
  // for a change of kind, and the replacement in its place is parted around their insertion
  // (#2289), which makes one quote of the paragraphs, as Track Changes off does (format §2.6).
  it("another person's insertion: the replacement is parted around it, one quote", () => {
    const doc = file('One <!--ins m2bd-->new <!--/m2bd-->two.\n\nThree.\n', { m2bd: 'bo' });
    const view = newestView(doc).text;
    const range = { from: 0, to: bodyOf(doc).trimEnd().length };
    const seen = { from: 0, to: view.indexOf('Three.') + 'Three.'.length };
    const edits = quoteLevelEdits(view, parse(view), seen, true);
    const after = applyChanges(doc, trackedFormat(doc, range, ON, context(ada, IDS)).changes);
    expect(
      parse(after)
        .marks.filter((mark) => mark.id !== 'm2bd')
        .map((m) => m.kind),
    ).toEqual(['sub', 'sub']);
    expect(applyChanges(view, edits)).toContain('> One new two.\n>\n> Three.');
    // Parted around their insertion, it is one quote, as Track Changes off writes it.
    expect(newestView(after).text).toContain('> One new two.\n>\n> Three.');
    // (Not the quotes apart that one replacement in the kinds' place writes.)
    expect(quotesApart(doc, view, edits, after)).toBeUndefined();
    expectHolds(
      'another person’s insertion',
      doc,
      trackedFormat(doc, range, ON, context(ada, IDS)).changes,
    );
  });

  // Another person's mark on the first line of the block a quote goes on, where no write parted
  // around it reads right (#2289's families F1 to F4 and F7, from the random documents below): the
  // line up to their first mark is one substitution in a line prefix's form (§3.3), its later
  // lines lazy, their marks live after it.
  const PREFIXED: [string, string, Record<string, string>, string[], number, string][] = [
    [
      'an item, his marks on its first line',
      '1. beta <!--hl qnxz-->café gamma <!--ins h86d-->delta beta<!--/qnxz--> 42 delta<!--/h86d--> x 42.',
      { qnxz: 'bo', h86d: 'bo' },
      [],
      3,
      '<!--sub k3x9 1. beta -->\n\n> 1. beta <!--/k3x9--><!--hl qnxz-->café gamma <!--ins h86d-->delta beta<!--/qnxz--> 42 delta<!--/h86d--> x 42.',
    ],
    [
      'an item with his comment and his insertion',
      '- alpha delta <!--cmt qt8m-->alpha<!--/qt8m--> <!--ins hq42-->café delta<!--/hq42--> beta',
      { hq42: 'bo' },
      thread('qt8m', 'bo'),
      2,
      '<!--sub k3x9 - alpha delta -->\n\n> - alpha delta <!--/k3x9--><!--cmt qt8m-->alpha<!--/qt8m--> <!--ins hq42-->café delta<!--/hq42--> beta',
    ],
    [
      'a heading, his replacement after its #',
      '## gamma <!--sub pnkh beta-->éclair alpha<!--/pnkh-->',
      { pnkh: 'bo' },
      [],
      3,
      '<!--sub k3x9 ## gamma -->\n\n> ## gamma <!--/k3x9--><!--sub pnkh beta-->éclair alpha<!--/pnkh-->',
    ],
    [
      'an item whose later line is in his insertion, lazy',
      '- x <!--ins mhgr-->delta\n  éclair<!--/mhgr-->',
      { mhgr: 'bo' },
      [],
      2,
      '<!--sub k3x9 - x -->\n\n> - x <!--/k3x9--><!--ins mhgr-->delta\n  éclair<!--/mhgr-->',
    ],
    [
      'an alert put one level deeper, its later lines lazy',
      '> [!note]\n> 42 café\n> café <!--ins zbw5-->a-b<!--/zbw5--> x',
      { zbw5: 'bo' },
      [],
      22,
      '<!--sub k3x9 > [!note]-->\n\n> > [!note]<!--/k3x9-->\n> 42 café\n> café <!--ins zbw5-->a-b<!--/zbw5--> x',
    ],
  ];
  it.each(PREFIXED)(
    '%s: the line up to his mark, in a prefix form',
    (name, body, marks, threads, at, wanted) => {
      for (const eol of ['\n', '\r\n']) {
        const doc = file(body, marks, threads).replace(/\r?\n/g, eol);
        const range = {
          from: at + (eol === '\r\n' ? body.slice(0, at).split('\n').length - 1 : 0),
          to: 0,
        };
        range.to = range.from;
        const changes = trackedFormat(doc, range, ON, context(ada, IDS)).changes;
        const written = applyChanges(doc, changes);
        if (eol === '\n') expect(bodyOf(written), name).toBe(wanted);
        const theirs = Object.keys(marks);
        expect(
          payloadMarksOf(parse(written))
            .map((f) => f.mark.id)
            .filter((id) => theirs.includes(id)),
          name,
        ).toEqual([]);
        expectHolds(`${name} ${JSON.stringify(eol)}`, doc, changes);
        // Every decision of every mark, alone, is made: none throws.
        for (const mark of parse(written).marks) {
          if (mark.kind === 'cmt') continue;
          applyChanges(written, accept(written, mark.id));
          applyChanges(written, reject(written, mark.id));
        }
      }
    },
  );

  // The check of a write in a line prefix's form reads the quote: a later line that is no lazy
  // line of it fails.
  describe('expectPrefixReadsAlike', () => {
    const LEDGER = { qnxz: 'bo', k3x9: 'ada' };
    const check = (body: string, written: string, wanted: string) => {
      const doc = file(body, { qnxz: 'bo' });
      const after = file(written, LEDGER);
      expect(quotePrefixed(doc, after), written).toBe(true);
      return () => expectPrefixReadsAlike(written, doc, after, wanted);
    };
    it('holds where the later line is lazy', () => {
      expect(
        check(
          'One <!--hl qnxz-->two<!--/qnxz-->\nthree.',
          '<!--sub k3x9 One -->\n\n> One <!--/k3x9--><!--hl qnxz-->two<!--/qnxz-->\nthree.',
          '> One two\n> three.',
        ),
      ).not.toThrow();
    });
    it.each([
      [
        'a second paragraph',
        'One <!--hl qnxz-->two<!--/qnxz-->.\n\nThree.',
        '<!--sub k3x9 One -->\n\n> One <!--/k3x9--><!--hl qnxz-->two<!--/qnxz-->.\n\nThree.',
        '> One two.\n>\n> Three.',
      ],
      [
        "a list's second item",
        '- a <!--hl qnxz-->x<!--/qnxz-->\n- b',
        '<!--sub k3x9 - a -->\n\n> - a <!--/k3x9--><!--hl qnxz-->x<!--/qnxz-->\n- b',
        '> - a x\n> - b',
      ],
      [
        'a fenced line',
        'One <!--hl qnxz-->x<!--/qnxz-->\n```\ncode\n```',
        '<!--sub k3x9 One -->\n\n> One <!--/k3x9--><!--hl qnxz-->x<!--/qnxz-->\n```\ncode\n```',
        '> One x\n> ```\n> code\n> ```',
      ],
    ])('fails where the later line is %s', (_name, body, written, wanted) => {
      expect(check(body, written, wanted)).toThrow();
    });
  });

  // Seed 843 at 1,000 draws (#2175): Quote at a caret deep in a list right under indented code with
  // a blank line in it writes the replacement's opener between the code's two parts, so the file
  // reads the code as two blocks where its newest view has one. It fails until #2175 is fixed.
  it.fails('seed 843: the opener between two parts of indented code (#2175)', () => {
    const draw = [...quoteDraws(843)][2]!;
    expect(draw.range).toEqual({ from: 809, to: 809 });
    quoteDraw(draw);
  });

  it(
    "documents with other people's changes: written, every order alike, rejects back",
    () => {
      let written = 0;
      let asked = 0;
      for (let seed = 1; seed <= runs; seed++) {
        const random = seeded(seed * 19 + 7);
        const doc = randomDocument(random);
        const read = parse(doc);
        // Every order of decisions is walked: a document with many marks is left to the walks.
        if (read.warnings.length > 0 || read.marks.length > 5 || doc.startsWith('---')) continue;
        // The writer keeps a highlight in the old text whoever's it is; the oracle rejects your own.
        if (read.marks.some((m) => m.kind === 'hl' && read.ledger.marks[m.id]?.by === 'ada')) {
          continue;
        }
        const view = newestView(doc);
        const below = (n: number) => Math.floor(random() * n);
        const places = starts(view.text);
        if (places.length === 0) continue;
        for (let step = 0; step < 6; step++) {
          const a = places[below(places.length)] ?? 0;
          const b = below(3) === 0 ? (places[below(places.length)] ?? a) : a;
          const seen = { from: Math.min(a, b), to: Math.max(a, b) };
          const range = {
            from: view.map.toSource(seen.from, 1),
            to: view.map.toSource(seen.to, seen.from === seen.to ? 1 : -1),
          };
          if (range.to < range.from) continue;
          // Off where a quote holds the place, as the command asks it; else on.
          const lifts =
            quoteLevelEdits(view.text, parse(view.text), seen, false).length > 0 && below(4) > 0;
          const op: FormatOp = lifts ? OFF : ON;
          const label = `seed ${seed} step ${step} ${JSON.stringify(range)} ${op === ON ? 'on' : 'off'}`;
          const edits = quoteLevelEdits(view.text, parse(view.text), seen, op === ON);
          const wanted = applyChanges(view.text, edits);
          let changes;
          try {
            changes = trackedFormat(doc, range, op, context(ada, IDS)).changes;
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            // Your own and another person's changes in the unit, which its replacement would take
            // in, and nothing written without tracking either: refused in words that say what to
            // do (#2186). At the Epic this wrote the unit's replacement with your own replacement
            // folded into its old text, and another person's deletion escaped there (seed 160 step
            // 1 at 300 draws: a quote put in a callout that holds both); Track Changes off is
            // refused there ("Text can't be typed here with Track Changes off: it would split your
            // replacement…"), so no ask can be answered.
            if (error.message === QUOTE_PENDING) continue;
            expect(untrackedWhat(error.message), `${label}: ${error.message}`).toBeDefined();
            // Your own pending change in the list, which the replacement would take in (#2186), is
            // asked about by design: not counted against the replacements written.
            if (error.message !== TAKES_IN) asked++;
            // Asked, it is made without tracking, or refused in words (their change at an edge).
            let off;
            try {
              off = untrackedFormat(doc, range, op, { author: ada });
            } catch (again) {
              if (!(again instanceof EditError)) throw again;
              continue;
            }
            const after = applyChanges(doc, off);
            expect(parse(after).warnings, label).toEqual([]);
            expectEveryOrderRead(label, after);
            continue;
          }
          if (changes.length === 0) {
            expect(wanted, label).toBe(view.text);
            continue;
          }
          written++;
          const after = applyChanges(doc, changes);
          const apart = op === ON ? quotesApart(doc, view.text, edits, after) : undefined;
          // A line's prefix substituted alone (§3.3) leaves the block's later lines lazy: the same
          // quote, read alike, with fewer `>`s.
          if (op === ON && quotePrefixed(doc, after)) {
            expectPrefixReadsAlike(label, doc, after, wanted);
          } else {
            expect(shown(newestView(after).text), label).toBe(shown(apart ?? wanted));
          }
          expectHolds(label, doc, changes);
        }
      }
      // Another person's mark in the old text of a quote's replacement is asked about where no
      // narrower write holds (#2289). Of the rows written at the Epic, two families are asked at
      // 300 draws: a paragraph with six marks near it, past `ordersReadNear`'s bound
      // (`MOST_NEAR_MARKS`; the line prefix is sound there, #2194), and a list whose second item
      // has no blank line before it, where no opener can stand alone. The rest are written apart.
      expect(written, 'tracked changes written').toBeGreaterThan(runs / 2);
      expect(asked, 'asked instead').toBeLessThan(written / 2 + 1);
    },
    fuzzTimeout(600_000, 60),
  );
});

// A quote one level deeper (#2388, Tab in a quote): the blocks of the innermost quote that the range
// touches get one more `>` there, and the quote is parted around them.
const DEEPER: FormatOp = { kind: 'quote', on: true, deeper: true };

const DEEPENED: Shape[] = [
  [
    'a paragraph after a blank line of the quote',
    '> The keeper wrote:\n>\n> Cotton wicks.\n',
    'Cotton',
    undefined,
    '> The keeper wrote:\n>\n> > Cotton wicks.\n',
  ],
  [
    'a paragraph between two others',
    '> One.\n>\n> Two.\n>\n> Three.\n',
    'Two',
    undefined,
    '> One.\n>\n> > Two.\n>\n> Three.\n',
  ],
  [
    'a paragraph right before a list of the quote',
    '> Needs:\n> - wicks\n> - oil\n',
    'Needs',
    undefined,
    '> > Needs:\n>\n> - wicks\n> - oil\n',
  ],
  [
    'a paragraph and a list, selected',
    '> Needs:\n>\n> - wicks\n> - oil\n',
    'Needs',
    'oil',
    '> > Needs:\n> >\n> > - wicks\n> > - oil\n',
  ],
  [
    'a quote in a list item: the quote, never the item',
    '- > Cotton wicks.\n- oil\n',
    'Cotton',
    undefined,
    '- > > Cotton wicks.\n- oil\n',
  ],
  [
    'a quote under an item, in a quote',
    '> x\n>\n> - item\n>   > inner\n',
    'inner',
    undefined,
    '> x\n>\n> - item\n>   > > inner\n',
  ],
  [
    'a second level to a third',
    '> One.\n>\n> > Two.\n',
    'Two',
    undefined,
    '> One.\n>\n> > > Two.\n',
  ],
  [
    'fenced code, its tabs kept',
    '> a\n>\n> ```\n> \tcode\n> ```\n',
    'code',
    undefined,
    '> a\n>\n> > ```\n> > \tcode\n> > ```\n',
  ],
  [
    'an alert: its text deeper under its type line, which stays (#2423)',
    '> [!NOTE]\n> Cotton wicks\n',
    'Cotton',
    undefined,
    '> [!NOTE]\n>\n> > Cotton wicks\n',
  ],
  [
    // The tab's first column is the quote's optional space (#2423's review, C1): two spaces of code.
    'indented code after `>` and two tabs',
    '>\t\tcode wicks\n',
    'code',
    undefined,
    '> >       code wicks\n',
  ],
  [
    'a paragraph after `>` and a tab',
    '>\tCotton wicks\n',
    'Cotton',
    undefined,
    '> >   Cotton wicks\n',
  ],
  [
    'a paragraph with a line under it of the quote',
    '> One.\n> > Two.\n>\n> Three.\n',
    'Three',
    undefined,
    '> One.\n> > Two.\n>\n> > Three.\n',
  ],
];

describe('a quote one level deeper (#2388)', () => {
  it.each(DEEPENED)('Track Changes off: %s', (_name, doc, from, to, wanted) => {
    expect(
      applyChanges(doc, untrackedFormat(doc, at(doc, from, to), DEEPER, { author: ada })),
    ).toBe(wanted);
  });

  it('reads a tab after `>` as it did, one level deeper', () => {
    for (const doc of ['>\t\tcode wicks\n', '>\tCotton wicks\n', '> \t\tcode\n', '>\t- item\n']) {
      const i = doc.search(/[a-z]/);
      const after = applyChanges(
        doc,
        untrackedFormat(doc, at(doc, doc.slice(i, i + 3), undefined), DEEPER, { author: ada }),
      );
      expect(readHtml(after), doc).toBe(`<blockquote>${readHtml(doc)}</blockquote>`);
    }
  });

  it('does nothing where no quote holds the range, or six quotes hold it', () => {
    for (const doc of ['One.\n', '- a\n- b\n', '> > > > > > six\n']) {
      const range = { from: doc.length - 3, to: doc.length - 3 };
      expect(untrackedFormat(doc, range, DEEPER, { author: ada }), doc).toEqual([]);
    }
    // Five quotes take a sixth.
    const five = '> > > > > five\n';
    expect(
      applyChanges(five, untrackedFormat(five, { from: 11, to: 11 }, DEEPER, { author: ada })),
    ).toBe('> > > > > > five\n');
  });

  it.each(DEEPENED)(
    'Track Changes on: %s, shown as a quote level, every order alike',
    (name, doc, from, to, wanted) => {
      const changes = trackedFormat(doc, at(doc, from, to), DEEPER, context(ada, IDS)).changes;
      const written = applyChanges(doc, changes);
      expect(shown(newestView(written).text), name).toBe(shown(wanted));
      expectWidened(name, doc, changes, 'ada');
      expectSound(name, written);
      const read = parse(written);
      const [mark] = read.marks;
      // (Where a tab after `>` is written as spaces, the change is more than a level: its card
      // shows the replacement.)
      if (!/>\t/.test(doc)) expect(mark && quoteLevelChange(read, mark), name).toBe('on');
    },
    60_000,
  );

  describe('never folds a pending mark into its replacement (#2423)', () => {
    const SHALLOWER: FormatOp = { kind: 'quote', on: false };
    /** The ids of `doc`'s marks that are in a payload of `after`. */
    const folded = (doc: string, after: string) => {
      const ids = new Set(parse(doc).marks.map((mark) => mark.id));
      return payloadMarksOf(parse(after))
        .map((found) => found.mark.id)
        .filter((id) => ids.has(id));
    };
    it.each([
      [
        "Bo's insertion in the block",
        file(
          '> Cotton wicks\n> burn <!--ins m2bd-->slow<!--/m2bd--> today.\n>\n> Oil lamps glow.\n',
          {
            m2bd: 'bo',
          },
        ),
        '> > Cotton wicks\n> > burn slow today.\n>\n> Oil lamps glow.',
      ],
      [
        "the person's own insertion in the block",
        file('> Cotton wicks\n> burn <!--ins n5pd-->slow<!--/n5pd--> today.\n', { n5pd: 'ada' }),
        '> > Cotton wicks\n> > burn slow today.',
      ],
    ])(
      'Tab, %s: written apart from it, which stays live and its author’s',
      (_name, doc, wanted) => {
        const changes = trackedFormat(doc, at(doc, 'today'), DEEPER, context(ada, IDS)).changes;
        const written = applyChanges(doc, changes);
        expect(newestView(written).text.trimEnd()).toBe(wanted);
        expect(folded(doc, written)).toEqual([]);
        expect(parse(written).marks.map((mark) => mark.id)).toEqual(
          expect.arrayContaining(parse(doc).marks.map((mark) => mark.id)),
        );
        expectSound('apart', written);
        // Rejecting the new marks gives the file back.
        const known = new Set(parse(doc).marks.map((mark) => mark.id));
        let back = written;
        for (const mark of parse(written).marks) {
          if (known.has(mark.id) || !parse(back).marks.some((m) => m.id === mark.id)) continue;
          back = applyChanges(back, reject(back, mark.id));
        }
        expect(bodyOf(back).trimEnd()).toBe(bodyOf(doc).trimEnd());
      },
    );

    it.each([
      [
        "Tab, Bo's change in a list above the block",
        file('> - a <!--ins m2bd-->b<!--/m2bd-->\n>\n> Closing words.\n', { m2bd: 'bo' }),
        'Closing',
        DEEPER,
      ],
      [
        "Shift-Tab, Bo's change in another paragraph of the quote",
        file(
          '> Cotton wicks\n> burn slow today.\n>\n> Oil <!--ins m2bd-->lamps<!--/m2bd--> glow.\n',
          {
            m2bd: 'bo',
          },
        ),
        'today',
        SHALLOWER,
      ],
      [
        "Tab, Bo's insertion across two lines of the block",
        file('> Cotton <!--ins m2bd-->wicks\n> burn<!--/m2bd--> slow today.\n', { m2bd: 'bo' }),
        'today',
        DEEPER,
      ],
    ])('%s: no write keeps it apart, and it is asked about', (_name, doc, word, op) => {
      let error: unknown;
      try {
        trackedFormat(doc, at(doc, word), op, context(ada, IDS));
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(EditError);
      expect(untrackedWhat((error as EditError).message)).toBeDefined();
    });
  });

  it("another person's change outside the quote stays outside, and theirs", () => {
    const doc = file('Intro <!--ins m2bd-->new <!--/m2bd-->word.\n\n> One.\n>\n> Two.\n', {
      m2bd: 'bo',
    });
    const changes = trackedFormat(doc, at(doc, 'Two'), DEEPER, context(ada, IDS)).changes;
    const written = applyChanges(doc, changes);
    expect(newestView(written).text.trimEnd()).toBe('Intro new word.\n\n> One.\n>\n> > Two.');
    expect(bodyOf(written)).toContain('Intro <!--ins m2bd-->new <!--/m2bd-->word.');
    expectWidened('their change beside', doc, changes, 'ada');
  });

  it("another person's change in another block of the quote: left out, the block's own write", () => {
    // Only the block's lines are replaced, the opener on a line of the quote of its own above it
    // (format §3.3): Bo's paragraph is no part of the change, and his insertion stays his alone.
    const doc = file('> One <!--ins m2bd-->new <!--/m2bd-->word.\n>\n> Two.\n', { m2bd: 'bo' });
    const changes = trackedFormat(doc, at(doc, 'Two'), DEEPER, context(ada, IDS)).changes;
    const written = applyChanges(doc, changes);
    expect(bodyOf(written).trimEnd()).toBe(
      '> One <!--ins m2bd-->new <!--/m2bd-->word.\n>\n> <!--sub k3x9 Two.-->\n>\n> > Two.<!--/k3x9-->',
    );
    expect(newestView(written).text.trimEnd()).toBe('> One new word.\n>\n> > Two.');
    const read = parse(written);
    expect(
      quoteLevelChange(
        read,
        read.marks.find((m) => m.id === 'k3x9')!,
      ),
    ).toBe('on');
    expectWidened('their change in the quote', doc, changes, 'ada');
    expectHolds('their change in the quote', doc, changes);
    expectSound('their change in the quote', written);
    // Each of the four outcomes with Bo's change, in either order, is the text it says.
    const decide = (text: string, id: string, take: boolean) =>
      applyChanges(text, (take ? accept : reject)(text, id));
    for (const ada of [true, false]) {
      for (const bo of [true, false]) {
        const one = decide(decide(written, 'k3x9', ada), 'm2bd', bo);
        const two = decide(decide(written, 'm2bd', bo), 'k3x9', ada);
        expect(bodyOf(one), `ada ${ada} bo ${bo}`).toBe(bodyOf(two));
        expect(bodyOf(one).trimEnd()).toBe(
          `> One ${bo ? 'new ' : ''}word.\n>\n> ${ada ? '> ' : ''}Two.`,
        );
      }
    }
  });

  it("another person's change in the block: in the old text, theirs again on reject", () => {
    const doc = file('> One.\n>\n> Two <!--ins m2bd-->new <!--/m2bd-->word.\n', { m2bd: 'bo' });
    const changes = trackedFormat(doc, at(doc, 'Two'), DEEPER, context(ada, IDS)).changes;
    const written = applyChanges(doc, changes);
    expect(newestView(written).text.trimEnd()).toBe('> One.\n>\n> > Two new word.');
    expectWidened('their change inside', doc, changes, 'ada');
    expectHolds('their change inside', doc, changes);
  });

  it(
    'random documents, plain and with other people’s changes: written both ways, and they agree',
    () => {
      let written = 0;
      for (let seed = 1; seed <= fuzzCount(60); seed++) {
        for (const draw of quoteDraws(seed)) {
          const done = quoteDraw({ ...draw, op: DEEPER, label: `${draw.label} deeper` });
          if (done === 'written') written++;
        }
        const random = seeded(seed * 23 + 11);
        const doc = randomDocument(random);
        const read = parse(doc);
        if (read.warnings.length > 0 || read.marks.length > 5 || doc.startsWith('---')) continue;
        if (read.marks.some((m) => m.kind === 'hl' && read.ledger.marks[m.id]?.by === 'ada')) {
          continue;
        }
        const view = newestView(doc);
        const places = starts(view.text);
        for (let step = 0; step < 6 && places.length > 0; step++) {
          const seen = places[Math.floor(random() * places.length)] ?? 0;
          const range = { from: view.map.toSource(seen, 1), to: view.map.toSource(seen, 1) };
          const edits = quoteLevelEdits(
            view.text,
            parse(view.text),
            { from: seen, to: seen },
            true,
            true,
          );
          if (edits.length === 0) continue;
          const label = `seed ${seed} step ${step} ${seen} deeper, with marks`;
          let changes;
          try {
            changes = trackedFormat(doc, range, DEEPER, context(ada, IDS)).changes;
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            if (error.message === QUOTE_PENDING) continue;
            expect(untrackedWhat(error.message), `${label}: ${error.message}`).toBeDefined();
            continue;
          }
          written++;
          expect(shown(newestView(applyChanges(doc, changes)).text), label).toBe(
            shown(applyChanges(view.text, edits)),
          );
          expectHolds(label, doc, changes);
        }
      }
      expect(written, 'tracked changes written').toBeGreaterThan(0);
    },
    fuzzTimeout(600_000, 60),
  );
});

describe("#2423's round 3: no split in a paragraph, a `>` with no space, CRLF", () => {
  /** The body, LF, the id of the new replacement read as `k3x9` (the writer draws ids for the
   * forms it tries first). */
  const named = (after: string) => {
    const body = bodyOf(after).replaceAll('\r\n', '\n');
    const id = /<!--sub ([a-z0-9]{4}) (?:Cotton|>)/.exec(body)?.[1];
    return id ? body.replaceAll(id, 'k3x9') : body;
  };
  const cotton = (bo: boolean) =>
    `> Cotton wicks\n> burn ${bo ? '<!--ins m2bd-->slow<!--/m2bd-->' : 'slow'} today.\n>\n> Oil lamps glow.\n`;
  it("the check of each mark decided alone finds round 2's split, and passes the one replacement", () => {
    const before = file(cotton(true), { m2bd: 'bo' });
    const split = file(
      '> <!--sub wf2t Cotton wicks\\n> burn -->\n>\n> > Cotton wicks<!--split wg2t-->\n> > burn <!--/wf2t--><!--ins m2bd-->slow<!--/m2bd--> today.\n>\n> Oil lamps glow.\n',
      { m2bd: 'bo', wf2t: 'ada', wg2t: 'ada' },
    );
    // Rejected alone, the split joins `Cotton wicksburn`, which neither version has.
    expect(() => expectEachLineOldOrNew('the split', before, split)).toThrow(/neither old nor new/);
    const one = file(
      '> <!--sub wf2t Cotton wicks\\n> burn -->\n>\n> > Cotton wicks\n> > burn <!--/wf2t--><!--ins m2bd-->slow<!--/m2bd--> today.\n>\n> Oil lamps glow.\n',
      { m2bd: 'bo', wf2t: 'ada' },
    );
    expectEachLineOldOrNew('one replacement', before, one);
  });
  for (const eol of ['\n', '\r\n']) {
    const crlf = eol === '\n' ? '' : ', CRLF';
    const of = (body: string, marks: Record<string, string> = { m2bd: 'bo' }) =>
      file(body, marks).replaceAll('\n', eol);
    it(`a level deeper beside another person's insertion: one replacement, no split${crlf}`, () => {
      const doc = of(cotton(true));
      const changes = trackedFormat(doc, at(doc, 'today'), DEEPER, context(ada, IDS)).changes;
      const after = applyChanges(doc, changes);
      expect(named(after).trimEnd()).toBe(
        '> <!--sub k3x9 Cotton wicks\\n> burn -->\n>\n> > Cotton wicks\n> > burn <!--/k3x9--><!--ins m2bd-->slow<!--/m2bd--> today.\n>\n> Oil lamps glow.',
      );
      expect(after).not.toMatch(/<!--split /);
      expectHolds(`deeper${crlf}`, doc, changes);
    });
    it(`a level deeper with another person's marks elsewhere in the file${crlf}`, () => {
      const lead = Array.from(
        { length: 2 },
        (_, k) => `Para ${k} has <!--ins m${'bcdf'[k]}3d-->new<!--/m${'bcdf'[k]}3d--> words.\n\n`,
      ).join('');
      const marks = { m2bd: 'bo', mb3d: 'bo', mc3d: 'bo' };
      const doc = of(lead + cotton(true), marks);
      const changes = trackedFormat(doc, at(doc, 'today'), DEEPER, context(ada, IDS)).changes;
      const after = applyChanges(doc, changes);
      expect(named(after)).toContain(
        '> <!--sub k3x9 Cotton wicks\\n> burn -->\n>\n> > Cotton wicks\n> > burn <!--/k3x9--><!--ins m2bd-->',
      );
      expectHolds(`marks elsewhere${crlf}`, doc, changes);
      // (Every order of three marks: room for a busy machine.)
    }, 120_000);
    for (const space of [' ', '']) {
      const quote = (bo: boolean) =>
        `Intro text here.\n\n>${space}Cotton wicks\n>${space}burn ${bo ? '<!--ins m2bd-->slow<!--/m2bd-->' : 'slow'} today.\n\nAfter text here.\n`;
      const name = space ? '`> `' : '`>` with no space';
      it(`Quote off (Shift-Tab, Outdent), ${name}, another person's insertion: asked, nothing folded${crlf}`, () => {
        const doc = of(quote(true));
        expect(refusal(() => trackedFormat(doc, at(doc, 'today'), OFF, context(ada, IDS)))).toMatch(
          /can't be taken out of their quote as a tracked change/,
        );
      });
      it(`Quote off, ${name}, no mark: the quote's own lines, never the paragraph before${crlf}`, () => {
        const doc = of(quote(false), {});
        const changes = trackedFormat(doc, at(doc, 'today'), OFF, context(ada, IDS)).changes;
        const after = applyChanges(doc, changes);
        const body = named(after);
        expect(body.startsWith('Intro text here.\n\n')).toBe(true);
        expect(newestView(after).text.replaceAll('\r\n', '\n').trimEnd()).toBe(
          'Intro text here.\n\nCotton wicks\nburn slow today.\n\nAfter text here.',
        );
        expect(body).toBe(
          space
            ? 'Intro text here.\n\n<!--fmt k3x9 was=quote-->\n\nCotton wicks\nburn slow today.<!--/k3x9-->\n\nAfter text here.\n'
            : 'Intro text here.\n\n<!--sub k3x9 >Cotton wicks\\n>burn slow today.-->\n\nCotton wicks\nburn slow today.<!--/k3x9-->\n\nAfter text here.\n',
        );
        expectHolds(`off ${name}${crlf}`, doc, changes);
      });
    }
  }
});

describe("a quote level beside another person's insertion and grid tables (#2423, #2289's rows)", () => {
  // The shapes where the parted write, for Quote on, left a mark of theirs that couldn't be
  // decided, or a split at the end of a table's line: Tab deeper and Shift-Tab on a quoted
  // paragraph inside Bo's insertion, and on a quote that holds a grid table or stands beside one.
  // Written or asked, never a mark of theirs stuck, never a split, never a table's line changed.
  const shapes: [string, string][] = [
    [
      'a quote inside their insertion',
      'Intro.\n\n<!--ins b8wz-->New words.\n\n> Cotton wicks\n> burn slow today.\n\nMore new.<!--/b8wz-->\n\nEnd.\n',
    ],
    [
      'their insertion is the quote',
      '<!--ins b8wz-->> Cotton wicks\n> burn slow today.\n>\n> Oil lamps glow.<!--/b8wz-->\n\nEnd.\n',
    ],
    [
      'their insertion across the quote’s paragraphs',
      '> Cotton <!--ins b8wz-->wicks\n> burn\n>\n> Oil<!--/b8wz--> lamps glow.\n\nEnd.\n',
    ],
    [
      'a quote that holds a grid table',
      '> Cotton wicks burn <!--ins b8wz-->slow<!--/b8wz--> today.\n>\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n\nEnd.\n',
    ],
    [
      'a quote whose grid table holds their insertion',
      '> Cotton wicks burn today.\n>\n> | a | b |\n> | - | - |\n> | 1 | <!--ins b8wz-->2<!--/b8wz--> |\n\nEnd.\n',
    ],
    [
      'a quote between grid tables',
      '| a | b |\n| - | - |\n| 1 | <!--ins b8wz-->2<!--/b8wz--> |\n\n> Cotton wicks\n> burn <!--ins b9wz-->slow<!--/b9wz--> today.\n\n| c | d |\n| - | - |\n| 3 | 4 |\n',
    ],
    [
      'two tables in the quote',
      '> | a | b |\n> | - | - |\n> | 1 | <!--ins b8wz-->2<!--/b8wz--> |\n>\n> Mid <!--ins b9wz-->text<!--/b9wz--> here.\n>\n> | c | d |\n> | - | - |\n> | 3 | 4 |\n',
    ],
  ];
  for (const [name, body] of shapes) {
    for (const eol of ['\n', '\r\n']) {
      for (const [key, op] of [
        ['Tab (deeper)', DEEPER],
        ['Shift-Tab (off)', OFF],
      ] as const) {
        const label = `${name}, ${key}${eol === '\n' ? '' : ', CRLF'}`;
        it(label, () => {
          const doc = file(body, { b8wz: 'bo', b9wz: 'bo' }).replaceAll('\n', eol);
          const tableLines = (text: string) =>
            newestView(text)
              .text.split(/\r?\n/)
              .filter((line) => line.includes('|'))
              .map((line) => line.replace(/^[> ]*/, ''));
          for (const word of ['wicks', 'today', 'Mid', '1 |']) {
            const at = doc.indexOf(word);
            if (at < 0) continue;
            let changes;
            try {
              changes = trackedFormat(doc, { from: at, to: at }, op, context(ada, IDS)).changes;
            } catch (error) {
              if (!(error instanceof EditError)) throw error;
              expect(untrackedWhat(error.message), `${label} @${word}`).toBeDefined();
              continue;
            }
            const after = applyChanges(doc, changes);
            expect(bodyOf(after), `${label} @${word}`).not.toMatch(/<!--split /);
            expect(tableLines(after), `${label} @${word}`).toEqual(tableLines(doc));
            for (const mark of parse(after).marks) {
              if (parse(after).ledger.marks[mark.id]?.by !== 'bo') continue;
              applyChanges(after, accept(after, mark.id));
              applyChanges(after, reject(after, mark.id));
            }
            expectHolds(`${label} @${word}`, doc, changes);
          }
        });
      }
    }
  }
});

describe("Quote put on beside another person's marks, theirs far from it too (#2289, #2598)", () => {
  it('writes the line up to his mark, and every mark of his keeps its entry', () => {
    const doc = file(
      'Far <!--ins f4rb-->Bo<!--/f4rb-->.\n\n1. beta <!--hl qnxz-->café<!--/qnxz-->\n\nTail<!--del t4kb gone-->.',
      { f4rb: 'bo', qnxz: 'bo', t4kb: 'bo' },
    );
    const at = doc.indexOf('beta');
    const written = applyChanges(
      doc,
      trackedFormat(doc, { from: at, to: at }, ON, context(ada, ['k3x9', 'm2b4'])).changes,
    );
    expect(bodyOf(written)).toBe(
      'Far <!--ins f4rb-->Bo<!--/f4rb-->.\n\n<!--sub k3x9 1. beta -->\n\n> 1. beta <!--/k3x9--><!--hl qnxz-->café<!--/qnxz-->\n\nTail<!--del t4kb gone-->.',
    );
    for (const id of ['f4rb', 'qnxz', 't4kb']) {
      expect(parse(written).marks.find((mark) => mark.id === id)?.entry.by, id).toBe('bo');
    }
    expectSound('far', written);
  });
});
