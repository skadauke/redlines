// @vitest-environment happy-dom
// Lines pasted with a tab at their start in a list item or a quote (the review of #2444): a tab goes
// on to the next stop of four from the line's start, so after `- `, `1. ` or `> ` it is two columns
// or one, a paragraph's, as the reader reads it; four columns past the item's text start it is code.
// Beside another person's change the paste is an insertion of Ada's that reads as Track Changes
// off, and rejecting it gives the file back; his change is never in hers.
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { acceptAll, applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { checkInvariants, runScript } from './script.ts';

const read = (text: string) => micromark(text.replace(/\r\n/g, '\n'));
const isBo = (mark: { entry: { by?: string } }) => mark.entry.by === 'bo';

describe('a tab pasted at a line start in an item or a quote reads as the reader reads it', () => {
  const docs = [
    // In a loose item, a numbered one, a quote and an item in a quote: two columns or one past
    // where the text starts, a paragraph's.
    { doc: '- pa <ins>bo</ins> ra⏎⏎  ‸⏎⏎- en d⏎' },
    { doc: '1. pa <ins>bo</ins> ra⏎⏎   ‸⏎⏎2. en d⏎' },
    { doc: '> pa <ins>bo</ins> ra⏎>⏎> ‸⏎>⏎> en d⏎' },
    { doc: '> - pa <ins>bo</ins> ra⏎>⏎>   ‸⏎>⏎> - en d⏎' },
    // A quote with no space after `>`: four spaces and a tab there are code (round 2).
    { doc: '>pa <ins>bo</ins> ra⏎>⏎>‸⏎>⏎>en d⏎' },
    { doc: '- pa ra⏎⏎  ‸⏎⏎- en <ins>bo</ins> d⏎' },
    // An item whose text starts at column four: a tab there is four columns past it, code.
    { doc: '-   pa <ins>bo</ins> ra⏎⏎    ‸⏎⏎-   en d⏎' },
    // At the top level: code.
    { doc: 'pa <ins>bo</ins> ra⏎⏎‸⏎⏎en d⏎' },
  ];
  // The same at the Epic, older than #2444, each in #2191 (paste): the rows below fail at the base
  // as here, and none of them folds a mark that the base kept.
  const known = (doc: string, paste: string) =>
    // An item whose text starts at column four: code there, which the writer leaves to the list's
    // replacement (#2191). A tab line or two pasted on the blank line there is written as the blank
    // stretch's replacement since #2435, his insertion as it was; four spaces and a tab are not.
    (doc.startsWith('-   ') && paste.startsWith('    ')) ||
    // A quoted item's tab lines, and a quote's tab lines with a blank line between them: the
    // code written whole reads otherwise there, and the narrower write takes Bo's change in (#2191).
    (doc.startsWith('> -') && !paste.startsWith('    ')) ||
    (/^>(?: |)pa/.test(doc) && paste.includes('\n\n')) ||
    // Two lines of four spaces and a tab in a bullet or a numbered item: the second line is the
    // item's text by its indentation, and the list is replaced, at the base too (#2191).
    (/^(?:- pa|1\.)/.test(doc) && paste === '    \tpqc\n    \tpqd');
  for (const { doc } of docs) {
    for (const paste of [
      '\tpqc\n\tpqd',
      ' \tpqc\n \tpqd',
      '\tpqc\n\n\tpqd',
      // Four spaces and then a tab: the spaces make code by themselves (round 2).
      '    \tpqc',
      '    \tpqc\n    \tpqd',
    ]) {
      (known(doc, paste) ? it.fails : it)(`${doc} ← ${JSON.stringify(paste)}`, () => {
        const run = (tc: boolean) =>
          runScript({ name: doc, doc, keys: [{ paste }], tc, others: 'bo', expect: {} });
        const off = run(false);
        const on = run(true);
        expect(on.refusals).toEqual([]);
        // Bo's change is his as it was, in no change of Ada's.
        const bos = (file: string) => parse(file).marks.filter(isBo);
        expect(bos(on.file).map((mark) => mark.kind)).toEqual(['ins']);
        expect(on.file).not.toMatch(/<!--sub [a-z0-9]+ [^>]*k?ins /);
        expect(read(newestView(on.file).text)).toBe(read(newestView(off.file).text));
        const ada = (id: string) => !bos(on.file).some((mark) => mark.id === id);
        const accepted = applyChanges(
          on.file,
          acceptAll(on.file, (mark) => ada(mark.id)),
        );
        expect(read(newestView(accepted).text)).toBe(read(newestView(off.file).text));
        const rejected = applyChanges(
          on.file,
          rejectAll(on.file, (mark) => ada(mark.id)),
        );
        expect(newestView(rejected).text).toBe(newestView(on.start).text);
        checkInvariants(on);
      });
    }
  }
});

// Round 2 of #2444's review: three lines of four spaces in a quote with no space after its `>`,
// beside Bo's insertion. `>    ` is three columns past the quote's text, a paragraph's; the lines
// go in as an insertion of Ada's, as two lines do, and his insertion stays his.
describe('lines of four spaces pasted in a quote with no space after `>`', () => {
  for (const paste of ['    pqc\n    pqd', '    pqc\n    pqd\n    pqe']) {
    it(JSON.stringify(paste), () => {
      const doc = '>pa <ins>bo</ins> ra⏎>⏎>‸⏎>⏎>en d⏎';
      const run = (tc: boolean) =>
        runScript({ name: doc, doc, keys: [{ paste }], tc, others: 'bo', expect: {} });
      const off = run(false);
      const on = run(true);
      expect(on.refusals).toEqual([]);
      expect(
        parse(on.file)
          .marks.filter(isBo)
          .map((mark) => mark.kind),
      ).toEqual(['ins']);
      expect(on.file).not.toMatch(/<!--sub /);
      expect(read(newestView(on.file).text)).toBe(read(newestView(off.file).text));
      checkInvariants(on);
    });
  }
});

// Round 3 of #2444's review: four and five lines. The pass over each break moves the next line's
// lead into it, so a line after the second starts with no white space of its own: the break before
// it, which took the lead, is read as well. Ada's insertion, Bo's insertion his, no payload.
describe('four and five lines of four spaces pasted in a quote with no space after `>`', () => {
  for (const [paste, body] of [
    [
      '    pqc\n    pqd\n    pqe\n    pqf',
      '>pa <!--ins zbb9-->bo<!--/zbb9--> ra⏎>⏎><!--ins zcb9-->⏎>⏎>    pqc⏎    pqd⏎    pqe⏎    pqf<!--/zcb9-->⏎>⏎>en d',
    ],
    [
      '    pqc\n    pqd\n    pqe\n    pqf\n    pqg',
      '>pa <!--ins zbb9-->bo<!--/zbb9--> ra⏎>⏎><!--ins zcb9-->⏎>⏎>    pqc⏎    pqd⏎    pqe⏎    pqf⏎    pqg<!--/zcb9-->⏎>⏎>en d',
    ],
  ] as const) {
    for (const eol of ['LF', 'CRLF'] as const) {
      it(`${JSON.stringify(paste)}, ${eol}`, () => {
        const nl = eol === 'CRLF' ? '\r\n' : '\n';
        const doc = '>pa <ins>bo</ins> ra⏎>⏎>‸⏎>⏎>en d⏎'.replaceAll(
          '⏎',
          eol === 'CRLF' ? '\r⏎' : '⏎',
        );
        const typed = paste.replaceAll('\n', nl);
        const run = (tc: boolean) =>
          runScript({ name: doc, doc, keys: [{ paste: typed }], tc, others: 'bo', expect: {} });
        const off = run(false);
        const on = run(true);
        expect(on.refusals).toEqual([]);
        // (The script writes its ledger with LF line breaks: the body is read up to it.)
        expect(on.file.slice(0, on.file.indexOf('<!-- redlines')).trimEnd()).toBe(
          body.replaceAll('⏎', nl),
        );
        expect(
          parse(on.file)
            .marks.filter(isBo)
            .map((mark) => mark.kind),
        ).toEqual(['ins']);
        expect(on.file).not.toMatch(/<!--sub /);
        expect(read(newestView(on.file).text)).toBe(read(newestView(off.file).text));
        checkInvariants(on);
      });
    }
  }
});
