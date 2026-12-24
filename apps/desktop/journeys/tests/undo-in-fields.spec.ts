// ⌘Z and ⇧⌘Z in a text field of the window take back the field's own typing, never the document's
// (#1716). Each box is driven with the real keys, and with the menu bar's Undo and Redo, as ⌘Z
// reaches them in the app: a new comment's box, a reply's box, the edit of a comment, Ask's box and
// the find field. The page's own history in this WebKit is the field's whole typing at once, so the
// journey holds whose history it is: the document stays as it was, the field has the keys, and the
// document's own Undo is still there for it afterwards.

import type { Locator } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  'comments:',
  '  c2dk:',
  '    by: ada',
  '    at: 2026-11-27T09:41Z',
  '    text: |-',
  '      Which importer is this?',
  '-->',
].join('\n');

const DOC = `The <!--cmt c2dk-->importer<!--/c2dk--> ships on the first of April, with the exporter after it.\n\n${LEDGER}\n`;

const note = (j: Journey) => j.page.locator('.rl-note').first();

/** Shows the comment's card: hovered in the rail, or opened from its dot where the rail is dots. */
async function showCard(j: Journey): Promise<void> {
  if (await j.page.locator('.rl-rail-compact').count()) {
    await j.page.locator('.rl-note-dot').first().click();
    await expect(note(j)).toBeVisible();
  }
  await note(j).hover();
}

const BOXES: { name: string; open: (j: Journey) => Promise<Locator> }[] = [
  {
    name: 'a new comment’s box',
    open: async (j) => {
      await j.selectText('exporter');
      await j.press('Alt+Meta+m');
      return j.page.locator('.rl-note-box textarea');
    },
  },
  {
    name: 'a reply’s box',
    open: async (j) => {
      await showCard(j);
      await note(j).getByRole('button', { name: 'Reply' }).click();
      return note(j).locator('textarea');
    },
  },
  {
    name: 'the edit of a comment',
    open: async (j) => {
      await showCard(j);
      const entry = j.page.locator('.rl-note-item[data-entry="c2dk"]');
      await entry.locator('.rl-note-more-button').click();
      await entry.getByRole('menuitem', { name: 'Edit' }).click();
      return entry.locator('textarea');
    },
  },
  {
    name: 'Ask’s box',
    open: async (j) => {
      await j.selectText('exporter');
      await j.press('Alt+Meta+k');
      return j.page.locator('.rl-qa textarea');
    },
  },
  {
    name: 'the find field',
    open: async (j) => {
      await j.press('ControlOrMeta+f');
      return j.page.locator('.rl-find-query');
    },
  },
];

test.describe('Undo and Redo in a text field @review', () => {
  for (const { name, open } of BOXES) {
    test(`in ${name}, ⌘Z and ⇧⌘Z are the field’s, never the document’s (#1716)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
      // An edit of the document's own, which an Undo that went astray would take back. Pasted: the
      // editor makes it itself, so that it is in the document's history alone.
      await j.caretAfter('ships');
      await j.paste(' out');
      expect(await j.text()).toContain('ships out on');
      const box = await open(j);
      await expect(box).toBeVisible();
      await box.focus();
      await box.evaluate((el: HTMLTextAreaElement | HTMLInputElement) => {
        el.setSelectionRange(el.value.length, el.value.length);
      });
      const doc = await j.text();
      const before = await box.inputValue();
      await j.type(' and more', 'burst');
      const typed = `${before} and more`;
      await expect(box).toHaveValue(typed);

      // ⌘Z: the field's typing goes, the document stays.
      await j.press('Meta+z');
      await expect(box).not.toHaveValue(typed);
      await expect(box).toBeFocused();
      expect(await j.text()).toBe(doc);
      // ⇧⌘Z: the typing comes back, the document stays.
      await j.press('Meta+Shift+z');
      await expect(box).toHaveValue(typed);
      expect(await j.text()).toBe(doc);
      // Nothing left to take back in the field: ⌘Z again and again does nothing to the document.
      await j.press('Meta+z');
      await j.press('Meta+z', 'Meta+z', 'Meta+z');
      await j.settle();
      await expect(box).toBeFocused();
      expect(await j.text()).toBe(doc);
      await j.press('Meta+Shift+z', 'Meta+Shift+z');
      await j.settle();
      expect(await j.text()).toBe(doc);

      // The menu bar's Undo and Redo, as ⌘Z and ⇧⌘Z reach them in the app: the field's, too.
      expect(await j.menu('Undo')).toBe(true);
      expect(await j.text()).toBe(doc);
      await expect(box).toBeFocused();
      expect(await j.menu('Redo')).toBe(true);
      expect(await j.text()).toBe(doc);
      expect(await j.menu('Undo')).toBe(true);
      expect(await j.menu('Undo')).toBe(true);
      expect(await j.text()).toBe(doc);

      // The document's own Undo is still there, for the document.
      await j.press('Escape');
      await j.caretAfter('out');
      await j.press('Meta+z');
      await expect.poll(() => j.text()).not.toContain('ships out on');
    });
  }
});

// The window narrow (#2346): the card squeezed into the narrow rail, and at the narrowest the rail as
// dots with the card opened over the text. ⌘Z in a reply's box is the box's at every width.
const WIDTHS = [940, 820, 760];

test.describe('Undo in a reply’s box when the window is narrow @review', () => {
  for (const width of WIDTHS) {
    test(`at ${width} px, ⌘Z takes back the reply’s typing and leaves the document (#2346)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
      await j.page.setViewportSize({ width, height: 800 });
      await j.settle();
      await j.caretAfter('ships');
      await j.paste(' out');
      const doc = await j.text();
      expect(doc).toContain('ships out on');
      await showCard(j);
      await note(j).getByRole('button', { name: 'Reply' }).click();
      const box = note(j).locator('textarea');
      await expect(box).toBeVisible();
      await box.focus();
      await j.type('Ready soon', 'burst');
      await expect(box).toHaveValue('Ready soon');
      await j.press('Meta+z');
      await expect(box).not.toHaveValue('Ready soon');
      await expect(box).toBeFocused();
      expect(await j.text()).toBe(doc);
      // The menu bar's Undo, as ⌘Z reaches it in the app, after the typing is back.
      await j.press('Meta+Shift+z');
      await expect(box).toHaveValue('Ready soon');
      expect(await j.menu('Undo')).toBe(true);
      await expect(box).not.toHaveValue('Ready soon');
      expect(await j.text()).toBe(doc);
    });
  }
});
