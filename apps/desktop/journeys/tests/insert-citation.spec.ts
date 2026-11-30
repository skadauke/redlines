// Insert Citation (#1603): a DOI or a Crossref search, a work picked, and its BibTeX entry written to
// the document's bibliography, with the citation at the caret. Crossref is answered by the page's
// route, so no journey asks the network, and none is asked until Look Up.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const item = (doi: string, title: string, family: string, given: string, year: number) => ({
  type: 'journal-article',
  title: [title],
  author: [{ given, family }],
  issued: { 'date-parts': [[year]] },
  'container-title': ['The Computer Journal'],
  volume: '27',
  page: '97–111',
  DOI: doi,
});

const KNUTH = item('10.1093/comjnl/27.2.97', 'Literate Programming', 'Knuth', 'Donald E.', 1984);
const LAMPORT = item('10.1145/1234.5678', 'How to Write a Proof', 'Lamport', 'Leslie', 1993);
const CODD = item('10.1145/362384.362685', 'A Relational Model of Data', 'Codd', 'Edgar F.', 1970);

const DOC = ['---', 'title: "Notes"', '---', '', 'Literate programming is old.', ''].join('\n');

/** Answers Crossref from the page, and counts what it was asked. */
async function crossref(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route('https://api.crossref.org/**', (route) => {
    const url = route.request().url();
    asked.push(url);
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(body),
      });
    if (url.includes('/works/10.1093')) return json({ message: KNUTH });
    if (url.includes('/works/')) return json({ message: 'Resource not found.' }, 404);
    return json({ message: { items: [KNUTH, LAMPORT, CODD] } });
  });
  return asked;
}

type Folder = { read(path: string): string | undefined };
const read = (page: Page, path: string) =>
  page.evaluate(
    (file) => (window as unknown as { __redlinesFiles: Folder }).__redlinesFiles.read(file),
    path,
  );
const doc = (page: Page) => page.evaluate(() => window.__redlines!.editor.getDoc());

test.describe('insert citation @blocks', () => {
  test('a DOI is looked up, written to a new references.bib and cited at the caret', async ({
    start,
    page,
  }) => {
    const asked = await crossref(page);
    const j = await start({ doc: DOC, file: 'notes.qmd', tracking: false, view: 'clean' });
    await j.caretAfter('is old.');
    expect(await j.menu('Citation…')).toBe(true);
    const sheet = page.locator('.rl-cite-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('textbox').fill('https://doi.org/10.1093/comjnl/27.2.97');
    // Nothing is asked until Look Up.
    expect(asked).toEqual([]);
    await j.shot('insert-citation-sheet');
    await sheet.getByRole('button', { name: 'Look Up' }).click();
    await expect(sheet.locator('.rl-cite-result')).toHaveCount(1);
    await expect(sheet.locator('.rl-cite-result')).toContainText('Literate Programming');
    await j.shot('insert-citation-doi');
    expect(asked).toEqual(['https://api.crossref.org/works/10.1093%2Fcomjnl%2F27.2.97']);
    await sheet.getByRole('button', { name: 'Insert' }).click();
    await expect(sheet).toHaveCount(0);
    const text = await doc(page);
    expect(text).toContain('bibliography: references.bib');
    expect(text).toContain('Literate programming is old. [@knuth1984]');
    const bib = await read(page, 'references.bib');
    expect(bib).toContain('@article{knuth1984,');
    expect(bib).toContain('doi = {10.1093/comjnl/27.2.97}');
    // With the caret away from it, the citation is drawn as Quarto prints it, and the list is there.
    await j.caretAfter('title');
    await expect.poll(() => page.locator('.rl-cite').allTextContents()).toEqual(['(Knuth 1984)']);
    await j.shot('insert-citation-done');
  });

  test('a search lists works to pick from, and a second work joins the first', async ({
    start,
    page,
  }) => {
    await crossref(page);
    const j = await start({ doc: DOC, file: 'notes.qmd', tracking: false, view: 'clean' });
    await page.evaluate(() =>
      window.__redlinesFiles!.write(
        'references.bib',
        '@book{knuth1984,\n  author = {Knuth, Donald E.},\n  title = {The {TeX}book},\n  year = {1984}\n}\n',
      ),
    );
    await j.caretAfter('is old.');
    await j.menu('Citation…');
    const sheet = page.locator('.rl-cite-sheet');
    await sheet.getByRole('textbox').fill('relational model of data');
    await sheet.getByRole('textbox').press('Enter');
    await expect(sheet.locator('.rl-cite-result')).toHaveCount(3);
    await expect(sheet.getByRole('button', { name: 'Insert' })).toBeDisabled();
    await sheet.locator('.rl-cite-result').nth(2).click();
    await j.shot('insert-citation-results');
    await sheet.getByRole('button', { name: 'Insert' }).click();
    await expect(sheet).toHaveCount(0);
    const bib = await read(page, 'references.bib');
    expect(bib).toContain('@book{knuth1984,');
    expect(bib).toContain('@article{codd1970,');
    expect(await doc(page)).toContain('[@codd1970]');
  });

  test('a DOI Crossref doesn’t know is said, and Escape leaves nothing behind', async ({
    start,
    page,
  }) => {
    const asked = await crossref(page);
    const j = await start({ doc: DOC, file: 'notes.qmd', tracking: false, view: 'clean' });
    await j.caretAfter('is old.');
    await j.menu('Citation…');
    const sheet = page.locator('.rl-cite-sheet');
    await sheet.getByRole('textbox').fill('10.9999/nothing');
    await sheet.getByRole('textbox').press('Enter');
    await expect(sheet.locator('.rl-cite-status')).toHaveText(
      'Crossref has no work with that DOI.',
    );
    expect(asked).toHaveLength(1);
    await j.shot('insert-citation-error');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    expect(await doc(page)).toBe(DOC);
    expect(await read(page, 'references.bib')).toBeUndefined();
  });
});
