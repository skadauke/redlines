// Welcome to Redlines (#2351): the app's own document to try it in, which Try It at the end of the
// first run and Help › Welcome to Redlines open. It is edited as any document is, with Track
// Changes on, but it has no file and nothing in it is ever unsaved. The dev page shows it for
// `/?welcome-document`, as the app's window does for the window Help opens for it.

import { expect, test } from '../src/journey.ts';

test.describe('Welcome to Redlines @views', () => {
  test('is a document to try: changes by Bo and Claude, a comment, Track Changes on, nothing to save', async ({
    start,
  }) => {
    const j = await start({ query: '?welcome-document', wordCount: false });
    const { page } = j;
    await expect.poll(() => j.text(), { timeout: 10_000 }).toMatch(/^# Welcome to Redlines\n/);
    // Its own name, and no "Edited".
    await expect(page.locator('.rl-title')).toHaveText('Welcome to Redlines');
    expect(await j.menuChecked('Track Changes')).toBe(true);
    const drawn = await j.drawn();
    expect(drawn).toContain('each change');
    expect(drawn).toContain('Changes stay until someone decides');
    await j.shot('welcome-document');

    // What is typed is the person's change, and the document still has nothing to save.
    await j.caretAfter('in the margin.');
    await j.type(' Mine.');
    expect(await j.text()).toMatch(/in the margin\.<!--ins \w+--> Mine\.<!--\/\w+-->/);
    await expect(page.locator('.rl-title')).toHaveText('Welcome to Redlines');
    await j.shot('welcome-document-typed');
  });

  test('opens from Help in a window of its own when this one holds a document', async ({
    start,
  }) => {
    const j = await start({ wordCount: false });
    const before = await j.text();
    const opened = j.page.context().waitForEvent('page');
    expect(await j.menu('Welcome to Redlines')).toBe(true);
    const other = await opened;
    expect(new URL(other.url()).search).toBe('?welcome-document');
    // This window keeps its own document, the page's sample.
    expect(await j.text()).toBe(before);
    await expect(j.page.locator('.rl-title')).not.toHaveText('Welcome to Redlines');
  });
});
