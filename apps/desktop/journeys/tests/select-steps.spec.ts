// ⌘A by steps (#2354), in WebKit: each press selects the next thing out, and the page's own
// selection (what is drawn, copied and typed over) is the editor's; ⇧⌘A takes everything at once.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  'Intro.',
  '# Harbor office',
  'The lamp burns all night.',
  '- First item\n  - Nested one\n- Second item',
  '> A quote line.',
  '| a | b |\n| - | - |\n| 12 | 34 |',
  'After.\n',
].join('\n\n');

/** The editor's selection as text, and the page's. */
const selected = (j: Journey) =>
  j.page.evaluate(() => {
    const { state } = window.__redlines!.editor.view;
    const { anchor, head } = state.selection.main;
    const text = state.doc.toString().slice(Math.min(anchor, head), Math.max(anchor, head));
    return { editor: text, page: window.getSelection()?.toString() ?? '' };
  });

/** The words in a selection, for comparing the page's text with the source's. */
const words = (text: string) => text.match(/[A-Za-z0-9]+/g)?.join(' ') ?? '';

test.describe('select by steps @editing', () => {
  test('⌘A in a paragraph: the paragraph, the section, the document', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.caretAfter('lamp');
    await j.press('Meta+a');
    let now = await selected(j);
    expect(now.editor).toBe('The lamp burns all night.');
    expect(words(now.page)).toBe(words(now.editor));
    await j.shot('paragraph');
    await j.press('Meta+a');
    now = await selected(j);
    expect(now.editor.startsWith('# Harbor office')).toBe(true);
    expect(now.editor.endsWith('After.')).toBe(true);
    await j.press('Meta+a');
    now = await selected(j);
    expect(now.editor).toBe(await j.text());
  });

  test('⌘A in a nested item, a quote and a table cell', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.caretAfter('Nested');
    await j.press('Meta+a');
    expect((await selected(j)).editor).toBe('Nested one');
    await j.press('Meta+a');
    expect((await selected(j)).editor).toBe('- Nested one');
    // The nested list is no more than its one item, so the next step is the parent item.
    await j.press('Meta+a');
    const item = await selected(j);
    expect(item.editor).toBe('- First item\n  - Nested one');
    expect(words(item.page)).toBe('First item Nested one');
    await j.shot('parent-item');

    await j.caretAfter('quote');
    await j.press('Meta+a');
    expect((await selected(j)).editor).toBe('A quote line.');
    await j.press('Meta+a');
    expect((await selected(j)).editor).toBe('> A quote line.');

    // In a table, the cell's text and then the table, as ⌘A did before, then on outward.
    await j.caretAfter('12');
    await j.press('Meta+a');
    expect((await selected(j)).editor).toBe('12');
    await j.press('Meta+a');
    // The whole table, drawn as selected cells: the header's two and the row's two.
    await expect(j.page.locator('.rl-sel')).toHaveCount(4);
    await j.shot('table');
    await j.press('Meta+a');
    expect((await selected(j)).editor.startsWith('# Harbor office')).toBe(true);
  });

  test('⇧⌘A selects the whole document at once, and typing replaces it', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.caretAfter('lamp');
    await j.press('Meta+Shift+a');
    expect((await selected(j)).editor).toBe(await j.text());
    await j.page.keyboard.type('New.');
    await expect.poll(() => j.text()).toMatch(/^New\.\n?$/);
  });

  // On the Mac the menu's ⌘A comes before the page's keymap: Edit › Select More and Select All in a
  // field select the field's text, keep the focus there, and leave the document's selection alone.
  test('the menu rows in a comment box, a reply box and the find bar select the field', async ({
    start,
  }) => {
    const ledger = [
      '<!-- redlines',
      'version: 1',
      'people:',
      '  bo: {name: Bo Chen}',
      'comments:',
      '  c2dk:',
      '    by: bo',
      '    at: 2026-11-27T09:41Z',
      '    text: |-',
      '      Which lamp is this?',
      '-->',
    ].join('\n');
    const doc = `The <!--cmt c2dk-->lamp<!--/c2dk--> burns all night.\n\nAfter.\n\n${ledger}\n`;
    const j = await start({ doc, tracking: false, view: 'redlines' });
    const editorSelection = () =>
      j.page.evaluate(() => {
        const { anchor, head } = window.__redlines!.editor.view.state.selection.main;
        return [anchor, head];
      });
    const row = (text: string) =>
      j.page.evaluate((name) => window.__redlines!.menuRow(name)?.run() ?? null, text);
    /** The field with the focus: its text's selection and whether it is a field at all. */
    const field = () =>
      j.page.evaluate(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)) {
          return null;
        }
        return {
          from: active.selectionStart,
          to: active.selectionEnd,
          length: active.value.length,
        };
      });
    const check = async (where: string) => {
      const before = await editorSelection();
      for (const name of ['Select More', 'Select All']) {
        await j.page.evaluate(() => {
          const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement;
          active.setSelectionRange(1, 1);
        });
        expect(await row(name), `${where}: ${name} runs`).not.toBeNull();
        const now = await field();
        expect(now, `${where}: ${name} keeps the focus in the field`).not.toBeNull();
        expect([now!.from, now!.to], `${where}: ${name} selects the field's text`).toEqual([
          0,
          now!.length,
        ]);
        expect(await editorSelection(), `${where}: ${name} leaves the document`).toEqual(before);
      }
    };

    // A new comment's box.
    await j.caretAfter('burns');
    await j.press('Shift+Alt+ArrowLeft');
    await j.press('Alt+Meta+m');
    await j.page.keyboard.type('hello comment');
    await check('a new comment');
    await j.press('Escape');

    // The reply box of Bo's card.
    const note = j.page.locator('.rl-note').first();
    if (await j.page.locator('.rl-rail-compact').count()) {
      await j.page.locator('.rl-note-dot').first().click();
    }
    await note.hover();
    await note.getByRole('button', { name: 'Reply' }).click();
    const reply = note.locator('textarea');
    await expect(reply).toBeVisible();
    await reply.fill('a reply');
    await check('a reply');
    await j.press('Escape');

    // The find bar.
    await j.caretAfter('After');
    await j.press('Meta+f');
    await expect(j.page.locator('.rl-find-bar')).toBeVisible();
    await j.page.keyboard.type('lamp');
    await check('the find bar');
  });

  test('⌘A and ⇧⌘A with a button, a checkbox, a radio button or a list in front leave it there, and select nothing (#2193)', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.caretAfter('lamp');
    const before = await selected(j);
    // Controls outside the document, as Preferences', the setup's and the sheets' are.
    await j.page.evaluate(() => {
      const button = document.createElement('button');
      button.textContent = 'A button';
      button.dataset['journey'] = 'button';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset['journey'] = 'box';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.dataset['journey'] = 'radio';
      const list = document.createElement('select');
      list.dataset['journey'] = 'list';
      list.append(new Option('One'), new Option('Two'));
      const holder = document.createElement('div');
      holder.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999';
      holder.append(button, box, radio, list);
      document.body.append(holder);
    });
    for (const id of ['button', 'box', 'radio', 'list']) {
      for (const name of ['Select More', 'Select All']) {
        await j.page.locator(`[data-journey="${id}"]`).focus();
        await j.menu(name);
        const front = await j.page.evaluate(
          () => (document.activeElement as HTMLElement | null)?.dataset['journey'],
        );
        expect(front, `${id}: ${name} leaves it in front`).toBe(id);
        expect(await selected(j), `${id}: ${name} selects nothing`).toEqual(before);
      }
    }
  });
});
