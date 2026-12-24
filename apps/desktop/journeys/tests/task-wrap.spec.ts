// #1963: Return at the end of the first line of a task whose text goes on a second line. The task's
// text is all its lines, as a bullet item's is: Return parts it at the caret, and the new task takes
// what follows. Before, the new item went between the two lines and took the second.

import { expect, test, type Journey } from '../src/journey.ts';

/**
 * The caret's height, as the browser draws it at the DOM selection and as the editor places it, and the height of a line of text where it stands (#2343: after Return
 * in a wrapped task the caret was drawn two lines tall, from the line above through the new one).
 */
const caretAndLine = (j: Journey) =>
  j.page.evaluate(() => {
    const { view } = window.__redlines!.editor;
    // The page's caret is the browser's own, drawn at the DOM selection: a collapsed range's box is
    // the caret's.
    const range = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0) : null;
    const caret = range?.getBoundingClientRect();
    const at = view.coordsAtPos(view.state.selection.main.head);
    const dom = view.domAtPos(view.state.selection.main.head).node;
    const line = (dom instanceof Element ? dom : dom.parentElement)?.closest('.cm-line');
    const lineHeight = line ? parseFloat(getComputedStyle(line).lineHeight) : NaN;
    // In an empty line a collapsed range has no box: the browser draws the caret the height of the
    // line's box, so that is read in its place.
    const box = line?.getBoundingClientRect();
    return {
      caret: caret?.height ? caret.height : (box?.height ?? NaN),
      empty: !caret?.height,
      coords: at ? at.bottom - at.top : NaN,
      line: lineHeight,
    };
  });

/** The caret is one line tall: no taller than its line's height, with a little room. */
const expectOneLine = async (j: Journey, label: string) => {
  // The cursor layer draws on the next frame.
  await j.settle();
  const measured = await caretAndLine(j);
  // The numbers, for a note on the issue: JOURNEY_MEASURE=1.
  if (process.env['JOURNEY_MEASURE']) console.log(`caret ${label}: ${JSON.stringify(measured)}`);
  expect(measured.caret, `${label}: a caret is drawn`).toBeGreaterThan(0);
  expect(measured.caret, `${label}: ${JSON.stringify(measured)}`).toBeLessThanOrEqual(
    measured.line * 1.25,
  );
  expect(measured.coords, `${label}: ${JSON.stringify(measured)}`).toBeLessThanOrEqual(
    measured.line * 1.25,
  );
};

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
        await expectOneLine(j, `${name}, ${kind}`);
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

  // #2343: a task whose one line of text runs on past the column's edge, soft-wrapped. Return at
  // its end starts a new task; the caret at its start is one line tall.
  for (const tracking of [true, false]) {
    test(`a soft-wrapped task: Return at its end draws a caret one line tall, Track Changes ${tracking ? 'on' : 'off'} (#2343)`, async ({
      start,
    }) => {
      const long =
        'Check the lamp wicks and the oil in every room of the harbor office before dark falls, and write down in the log which rooms still need new wicks';
      // It wraps: the task is drawn on more than one line.
      const j = await start({ tracking: false, view: 'redlines' });
      await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), `- [ ] ${long}\n`);
      if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
      const tall = await j.page.evaluate(() => {
        const line = document.querySelector('.cm-line');
        return line
          ? line.getBoundingClientRect().height / parseFloat(getComputedStyle(line).lineHeight)
          : 0;
      });
      expect(tall, 'the task wraps').toBeGreaterThanOrEqual(1.9);
      await j.caretAfter('new wicks');
      await j.press('Enter');
      await expectOneLine(j, `soft wrap, ${tracking ? 'tracked' : 'plain'}`);
      await j.shotWithCaret(`task-soft-wrap-${tracking ? 'tracked' : 'plain'}`);
      await j.type('Next');
      await expectOneLine(j, `soft wrap, typed, ${tracking ? 'tracked' : 'plain'}`);
    });
  }
});
