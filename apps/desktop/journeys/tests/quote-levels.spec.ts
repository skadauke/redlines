// Quote levels (#2388): in a quote, Tab puts the paragraph one level deeper and Shift-Tab takes one
// level off, as Paragraph › Indent and Outdent do there; Quote's row names the level it is at. With
// Track Changes on, a level is one change whose card says "Quote". Beside Bo's change in another
// paragraph of the same quote, only the paragraph is replaced: Bo's paragraph keeps his color and
// his own card.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '> The lantern keeper trims the wicks.',
  '>',
  '> Harbor office keeps the log.',
  '',
  'After the quote.',
  '',
].join('\n');

const WITH_BO = [
  '> The lantern keeper trims the <!--ins m2bd-->cotton <!--/m2bd-->wicks.',
  '>',
  '> Harbor office keeps the log.',
  '',
  'After the quote.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  m2bd: {by: bo, at: 2026-10-31T09:30Z}',
  '-->',
  '',
].join('\n');

const card = (j: Journey) => j.page.locator('.cm-tooltip .rl-card');
const quoteTitle = async (j: Journey) =>
  ((await j.uiState()).commandTitles as Record<string, string>)['block.quote'];

/** Clicks in the last word of `needle`: a replacement's old text holds the same words, hidden. */
async function clickIn(j: Journey, needle: string) {
  const { x, y } = await j.pointAt((await j.offsetAfter(needle)) - 2);
  await j.page.mouse.click(x, y);
}

test.describe('Quote levels @blocks', () => {
  test('Tab and Shift-Tab move a paragraph of a quote a level, and Quote names the level', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });

    await j.caretAfter('Harbor office');
    expect(await quoteTitle(j)).toBe('Quote');
    await j.press('Tab');
    expect(await j.text()).toContain('> The lantern keeper trims the wicks.\n>\n> > Harbor office');
    expect(await quoteTitle(j)).toBe('Quote (Level 2)');
    await j.shot('level-two');

    // Paragraph › Indent does what Tab does.
    expect(await j.menu('Indent')).toBe(true);
    expect(await j.text()).toContain('>\n> > > Harbor office keeps the log.');
    expect(await quoteTitle(j)).toBe('Quote (Level 3)');

    // Shift-Tab, and Outdent, take a level off each.
    await j.press('Shift+Tab');
    expect(await j.text()).toContain('>\n> > Harbor office keeps the log.');
    expect(await j.menu('Outdent')).toBe(true);
    expect(await j.text()).toBe(DOC);
    expect(await quoteTitle(j)).toBe('Quote');

    // At level one Shift-Tab takes the quote off the paragraph.
    await j.press('Shift+Tab');
    expect(await j.text()).toContain('trims the wicks.\n\nHarbor office keeps the log.\n\nAfter');
    await j.shot('quote-off');
  });

  test('is one tracked change, with a card that says "Quote"', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.caretAfter('Harbor office');
    await j.press('Tab');
    expect(await j.text()).toContain('<!--sub ');
    await j.settle();
    await clickIn(j, '> > Harbor office keeps');
    await expect(card(j)).toContainText('Formatted: Quote');
    await j.shot('tracked-level');
  });

  test('beside Bo’s change in another paragraph, his paragraph keeps his color and his card', async ({
    start,
  }) => {
    const j = await start({ doc: WITH_BO, tracking: true, view: 'redlines' });
    await j.caretAfter('Harbor office');
    await j.press('Tab');
    const text = await j.text();
    // Bo's paragraph is no part of the replacement.
    expect(text).toContain(
      '> The lantern keeper trims the <!--ins m2bd-->cotton <!--/m2bd-->wicks.\n>\n> <!--sub ',
    );
    expect(text).toContain('> > Harbor office keeps the log.<!--/');

    const bos = j.page.locator('.rl-ins', { hasText: 'cotton' }).first();
    await expect(bos).toHaveClass(/rl-author-[2-8]\b/);
    await j.settle();
    await j.click('cotton');
    await expect(card(j)).toContainText('Bo Chen');
    await expect(card(j)).not.toContainText('Formatted: Quote');
    await j.shot('bo-keeps-his-card');
    await j.press('Escape');
    await j.settle();

    await clickIn(j, '> > Harbor office keeps');
    await expect(card(j)).toContainText('Formatted: Quote');
    await expect(card(j)).not.toContainText('Bo Chen');
    await j.shot('ada-quote-card');
  });

  test('a list in a quote: Tab is the list’s; Indent with the whole list selected is the quote’s (#2423)', async ({
    start,
  }) => {
    const LIST = [
      '> The lantern keeper needs:',
      '>',
      '> - Cotton wicks',
      '> - Lamp oil',
      '',
      'After the quote.',
      '',
    ].join('\n');
    const j = await start({ doc: LIST, tracking: false, view: 'clean' });

    // The caret in an item: the list's Tab, one list level deeper; the quote stays.
    await j.caretAfter('Lamp');
    await j.press('Tab');
    expect(await j.text()).toContain('> - Cotton wicks\n>   - Lamp oil');
    await j.press('Shift+Tab');
    expect(await j.text()).toBe(LIST);

    // The caret in the quote's paragraph: that paragraph one quote level deeper.
    await j.caretAfter('lantern');
    await j.press('Tab');
    expect(await j.text()).toContain('> > The lantern keeper needs:\n>\n> - Cotton');
    await j.press('Shift+Tab');
    expect(await j.text()).toBe(LIST);

    // The whole list selected, Paragraph › Indent: the list one quote level deeper.
    const from = await j.offsetAfter('>\n> ');
    await j.place(from, await j.offsetAfter('Lamp oil'));
    expect(await j.menu('Indent')).toBe(true);
    expect(await j.text()).toContain('>\n> > - Cotton wicks\n> > - Lamp oil');
    await j.settle();
    await j.shot('list-in-quote-indented');
  });
});
