// @vitest-environment happy-dom
// Return at the end of a quote's line whose next line is lazy, without the quote's `>` (#2092): the
// text after the Return stays in the quote, Track Changes on and off giving the same file.
import { newestView, parse, reject, applyChanges } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const X: Step = { type: 'x' };

/** The file with every mark rejected. */
function rejected(text: string): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt');
    if (!mark) break;
    now = applyChanges(now, reject(now, mark.id));
  }
  return now;
}

function both(doc: string, keys: Step[], others?: string) {
  const off = runScript({ name: doc, doc, keys, tc: false, others, expect: {} });
  const on = runScript({ name: doc, doc, keys, tc: true, others, expect: {} });
  return { off, on };
}

/** The ids of the marks of a file, comments left out. */
const ids = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.kind !== 'cmt')
    .map((mark) => mark.id);

/** The file with every mark rejected that wasn't in the file it started from. */
function rejectedOwn(text: string, keep: readonly string[]): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt' && !keep.includes(found.id));
    if (!mark) break;
    now = applyChanges(now, reject(now, mark.id));
  }
  return now;
}

/** A file's text before its ledger. */
const body = (text: string) => text.split('\n\n<!-- redlines')[0];

/** The name of a row: its keys, the typed letter as `x`. */
const named = (doc: string, keys: Step[]) =>
  `${doc}, ${keys.map((key) => (typeof key === 'string' ? key : 'x')).join(' ')}`;

function expectAlike(doc: string, keys: Step[]): string {
  const { off, on } = both(doc, keys);
  expect(off.refusals).toEqual([]);
  expect(on.refusals).toEqual([]);
  expect(newestView(on.file).text, 'newest view, Track Changes on').toBe(off.file);
  expect(rejected(on.file), 'every change rejected').toBe(on.start);
  const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length > 0);
  expect(problems, 'every invariant').toEqual([]);
  return off.file;
}

describe("Return in a quote's line above a lazy line keeps the lazy text in the quote (#2092)", () => {
  for (const doc of ['> two‸⏎after', '> two‸⏎after⏎⏎End.', '> one⏎> two‸⏎after']) {
    it(named(doc, ['Enter', X]), () => {
      const file = expectAlike(doc, ['Enter', X]);
      const html = micromark(file);
      // One quote, which holds the text after the Return, the letter with it.
      expect(html.match(/<blockquote>/g)).toHaveLength(1);
      const quote = /<blockquote>([\s\S]*)<\/blockquote>/.exec(html)?.[1] ?? '';
      expect(quote).toContain('two');
      expect(quote).toContain('after');
      expect(quote).toMatch(/<p>x/);
    });
  }
});

// Another person's pending deletion hidden at the end of the line (#2220's review): Return writes
// the new paragraph's start in front of the lazy line, and never across the hidden text. With Track
// Changes off as with it on, Bo's mark, its entry and its bytes stay as they were, and with it on,
// Bo's mark is never inside Ada's.
describe("Return before a lazy line leaves another person's hidden deletion as it was", () => {
  for (const doc of [
    '> two‸<del y>⏎after',
    '> one⏎> two‸<del y>⏎after⏎⏎End.',
    '- > a‸<del y>⏎  b',
    '- > a<del y>‸⏎  b',
  ])
    for (const keys of [['Enter'], ['Enter', X]] as Step[][])
      it(named(doc, keys), () => {
        const { off, on } = both(doc, keys, 'bo');
        for (const run of [off, on]) {
          const kept = ids(run.start);
          expect(kept.length, 'Bo has a mark').toBe(1);
          for (const id of kept) expect(ids(run.file), "Bo's mark").toContain(id);
          expect(run.file, "Bo's deleted text").toContain('y');
          // Bo's mark stands on its own: rejecting it alone takes only the "y" back.
          // Ada's marks rejected: the body Bo's mark was in, and Bo's mark alone (the ledger keeps
          // Ada's name, as any reject does).
          if (run === on) {
            const back = rejectedOwn(run.file, kept);
            expect(body(back), 'only what Ada did, rejected').toBe(body(run.start));
            expect(ids(back)).toEqual(kept);
          }
          // A quote in a list item keeps the earlier write, with its stray blank line: only Bo's
          // mark is held there.
          if (doc.startsWith('- ')) continue;
          const problems = Object.entries(invariantProblems(run)).filter(([, f]) => f.length > 0);
          expect(problems, 'every invariant').toEqual([]);
        }
        if (!doc.startsWith('- '))
          expect(newestView(on.file).text, 'newest view, Track Changes on').toBe(
            newestView(off.file).text,
          );
      });
});

// A lazy line that would read as a block of its own in the quote (a rule, a setext underline, a
// table row, a list item, a heading): Return keeps the write it had before; the lazy text is not
// turned into a list in the quote (#2220's review).
describe('Return before a lazy line that would read as a block keeps the earlier write', () => {
  for (const doc of [
    '> a‸⏎===',
    '> a⏎b‸⏎===',
    '> a‸⏎| x | y |',
    '> a‸⏎2. x',
    '> a‸⏎- x',
    '> a‸⏎# x',
  ])
    it(named(doc, ['Enter', X]), () => {
      const { off, on } = both(doc, ['Enter', X]);
      // No new list in the quote.
      for (const run of [off, on])
        expect(micromark(newestView(run.file).text)).not.toMatch(
          /<blockquote>(?:(?!<\/blockquote>)[\s\S])*<(ol|ul)[ >]/,
        );
    });
});

// A lazy line that starts with Bo's insertion (#2416, decided: "track it, their insertion
// separate"): Return at the quote's end, and a letter after it, are tracked; Bo's insertion stays
// his, in the quote, in no old text of Ada's. In a quote of two lines and more the format can't write
// the Return on its own, and the key asks, as before.
describe('Return at a quote’s end above a lazy line that starts with Bo’s insertion (#2416)', () => {
  const idsAsOrder = (text: string) => {
    const seen = new Map<string, string>();
    return text.replace(/<!--(\/|(?:ins|sub|split|del) )([a-z0-9]{4})/g, (_all, kind, id) => {
      if (id === 'zbb9') return `<!--${kind}bo`;
      if (!seen.has(id)) seen.set(id, `a${seen.size + 1}`);
      return `<!--${kind}${seen.get(id)}`;
    });
  };
  const body = (text: string) => idsAsOrder(text.split(/\r?\n\r?\n<!-- redlines/)[0]!);
  const ROWS: [string, Step[], string][] = [
    [
      'Return',
      ['Enter'],
      '> two<!--sub a1 \\n-->\n><!--/a1--><!--split a2-->\n> <!--ins bo-->after<!--/bo-->',
    ],
    [
      'Return, x',
      ['Enter', X],
      '> two<!--sub a1 \\n-->\n><!--/a1--><!--ins a2--><!--split a3-->\n> x<!--/a2--><!--ins bo-->after<!--/bo-->',
    ],
    [
      'Return, x, y',
      ['Enter', X, { type: 'y' }],
      '> two<!--sub a1 \\n-->\n><!--/a1--><!--ins a2--><!--split a3-->\n> xy<!--/a2--><!--ins bo-->after<!--/bo-->',
    ],
  ];
  for (const [name, keys, want] of ROWS)
    for (const nl of ['\n', '\r\n'])
      it(`${name}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
        const doc = '> two‸⏎<ins>after</ins>'.replaceAll('⏎', nl);
        const { off, on } = both(doc, keys, 'bo');
        expect(body(on.file), on.file).toBe(want.replaceAll('\n', nl));
        expect(on.refusals).toEqual([]);
        // Bo's insertion is his, and in no old text of Ada's.
        const marks = parse(on.file).marks;
        expect(marks.find((mark) => mark.id === 'zbb9')?.entry.by).toBe('bo');
        for (const mark of marks.filter((m) => m.entry.by === 'ada'))
          expect(mark.payload ?? '', on.file).not.toContain('zbb9');
        // Rejecting what Ada did gives the file back, Bo's marker at its line's start again
        // (format §3.12: a reject may give back a marker that began a line).
        expect(body(rejectedOwn(on.file, ['zbb9']))).toBe(body(on.start));
        // Every order of decisions reads alike. The file started with Bo's opener at a line's
        // start, which micromark reads as HTML, and so it reads after the Return.
        const problems = Object.entries(invariantProblems(on)).filter(
          ([what, found]) => found.length > 0 && what !== 'render',
        );
        expect(problems, 'every invariant').toEqual([]);
        expect(newestView(on.file).text).toBe(newestView(off.file).text);
      });
  for (const nl of ['\n', '\r\n'])
    it(`a quote of two lines: Return asks, as before${nl === '\r\n' ? ', CRLF' : ''}`, () => {
      const doc = '> one⏎> two‸⏎<ins>after</ins>⏎⏎End.'.replaceAll('⏎', nl);
      const on = runScript({ name: doc, doc, keys: ['Enter'], tc: true, others: 'bo', expect: {} });
      expect(on.refusals).toEqual([
        "This edit would leave your line break right next to bo's insertion, so it can't be tracked.",
      ]);
      expect(on.file).toBe(on.start);
    });
});
