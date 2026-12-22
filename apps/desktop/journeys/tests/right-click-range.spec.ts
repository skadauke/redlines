// What a right-click selects (#1576): in a comment, an insertion, a deletion or a misspelled word,
// the whole marked piece, in place of the word under the pointer, and no word is highlighted
// besides. The bar and the card are of that range. Elsewhere it is the word, as the Mac selects it.

import { expect, test, type Journey } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-11-27T09:30Z}',
  '  m2bd: {by: bo, at: 2026-11-27T09:50Z}',
  'comments:',
  '  c2dk:',
  '    by: bo',
  '    at: 2026-11-27T09:41Z',
  '    text: |-',
  '      Which importer?',
  '-->',
].join('\n');

const DOC = `The <!--cmt c2dk-->importer ships soon<!--/c2dk--> in April, with <!--ins k3x9-->a brand new <!--/k3x9-->exporter and <!--del m2bd the old reporter--> a wrold of difference.\n\n${LEDGER}\n`;

const MARKER = '<!--del m2bd the old reporter-->';

/** A comment over part of an insertion: the narrower of the two is what a right-click is on. */
const NESTED = `We <!--ins k3x9-->ship the <!--cmt c2dk-->importer<!--/c2dk--> soon<!--/k3x9-->.\n\n${LEDGER.replace('  m2bd: {by: bo, at: 2026-11-27T09:50Z}\n', '')}\n`;

/** What the editor has selected, as the text it holds. */
async function selection(j: Journey): Promise<{ text: string; from: number; to: number }> {
  const { anchor, head } = await j.caret();
  const from = Math.min(anchor, head);
  const to = Math.max(anchor, head);
  return { text: (await j.cmText()).slice(from, to), from, to };
}

/** A shot of the line right-clicked and the toolbar under it. */
async function shotOf(j: Journey, name: string) {
  await expect(j.page.locator('.rl-toolbar')).toBeVisible();
  const bar = await j.page.locator('.rl-toolbar').boundingBox();
  const size = j.page.viewportSize() ?? { width: 1280, height: 720 };
  expect(bar, 'the toolbar is drawn').not.toBeNull();
  const top = Math.max(0, bar!.y - 150);
  await j.shot(name, {
    clip: {
      x: 0,
      y: top,
      width: size.width,
      height: Math.min(size.height - top, bar!.height + 170),
    },
  });
}

test.describe('what a right-click selects @review', () => {
  test('in a comment, the whole of its text and not the word', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.click('importer', { button: 'right' });
    expect((await selection(j)).text).toBe('importer ships soon');
    // The page's own selection is the same, so that no word is highlighted besides.
    expect(await j.page.evaluate(() => window.getSelection()?.toString())).toBe(
      'importer ships soon',
    );
    // The card is the comment's, and the bar is open on it.
    await expect(j.page.locator('.rl-toolbar .rl-bubble')).toContainText('Which importer?');
    await shotOf(j, 'range-comment');
  });

  test('in an insertion, the whole of the inserted text', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.click('brand', { button: 'right' });
    expect((await selection(j)).text).toBe('a brand new ');
    expect(await j.page.evaluate(() => window.getSelection()?.toString())).toBe('a brand new ');
    await expect(j.page.locator('.rl-toolbar .rl-bubble')).toContainText('Inserted');
    await shotOf(j, 'range-insertion');
  });

  test('in a deletion, the whole of the struck words, which are drawn in its marker', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.page.locator('.rl-del').first().click({ button: 'right' });
    const picked = await selection(j);
    expect(picked.text).toBe(MARKER);
    await expect(j.page.locator('.rl-toolbar .rl-bubble')).toContainText('Deleted');
    await shotOf(j, 'range-deletion');
  });

  test('in a comment over part of an insertion, the comment, and the card is the comment’s', async ({
    start,
  }) => {
    const j = await start({ doc: NESTED, tracking: false, view: 'redlines' });
    await j.click('importer', { button: 'right' });
    expect((await selection(j)).text).toBe('importer');
    await expect(j.page.locator('.rl-toolbar .rl-bubble')).toContainText('Which importer?');
    await shotOf(j, 'range-comment-in-insertion');
    // On the insertion's other words it is the insertion's text, with the comment's markers inside
    // it, and the insertion's card.
    await j.page.keyboard.press('Escape');
    await j.settle();
    await j.click('ship', { button: 'right' });
    expect((await selection(j)).text).toBe('ship the <!--cmt c2dk-->importer<!--/c2dk--> soon');
    await expect(j.page.locator('.rl-toolbar .rl-bubble')).toContainText('Inserted');
  });

  test('in a misspelled word, the word', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', spelling: true });
    const mark = j.page.locator('.rl-spelling', { hasText: 'wrold' });
    // The worker reads the dictionary when first asked.
    await expect(mark, 'the misspelled word is underlined').toHaveCount(1, { timeout: 20_000 });
    await mark.click({ button: 'right' });
    expect((await selection(j)).text).toBe('wrold');
    await expect(j.page.locator('.rl-toolbar-spelling')).toBeVisible();
    await shotOf(j, 'range-misspelling');
  });

  test('in plain text, the word, as the Mac selects it', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.click('April', { button: 'right' });
    expect((await selection(j)).text).toBe('April');
  });

  test('inside a selection already made, it keeps the selection', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.selectText('importer ships');
    await j.click('ships', { button: 'right' });
    expect((await selection(j)).text).toBe('importer ships');
  });

  test('in the Clean view, which draws no marks, the word', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.click('importer', { button: 'right' });
    expect((await selection(j)).text).toBe('importer');
  });
});
