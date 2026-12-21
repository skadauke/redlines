// A selected picture's keys, and a table's (#1884): ⌘L, ⌘E and ⌘R align a selected picture, and in a
// table the caret's column; ⇧⌘. and ⇧⌘, make a selected picture a step bigger or smaller; ⌘K crops
// it, and ⌃⌘A opens its alt text. Without a selected picture, and outside a table, the keys are what
// they were (⌘E is Use Selection for Find, ⌘K is Link). The menus show the keys. The page has no
// files: its development build has a stand-in for them (`window.__redlinesImages`).

import type { Page } from '@playwright/test';
import { expect, test, type Journey, type Scheme, type Start } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const PICTURE = '![A red square](red.png)';
const TABLE = '| A | B |\n| - | - |\n| one | two |\n';
const DOC = `Intro line before the picture.\n\n${PICTURE}\n\n${TABLE}\nThe end.\n`;

async function save(page: Page, width: number, height: number) {
  await page.evaluate(
    async ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    },
    { width, height },
  );
}

/** The document with the picture drawn 300 px wide, selected by a click. */
async function open(start: Start, scheme: Scheme = 'light', tracking = false, doc = DOC) {
  const j = await start({ tracking: false, view: 'redlines', scheme });
  const scale = j.options.textSize;
  await save(j.page, 300 / scale, 150 / scale);
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
  await j.caretAtEnd();
  if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
  const image = j.page.locator('.rl-image img');
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((img) => img.getBoundingClientRect().width))
    .toBeGreaterThan(290);
  await select(j);
  return j;
}

/** Selects the picture with a click, as a person does. */
async function select(j: Journey) {
  await j.page.locator('.rl-image img').click({ force: true });
  await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
}

/** The line the picture is written on. */
const pictureLine = async (j: Journey) =>
  (await j.text()).split('\n').find((line) => /red\.png/.test(line)) ?? '';

test.describe('a selected picture’s keys, and a table’s (#1884) @tables', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`⌘E, ⌘R and ⌘L align a selected picture (${scheme})`, async ({ start }) => {
      const j = await open(start, scheme);
      await j.press('Meta+e');
      expect(await pictureLine(j)).toBe('<img src="red.png" alt="A red square" align="center">');
      await expect(j.page.locator('.rl-image.rl-image-center')).toHaveCount(1);
      // The picture stays selected: the next key is for it, with no click between.
      await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
      await j.shot('picture-centered-by-key');
      await j.press('Meta+r');
      expect(await pictureLine(j)).toBe('<img src="red.png" alt="A red square" align="right">');
      await j.press('Meta+l');
      expect(await pictureLine(j)).toBe(PICTURE);
      // One Undo for each.
      await j.press('Meta+z');
      expect(await pictureLine(j)).toMatch(/align="right"/);
    });
  }

  test('⇧⌘. and ⇧⌘, make a selected picture a step bigger and smaller', async ({ start }) => {
    const j = await open(start);
    // The width as drawn, which a step changes.
    const drawn = () =>
      j.page.locator('.rl-image img').evaluate((img) => img.getBoundingClientRect().width);
    const first = await drawn();
    await j.press('Meta+Shift+Period');
    expect(await pictureLine(j)).toMatch(/width="\d+"/);
    await expect.poll(drawn).toBeGreaterThan(first);
    const bigger = await drawn();
    await j.press('Meta+Shift+Comma');
    await expect.poll(drawn).toBeLessThan(bigger);
  });

  test('⌘K crops a selected picture, and ⌃⌘A opens its alt text', async ({ start }) => {
    const j = await open(start);
    await j.press('Meta+k');
    await expect(j.page.locator('.rl-crop')).toBeVisible();
    await j.shot('picture-crop-by-key');
    await j.press('Escape');
    await expect(j.page.locator('.rl-crop')).toHaveCount(0);
    await select(j);
    await j.press('Control+Meta+a');
    await expect(j.page.locator('.rl-qa-alt textarea')).toHaveValue('A red square');
    await j.press('Escape');
    expect(await j.text()).toContain(PICTURE);
  });

  test('with Track Changes on, a key’s alignment is a tracked change', async ({ start }) => {
    const j = await open(start, 'light', true);
    await j.press('Meta+r');
    expect(await j.text()).toMatch(/<!--sub \w{4} !\[A red square\]\(red\.png\)-->/);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`with Track Changes on, keys in a row act on the picture, which stays selected (${scheme})`, async ({
      start,
    }) => {
      const j = await open(start, scheme, true);
      /** The picture the document shows: the last line it is on, the new side of a change. */
      const shown = async () =>
        (await j.text())
          .split('\n')
          .filter((line) => /^(<img|!\[)[^>]*red\.png/.test(line))
          .at(-1) ?? '';
      const widths: number[] = [];
      for (let step = 0; step < 2; step++) {
        await j.press('Meta+Shift+Period');
        await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
        widths.push(Number(/width="(\d+)"/.exec(await shown())?.[1]));
      }
      expect(widths[1], 'the second step is bigger than the first').toBeGreaterThan(widths[0]!);
      await j.press('Meta+e');
      expect(await shown()).toMatch(/align="center"/);
      await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
      // One change, written as a tracked substitution of the picture.
      expect((await j.text()).match(/<!--sub /g)).toHaveLength(1);
      await j.shot(`picture-keys-in-a-row-tracked-${scheme}`);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`with Track Changes on, a picture in a list item’s second paragraph stays selected (${scheme})`, async ({
      start,
    }) => {
      const j = await open(start, scheme, true, `- First paragraph.\n\n  ${PICTURE}\n\nThe end.\n`);
      /** The picture the document shows: the last line it is on, the new side of a change. */
      const shown = async () =>
        (await j.text())
          .split('\n')
          .filter((line) => /^\s*(<img|!\[)[^>]*red\.png/.test(line))
          .at(-1) ?? '';
      const widths: number[] = [];
      for (let step = 0; step < 2; step++) {
        await j.press('Meta+Shift+Period');
        await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
        widths.push(Number(/width="(\d+)"/.exec(await shown())?.[1]));
      }
      expect(widths[1], 'the second step is bigger than the first').toBeGreaterThan(widths[0]!);
      expect((await j.text()).match(/<!--sub /g)).toHaveLength(1);
      await j.shot(`picture-in-a-list-keys-in-a-row-tracked-${scheme}`);
    });
  }

  test('in a table, ⌘E and ⌘R align the caret’s column', async ({ start }) => {
    const j = await open(start);
    await j.caretAfter('tw');
    await j.press('Meta+e');
    expect(await j.text()).toContain('| - | :-: |');
    await j.press('Meta+r');
    expect(await j.text()).toContain('| - | --: |');
  });

  test('elsewhere the keys are what they were: ⌘E finds the selection, ⌘K makes a link', async ({
    start,
  }) => {
    const j = await open(start);
    await j.page.getByText('Intro line').click();
    await j.press('Meta+Shift+ArrowLeft');
    const before = await j.text();
    await j.press('Meta+e', 'Meta+r', 'Meta+l', 'Meta+Shift+Period');
    expect(await j.text()).toBe(before);
    // ⌘K is Link…, which asks for the address of the words.
    await j.press('Meta+k');
    await expect(j.page.locator('.rl-link-popover input')).toBeVisible();
  });

  test('the menus show the keys', async ({ start }) => {
    const j = await open(start);
    await j.dockToolbar();
    await select(j);
    await j.page.locator('.rl-toolbar .rl-toolbar-top[data-menu="image"]').click();
    const menu = j.page.locator('.rl-toolbar .rl-toolbar-menu:not([hidden])');
    await expect(menu.locator('.rl-toolbar-menu-head')).toHaveText('Image');
    for (const [command, key] of [
      ['image.align.left', 'Meta+L'],
      ['image.align.center', 'Meta+E'],
      ['image.align.right', 'Meta+R'],
      ['image.crop', 'Meta+K'],
      ['image.altText', 'Control+Meta+A'],
    ] as const) {
      await expect(menu.locator(`[data-command="${command}"]`)).toHaveAttribute(
        'aria-keyshortcuts',
        key,
      );
    }
    // A grid item's key is in its hint.
    await menu.locator('[data-command="image.align.center"]').hover();
    await expect(j.page.locator('.rl-toolbar-tip')).toContainText('⌘E');
    await j.shot('image-menu-key-hint');
  });
});
