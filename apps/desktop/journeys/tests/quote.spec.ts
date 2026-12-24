// Quote, the one command (#1882): Paragraph › Quote puts the blocks of the selection in a quote, and
// takes one quote off them where one holds them, with a check mark while the caret is in a quote.
// The blocks stay what they are (a heading, list items). With Track Changes on it is one change,
// drawn as a format change (no text struck) whose card says "Quote" or "Removed quote", and what no
// tracked change holds is asked about.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '## A heading',
  '',
  'First paragraph of text.',
  '',
  '- One',
  '- Two',
  '- Three',
  '',
  '> Quoted already.',
  '>',
  '> > And a quote in it.',
  '',
  'Last.',
  '',
].join('\n');

const card = (j: Journey) => j.page.locator('.cm-tooltip .rl-card');

/** Clicks in the last word of `needle`: a replacement's old text holds the same words, hidden. */
async function clickIn(j: Journey, needle: string) {
  const { x, y } = await j.pointAt((await j.offsetAfter(needle)) - 2);
  await j.page.mouse.click(x, y);
}

test.describe('Quote @blocks', () => {
  test('puts blocks in a quote and takes one level off, with a check mark', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });

    // A caret in a paragraph: that paragraph.
    await j.caretAfter('First paragraph');
    expect(await j.menuChecked('Quote')).toBe(false);
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toContain('## A heading\n\n> First paragraph of text.\n\n- One');
    expect(await j.menuChecked('Quote')).toBe(true);
    await j.shot('paragraph-quoted');

    // A heading stays a heading, in a quote of its own above the paragraph's.
    await j.caretAfter('A heading');
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toContain('> ## A heading\n\n> First paragraph of text.\n\n- One');

    // One item of a list: the list is parted around it.
    await j.caretAfter('Two');
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toContain('- One\n\n> - Two\n\n- Three\n');
    await j.shot('item-quoted');

    // In a quote in a quote, one level goes.
    await j.caretAfter('And a quote');
    expect(await j.menuChecked('Quote')).toBe(true);
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toContain('> Quoted already.\n>\n> And a quote in it.\n\nLast.');
    expect(await j.menuChecked('Quote')).toBe(true);
    await j.shot('one-level-off');

    // And again: the paragraph is out of its quote.
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toContain('> Quoted already.\n\nAnd a quote in it.\n\nLast.');
    expect(await j.menuChecked('Quote')).toBe(false);

    // Undo takes each step back.
    for (let n = 0; n < 5; n++) await j.press('ControlOrMeta+z');
    expect(await j.text()).toBe(DOC);
  });

  test('is the toolbar’s Quote too, pressed while the caret is in a quote', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.dockToolbar();
    const toolbar = j.page.locator('.rl-toolbar');
    const open = async () => {
      // An edit fades the docked toolbar; the pointer's move brings it back.
      await j.page.mouse.move(300, 300);
      await j.page.mouse.move(310, 305);
      await toolbar.locator('.rl-toolbar-top', { hasText: 'Paragraph' }).click();
    };
    const quote = toolbar.locator('.rl-toolbar-item[data-command="block.quote"]');

    await j.caretAfter('Quoted already');
    await open();
    await expect(quote).toHaveAttribute('aria-checked', 'true');
    await j.shot('toolbar-in-quote');
    await quote.click();
    expect(await j.text()).toContain('Quoted already.\n\n> > And a quote in it.');

    await j.caretAfter('First paragraph');
    await open();
    await expect(quote).toHaveAttribute('aria-checked', 'false');
    await j.shot('toolbar-out-of-quote');
    await quote.click();
    expect(await j.text()).toContain('> First paragraph of text.\n\n- One');
  });

  test('is one tracked change, with a card that says what it was', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });

    // One paragraph: a format change.
    await j.caretAfter('First paragraph');
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toContain('> <!--fmt ');
    await j.click('First paragraph');
    await expect(card(j)).toContainText('Formatted: Quote');
    await j.shot('tracked-paragraph');
    await j.press('Escape');

    // The items of a list: one replacement, labelled the same.
    await j.selectText('One\n- Two');
    expect(await j.menu('Quote')).toBe(true);
    expect(await j.text()).toMatch(/<!--sub \w+ - One\\n- Two\\n- Three-->/);
    await clickIn(j, '> - Two');
    await expect(card(j)).toContainText('Formatted: Quote');
    await j.shot('tracked-items');
    await j.press('Escape');

    // A level taken off.
    await j.caretAfter('Quoted already');
    expect(await j.menuChecked('Quote')).toBe(true);
    expect(await j.menu('Quote')).toBe(true);
    await clickIn(j, '\nQuoted already');
    await expect(card(j)).toContainText('Formatted: Removed quote');
    await j.shot('tracked-removed');
  });

  test('asks where no tracked change holds the blocks', async ({ start }) => {
    // Headings: ten plain paragraphs are ten changes of kind, which need no question.
    const doc = `${Array.from({ length: 10 }, (_, n) => `## Heading ${n + 1}.`).join('\n\n')}\n`;
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.place(0, doc.length - 1);
    expect(await j.menu('Quote')).toBe(true);
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "This quote can't be tracked here. Make the edit without tracking?",
    );
    expect(await j.text()).toBe(doc);
    await j.shot('asked');
    await expect(sheet).toHaveAttribute('data-ready', '');
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(
      `${Array.from({ length: 10 }, (_, n) => `> ## Heading ${n + 1}.`).join('\n>\n')}\n`,
    );
  });
});
