// @vitest-environment happy-dom
// Delete at the end of a paragraph right above a quote (#2056): the quote's text joins the
// paragraph, and its lazy `--` or `=` lines, or dashes right under it, would underline the joined
// text as a heading. They are kept as they read, by the rule Backspace at a quote's start keeps
// them by (#1979): with Track Changes on and off, with and without another person's split or
// insertion in the quote's text, at the top level and in a quote. Each row either keeps the file as
// it was or makes the join so that every invariant holds and micromark reads the same text, lists,
// rules and headings as before, out of the quote.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { newestView, originalView, parse } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import {
  createEditor,
  type UntrackedAnswer,
  type UntrackedReason,
  type UntrackedWords,
} from '../index.ts';
import { headingsMadeByDecisions } from './decision-headings.ts';
import { invariantProblems, runScript } from './script.ts';

const BELOW = ['--', '---', '----', '  ---', '===', '=', '-', '***', 'more⏎--', '> more⏎--', ''];
const PLACES: {
  name: string;
  above: string;
  first: string;
  rest: string;
  out: RegExp;
  /** The text joins into another block (a heading, an item): compared by `shape`. */
  into?: boolean;
}[] = [
  { name: 'at the top level', above: 'Above.‸⏎⏎', first: '> ', rest: '', out: /^Above\.two/m },
  {
    name: 'in a quote',
    above: '> Above.‸⏎>⏎',
    first: '> > ',
    rest: '> ',
    out: /^> Above\.two/m,
  },
  { name: 'in an item', above: '- Above.‸⏎', first: '  > ', rest: '  ', out: /^- Above\.two/m },
  // Every other block that can be above (the review of #2085): a heading, an item, and a table and
  // a code block, which have no text to join (Delete at their end keeps the file, or is right).
  {
    name: 'under a heading',
    above: '# Above.‸⏎⏎',
    first: '> ',
    rest: '',
    out: /^# Above\.two/m,
    into: true,
  },
  // A setext heading keeps its underline under its own text, the quote's first line joined into it
  // (#2127): the lines after it read as they do under an ATX heading.
  {
    name: 'under a setext heading',
    above: 'Above.‸⏎===⏎⏎',
    first: '> ',
    rest: '',
    out: /^Above\.two(?: x)?\n===$/m,
    into: true,
  },
  {
    name: 'under a setext heading of dashes',
    above: 'Above.‸⏎---⏎⏎',
    first: '> ',
    rest: '',
    out: /^Above\.two(?: x)?\n---$/m,
    into: true,
  },
  {
    name: 'under an item',
    above: '- Above.‸⏎⏎',
    first: '> ',
    rest: '',
    out: /^- Above\.two/m,
    into: true,
  },
  { name: 'under a table', above: '| a |⏎| - |⏎| Above.‸ |⏎⏎', first: '> ', rest: '', out: /two/ },
  { name: 'under a code block', above: '```⏎Above.‸⏎```⏎⏎', first: '> ', rest: '', out: /two/ },
];
// What follows: nothing, a final newline, a paragraph after a blank line, a line of the place's own.
const ENDS = ['', '⏎', '⏎⏎End.', '⏎{rest}after'];
const MARKS: { name: string; mark: string; others?: string }[] = [
  { name: 'no mark', mark: 'two' },
  { name: 'Bo’s insertion in its text', mark: 'two<ins> x</ins>', others: 'bo' },
  { name: 'Bo’s split on its line', mark: 'two<split>', others: 'bo' },
];

/** What micromark reads, without the quotes and the paragraphs' tags: the text, the headings, the
 * rules and the lists. */
const reading = (markdown: string) =>
  micromark(markdown)
    .replace(/<\/?(?:blockquote|p)>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .replace(/Above\. ?two/, 'Above.two')
    .trim();

/** The headings, rules and items micromark reads, in order, and the text without white space: what
 * a join into a heading or an item keeps, where the text moves into that block. */
const shape = (markdown: string) => {
  const html = micromark(markdown);
  return `${(html.match(/<(?:h[1-6]|hr|li)\b/g) ?? []).join('')} ${html.replace(/<[^>]*>|\s+/g, '')}`;
};

describe('Delete at the end of a paragraph above a quote with dashes: kept, or right (#2056)', () => {
  for (const { name: where, above, first, rest, out, into } of PLACES) {
    for (const below of BELOW) {
      const under = below
        ? `⏎${below
            .split('⏎')
            .map((line) => rest + line)
            .join('⏎')}`
        : '';
      for (const { name, mark, others } of MARKS) {
        // (Bo's split on the joined line under a setext heading: the underline is written after the
        // split's marker, where a reader reads it as text, as at the base: left, #2127.)
        if (/setext/.test(where) && mark.includes('<split>')) continue;
        for (const end of ENDS) {
          const doc = `${above}${first}${mark}${under}${end.replace('{rest}', rest || '> ')}`;
          for (const tc of [true, false]) {
            it(`${doc}, ${where}, ${name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
              const result = runScript({
                name: doc,
                doc,
                keys: ['Delete'],
                tc,
                expect: {},
                ...(others ? { others } : {}),
              });
              if (result.file === result.start) return;
              expect(result.refusals, 'a refusal changes nothing').toEqual([]);
              const problems = Object.entries(invariantProblems(result)).filter(
                ([, found]) => found.length > 0,
              );
              expect(problems, 'every invariant').toEqual([]);
              const before = newestView(result.start).text;
              const after = newestView(result.file).text;
              expect(after, 'the text is joined').toMatch(out);
              if (into) expect(shape(after), 'the same blocks and text').toBe(shape(before));
              else expect(reading(after), 'reads as it did, joined').toBe(reading(before));
              // Under a setext heading, no order of decisions makes a heading that neither the file
              // before the key nor Track Changes off has (#2127, the second look at #2146).
              if (tc && /setext/.test(where)) {
                const off = runScript({
                  name: doc,
                  doc,
                  keys: ['Delete'],
                  tc: false,
                  expect: {},
                  ...(others ? { others } : {}),
                });
                expect(
                  headingsMadeByDecisions(result.start, newestView(off.file).text, result.file),
                ).toEqual([]);
              }
            });
          }
        }
      }
    }
  }
});

describe('Delete at the end of a paragraph above a quote with dashes: the file (#2056)', () => {
  it.each([
    ['Above.‸⏎⏎> two⏎--', 'Above.two⏎\\--'],
    ['Above.‸⏎⏎> two⏎---', 'Above.two⏎⏎---'],
    ['Above.‸⏎⏎> two⏎-', 'Above.two⏎⏎-'],
    ['Above.‸⏎⏎> two⏎===', 'Above.two⏎\\==='],
    ['Above.‸⏎⏎> two⏎more⏎--', 'Above.two⏎more⏎\\--'],
    // Under a heading, whose lines after it are a paragraph of their own (the review of #2085).
    ['# Above.‸⏎⏎> two⏎more⏎--', '# Above.two⏎more⏎\\--'],
    ['# Above.‸⏎⏎> two⏎more⏎---', '# Above.two⏎more⏎⏎---'],
    ['> a⏎>⏎> Above.‸⏎>⏎> > two⏎> ---', '> a⏎>⏎> Above.two⏎>⏎> ---'],
    // Under a setext heading, its underline stays right under the joined line (#2127).
    ['Above.‸⏎===⏎⏎> two⏎more⏎--', 'Above.two⏎===⏎more⏎\\--'],
    ['Above.‸⏎===⏎⏎> two⏎---', 'Above.two⏎===⏎---'],
    ['Above.‸⏎===⏎⏎> two⏎> more', 'Above.two⏎===⏎> more'],
    ['Above.‸⏎---⏎⏎> two⏎more⏎---', 'Above.two⏎---⏎more⏎⏎---'],
  ])('%s', (doc, wanted) => {
    const result = runScript({ name: doc, doc, keys: ['Delete'], tc: false, expect: {} });
    expect(result.refusals).toEqual([]);
    expect(result.file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
    // (Joined into a heading, the text is in it: the same blocks and text.)
    const read = /^#|^Above\.‸⏎[-=]/.test(doc) ? shape : reading;
    expect(read(newestView(result.file).text)).toBe(read(newestView(result.start).text));
  });
});

describe('Delete above a quote whose rule ends the file in a quote or an item, tracked (#2056)', () => {
  // The format would write the replacement's closer on the rule, which would make it text: the key
  // asks whether to make the edit without tracking, and makes nothing until it is answered.
  it.each(['> Above.‸⏎>⏎> > two⏎> ---', '- Above.‸⏎  > two⏎  ---'])('%s', (doc) => {
    const result = runScript({ name: doc, doc, keys: ['Delete'], tc: true, expect: {} });
    expect(result.file).toBe(result.start);
    expect(result.refusals).toEqual([
      "This edit can't be tracked: the line of dashes or equals signs under the text would read differently.",
    ]);
  });
});

describe('Delete at the end of a heading above a quote whose dashes stay as they are (#2056)', () => {
  // A heading is one line: dashes right under the joined text underline nothing, so the plain join
  // is made, Track Changes on and off, never a question (the second look at #2085).
  it.each([
    ['> # Above.‸⏎>⏎> > two⏎> ---', '> # Above.two⏎> ---'],
    ['> # Above.‸⏎>⏎> > two⏎>   ---', '> # Above.two⏎>   ---'],
    ['- # Above.‸⏎  > two⏎  ---', '- # Above.two⏎  ---'],
    ['- # Above.‸⏎  > two⏎  -', '- # Above.two⏎  -'],
  ])('%s', (doc, wanted) => {
    for (const tc of [false, true]) {
      const result = runScript({ name: doc, doc, keys: ['Delete'], tc, expect: {} });
      expect(result.refusals, `Track Changes ${tc ? 'on' : 'off'}`).toEqual([]);
      const problems = Object.entries(invariantProblems(result)).filter(
        ([, found]) => found.length > 0,
      );
      expect(problems).toEqual([]);
      expect(newestView(result.file).text.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
      if (!tc) expect(result.file).toBe(wanted.replaceAll('⏎', '\n'));
    }
  });
});

describe('Delete at the end of a setext heading above a quote, CRLF (#2127)', () => {
  it.each([
    ['Above.‸⏎===⏎⏎> two⏎more⏎--', 'Above.two⏎===⏎more⏎\\--'],
    ['Above.‸⏎===⏎⏎> two⏎---', 'Above.two⏎===⏎---'],
    ['Above.‸⏎---⏎⏎> two⏎more⏎===', 'Above.two⏎---⏎more⏎\\==='],
  ])('%s', (lf, wanted) => {
    const doc = lf.replaceAll('⏎', '\r⏎');
    for (const tc of [false, true]) {
      const result = runScript({ name: doc, doc, keys: ['Delete'], tc, expect: {} });
      expect(result.refusals, `Track Changes ${tc ? 'on' : 'off'}`).toEqual([]);
      const problems = Object.entries(invariantProblems(result)).filter(
        ([, found]) => found.length > 0,
      );
      expect(problems).toEqual([]);
      expect(newestView(result.file).text.replace(/(?:\r\n)+$/, '')).toBe(
        wanted.replaceAll('⏎', '\r\n'),
      );
    }
  });
});

// Another person's mark (an insertion, a deletion, a substitution) in the lines a join under a
// setext heading writes (the review of #2156): the author's replacement would take it in as text,
// decided with the author's change. With Track Changes on the key asks to make the edit without
// tracking and changes nothing; where it writes, Bo's marks are still his.
describe('Delete at the end of a setext heading above a quote, beside Bo’s mark (#2127)', () => {
  const SETEXT_JOIN =
    "This edit can't be tracked: the line of dashes or equals signs under the text would read differently.";
  const rows: string[] = [];
  for (const under of ['===', '---']) {
    for (const below of ['> two⏎more⏎--', '> two⏎more⏎===', '> two⏎---', '> two']) {
      for (const [mark, at] of [
        ['t<ins>x</ins>wo', 'two'],
        ['t<del x>wo', 'two'],
        ['t<sub w>W</sub>o', 'two'],
        ['mo<ins>x</ins>re', 'more'],
        ['mo<del x>re', 'more'],
        ['Ab<ins>x</ins>ove.', 'Above.'],
      ] as const) {
        const doc = `Above.‸⏎${under}⏎⏎${below}`;
        if (!doc.includes(at)) continue;
        rows.push(at === 'Above.' ? doc.replace('Above.‸', `${mark}‸`) : doc.replace(at, mark));
      }
    }
  }
  for (const lf of rows) {
    for (const eol of ['⏎', '\r⏎']) {
      const doc = lf.replaceAll('⏎', eol);
      it(`${JSON.stringify(doc)}: refused, or Bo's marks are his`, () => {
        const on = runScript({
          name: doc,
          doc,
          keys: ['Delete'],
          tc: true,
          expect: {},
          others: 'bo',
        });
        if (on.file === on.start) {
          expect(on.refusals).toEqual([SETEXT_JOIN]);
          return;
        }
        const bo = (file: string) =>
          parse(file)
            .marks.filter((m) => m.entry.by === 'bo')
            .map((m) => m.id)
            .sort();
        expect(bo(on.file)).toEqual(bo(on.start));
        const problems = Object.entries(invariantProblems(on)).filter(([, f]) => f.length > 0);
        expect(problems).toEqual([]);
        const off = runScript({
          name: doc,
          doc,
          keys: ['Delete'],
          tc: false,
          expect: {},
          others: 'bo',
        });
        expect(headingsMadeByDecisions(on.start, newestView(off.file).text, on.file)).toEqual([]);
      });
    }
  }
});

// Pressing the answer (the second look at #2156). Beside Bo's pending change the key is refused
// with Track Changes on, and the question it asks is whether to accept Bo's change (design §3.4,
// #1601), which comes before the question of making the edit untracked: Make Edit accepts Bo's
// change, as the question says, and makes the join tracked on the text it leaves, so that every
// order of deciding the join reads right with no new heading; Cancel leaves the bytes as they were.
describe('Delete at the end of a setext heading above a quote, beside Bo’s mark: the answer (#2127)', () => {
  const ledger = (by: string) =>
    `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  zbb9: {by: ${by}, at: 2026-11-01T10:00Z}\n-->\n`;
  const rows: string[] = [];
  for (const under of ['===', '---']) {
    for (const below of ['> two⏎more⏎--', '> two⏎more⏎===', '> two⏎---']) {
      for (const [mark, at] of [
        ['t<!--ins zbb9-->x<!--/zbb9-->wo', 'two'],
        ['mo<!--ins zbb9-->x<!--/zbb9-->re', 'more'],
        ['Ab<!--ins zbb9-->x<!--/zbb9-->ove.', 'Above.'],
      ] as const) {
        const doc = `Above.⏎${under}⏎⏎${below}⏎`;
        if (!doc.includes(at)) continue;
        rows.push(doc.replace(at, mark));
      }
    }
  }
  const press = async (text: string, answer: UntrackedAnswer) => {
    const asked: { reason: UntrackedReason; title: string }[] = [];
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: text,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking: true,
      askUntracked: {
        ask: (reason: UntrackedReason, words: UntrackedWords) => {
          asked.push({ reason, title: words.title });
          return Promise.resolve(answer);
        },
        skip: () => false,
      },
    });
    const first = editor.view.state.doc.line(1);
    editor.view.dispatch({ selection: { anchor: first.to - (first.text.endsWith('\r') ? 1 : 0) } });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    runScopeHandlers(
      editor.view,
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }),
      'editor',
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const file = editor.getDoc();
    editor.destroy();
    parent.remove();
    return { asked, file };
  };
  for (const lf of rows) {
    for (const eol of ['⏎', '␍⏎']) {
      const text =
        lf.replaceAll('⏎', eol).replaceAll('␍', '\r').replaceAll('⏎', '\n') + ledger('bo');
      it(`${JSON.stringify(lf.replaceAll('⏎', eol))}: Cancel leaves the bytes`, async () => {
        const { asked, file } = await press(text, 'cancel');
        expect(asked).toEqual([
          {
            reason: 'accept-pending',
            title: expect.stringMatching(/^Making this edit accepts Bo Chen's 1 pending change/),
          },
        ]);
        expect(file).toBe(text);
      });
      it(`${JSON.stringify(lf.replaceAll('⏎', eol))}: Make Edit accepts Bo's change, as asked, and tracks the join`, async () => {
        const { asked, file } = await press(text, 'make');
        expect(asked.map((a) => a.reason)).toEqual(['accept-pending']);
        const marks = parse(file).marks;
        // Bo's change is accepted (his text stays, as text), and the join is one change of Ada's.
        expect(marks.map((m) => m.entry.by)).toEqual(['ada']);
        const accepted = text.replace('<!--ins zbb9-->x<!--/zbb9-->', 'x');
        expect(originalView(file).text).toBe(originalView(accepted).text);
        // What Track Changes off writes, from the text with Bo's change accepted.
        const off = runScript({
          name: lf,
          doc: lf
            .replace('<!--ins zbb9-->x<!--/zbb9-->', 'x')
            .replace(/(Above\.|Abxove\.)/, '$1‸')
            .replaceAll('⏎', eol === '⏎' ? '⏎' : '\r⏎'),
          keys: ['Delete'],
          tc: false,
          expect: {},
        });
        // (The replacement's closer may stand on a line of its own after a rule: a blank line more at
        // the end, which reads the same.)
        const trimmed = (view: string) => view.replace(/(?:\r?\n)+$/, '');
        expect(trimmed(newestView(file).text)).toBe(trimmed(newestView(off.file).text));
        expect(micromark(newestView(file).text)).toBe(micromark(newestView(off.file).text));
        expect(headingsMadeByDecisions(accepted, newestView(off.file).text, file)).toEqual([]);
      });
    }
  }
});
