// #650: ⇟ onto a list item's row, after a row that ends in hidden closers. `settleVertical` takes a
// page move that lands at the start of the next block, with the goal at or right of the end of the
// row above the closers, as aimed at that row, and takes the caret back to it; when the page really
// lands on the item's own row, with the goal in the item's indent, that is a row too far up. The
// same document with no closers (the inserted text plain) gives the rows the page lands on, and
// from every row above, a ⇟ must land on the same row in both. This comparison never showed the
// case (a nested, top-level, numbered and task item, two goal columns inside the indent, ⇟ from each
// of 40 rows above), since a paragraph break is a hidden range too: the plain document is taken
// back as well. The journeys after it show it, against a long row that no move is taken back to.

import { expect, test, type Journey } from '../src/journey.ts';

const FILLER = (n: number) =>
  Array.from({ length: n }, (_, i) => `Filler line ${i + 1} with some words in it.`).join('\n\n');

const SHAPES: Record<string, (tail: string) => string> = {
  'a nested item': (tail) =>
    `${FILLER(40)}\n\n- plan\n\nb${tail}\n\n  - item after the short row\n\nAfter.\n`,
  'a top-level item': (tail) =>
    `${FILLER(40)}\n\nb${tail}\n\n- item after the short row\n\nAfter.\n`,
  'a numbered item': (tail) =>
    `${FILLER(40)}\n\nb${tail}\n\n1. item after the short row\n\nAfter.\n`,
  'a task item': (tail) =>
    `${FILLER(40)}\n\nb${tail}\n\n- [ ] item after the short row\n\nAfter.\n`,
};

/** The line and column each ⇟ from the start of each filler line lands on. */
async function landings(j: Journey, column: number): Promise<string[]> {
  const text = await j.cmText();
  const out: string[] = [];
  for (let i = 1; i <= 40; i++) {
    const at = text.indexOf(`Filler line ${i} `) + column;
    await j.place(at);
    // Scrolled to the caret first: a page is measured from where the view stands, and the place's
    // scroll is drawn a frame later (a ⇟ sent before it landed at column 0, once, under load).
    await j.settle();
    await j.press('PageDown');
    const caret = await j.caret();
    // The short row is the one whose hidden closers the move may be taken back to.
    out.push(
      caret.lineText.startsWith('b')
        ? 'the short row'
        : caret.lineText.startsWith('Filler')
          ? caret.column === column
            ? 'filler'
            : `filler|${caret.column}`
          : `${caret.lineText.slice(0, 24)}|${caret.column}`,
    );
  }
  return out;
}

for (const [name, shape] of Object.entries(SHAPES)) {
  for (const column of [2, 6]) {
    test(`⇟ lands on the same row with and without closers before ${name}, goal column ${column} (#650)`, async ({
      start,
    }) => {
      const plain = await start({ doc: shape('x'), tracking: false, view: 'clean' });
      const reference = await landings(plain, column);
      expect(
        reference.some((row) => row.includes('item after')),
        'some page ends on the item row',
      ).toBe(true);
      // ⇟ lands on lines drawn and measured, never on CodeMirror's estimate of a line it hasn't
      // drawn, which put the caret at the end of a filler line, a row off, as the estimates of the
      // space above blocks (#1502) fell: on a filler line the caret keeps its column.
      expect(
        reference.filter((row) => row.startsWith('filler|')),
        'a filler line landed on away from the column',
      ).toEqual([]);
      const tracked = await start({
        doc: shape('<!--ins k3x9-->x<!--/k3x9-->').replace(/^/, ''),
        tracking: false,
        view: 'clean',
      });
      const rows = await landings(tracked, column);
      expect(rows, 'the rows ⇟ lands on, from each line above').toEqual(reference);
    });
  }
}

// #650, found in WebKit: the band of goal columns where a point in an item's indent resolves to the
// start of the item's line, the far edge of the hidden range before it, lies right of a short row's
// end only for an item whose text starts far enough in: a task item, goal columns 3 to 5 of a filler
// line (40 to 52 px). ⇟ from a row whose page ends on the item's row was taken back to the short row
// above, with closers or with none (a paragraph break is a hidden range too), so the comparison
// above never saw it. The reference here is the same document with a long row in place of the short
// one, which no move is taken back to (every goal is left of its end): the rows CodeMirror's own move
// lands on. With the short row, ⇟ must land on the same rows.
const TASK = (row: string) =>
  `${FILLER(40)}\n\n${row}\n\n- [ ] item after the short row\n\nAfter.\n`;

/** The row each ⇟ from filler lines 15 to 30, at `column`, lands on. */
async function taskLandings(j: Journey, column: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 15; i <= 30; i++) {
    const text = await j.cmText();
    await j.place(text.indexOf(`Filler line ${i} `) + column);
    await j.settle();
    await j.press('PageDown');
    const caret = await j.caret();
    out.push(
      caret.lineText.startsWith('- [ ]')
        ? 'the item'
        : /^(?:b|Long)/.test(caret.lineText)
          ? 'the row above'
          : caret.lineText.slice(0, 16),
    );
  }
  return out;
}

/**
 * Makes the window as tall as puts the end of a page from one of filler lines 15 to 30 in the middle
 * of the item's row of text, and gives that height. A page is the window's height less 5 px, the
 * filler lines are one step apart, and so a page from every one of them ends at the same place in
 * its row: with the space above the item (as a bullet item's, since #2076), that place was the top
 * edge of the item's text, a fraction of a pixel into the space above it, where a move means the
 * row above (#491). Ended in the middle of the row, the page is one that ends on the item's row.
 */
async function pageOntoTheItem(j: Journey, column: number): Promise<number> {
  const size = j.page.viewportSize()!;
  const shift = await j.page.evaluate((column) => {
    // The heights CodeMirror keeps for its lines, which the page's hook doesn't type.
    const view = window.__redlines!.editor.view as unknown as {
      state: { doc: { toString(): string } };
      lineBlockAt(pos: number): { bottom: number };
      defaultLineHeight: number;
    };
    const text = view.state.doc.toString();
    const itemAt = text.indexOf('- [ ] item after the short row');
    // The middle of the item's row of text, in the document's heights: its line's block holds the
    // space above it, and the row is the block's last.
    const middle = view.lineBlockAt(itemAt).bottom - view.defaultLineHeight / 2;
    const page = window.innerHeight - 5;
    let best = Infinity;
    for (let i = 15; i <= 30; i++) {
      const bottom = view.lineBlockAt(text.indexOf(`Filler line ${i} `) + column).bottom;
      const off = middle - (bottom + page);
      if (Math.abs(off) < Math.abs(best)) best = off;
    }
    return best;
  }, column);
  const height = Math.round(size.height + shift);
  await j.page.setViewportSize({ width: size.width, height });
  return height;
}

for (const column of [3, 4, 5]) {
  for (const [name, row] of [
    ['closers', 'b<!--ins k3x9-->x<!--/k3x9-->'],
    ['no closers', 'bx'],
  ] as const) {
    test(`⇟ that ends on a task item's row lands there, after a short row with ${name}, goal column ${column} (#650)`, async ({
      start,
    }) => {
      const long = await start({
        doc: TASK(`Long row ${'wide words '.repeat(5).trim()}`),
        tracking: false,
        view: 'clean',
      });
      const height = await pageOntoTheItem(long, column);
      const reference = await taskLandings(long, column);
      expect(reference, 'some page ends on the item row').toContain('the item');
      const short = await start({ doc: TASK(row), tracking: false, view: 'clean' });
      await short.page.setViewportSize({ width: short.page.viewportSize()!.width, height });
      const rows = await taskLandings(short, column);
      expect(rows, 'the rows ⇟ lands on, from filler lines 15 to 30').toEqual(reference);
      if (column === 4 && name === 'closers') {
        const text = await short.cmText();
        await short.place(
          text.indexOf(`Filler line ${15 + reference.indexOf('the item')} `) + column,
        );
        await short.press('PageDown');
        await short.shotWithCaret('page-down-task-item');
      }
    });
  }
}
