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
});
