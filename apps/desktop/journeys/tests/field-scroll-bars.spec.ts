// No text field shows a scroll bar across (#2337): a comment's Reply field and a new comment's
// field wrap their text (Ask's and the Chat tab's fields: `ask-fields.spec.ts`), at the text
// sizes from 50% to 200% and at zooms from 80% to 200%, where the fields' widths and heights are
// fractions of a pixel. A field of one line shows no bar down either. The window's zoom is the
// page's zoom in the app; here the root's CSS zoom stands for it, which makes the same fractions
// (and, in WebKit, a field's content wider than the field).

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  'The keeper writes <!--cmt c9nx-->in the log<!--/c9nx--> every evening.',
  '',
  'The lamp is lit at dusk, and the wick is trimmed before it.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c9nx:',
  '    by: bo',
  '    at: 2026-11-27T09:41Z',
  '    text: |-',
  '      Which book is this?',
  '-->',
  '',
].join('\n');

/** The fields shown, each with whether it can show a bar across, or down with one line in it. */
async function bars(j: Journey): Promise<string[]> {
  return j.page.evaluate(() =>
    [...document.querySelectorAll('textarea')]
      .filter((field) => field.offsetParent !== null)
      .flatMap((field) => {
        const style = getComputedStyle(field);
        const name = field.getAttribute('aria-label') || field.placeholder || field.className;
        const found: string[] = [];
        if (style.overflowX !== 'hidden' && field.scrollWidth > field.clientWidth) {
          found.push(`${name}: across, ${field.scrollWidth} in ${field.clientWidth}`);
        }
        if (style.overflowY !== 'hidden' && field.scrollHeight > field.clientHeight) {
          found.push(`${name}: down, ${field.scrollHeight} in ${field.clientHeight}`);
        }
        return found;
      }),
  );
}

const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** Writes `text` in the open box's fields, as typing does (an input event sizes them). */
const write = (j: Journey, text: string) =>
  j.page.evaluate((text) => {
    for (const field of document.querySelectorAll<HTMLTextAreaElement>('.rl-note-box textarea')) {
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, text);

/**
 * Checks the open fields at each zoom, empty and with a line written. A zoom at which the rail
 * turns to dots hides the box (it waits for the card), and a hidden field shows no bar.
 */
async function eachZoom(j: Journey, what: string): Promise<void> {
  await expect(
    j.page.locator('.rl-note-box textarea:visible').first(),
    `${what}: its field`,
  ).toBeVisible();
  let seen = 0;
  for (const zoom of ZOOMS) {
    for (const text of ['', 'It is in the tin box now.']) {
      await j.page.evaluate((z) => {
        document.documentElement.style.zoom = String(z);
      }, zoom);
      await write(j, text);
      await j.settle();
      seen += await j.page.locator('.rl-note-box textarea:visible').count();
      expect(await bars(j), `${what} at zoom ${zoom}${text ? ', a line written' : ''}`).toEqual([]);
    }
  }
  expect(seen, `${what}: its field is seen at most zooms`).toBeGreaterThan(ZOOMS.length);
  await write(j, '');
  await j.page.evaluate(() => {
    document.documentElement.style.zoom = '';
  });
}

for (const textSize of [0.5, 1, 1.5, 2]) {
  test(`a comment's Reply field and a new comment's field show no bar, at ${textSize * 100}% text @views`, async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', textSize });
    await j.page.setViewportSize({ width: 2400, height: 1100 });
    await j.settle();
    await j.page.locator('.cm-content').getByText('in the log').click();
    // Under 67% text, or in a narrow window, the rail is dots: the card opens from its dot.
    if (await j.page.locator('.rl-rail-compact').count()) {
      await j.page.locator('.rl-note-dot').first().click();
    }
    const note = j.page.locator('.rl-note').first();
    // The card's buttons show on hover, and at the smallest and largest text sizes the pointer
    // doesn't reach them reliably: the button is pressed from the page, as a click on it does.
    await note.getByRole('button', { name: 'Reply' }).evaluate((button) => {
      (button as HTMLElement).click();
    });
    await eachZoom(j, 'Reply');
    await j.page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await write(j, 'It is in the tin box now.');
    await j.settle();
    await j.shot(`field-reply-125-text-${textSize * 100}`);
    await j.page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
    await write(j, '');
    await j.press('Escape');
    // Selected through the editor: at 50% text the card shown from its dot can stand over it.
    await j.selectText('The lamp is lit at dusk');
    await j.press('Alt+Meta+m');
    await eachZoom(j, 'New comment');
  });
}

const LONG = [
  'It is in the tin box now,',
  'under the stairs,',
  'beside the spare wicks.',
  'x'.repeat(120),
  'The key is on its hook.',
  'Ask the keeper if not.',
].join('\n');

/**
 * What of the open fields can't be read: text cut off down (more than the field shows, and no
 * scroll to it), and a field that doesn't wrap a long word. A field that scrolls down shows a bar,
 * and every line is reached by it.
 */
async function cut(j: Journey): Promise<string[]> {
  return j.page.evaluate(() =>
    [...document.querySelectorAll<HTMLTextAreaElement>('.rl-note-box textarea')]
      .filter((field) => field.offsetParent !== null)
      .flatMap((field) => {
        const style = getComputedStyle(field);
        const found: string[] = [];
        const over = field.scrollHeight - field.clientHeight;
        if (over > 1 && style.overflowY !== 'auto' && style.overflowY !== 'scroll') {
          found.push(`down: ${field.scrollHeight} in ${field.clientHeight}, ${style.overflowY}`);
        }
        if (style.whiteSpace !== 'pre-wrap' || style.overflowWrap === 'normal') {
          found.push(`a long word: ${style.whiteSpace}, ${style.overflowWrap}`);
        }
        return found;
      }),
  );
}

test('a long reply stays readable after a zoom, a text size and a width change, with no typing since @views', async ({
  start,
}) => {
  const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
  await j.page.setViewportSize({ width: 2400, height: 1100 });
  await j.settle();
  await j.page.locator('.cm-content').getByText('in the log').click();
  await j.page
    .locator('.rl-note')
    .first()
    .getByRole('button', { name: 'Reply' })
    .evaluate((button) => {
      (button as HTMLElement).click();
    });
  const field = j.page.locator('.rl-note-box textarea:visible').first();
  await expect(field).toBeVisible();
  // Written once, as typing does; nothing is written after.
  await field.evaluate((box: HTMLTextAreaElement, text) => {
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.blur();
  }, LONG);
  await j.settle();
  expect(await cut(j), 'written').toEqual([]);
  // As high as its text: nothing to scroll.
  const fits = () => field.evaluate((box) => box.scrollHeight <= box.clientHeight + 1);
  expect(await fits(), 'written: as high as its text').toBe(true);
  for (const zoom of ['1.5', '2', '']) {
    await j.page.evaluate((z) => {
      document.documentElement.style.zoom = z;
    }, zoom);
    await j.settle();
    expect(await cut(j), `zoom ${zoom || 1}`).toEqual([]);
  }
  // The text size, which widens the rail: the box is fitted to its new width.
  await j.press('Control+Meta+=');
  await j.press('Control+Meta+=');
  await j.settle();
  await expect(field).toHaveValue(LONG);
  expect(await cut(j), 'a larger text size').toEqual([]);
  expect(await fits(), 'a larger text size: fitted again').toBe(true);
  await j.shot('field-long-reply-text-larger');
  await j.page.setViewportSize({ width: 1500, height: 1100 });
  await j.settle();
  if (await field.isVisible()) {
    expect(await cut(j), 'a narrower window').toEqual([]);
    expect(await fits(), 'a narrower window: fitted again').toBe(true);
  }
});

/** Ada's own comment, long, which Edit puts in its box before the box shows. */
const OWN = [
  'The keeper writes <!--cmt d4kq-->in the log<!--/d4kq--> every evening.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  'comments:',
  '  d4kq:',
  '    by: ada',
  '    at: 2026-11-27T09:41Z',
  '    text: |-',
  ...LONG.split('\n').map((line) => `      ${line}`),
  '-->',
  '',
].join('\n');

test('a draft put in its box before the box shows (Edit) is fitted when it shows @views', async ({
  start,
}) => {
  const j = await start({ doc: OWN, tracking: false, view: 'redlines' });
  await j.page.setViewportSize({ width: 2400, height: 1100 });
  await j.settle();
  await j.page.locator('.cm-content').getByText('in the log').click();
  const entry = j.page.locator('.rl-note-item[data-entry="d4kq"]');
  await entry.locator('.rl-note-more-button').click();
  await entry.getByRole('menuitem', { name: 'Edit' }).click();
  await j.settle();
  const shown = entry.locator('textarea');
  await expect(shown).toHaveValue(LONG);
  expect(await cut(j), 'shown').toEqual([]);
  expect(
    await shown.evaluate((box) => box.scrollHeight <= box.clientHeight + 1),
    'shown: as high as its text',
  ).toBe(true);
  await j.shot('field-edit-long');
});

test('a draft put in while its card is hidden is fitted when the card shows @views', async ({
  start,
}) => {
  const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
  await j.page.setViewportSize({ width: 2400, height: 1100 });
  await j.settle();
  await j.page.locator('.cm-content').getByText('in the log').click();
  const note = j.page.locator('.rl-note').first();
  await note.getByRole('button', { name: 'Reply' }).evaluate((button) => {
    (button as HTMLElement).click();
  });
  await expect(note.locator('textarea')).toBeVisible();
  // As a kept draft comes back (`restoreReply`) into a box that isn't laid out: the card is out of
  // the layout while the draft is put in, and shows after.
  await note.evaluate((card: HTMLElement, text) => {
    card.style.display = 'none';
    const box = card.querySelector('textarea')!;
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }, LONG);
  await j.settle();
  await note.evaluate((card: HTMLElement) => {
    card.style.display = '';
  });
  await j.settle();
  const shown = note.locator('textarea');
  await expect(shown).toHaveValue(LONG);
  expect(await cut(j), 'shown').toEqual([]);
  expect(
    await shown.evaluate((box) => box.scrollHeight <= box.clientHeight + 1),
    'shown: as high as its text',
  ).toBe(true);
  await j.shot('field-hidden-draft');
});
