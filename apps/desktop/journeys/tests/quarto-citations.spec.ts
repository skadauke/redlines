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

  test('the works cited are listed where ::: {#refs} stands, and a missing key reads as Quarto prints it', async ({
    start,
    page,
  }) => {
    const doc = [
      DOC.trimEnd(),
      '',
      'Lamport cites a work the bibliography lacks [@lamport1994; @nobody2001].',
      '',
      '# References {#sec-refs}',
      '',
      '::: {#refs}',
      ':::',
      '',
    ].join('\n');
    const j = await start({ doc, file: 'cites.qmd', tracking: false, view: 'clean' });
    await page.evaluate((bib) => window.__redlinesFiles!.write('refs.bib', bib), BIB);
    await page.evaluate(() =>
      window.__redlines!.editor.view.contentDOM.dispatchEvent(
        new FocusEvent('focusin', { bubbles: true }),
      ),
    );
    const entries = page.locator('.rl-ref');
    await expect(entries).toHaveCount(2);
    expect(await entries.allTextContents()).toEqual([
      'Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.',
      'Lamport, Leslie. 1994. LaTeX: A Document Preparation System. Addison-Wesley.',
    ]);
    // The div is drawn as the list, not as a chip.
    await expect(page.locator('.rl-div-chip')).toHaveCount(0);
    const missing = page.locator('.rl-cite', { hasText: 'nobody2001?' });
    await expect(missing).toHaveText('(Lamport 1994; nobody2001?)');
    await expect(missing.locator('strong')).toHaveText('nobody2001?');
    // Its card says why, with nowhere to go.
    await j.hover(missing);
    await expect(page.locator('.rl-xref-card')).toHaveText(
      'Lamport, Leslie. 1994. LaTeX: A Document Preparation System. Addison-Wesley.The bibliography has no entry “nobody2001”.⌘-click to go',
    );
    await j.settle();
    await page.locator('.rl-refs').scrollIntoViewIfNeeded();
    await j.shot('quarto-references');

    // The arrow keys go past the list, never into the lines it stands for: down from the heading
    // to the document's last line, under the list, and up again to the heading.
    await j.caretAfter('References');
    const heading = (await j.caret()).line;
    await j.press('ArrowDown');
    expect((await j.caret()).line).toBe(heading + 4);
    await expect(entries).toHaveCount(2);
    await j.press('ArrowUp');
    expect((await j.caret()).line).toBe(heading);
    await expect(entries).toHaveCount(2);

    // A click on the list puts the caret in the div, and its source shows.
    await entries.first().click();
    await expect(page.locator('.cm-content')).toContainText('::: {#refs}');
    await j.shot('quarto-references-source');
  });

  test('a repeated author’s name is printed again, unless the style says otherwise (#1602)', async ({
    start,
    page,
  }) => {
    const bib = `${BIB}\n\n@article{knuth1984lp,\n  author = {Knuth, Donald E.},\n  title = {Literate Programming},\n  journal = {The Computer Journal},\n  year = {1984}\n}\n`;
    const apa = '<style><id>http://www.zotero.org/styles/apa</id><title>APA</title></style>';
    const dashes =
      '<style><id>http://www.zotero.org/styles/chicago-author-date</id><title>Chicago</title><bibliography subsequent-author-substitute="———"><layout/></bibliography></style>';
    const doc = (csl: string) =>
      [
        '---',
        'title: "Citations"',
        'bibliography: refs.bib',
        ...(csl ? [`csl: ${csl}`] : []),
        '---',
        '',
        'Knuth wrote @knuth1984 and @knuth1984lp.',
        '',
        '# References',
        '',
        '::: {#refs}',
        ':::',
        '',
      ].join('\n');
    const j = await start({ tracking: false, view: 'clean' });
    await page.evaluate(
      ([bib, apa, dashes]) => {
        window.__redlinesFiles!.write('refs.bib', bib as string);
        window.__redlinesFiles!.write('apa.csl', apa as string);
        window.__redlinesFiles!.write('dashes.csl', dashes as string);
      },
      [bib, apa, dashes],
    );
    const open = (name: string, text: string) =>
      page.evaluate(
        ([n, t]) => window.__redlines!.openFile(n as string, t as string),
        [name, text],
      );
    const entries = page.locator('.rl-ref');

    // Pandoc's default style: the name again, as Pandoc prints it.
    await open('default.qmd', doc(''));
    await expect(entries).toHaveCount(2);
    expect(await entries.allTextContents()).toEqual([
      'Knuth, Donald E. 1984a. “Literate Programming.” The Computer Journal.',
      'Knuth, Donald E. 1984b. The TeXbook. Addison-Wesley.',
    ]);
    await page.locator('.rl-refs').scrollIntoViewIfNeeded();
    await j.shot('quarto-references-repeated-author');

    // APA: the author in every entry, the year in parentheses after it.
    await open('apa.qmd', doc('apa.csl'));
    await expect
      .poll(() => entries.allTextContents())
      .toEqual([
        'Knuth, D. E. (1984a). Literate Programming. The Computer Journal.',
        'Knuth, D. E. (1984b). The TeXbook. Addison-Wesley.',
      ]);
    await j.shot('quarto-references-apa');

    // A style that sets `subsequent-author-substitute` has its way.
    await open('dashes.qmd', doc('dashes.csl'));
    await expect
      .poll(() => entries.allTextContents())
      .toEqual([
        'Knuth, Donald E. 1984a. “Literate Programming.” The Computer Journal.',
        '———. 1984b. The TeXbook. Addison-Wesley.',
      ]);
    await j.shot('quarto-references-substitute');
  });

  test('an include’s citations are lettered with the document’s, a locator after an in-text citation is its own (#1540)', async ({
    start,
    page,
  }) => {
    const bib = `${BIB}\n\n@article{knuth1984lp,\n  author = {Knuth, Donald E.},\n  title = {Literate Programming},\n  journal = {The Computer Journal},\n  year = {1984}\n}\n`;
    const part = [
      'This paragraph comes from _part.qmd, an include. It points back to @sec-methods and @knuth1984.',
      '',
    ].join('\n');
    const doc = [
      '---',
      'title: "Citations"',
      'bibliography: refs.bib',
      '---',
      '',
      '# Methods {#sec-methods}',
      '',
      'As @knuth1984 shows, the text and the program are one, and @knuth1984lp [p. 97] says so in as many words. One key is missing from the bibliography [@nobody2001, p. 4], and a bracket that is no locator stays text: @lamport1994 [emphasis mine].',
      '',
      '{{< include _part.qmd >}}',
      '',
      'After the include.',
      '',
    ].join('\n');
    const j = await start({ tracking: false, view: 'clean' });
    await page.evaluate(
      async ([bib, part, doc]) => {
        window.__redlinesFiles!.write('refs.bib', bib as string);
        window.__redlinesFiles!.write('_part.qmd', part as string);
        await window.__redlines!.openFile('cites.qmd', doc as string);
      },
      [bib, part, doc],
    );
    await j.caretAfter('After the include.');
    const include = page.locator('.rl-include .rl-cite');
    await expect(include).toHaveCount(1);
    await expect.poll(() => cites(page)).toContain('Knuth (1984b)');
    await j.settle();
    await j.shot('quarto-citations-include');
    expect(await cites(page)).toEqual([
      'Knuth (1984b)',
      'Knuth (1984a, 97)',
      '(nobody2001?, 4)',
      'Lamport (1994)',
      'Knuth (1984b)',
    ]);
    await expect(page.locator('.cm-content').first()).toContainText('[emphasis mine]');
  });

  test('a citation and a cross-reference show where they go on hover, and ⌘-click goes there', async ({
    start,
    page,
  }) => {
    const doc = [
      DOC.trimEnd().replace(
        'It follows the work',
        'The method is in @sec-methods and the sketch is @fig-sketch. It follows the work',
      ),
      '',
      '![A pencil sketch of the red caret](sketch.png){#fig-sketch}',
      '',
      ...Array.from({ length: 30 }, (_, i) => `Filler paragraph ${i + 1}, to scroll past.\n`),
      '# References',
      '',
      '::: {#refs}',
      ':::',
      '',
    ].join('\n');
    const j = await start({ doc, file: 'cites.qmd', tracking: false, view: 'clean' });
    await page.evaluate((bib) => window.__redlinesFiles!.write('refs.bib', bib), BIB);
    await page.evaluate(() =>
      window.__redlines!.editor.view.contentDOM.dispatchEvent(
        new FocusEvent('focusin', { bubbles: true }),
      ),
    );
    await expect(page.locator('.rl-cite', { hasText: '(Knuth 1984)' })).toHaveCount(1);
    const card = page.locator('.rl-xref-card');

    // A citation: the full reference, as the list prints it.
    await j.hover(page.locator('.rl-cite', { hasText: '(Knuth 1984)' }));
    await expect(card).toContainText('Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.');
    await expect(card).toContainText('-click to go');
    await j.shot('quarto-hover-citation');

    // A cross-reference: the section's heading and its first lines.
    await j.hover(page.locator('.rl-xref', { hasText: 'Methods' }));
    await expect(card).toContainText('Methods');
    await j.shot('quarto-hover-section');

    // ⌘-click on the citation goes to its entry in the list, which is marked for a moment.
    await page.locator('.rl-cite', { hasText: '(Knuth 1984)' }).click({ modifiers: ['Meta'] });
    const found = page.locator('.rl-ref-found');
    await expect(found).toHaveAttribute('data-key', 'knuth1984');
    await expect(found).toBeInViewport();
    await j.shot('quarto-hover-went');
  });

  test('an escaped @ is text, and an escaped [ is a literal bracket (#1628)', async ({
    start,
    page,
  }) => {
    const doc = [
      DOC.trimEnd().replace(
        'It follows the work',
        'Escaped \\@sec-methods and \\[@knuth1984], not @sec-methods. It follows the work',
      ),
      '',
    ].join('\n');
    const j = await start({ doc, file: 'cites.qmd', tracking: false, view: 'clean' });
    await page.evaluate((bib) => window.__redlinesFiles!.write('refs.bib', bib), BIB);
    await page.evaluate(() =>
      window.__redlines!.editor.view.contentDOM.dispatchEvent(
        new FocusEvent('focusin', { bubbles: true }),
      ),
    );
    await expect.poll(() => cites(page)).toContain('(Knuth 1984)');
    // One reference chip (the unescaped one): `\@` is text. `\[` is a literal bracket, and the
    // citation after it is read, as pandoc reads it.
    await expect(page.locator('.rl-xref')).toHaveCount(1);
    expect(await cites(page)).toEqual([
      'Knuth (1984)',
      '(Knuth 1984)',
      '(Lamport 1994, 4; Knuth 1984)',
      'Knuth (1984)',
      '(see Knuth 1984, 33–35)',
      '(1994)',
    ]);
    await j.shot('quarto-escaped-references');
  });
});
