// A heading replaced whole draws its old text above the new, and the new starts under the old,
// with the caret in the heading (its marks shown) and away from it: plain, in a quote, in a list
// item and indented (#2153, #2193).
import { expect, type Journey, test } from '../src/journey.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';

/** The left of the first letter of each word, and its top. */
const at = (j: Journey) =>
  j.page.evaluate(() => {
    const out: Record<string, { left: number; top: number }> = {};
    for (const word of ['Old title', 'New title']) {
      const walker = document.createTreeWalker(
        document.querySelector('.cm-content')!,
        NodeFilter.SHOW_TEXT,
      );
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = (n.textContent ?? '').indexOf(word);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const r = range.getClientRects()[0]!;
        out[word] = { left: r.left, top: r.top };
        break;
      }
    }
    return out;
  });

test.describe('a heading replaced whole @views', () => {
  for (const [where, prefix] of [
    ['plain', '## '],
    ['in a quote', '> ## '],
    ['in a list item', '- ## '],
    ['indented', '  ## '],
  ] as const) {
    test(`${where}: the new text starts under the old, with the caret in it and away`, async ({
      start,
    }) => {
      const doc = `Intro.\n\n${prefix}<!--sub k3x9 Old title-->New title<!--/k3x9-->\n\nEnd.${LEDGER}`;
      const j = await start({ doc, tracking: false, view: 'redlines' });
      for (const caret of ['away', 'in'] as const) {
        if (caret === 'in') await j.place(doc.indexOf('New title') + 2);
        else await j.caretAtEnd();
        await j.settle();
        const { 'Old title': old, 'New title': now } = await at(j);
        expect(now!.top, `${caret}: the new text on a row under the old`).toBeGreaterThan(
          old!.top + 5,
        );
        expect(Math.abs(now!.left - old!.left), `${caret}: under the old`).toBeLessThan(1.5);
        await j.shot(`${where.replace(/ /g, '-')}-${caret}`);
      }
    });
  }
});
