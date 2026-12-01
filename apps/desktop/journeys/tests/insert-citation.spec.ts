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

  test('DataCite and PubMed are asked only when chosen, and each answers in its own words', async ({
    start,
    page,
  }) => {
    const asked = await crossref(page);
    const other: string[] = [];
    const json = (route: import('@playwright/test').Route, body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(body),
      });
    await page.route('https://api.datacite.org/**', (route) => {
      other.push(route.request().url());
      return json(route, {
        data: {
          attributes: {
            doi: '10.5281/zenodo.3233133',
            creators: [{ familyName: 'Saleh', givenName: 'Muh. Darman' }],
            titles: [{ title: 'Mesh networks with HWMP' }],
            publisher: 'Zenodo',
            publicationYear: 2019,
            types: { bibtex: 'article' },
            container: { title: 'Zenodo Notes' },
          },
        },
      });
    });
    await page.route('https://eutils.ncbi.nlm.nih.gov/**', (route) => {
      const url = route.request().url();
      other.push(url);
      if (url.includes('esearch')) return json(route, { esearchresult: { idlist: ['31452104'] } });
      return json(route, {
        result: {
          uids: ['31452104'],
          '31452104': {
            uid: '31452104',
            pubdate: '2019 Aug',
            title: 'Molegro Virtual Docker for Docking.',
            authors: [{ name: 'Bitencourt-Ferreira G', authtype: 'Author' }],
            fulljournalname: 'Methods in molecular biology (Clifton, N.J.)',
            volume: '2053',
            pages: '149-167',
            articleids: [{ idtype: 'doi', value: '10.1007/978-1-4939-9752-7_10' }],
          },
        },
      });
    });
    const j = await start({ doc: DOC, file: 'notes.qmd', tracking: false, view: 'clean' });
    await j.caretAfter('is old.');
    await j.menu('Citation…');
    const sheet = page.locator('.rl-cite-sheet');
    await expect(sheet.getByRole('radio', { name: 'Crossref' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await j.shot('insert-citation-sources');
    // DataCite, by a DOI.
    await sheet.getByRole('radio', { name: 'DataCite' }).click();
    await sheet.getByRole('textbox').fill('10.5281/zenodo.3233133');
    expect(other).toEqual([]);
    await sheet.getByRole('textbox').press('Enter');
    await expect(sheet.locator('.rl-cite-result')).toContainText('Mesh networks with HWMP');
    await j.shot('insert-citation-datacite');
    expect(other).toEqual(['https://api.datacite.org/dois/10.5281%2Fzenodo.3233133']);
    await sheet.getByRole('button', { name: 'Insert' }).click();
    await expect(sheet).toHaveCount(0);
    expect(await read(page, 'references.bib')).toContain('@article{saleh2019,');
    // PubMed, by words: a search, and then the summaries of what it lists.
    await j.caretAfter('[@saleh2019]');
    await j.menu('Citation…');
    await sheet.getByRole('radio', { name: 'PubMed' }).click();
    await sheet.getByRole('textbox').fill('molegro docking');
    await sheet.getByRole('textbox').press('Enter');
    await expect(sheet.locator('.rl-cite-result')).toContainText('Molegro Virtual Docker');
    await j.shot('insert-citation-pubmed');
    await sheet.getByRole('button', { name: 'Insert' }).click();
    await expect(sheet).toHaveCount(0);
    const bib = await read(page, 'references.bib');
    expect(bib).toContain('@article{bitencourt-ferreira2019,');
    expect(bib).toContain('pmid = {31452104}');
    expect(bib).toContain('journal = {Methods in molecular biology}');
    // Crossref was never asked.
    expect(asked).toEqual([]);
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

  test('with Track Changes on, the citation is a tracked insertion and the entry is written once it is in', async ({
    start,
    page,
  }) => {
    await crossref(page);
    const j = await start({ doc: DOC, file: 'notes.qmd', tracking: true, view: 'redlines' });
    await j.caretAfter('is old.');
    await j.menu('Citation…');
    const sheet = page.locator('.rl-cite-sheet');
    await sheet.getByRole('textbox').fill('10.1093/comjnl/27.2.97');
    await sheet.getByRole('textbox').press('Enter');
    await expect(sheet.locator('.rl-cite-result')).toHaveCount(1);
    await sheet.getByRole('button', { name: 'Insert' }).click();
    await expect(sheet).toHaveCount(0);
    // The citation is the person's own tracked insertion, whatever is said of the front matter.
    await expect.poll(() => doc(page)).toMatch(/<!--ins [^>]*-->\s?\[@knuth1984\]/);
    expect(await read(page, 'references.bib')).toContain('@article{knuth1984,');
    // The front matter can't be tracked: the editor asks, as it does for any such edit.
    const ask = page.getByRole('alertdialog', { name: /can't be tracked/ });
    await expect(ask).toBeVisible();
    await j.shot('insert-citation-tracked-ask');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    // Declined: the citation and its entry stay, and the line the front matter lacks is said.
    expect(await doc(page)).not.toContain('bibliography:');
    expect(await doc(page)).toContain('[@knuth1984]');
    await expect(page.locator('.rl-notice')).toContainText('bibliography: references.bib');
    await j.shot('insert-citation-tracked-declined');
  });

  test('with Track Changes on and a bibliography named, the citation is tracked and nothing is asked', async ({
    start,
    page,
  }) => {
    await crossref(page);
    const named = DOC.replace('title: "Notes"', 'title: "Notes"\nbibliography: refs.bib');
    const j = await start({ doc: named, file: 'notes.qmd', tracking: true, view: 'redlines' });
    await page.evaluate(() =>
      (
        window as unknown as { __redlinesFiles: { write(p: string, t: string): void } }
      ).__redlinesFiles.write('refs.bib', '@book{x, title = {T}}\n'),
    );
    await j.caretAfter('is old.');
    await j.menu('Citation…');
    const sheet = page.locator('.rl-cite-sheet');
    await sheet.getByRole('textbox').fill('10.1093/comjnl/27.2.97');
    await sheet.getByRole('textbox').press('Enter');
    await expect(sheet.locator('.rl-cite-result')).toHaveCount(1);
    await sheet.getByRole('button', { name: 'Insert' }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => doc(page)).toMatch(/<!--ins [^>]*-->\s?\[@knuth1984\]/);
    expect(await read(page, 'refs.bib')).toContain('@article{knuth1984,');
    await expect(page.getByRole('alertdialog', { name: /can't be tracked/ })).toHaveCount(0);
  });
});
