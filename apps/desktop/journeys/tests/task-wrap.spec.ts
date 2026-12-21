// #1963: Return at the end of the first line of a task whose text goes on a second line. The task's
// text is all its lines, as a bullet item's is: Return parts it at the caret, and the new task takes
// what follows. Before, the new item went between the two lines and took the second.

import { expect, test } from '../src/journey.ts';

test.describe('Return in a task whose text wraps @blocks', () => {
  for (const [name, doc, open] of [
    ['task', '- [ ] one\n  more of one\n', '- [ ] '],
    ['bullet', '- one\n  more of one\n', '- '],
  ] as const) {
    for (const tracking of [true, false]) {
      const kind = tracking ? 'tracked' : 'plain';
      test(`${name}: Return after the first line parts the text, Track Changes ${tracking ? 'on' : 'off'} (#1963)`, async ({
        start,
      }) => {
        const j = await start({ tracking: false, view: 'redlines' });
        await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), doc);
        if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
        const file = () => j.page.evaluate(() => window.__redlines!.editor.getDoc());
        const before = await file();
        await j.caretAfter('one');
        await j.press('Enter');
        await j.settle();
        await j.shotWithCaret(`task-wrap-${name}-${kind}`);
        // The second line is the new item's text, at the caret.
        const lines = (await j.cmText())
          .split('\n\n<!-- redlines')[0]!
          .split('\n')
          .filter((line) => line !== '');
        const caret = await j.page.evaluate(() => {
          const { state } = window.__redlines!.editor.view;
          const line = state.doc.lineAt(state.selection.main.head);
          return line.text.slice(0, state.selection.main.head - line.from);
        });
        expect(caret, 'the caret at the start of the new item').toBe(open);
        expect(lines.at(-1), 'the new item takes the second line').toBe(`${open}more of one`);
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('raw'));
        await j.settle();
        await j.shot(`task-wrap-${name}-${kind}-file`);
        // Backspace takes the Return back: the file as it was, byte for byte.
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('redlines'));
        await j.settle();
        await j.press('Backspace');
        await j.settle();
        expect(await file(), 'Backspace gives the file back').toBe(before);
      });
    }
  }
});
