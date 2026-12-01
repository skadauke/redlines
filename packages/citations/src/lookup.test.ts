import { describe, expect, it } from 'vitest';
import {
  bibliographyFieldEdit,
  bibtexOf,
  crossrefSearchUrl,
  crossrefWorkUrl,
  describeWork,
  doiOf,
  inlineReferenceIds,
  keyOfDoi,
  parseBibtex,
  parseCrossrefSearch,
  parseCrossrefWork,
  suggestKey,
  type TextEdit,
} from './index.ts';

const WORK = JSON.stringify({
  status: 'ok',
  message: {
    type: 'journal-article',
    title: ['Literate <i>Programming</i> &amp; Its Uses'],
    author: [
      { given: 'Donald E.', family: 'Knuth' },
      { given: 'Leslie', family: 'Lamport' },
    ],
    issued: { 'date-parts': [[1984, 5]] },
    'container-title': ['The Computer Journal'],
    volume: '27',
    issue: '2',
    page: '97–111',
    publisher: 'Oxford University Press',
    DOI: '10.1093/comjnl/27.2.97',
    URL: 'https://doi.org/10.1093/comjnl/27.2.97',
  },
});

const apply = (doc: string, edit: TextEdit | undefined) =>
  edit ? doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to) : doc;
const withField = (doc: string, file = 'references.bib') =>
  apply(doc, bibliographyFieldEdit(doc, file));

describe('a DOI as a person writes it (#1603)', () => {
  it('finds it bare, with doi:, or in an address', () => {
    for (const text of [
      '10.1093/comjnl/27.2.97',
      ' doi: 10.1093/comjnl/27.2.97 ',
      'https://doi.org/10.1093/comjnl/27.2.97',
      'https://dx.doi.org/10.1093/comjnl/27.2.97.',
      '(10.1093/comjnl/27.2.97)',
    ]) {
      expect(doiOf(text), text).toBe('10.1093/comjnl/27.2.97');
    }
    // A link's query and fragment are no part of the DOI.
    expect(doiOf('https://doi.org/10.1234/x.y?utm_source=a&b=c#top')).toBe('10.1234/x.y');
    expect(doiOf('literate programming')).toBeUndefined();
    expect(doiOf('10.12/x')).toBeUndefined();
  });

  it('asks Crossref and no other host', () => {
    expect(crossrefWorkUrl('10.1002/(SICI)1097')).toBe(
      'https://api.crossref.org/works/10.1002%2F(SICI)1097',
    );
    expect(crossrefSearchUrl('knuth literate programming 1984')).toMatch(
      /^https:\/\/api\.crossref\.org\/works\?query\.bibliographic=knuth%20literate%20programming%201984&rows=6&select=/,
    );
  });
});

describe('a Crossref answer as a work and a BibTeX entry (#1603)', () => {
  it('reads a work, with its title cleaned of markup', () => {
    const work = parseCrossrefWork(WORK);
    expect(work).toMatchObject({
      type: 'journal-article',
      title: 'Literate Programming & Its Uses',
      year: '1984',
      container: 'The Computer Journal',
      pages: '97–111',
      doi: '10.1093/comjnl/27.2.97',
    });
    expect(work?.authors).toEqual([
      { family: 'Knuth', given: 'Donald E.' },
      { family: 'Lamport', given: 'Leslie' },
    ]);
    expect(parseCrossrefWork('not json')).toBeUndefined();
    expect(parseCrossrefWork('{"message":{"title":[]}}')).toBeUndefined();
  });

  it('writes an entry that the bibliography reader reads back', () => {
    const work = parseCrossrefWork(WORK)!;
    const text = bibtexOf('knuth1984', work);
    expect(text).toBe(
      [
        '@article{knuth1984,',
        '  author = {Knuth, Donald E. and Lamport, Leslie},',
        '  title = {{Literate Programming \\& Its Uses}},',
        '  journal = {The Computer Journal},',
        '  volume = {27},',
        '  number = {2},',
        '  pages = {97--111},',
        '  publisher = {Oxford University Press},',
        '  year = {1984},',
        '  doi = {10.1093/comjnl/27.2.97}',
        '}',
        '',
      ].join('\n'),
    );
    const back = parseBibtex(text).get('knuth1984');
    expect(back).toMatchObject({ year: '1984', doi: '10.1093/comjnl/27.2.97', type: 'article' });
    expect(back?.authors).toHaveLength(2);
  });

  it('writes a chapter, a book and an organization as BibTeX does', () => {
    const chapter = parseCrossrefWork(
      JSON.stringify({
        message: {
          type: 'book-chapter',
          title: ['Notes'],
          author: [{ name: 'World Health Organization' }],
          issued: { 'date-parts': [[2020]] },
          'container-title': ['Memoirs'],
          DOI: '10.1/x.y',
        },
      }),
    )!;
    expect(bibtexOf('who2020', chapter)).toContain('@incollection{who2020,');
    expect(bibtexOf('who2020', chapter)).toContain('author = {{World Health Organization}}');
    expect(bibtexOf('who2020', chapter)).toContain('booktitle = {Memoirs}');
    expect(bibtexOf('b', { ...chapter, type: 'book', container: undefined })).toMatch(/^@book\{b,/);
  });

  it('keeps braces in pairs and escapes a backslash, so that no value closes its field early', () => {
    const work = parseCrossrefWork(
      JSON.stringify({
        message: {
          type: 'journal-article',
          title: ['Sets {A and \\'],
          author: [{ given: 'Ann', family: 'O{b}rien' }],
          issued: { 'date-parts': [[2001]] },
        },
      }),
    )!;
    const text = bibtexOf('k', work);
    expect(text).toContain('title = {{Sets A and \\textbackslash{}}}');
    expect(text).toContain('author = {O{b}rien, Ann}');
    // The entry still reads back as one.
    expect(parseBibtex(text).get('k')?.year).toBe('2001');
  });

  it('reads a search and says what each result is', () => {
    const item = (JSON.parse(WORK) as { message: unknown }).message;
    const found = parseCrossrefSearch(JSON.stringify({ message: { items: [item, {}, item] } }));
    expect(found).toHaveLength(2);
    expect(describeWork(found[0]!)).toEqual({
      title: 'Literate Programming & Its Uses',
      detail: 'Knuth and Lamport, 1984, The Computer Journal',
    });
    expect(parseCrossrefSearch('{}')).toEqual([]);
  });
});

describe('the key of a new entry (#1603)', () => {
  const work = parseCrossrefWork(WORK)!;

  it('is the first author and the year, then a title word, then letters', () => {
    expect(suggestKey(work, new Set())).toBe('knuth1984');
    expect(suggestKey(work, new Set(['knuth1984']))).toBe('knuth1984literate');
    expect(suggestKey(work, new Set(['knuth1984', 'knuth1984literate']))).toBe(
      'knuth1984literatea',
    );
    const many = new Set(['knuth1984', 'knuth1984literate']);
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') many.add(`knuth1984literate${letter}`);
    expect(suggestKey(work, many)).toBe('knuth1984literateaa');
  });

  it('folds accents, takes the last word of a family name, and falls back to the title', () => {
    expect(
      suggestKey({ ...work, authors: [{ family: 'Müller-Ñandú Çelik' }], year: '2001' }, new Set()),
    ).toBe('celik2001');
    expect(suggestKey({ ...work, authors: [], title: 'The Mythical Man-Month' }, new Set())).toBe(
      'mythical1984',
    );
    expect(suggestKey({ ...work, authors: [], title: '', year: undefined }, new Set())).toBe(
      'cite',
    );
  });

  it('keeps the letters that don’t decompose, and those of other scripts', () => {
    expect(suggestKey({ ...work, authors: [{ family: 'Straße' }], year: '2020' }, new Set())).toBe(
      'strasse2020',
    );
    expect(
      suggestKey({ ...work, authors: [{ family: 'Łukasiewicz' }], year: '1920' }, new Set()),
    ).toBe('lukasiewicz1920');
    expect(suggestKey({ ...work, authors: [{ family: 'Søren' }], year: '1999' }, new Set())).toBe(
      'soren1999',
    );
    expect(suggestKey({ ...work, authors: [{ family: '王' }], year: '2020' }, new Set())).toBe(
      '王2020',
    );
  });

  it('reads the ids of an inline references: block', () => {
    const doc =
      '---\ntitle: T\nreferences:\n- id: kn1984\n  title: A\n- id: "lee2019"\nnext: 1\n- id: no\n---\n';
    expect(inlineReferenceIds(doc)).toEqual(['kn1984', 'lee2019']);
    expect(inlineReferenceIds('no front matter')).toEqual([]);
  });

  it('knows a work that the bibliography has by its DOI', () => {
    const bib = parseBibtex(
      '@article{k, title = {T}, doi = {10.1093/COMJNL/27.2.97}, year = {1984}}',
    );
    expect(keyOfDoi(bib, 'https://doi.org/10.1093/comjnl/27.2.97')).toBe('k');
    expect(keyOfDoi(bib, '10.5/none')).toBeUndefined();
  });
});

describe('the bibliography field of a document (#1603)', () => {
  it('adds the line to the front matter, or a front matter of its own', () => {
    expect(withField('---\ntitle: T\n---\n\nText\n')).toBe(
      '---\ntitle: T\nbibliography: references.bib\n---\n\nText\n',
    );
    expect(withField('Text\n')).toBe('---\nbibliography: references.bib\n---\n\nText\n');
    expect(withField('---\n---\nText', 'r.bib')).toBe('---\nbibliography: r.bib\n---\nText');
    expect(withField('---\r\ntitle: T\r\n---\r\nText', 'r.bib')).toBe(
      '---\r\ntitle: T\r\nbibliography: r.bib\r\n---\r\nText',
    );
  });

  it('leaves a document that names a bibliography alone', () => {
    expect(bibliographyFieldEdit('---\nbibliography: x.bib\n---\nText', 'r.bib')).toBeUndefined();
    expect(bibliographyFieldEdit('---\nbibliography:\n  - x.bib\n---\n', 'r.bib')).toBeUndefined();
    // Text that says it after the front matter is no field of it.
    expect(bibliographyFieldEdit('---\ntitle: T\n---\nbibliography: x', 'r.bib')).toBeDefined();
  });
});
