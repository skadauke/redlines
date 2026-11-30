// Where the caret is drawn at a soft wrap (#1555). One offset is the end of a row and the start of
// the next, and the side of it that the caret is drawn at is the browser's (CodeMirror's `assoc`
// asks for one). Backspace over the first character of a wrapped row leaves the caret at the start of
// that row, where the character was, and not at the end of the row above. WebKit draws the caret, and
// `j.caretBox()` finds it in a screenshot, since `coordsAtPos` can't say which side it is on.
import type { Journey } from '../src/journey.ts';
import { expect, test } from '../src/journey.ts';

// A paragraph that wraps at the window's width, twice.
const LONG =
  'The quick brown fox jumps over the lazy dog while the rest of this sentence keeps going so that it wraps onto a second row and then a third row of the paragraph in the editor window, and then some more words to be safe.';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The first offset after `from` where a row wraps, and the boxes of the end of the first row and the start of the second. */
async function wrapAfter(
  j: Journey,
  needle: string,
): Promise<{ wrap: number; first: Box; second: Box }> {
  const from = (await j.cmText()).indexOf(needle);
  expect(from, `"${needle}" is in the document`).toBeGreaterThanOrEqual(0);
  const found = await j.page.evaluate((start) => {
    const { view } = window.__redlines!.editor;
    const box = (pos: number, side: -1 | 1) => {
      const c = view.coordsAtPos(pos, side);
      return c ? { left: c.left, top: c.top, right: c.right, bottom: c.bottom } : null;
    };
    for (let pos = start + 5; pos < start + 250; pos++) {
      const up = box(pos, -1);
      const down = box(pos, 1);
      if (up && down && down.top > up.top + 5) return { wrap: pos, first: up, second: down };
    }
    return null;
  }, from);
  expect(found, 'the paragraph wraps').not.toBeNull();
  return found!;
}

/** Whether the caret box is on the row `row` (its middle is between the row's top and bottom) and at `left`. */
function sits(box: Box | null, row: Box, left: number): boolean {
  if (!box) return false;
  const middle = (box.top + box.bottom) / 2;
  return middle > row.top && middle < row.bottom && Math.abs(box.left - left) <= 3;
}

/** The box of the first character `needle` that is typed text in the page, by the text nodes' own rectangles. */
function drawnBox(j: Journey, needle: string): Promise<Box | null> {
  return j.page.evaluate((char) => {
    const { view } = window.__redlines!.editor;
    const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf(char);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const r = range.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return null;
  }, needle);
}

/** Clicks just after the first character of the second row, so that Backspace takes that character. */
async function clickAfterFirstOfSecondRow(j: Journey, wrap: number): Promise<void> {
  const point = await j.pointAt(wrap + 1);
  await j.page.mouse.click(point.x - 1, point.y);
  expect((await j.caret()).head, 'the click is after the first character of the row').toBe(
    wrap + 1,
  );
}

/** The steps of #1555: Backspace there, the caret at the start of the second row, a typed character there. */
async function backspaceAtTheWrap(
  j: Journey,
  needle: string,
  tracked = false,
  view = 'redlines',
): Promise<void> {
  const { wrap, second } = await wrapAfter(j, needle);
  await clickAfterFirstOfSecondRow(j, wrap);
  await j.press('Backspace');
  expect((await j.caret()).head, 'the caret is where the character was').toBe(wrap);
  // Track Changes on: the struck character (or the text after it) is laid out again, and at some
  // text sizes it fits the first row. The caret belongs in front of whatever is drawn there.
  const target = tracked ? ((await drawnAfterDeletion(j)) ?? second) : second;
  const box = await j.caretBox();
  expect(sits(box, target, target.left), 'the caret is drawn on the second row').toBe(true);
  await j.type('X');
  const typed = await drawnBox(j, 'X');
  expect(typed, 'the typed character is drawn').not.toBeNull();
  // In Simple the hidden character draws nothing, and where the typed character goes depends on
  // where the row has room: a break stands on either side of it. That is the layout's, not the caret's.
  if (tracked && view === 'simple') return;
  expect(sits(typed, target, box!.left), 'the typed character is where the caret was drawn').toBe(
    true,
  );
}

/** Where the deleted character is drawn (Redlines), or else the text that follows it (Simple and Clean). */
function drawnAfterDeletion(j: Journey): Promise<Box | null> {
  return j.page.evaluate(() => {
    const { view } = window.__redlines!.editor;
    const struck = view.contentDOM.querySelector('.rl-del')?.getBoundingClientRect();
    if (struck && struck.width > 0) {
      return { left: struck.left, top: struck.top, right: struck.right, bottom: struck.bottom };
    }
    // The hidden range is an empty widget between two buffers: the text after it is what is drawn.
    for (const span of view.contentDOM.querySelectorAll('span[contenteditable="false"]')) {
      if (span.textContent) continue;
      const text = span.nextSibling?.nextSibling;
      if (text?.nodeType !== Node.TEXT_NODE) continue;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 1);
      const r = range.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return null;
  });
}

test.describe('Backspace at the start of a wrapped row (#1555)', () => {
  test('keeps the caret on the second row, and the next character typed lands there', async ({
    start,
  }) => {
    const j = await start({ doc: `Intro.\n\n${LONG}\n\nOutro.\n`, tracking: false });
    await backspaceAtTheWrap(j, 'The quick');
  });

  test('does the same in a list item', async ({ start }) => {
    const j = await start({ doc: `Intro.\n\n- ${LONG}\n\nOutro.\n`, tracking: false });
    await backspaceAtTheWrap(j, 'The quick');
  });

  // ⌘⌫ takes the row's text before the caret: the caret ends at the row's start, as Backspace's does.
  test('⌘⌫ from inside the second row leaves the caret at its start', async ({ start }) => {
    const j = await start({ doc: `Intro.\n\n${LONG}\n\nOutro.\n`, tracking: false });
    const { wrap, second } = await wrapAfter(j, 'The quick');
    const point = await j.pointAt(wrap + 6);
    await j.page.mouse.click(point.x - 1, point.y);
    expect((await j.caret()).head, 'the click is inside the second row').toBe(wrap + 6);
    await j.press('ControlOrMeta+Backspace');
    expect((await j.caret()).head, 'the row before the caret went').toBe(wrap);
    expect(
      sits(await j.caretBox(), second, second.left),
      'the caret is drawn on the second row',
    ).toBe(true);
  });

  // With Track Changes on the deleted character is a hidden range, drawn as a widget with a
  // zero-width buffer on each side (a struck character in Redlines, nothing in Simple and Clean). The
  // buffer in front stays at the end of the row above, and every place in front of the widget is
  // there for the browser: the editor draws its own caret at the start of the second row (#1703).
  for (const view of ['redlines', 'simple', 'clean'] as const) {
    test(`does the same with Track Changes on, in ${view}`, async ({ start }) => {
      const j = await start({ doc: `Intro.\n\n${LONG}\n\nOutro.\n`, tracking: true, view });
      await backspaceAtTheWrap(j, 'The quick', true, view);
    });
  }

  // The own caret and the clear native one go together when the caret leaves the state.
  test('the own caret goes with a key, and with the focus, and the browser draws its own again', async ({
    start,
  }) => {
    const j = await start({
      doc: `Intro.\n\n${LONG}\n\nOutro.\n`,
      tracking: true,
      view: 'redlines',
    });
    const state = () =>
      j.page.evaluate(() => ({
        own: document.querySelector('.rl-own-caret') !== null,
        clear: window.__redlines!.editor.view.contentDOM.classList.contains('rl-own-caret-on'),
      }));
    const { wrap, second } = await wrapAfter(j, 'The quick');
    await clickAfterFirstOfSecondRow(j, wrap);
    await j.press('Backspace');
    await j.settle();
    // At some text sizes the struck character fits the first row: the browser's caret is right there.
    const drawn = await drawnAfterDeletion(j);
    if (!drawn || drawn.top < second.top - 3) return;
    expect(await state(), 'the own caret stands after Backspace').toEqual({
      own: true,
      clear: true,
    });
    await j.press('ArrowLeft');
    await j.settle();
    expect(await state(), 'an arrow key leaves it').toEqual({ own: false, clear: false });
    await j.press('Backspace');
    await j.settle();
    await j.press('ArrowRight');
    await j.settle();
    expect(await state(), 'and so does the other arrow').toEqual({ own: false, clear: false });
    // Back to the state, then the focus goes.
    await j.place(wrap + 1);
    await j.press('Backspace');
    await j.settle();
    await j.page.evaluate(() => window.__redlines!.editor.view.contentDOM.blur());
    await j.settle();
    expect(await state(), 'the focus leaving takes it').toEqual({ own: false, clear: false });
  });

  // A click on either side of the wrap, with the deletion there, lands where it was clicked.
  for (const view of ['redlines', 'simple'] as const) {
    test(`a click on either side of the tracked deletion lands where it was clicked, in ${view}`, async ({
      start,
    }) => {
      const j = await start({ doc: `Intro.\n\n${LONG}\n\nOutro.\n`, tracking: true, view });
      const { wrap, first, second } = await wrapAfter(j, 'The quick');
      await clickAfterFirstOfSecondRow(j, wrap);
      await j.press('Backspace');
      // At some text sizes the struck character fits the first row and the wrap moves: no wrap to click.
      const drawn = await drawnAfterDeletion(j);
      if (!drawn || drawn.top < second.top - 3) return;
      const right = await j.page.evaluate(
        () => window.__redlines!.editor.view.contentDOM.getBoundingClientRect().right,
      );
      await j.page.mouse.click(
        Math.min(right - 2, first.left + 30),
        (first.top + first.bottom) / 2,
      );
      expect(
        sits(await j.caretBox(), first, first.left),
        'a click at the end of the first row is drawn there',
      ).toBe(true);
      // In Simple the hidden character has no left edge to click on: the click lands after it.
      if (view !== 'redlines') return;
      await j.page.mouse.click(second.left + 1, (second.top + second.bottom) / 2);
      expect(
        sits(await j.caretBox(), second, second.left),
        'a click at the start of the second row is drawn there',
      ).toBe(true);
    });
  }
});

test.describe('A click at a soft wrap (#1555)', () => {
  test('at the right end of the first row, and at the start of the second, lands where it was clicked', async ({
    start,
  }) => {
    const j = await start({ doc: `Intro.\n\n${LONG}\n\nOutro.\n`, tracking: false });
    const { wrap, first, second } = await wrapAfter(j, 'The quick');
    const right = await j.page.evaluate(
      () => window.__redlines!.editor.view.contentDOM.getBoundingClientRect().right,
    );
    // Right of the first row's last character.
    await j.page.mouse.click(Math.min(right - 2, first.left + 30), (first.top + first.bottom) / 2);
    expect((await j.caret()).head, 'a click at the end of the first row is at the wrap').toBe(wrap);
    expect(
      sits(await j.caretBox(), first, first.left),
      'it is drawn at the end of the first row',
    ).toBe(true);
    // Left of the second row's first character.
    await j.page.mouse.click(second.left + 1, (second.top + second.bottom) / 2);
    expect((await j.caret()).head, 'a click at the start of the second row is at the wrap').toBe(
      wrap,
    );
    expect(
      sits(await j.caretBox(), second, second.left),
      'it is drawn at the start of the second row',
    ).toBe(true);
  });
});
