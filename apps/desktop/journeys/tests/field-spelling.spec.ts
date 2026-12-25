// A misspelled word in a comment's box (#1627): WebKit's own right-click menu had its checker's
// guesses for the word, and the app's menu replaced it (#1575). The field's menu has them again,
// from the checker the document uses, at the top, with Ignore Spelling and Learn Spelling, and
// Cut, Copy, Paste and Select All below. The dev page checks with the bundled dictionary, which
// the document's own underline asks first (the journey waits for it).

import type { Locator } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c2dk:',
  '    by: bo',
  '    at: 2026-11-27T09:41Z',
  '    text: |-',
  '      Which importer is this?',
  '-->',
].join('\n');

// "teh" is underlined in the document, which is how the page knows the dictionary is read.
const DOC = `The <!--cmt c2dk-->importer<!--/c2dk--> ships on teh first of April.\n\n${LEDGER}\n`;

const note = (j: Journey) => j.page.locator('.rl-note').first();
const menu = (j: Journey) => j.page.locator('.rl-context-menu');
const rows = (j: Journey) => menu(j).getByRole('menuitem');

/** Opens the reply box of the comment's card and types `text` in it. */
async function replyWith(j: Journey, text: string): Promise<Locator> {
  const { page } = j;
  // The dictionary is read when first asked: the document's own underline is the sign.
  await expect(page.locator('.rl-spelling', { hasText: 'teh' })).toHaveCount(1, {
    timeout: 20_000,
  });
  if (await page.locator('.rl-rail-compact').count())
    await page.locator('.rl-note-dot').first().click();
  await note(j).hover();
  await note(j).getByRole('button', { name: 'Reply' }).click();
  const box = note(j).locator('textarea');
  await expect(box).toBeVisible();
  await box.fill(text);
  return box;
}

/**
 * Where `word` is drawn in `field`, in the window: the text of a field has no elements, so the
 * field's text is laid out again in a copy of it, as the field lays it out, and measured there.
 */
async function pointOfWord(field: Locator, word: string): Promise<{ x: number; y: number }> {
  return field.evaluate((el: HTMLTextAreaElement, wanted: string) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const mirror = document.createElement('div');
    for (const key of [
      'boxSizing',
      'width',
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'borderTopWidth',
      'borderLeftWidth',
      'borderTopStyle',
      'borderLeftStyle',
      'fontFamily',
      'fontSize',
      'fontWeight',
      'fontStyle',
      'letterSpacing',
      'lineHeight',
      'wordSpacing',
      'textIndent',
    ] as const) {
      mirror.style[key] = style[key];
    }
    Object.assign(mirror.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      visibility: 'hidden',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
      height: 'auto',
    });
    const text = document.createTextNode(el.value);
    mirror.append(text);
    document.body.append(mirror);
    const at = el.value.indexOf(wanted);
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + wanted.length);
    const box = range.getBoundingClientRect();
    mirror.remove();
    return {
      x: box.left + box.width / 2 - el.scrollLeft,
      y: box.top + box.height / 2 - el.scrollTop,
    };
  }, word);
}

/** A right-click, with the real mouse, on `word` in `field`. */
async function rightClickWord(j: Journey, field: Locator, word: string) {
  const at = await pointOfWord(field, word);
  await j.page.mouse.click(at.x, at.y, { button: 'right' });
}

/** The window's rectangle around what `locators` show, with room around it, for a screenshot. */
async function around(j: Journey, ...locators: Locator[]) {
  const boxes = (await Promise.all(locators.map((each) => each.boundingBox()))).filter(
    (box): box is NonNullable<typeof box> => box !== null,
  );
  expect(boxes.length, 'what the screenshot is of is drawn').toBe(locators.length);
  const size = j.page.viewportSize() ?? { width: 1280, height: 720 };
  const pad = 24;
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - pad);
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - pad);
  const right = Math.min(size.width, Math.max(...boxes.map((box) => box.x + box.width)) + pad);
  const bottom = Math.min(size.height, Math.max(...boxes.map((box) => box.y + box.height)) + pad);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

test.describe('a misspelled word in a text field @views', () => {
  test('has the checker’s guesses, Ignore Spelling and Learn Spelling above Cut, Copy, Paste and Select All', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', spelling: true });
    const box = await replyWith(j, 'Is the importer redy for teh release?');
    await rightClickWord(j, box, 'teh');
    await expect(menu(j)).toBeVisible();
    const labels = await rows(j).allTextContents();
    // The nearest guess first, then what the document's own menu has, then the field's rows.
    expect(labels[0]).toBe('the');
    expect(labels.slice(-6)).toEqual([
      'Ignore Spelling',
      'Learn Spelling',
      'Cut',
      'Copy',
      'Paste',
      'Select All',
    ]);
    // The guesses are bold, as a spelling menu draws them, and the rest is not.
    expect(
      await rows(j)
        .first()
        .evaluate((el) => getComputedStyle(el).fontWeight),
    ).toBe('700');
    expect(
      await rows(j)
        .filter({ hasText: 'Ignore Spelling' })
        .evaluate((el) => getComputedStyle(el).fontWeight),
    ).not.toBe('700');
    // The word is selected, as the right-click selects it: Cut and Copy work on it.
    await expect(rows(j).filter({ hasText: 'Copy' })).not.toHaveAttribute('aria-disabled', 'true');
    await j.shot('field-spelling-menu', { clip: await around(j, note(j), menu(j)) });
    // A guess takes the place of the word, in the field, which keeps the keyboard.
    await rows(j).first().click();
    await expect(menu(j)).toHaveCount(0);
    await expect(box).toHaveValue('Is the importer redy for the release?');
    await expect(box).toBeFocused();
  });

  // At the window's own width, and narrow, where the card is squeezed or opened from its dot (#2346).
  for (const width of [0, 940, 760]) {
    test(`Edit › Undo after a guess goes to the box, never to the document behind it${width ? `, at ${width} px (#2346)` : ' (#1716)'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', spelling: true });
      if (width) await j.page.setViewportSize({ width, height: 800 });
      // An edit of the document's own, which an Undo that went astray would take back. Pasted: the
      // editor makes the change itself, so that it is in the document's history alone, and not in
      // the page's, which Playwright's WebKit unwinds whole at the page's own Undo.
      await j.caretAfter('ships');
      await j.paste(' out');
      const edited = await j.text();
      expect(edited).toContain('ships out on');
      const box = await replyWith(j, '');
      await box.focus();
      await j.type('Is teh importer ready?');
      await expect(box).toHaveValue('Is teh importer ready?');
      await rightClickWord(j, box, 'teh');
      await expect(rows(j).first()).toHaveText('the');
      await rows(j).first().click();
      await expect(box).toHaveValue('Is the importer ready?');
      await expect(box).toBeFocused();
      // The menu bar's Undo, as ⌘Z reaches it in the app: the box's own history, not the document's.
      // (In the app the field takes back one step, the guess, and `teh` comes back; this WebKit takes
      // back the field's whole history at once, so all the journey can see is whose history it was.)
      expect(await j.menu('Undo')).toBe(true);
      expect(await j.text()).toBe(edited);
      await expect(box).toBeFocused();
      await expect(box).not.toHaveValue('Is the importer ready?');
      // The document's own Undo is still there, for the document.
      await j.caretAfter('out');
      expect(await j.menu('Undo')).toBe(true);
      expect(await j.text()).not.toContain('ships out on');
    });
  }

  test('has Ignore Spelling, which asks no more about that word, and Learn Spelling, which teaches it', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', spelling: true });
    const box = await replyWith(j, 'Teh importer is zorbled, and teh is not.');
    // Ignore Spelling: the next right-click on the word has the field's rows alone.
    await rightClickWord(j, box, 'zorbled');
    await expect(rows(j).filter({ hasText: 'Ignore Spelling' })).toHaveCount(1);
    await rows(j).filter({ hasText: 'Ignore Spelling' }).click();
    await expect(menu(j)).toHaveCount(0);
    await rightClickWord(j, box, 'zorbled');
    await expect(rows(j)).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await j.press('Escape');
    // Learn Spelling: the checker keeps the word, and has no more to say about it.
    await rightClickWord(j, box, 'teh');
    await expect(rows(j).filter({ hasText: 'Learn Spelling' })).toHaveCount(1);
    await rows(j).filter({ hasText: 'Learn Spelling' }).click();
    await expect(menu(j)).toHaveCount(0);
    await rightClickWord(j, box, 'teh');
    await expect(rows(j)).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await j.press('Escape');
    // The words are as they were typed.
    await expect(box).toHaveValue('Teh importer is zorbled, and teh is not.');
  });

  test('has the field’s rows alone on a word spelled right, and on more than a word', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', spelling: true });
    const box = await replyWith(j, 'Is the importer redy for teh release?');
    await rightClickWord(j, box, 'importer');
    await expect(rows(j)).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await j.press('Escape');
    // A selection of two words is a selection of text, not a word to be corrected.
    await box.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(el.value.indexOf('redy'), el.value.indexOf('for') + 3);
    });
    // settle: a word of the reply's own field, which the editor doesn't draw.
    const at = await pointOfWord(box, 'redy');
    await j.page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(rows(j)).toHaveText(['Cut', 'Copy', 'Paste', 'Select All']);
    await j.press('Escape');
  });
});
