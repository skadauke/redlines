// The caret never rests in front of a quote's marks or a list item's marker that the view hides
// (#2309). After Return at the start of a paragraph in a quote, ↑ went to column 0 of the open line,
// in front of `>`, and x was written as `x> ` outside the quote; in a list in a quote ↑ landed before
// `- ` on the item's line, and x took Bo's insertion into a replacement's old text. Each key that
// puts the caret on such a line is checked here in WebKit, whose layout decides where ↑, ↓, Home and
// a click land: the caret rests past the syntax, x stays in the quote, and Bo's insertion is his.
// A line with no such syntax is left as it was.

import { expect, type Journey, test } from '../src/journey.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  kbbm: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';

const SHAPES = [
  { name: 'a quote', doc: '> Intro.\n>\n> apples pears\n' },
  {
    name: 'a list in a quote',
    doc: '> - Int<!--ins kbbm-->ro<!--/kbbm-->.\n>\n>   apples pears' + LEDGER,
  },
  {
    name: "a quote, Bo's insertion above",
    doc: '> Int<!--ins kbbm-->ro<!--/kbbm-->.\n>\n> apples pears' + LEDGER,
  },
  { name: 'a list', doc: '- Int<!--ins kbbm-->ro<!--/kbbm-->.\n\n  apples pears' + LEDGER },
];

/** How the caret is put somewhere after Return at "apples": each key the issue names. */
const MOVES: { name: string; enter: boolean; go: (j: Journey) => Promise<void> }[] = [
  { name: '↑', enter: true, go: (j) => j.press('ArrowUp') },
  { name: '↑ then Home', enter: true, go: (j) => j.press('ArrowUp', 'Home') },
  { name: '←', enter: true, go: (j) => j.press('ArrowLeft') },
  { name: '↑ ↓ ↑', enter: true, go: (j) => j.press('ArrowUp', 'ArrowDown', 'ArrowUp') },
  { name: 'a click in the gutter of the open line', enter: true, go: clickGutterAbove },
  { name: '↑ with no Return', enter: false, go: (j) => j.press('ArrowUp') },
  {
    name: 'Home on the first line',
    enter: false,
    go: (j) => j.press('ArrowUp', 'ArrowUp', 'Home'),
  },
];

/** A click left of the text, on the line above the caret's. */
async function clickGutterAbove(j: Journey) {
  const { x, y } = await j.page.evaluate(() => {
    const view = window.__redlines!.editor.view;
    const { doc } = view.state;
    const above = doc.lineAt(doc.lineAt(view.state.selection.main.head).from - 1);
    const box = view.coordsAtPos(above.from + above.text.length)!;
    return { x: view.contentDOM.getBoundingClientRect().left + 2, y: (box.top + box.bottom) / 2 };
  });
  await j.page.mouse.click(x, y);
}

/** The body as its newest view reads, roughly: a replacement's old text and every marker taken out. */
const newest = (body: string) =>
  body
    .replaceAll(/<!--sub [a-z0-9]{4} [^]*?-->/g, '')
    .replaceAll(/<!--\/?[a-z]*\s?[a-z0-9]{4}-->/g, '');

/** How many characters of the caret's line in front of it are a quote's or an item's syntax. */
const syntaxBefore = (text: string, column: number) => {
  const syntax = /^(?:[ \t]*>[ \t]?|[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+|[ \t]+)*/.exec(text)![0];
  return Math.min(syntax.length, text.length) - column;
};

test.describe('the caret past a quote’s marks and an item’s marker @blocks', () => {
  for (const shape of SHAPES) {
    for (const move of MOVES) {
      test(`${shape.name}: ${move.name}, then x`, async ({ start }) => {
        const j = await start({ doc: shape.doc, tracking: true, view: 'redlines' });
        await j.caretBefore('apples');
        if (move.enter) await j.press('Enter');
        await move.go(j);
        await j.settle();
        const at = await j.caret();
        expect
          .soft(syntaxBefore(at.lineText, at.column), `in front of the syntax on "${at.lineText}"`)
          .toBeLessThanOrEqual(0);
        await j.type('x', 'burst');
        await j.settle();
        if (move.name === '↑') {
          await j.shotWithCaret(`quote-return-up-${shape.name.replaceAll(/\W+/g, '-')}`);
        }
        const file = await j.text();
        // Bo's insertion is still his, in place, never taken into a replacement's old text.
        if (shape.doc.includes('kbbm')) {
          expect.soft(file, "Bo's insertion as it was").toContain('<!--ins kbbm-->ro<!--/kbbm-->');
          expect(file, 'no marker escaped in a payload').not.toContain('<!-\\-');
        }
        // The letter is in the quote or the item: no line of the body starts with it.
        const body = file.split('\n\n<!-- redlines')[0]!;
        expect(
          body.split('\n').some((line) => /^x/.test(line)),
          `the file: ${JSON.stringify(body)}`,
        ).toBe(false);
        // The paragraphs stay apart: a blank line of the quote or the item above "apples pears",
        // never the letter on a line that joins the two (#2309's review, ← from the open line).
        const lines = newest(body).split('\n');
        const apples = lines.findIndex((line) => line.includes('apples pears'));
        expect(lines[apples - 1], `the newest view: ${JSON.stringify(newest(body))}`).toMatch(
          /^[ \t>]*$/,
        );
      });
    }
  }

  // Nothing changes where a line has no such syntax: ↑ and a click keep their column 0.
  test('a line with no quote or item syntax: ↑ and Home go to its column 0, as before', async ({
    start,
  }) => {
    const j = await start({ doc: 'Intro.\n\napples pears\n', tracking: true, view: 'redlines' });
    await j.caretBefore('apples');
    await j.press('ArrowUp', 'Home');
    const at = await j.caret();
    expect(at).toMatchObject({ line: 1, column: 0 });
  });
});
