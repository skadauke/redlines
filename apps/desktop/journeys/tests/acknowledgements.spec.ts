// The acknowledgements, as the window About Redlines opens shows them (#1597): the notices of what
// the app includes as a Markdown document, a heading for each package with its license, which the
// person reads and can't edit. The dev page shows them for `/?acknowledgements`, as the app's window
// does for the window it opens for them.

import { expect, test } from '../src/journey.ts';

test.describe('acknowledgements @views', () => {
  test('are a document to read, with a heading for each package, and no edit goes in', async ({
    start,
  }) => {
    const j = await start({ query: '?acknowledgements', wordCount: false });
    const { page } = j;
    await expect.poll(() => j.text(), { timeout: 10_000 }).toMatch(/^# Acknowledgements\n/);
    // Its own name, and that it can't be edited, where "Edited" would be.
    await expect(page.locator('.rl-title')).toHaveText('Acknowledgements — Read only');
    // A heading for each package; the licenses are the document's text, word for word.
    const text = await j.text();
    const headings = text.split('\n').filter((line) => line.startsWith('## '));
    // Every package the app ships (#1656): the page's npm packages, then the Rust crates.
    expect(headings.length).toBeGreaterThan(300);
    for (const heading of ['## nspell 2.1.5', '## is-buffer 2.0.5', '## dictionary-en 4.0.0']) {
      expect(headings).toContain(heading);
    }
    expect(headings.some((heading) => heading.startsWith('## @codemirror/view '))).toBe(true);
    expect(headings.some((heading) => heading.startsWith('## tauri '))).toBe(true);
    // Drawn as Markdown: no banner of the text file, no fence or `#` shown as typed.
    const drawn = await j.drawn();
    expect(drawn).toContain('Acknowledgements');
    expect(drawn).not.toContain('=====');
    // An address in angle brackets is drawn with them, not read as a link or a tag.
    await j.caretAfter('Copyright (c) 2016 Titus Wormer');
    expect(await j.drawn()).toContain('Copyright (c) 2016 Titus Wormer <tituswormer@gmail.com>');
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.rl-scroller')!.scrollTop = 0;
    });
    await expect(page.locator('.cm-content .rl-h1')).toHaveCount(1);
    await expect(page.locator('.cm-content .rl-h2').first()).toBeVisible();
    await j.shot('acknowledgements-top');

    // Typing, a paste and a delete go nowhere, and the document says why.
    await j.caretAfter('as the licenses ask.');
    await j.press('End');
    await j.type(' typed');
    await j.press('Backspace');
    await j.press('Enter');
    await j.paste('pasted');
    expect(await j.text()).toBe(text);
    await expect(page.locator('.rl-notice')).toContainText('This document is read-only.');
    await expect(page.locator('.rl-title')).toHaveText('Acknowledgements — Read only');
    await j.shot('acknowledgements-typed');

    // The caret and the selection move, and what reads still works: Find opens.
    await j.selectText('Permission is hereby granted');
    expect(await j.selectedText()).toBe('Permission is hereby granted');
    expect(await j.menuEnabled('Find')).toBe(true);
    // What would change it is off.
    expect(await j.menuEnabled('Bold')).toBe(false);
    expect(await j.menu('Bold')).toBe(false);
    expect(await j.text()).toBe(text);

    // The dictionary's README, which is not plain paragraphs, is kept as written, in a block.
    await expect(page.locator('.rl-notice')).toBeHidden({ timeout: 10_000 });
    await j.caretAfter('The following dictionaries are available:');
    // The scroll to the caret comes in the editor's next measure: the scroll below goes on from it.
    await j.settle();
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.rl-scroller')!.scrollTop += 330;
    });
    await j.shot('acknowledgements-block');
  });
});
