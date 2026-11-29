// Citations print as Quarto prints them, from the bibliography the front matter names (#1353), and a
// bibliography that can't be read is said once, in a card. The page has a folder in memory
// (`window.__redlinesFiles`); the app's own check of which files a window may read is held by
// `read_named_file`'s tests in src-tauri/src/project.rs and by src/named-files.test.ts.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    __redlinesFiles?: { write(path: string, text: string): void };
  }
}

const BIB = [
  '@book{knuth1984,',
  '  author = {Knuth, Donald E.},',
  '  title = {The {TeX}book},',
  '  publisher = {Addison-Wesley},',
  '  year = {1984}',
  '}',
  '',
  '@book{lamport1994,',
  '  author = {Lamport, Leslie},',
  '  title = {{LaTeX}: A Document Preparation System},',
  '  publisher = {Addison-Wesley},',
  '  year = {1994}',
  '}',
].join('\n');

const DOC = [
  '---',
  'title: "Citations"',
  'bibliography: refs.bib',
  '---',
  '',
  '# Methods {#sec-methods}',
  '',
  'It follows the work of Knuth [@knuth1984] and, with a page, Lamport [@lamport1994, p. 4; @knuth1984]. As @knuth1984 shows, the text and the program are one [see @knuth1984, pp. 33-35], and [-@lamport1994] came later.',
  '',
].join('\n');

const cites = (page: Page) =>
  page.locator('.rl-cite').evaluateAll((els) => els.map((el) => el.textContent));

test.describe('quarto citations @blocks', () => {
  test('citations print from the bibliography, as Quarto prints them', async ({ start, page }) => {
    const j = await start({ doc: DOC, file: 'cites.qmd', tracking: false, view: 'clean' });
    // Opened before its bibliography is there, the window says so; once the file is written and
    // the window comes back to the front, it is read, and the card goes.
    await expect(page.locator('.rl-notification', { hasText: 'refs.bib' })).toHaveCount(1);
    await page.evaluate((bib) => window.__redlinesFiles!.write('refs.bib', bib), BIB);
    await page.evaluate(() =>
      window.__redlines!.editor.view.contentDOM.dispatchEvent(
        new FocusEvent('focusin', { bubbles: true }),
      ),
    );
    await expect.poll(() => cites(page)).toContain('(Knuth 1984)');
    expect(await cites(page)).toEqual([
      '(Knuth 1984)',
      '(Lamport 1994, 4; Knuth 1984)',
      'Knuth (1984)',
      '(see Knuth 1984, 33–35)',
      '(1994)',
    ]);
    await expect(page.locator('.rl-notification')).toHaveCount(0);
    await j.shot('quarto-citations');
  });

  test('a bibliography that can’t be read is said once, and the citations keep their keys', async ({
    start,
    page,
  }) => {
    const j = await start({
      doc: DOC.replace('refs.bib', 'missing.bib'),
      file: 'cites.qmd',
      tracking: false,
      view: 'clean',
    });
    const card = page.locator('.rl-notification', { hasText: 'missing.bib' });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(
      'Couldn’t read the bibliography “missing.bib”, so citations show their keys.',
    );
    expect((await cites(page))[0]).toBe('knuth1984');
    await j.caretAfter('came later.');
    await j.type(' More.');
    await j.settle();
    await expect(page.locator('.rl-notification')).toHaveCount(1);
    await j.shot('quarto-citations-unread');
  });
});
