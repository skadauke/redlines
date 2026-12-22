// ↑ after Return at the start of a paragraph in a quote (#2309): ↑ should go to the open line, after
// its quote syntax, and a letter typed there should stay in the quote, leaving another person's
// pending insertion above as it was. On the Epic at 2058099c4 all three rows fail in WebKit: ↑ lands
// at column 0, in front of `>`, and x is written as `x> ` outside the quote; in a list in a quote ↑
// lands before `- ` on the first line, and x takes Bo's insertion into a replacement's old text.

import { expect, test } from '../src/journey.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  kbbm: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';

const SHAPES = [
  { name: 'a quote', doc: '> Intro.\n>\n> apples pears\n', syntax: '> ' },
  {
    name: 'a list in a quote',
    doc: '> - Int<!--ins kbbm-->ro<!--/kbbm-->.\n>\n>   apples pears' + LEDGER,
    syntax: '>   ',
  },
  {
    name: "a quote, Bo's insertion above",
    doc: '> Int<!--ins kbbm-->ro<!--/kbbm-->.\n>\n> apples pears' + LEDGER,
    syntax: '> ',
  },
];

test.describe('↑ after Return at a quote paragraph’s start @blocks', () => {
  for (const shape of SHAPES) {
    test(`lands after the quote's syntax, and x stays in the quote: ${shape.name}`, async ({
      start,
    }) => {
      const j = await start({ doc: shape.doc, tracking: true, view: 'redlines' });
      await j.caretBefore('apples');
      await j.press('Enter');
      await j.press('ArrowUp');
      const up = await j.caret();
      // Not at column 0, in front of `>`: after the open line's syntax, or further on the line.
      expect
        .soft(up.column, `the caret after ↑ (line "${up.lineText}")`)
        .toBeGreaterThanOrEqual(shape.syntax.trimEnd().length);
      await j.type('x', 'burst');
      await j.shotWithCaret(`quote-return-up-${shape.name.replaceAll(/\W+/g, '-')}`);
      const file = await j.text();
      // Bo's insertion is still his, in place, never taken into a replacement's old text.
      if (shape.doc.includes('kbbm')) {
        expect.soft(file, "Bo's insertion as it was").toContain('<!--ins kbbm-->ro<!--/kbbm-->');
        expect(file, 'no marker escaped in a payload').not.toContain('<!-\\-');
      }
      // The letter is in the quote: no line of the body starts with it outside the syntax.
      const body = file.split('\n\n<!-- redlines')[0]!;
      expect(
        body.split('\n').some((line) => /^x/.test(line)),
        `the file: ${JSON.stringify(body)}`,
      ).toBe(false);
    });
  }
});
