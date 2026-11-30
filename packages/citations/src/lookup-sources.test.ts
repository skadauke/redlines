import { describe, expect, it } from 'vitest';
import {
  bibtexOf,
  dataciteSearchUrl,
  dataciteWorkUrl,
  parseCrossrefWork,
  parseDataciteSearch,
  parseDataciteWork,
  parsePubmedSearch,
  parsePubmedSummary,
  pmidOf,
  pubmedDoiTerm,
  pubmedSearchUrl,
  pubmedSummaryUrl,
} from './index.ts';

const DATACITE = JSON.stringify({
  data: {
    id: '10.5281/zenodo.3233133',
    type: 'dois',
    attributes: {
      doi: '10.5281/zenodo.3233133',
      creators: [
        { name: 'Muh. Darman Saleh', nameType: 'Personal' },
        { name: 'Gonçalves, Caio', givenName: 'Caio', familyName: 'Gonçalves' },
        { name: 'Zenodo Team', nameType: 'Organizational' },
      ],
      titles: [{ title: 'Mesh <i>networks</i> &amp; routing' }],
      publisher: 'Zenodo',
      publicationYear: 2019,
      container: { title: 'A Journal', volume: '4', issue: '2', firstPage: '10', lastPage: '19' },
      types: { bibtex: 'article', resourceTypeGeneral: 'Text' },
      url: 'https://zenodo.org/record/3233134',
    },
  },
});

const PUBMED = JSON.stringify({
  result: {
    uids: ['31452104', '1'],
    '31452104': {
      uid: '31452104',
      pubdate: '2019 Jan 5',
      source: 'Methods Mol Biol',
      authors: [
        { name: 'Bitencourt-Ferreira G', authtype: 'Author' },
        { name: 'de Azevedo WF Jr', authtype: 'Author' },
        { name: 'The Consortium', authtype: 'CollectiveName' },
      ],
      title: 'Molegro Virtual Docker for Docking.',
      volume: '2053',
      issue: '',
      pages: '149-167',
      articleids: [
        { idtype: 'pubmed', value: '31452104' },
        { idtype: 'doi', value: '10.1007/978-1-4939-9752-7_10' },
      ],
      fulljournalname: 'Methods in molecular biology (Clifton, N.J.)',
    },
    '1': { uid: '1', pubdate: '1975', title: 'Without a DOI.', source: 'Biochem J', authors: [] },
  },
});

describe('a DataCite answer as a work (#1603)', () => {
  it('asks DataCite and no other host', () => {
    expect(dataciteWorkUrl('10.5281/zenodo.3233133')).toBe(
      'https://api.datacite.org/dois/10.5281%2Fzenodo.3233133',
    );
    expect(dataciteSearchUrl(' zenodo mesh ')).toBe(
      'https://api.datacite.org/dois?query=zenodo%20mesh&page%5Bsize%5D=6',
    );
  });

  it('reads the people, the title, the kind and the place', () => {
    const work = parseDataciteWork(DATACITE);
    expect(work).toMatchObject({
      type: 'journal-article',
      title: 'Mesh networks & routing',
      year: '2019',
      container: 'A Journal',
      volume: '4',
      issue: '2',
      pages: '10--19',
      publisher: 'Zenodo',
      doi: '10.5281/zenodo.3233133',
      url: 'https://zenodo.org/record/3233134',
    });
    // A person written `Given Family` is split at the last word; a split name is kept as it is;
    // an organization is one name.
    expect(work?.authors).toEqual([
      { family: 'Saleh', given: 'Muh. Darman' },
      { family: 'Gonçalves', given: 'Caio' },
      { family: 'Zenodo Team' },
    ]);
    expect(bibtexOf('saleh2019', work!)).toContain('author = {Saleh, Muh. Darman and');
  });

  it('reads a search, and nothing from an answer that isn’t one', () => {
    const list = JSON.stringify({
      data: [(JSON.parse(DATACITE) as { data: unknown }).data, { attributes: {} }],
    });
    expect(parseDataciteSearch(list)).toHaveLength(1);
    expect(parseDataciteSearch('not json')).toEqual([]);
    expect(parseDataciteWork('{"errors":[{"status":"404"}]}')).toBeUndefined();
  });
});

describe('a PubMed answer as a work (#1603)', () => {
  it('asks the E-utilities and no other host', () => {
    expect(pubmedSearchUrl('knuth "literate" programming')).toBe(
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=6&term=knuth%20%22literate%22%20programming',
    );
    expect(pubmedDoiTerm('10.1007/x')).toBe('"10.1007/x"[AID]');
    // Only digits go into the address of the summaries.
    expect(pubmedSummaryUrl(['31452104', '5&x=1', '1'])).toBe(
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=31452104,1',
    );
  });

  it('reads a PubMed number as it is typed, and nothing else for one', () => {
    for (const text of [
      '31452104',
      ' PMID: 31452104 ',
      'pmid31452104',
      'https://pubmed.ncbi.nlm.nih.gov/31452104/',
      'https://pubmed.ncbi.nlm.nih.gov/31452104/?from_term=x',
      'https://www.ncbi.nlm.nih.gov/pubmed/31452104',
    ]) {
      expect(pmidOf(text), text).toBe('31452104');
    }
    expect(pmidOf('1984 literate programming')).toBeUndefined();
    expect(pmidOf('10.1093/comjnl/27.2.97')).toBeUndefined();
    expect(pmidOf('https://example.com/pubmed/31452104')).toBeUndefined();
  });

  it('reads the numbers a search lists', () => {
    expect(parsePubmedSearch('{"esearchresult":{"idlist":["1","22"]}}')).toEqual(['1', '22']);
    expect(parsePubmedSearch('{"esearchresult":{}}')).toEqual([]);
    expect(parsePubmedSearch('nope')).toEqual([]);
  });

  it('reads authors as family and initials, the journal, the year and the DOI', () => {
    const [work, bare] = parsePubmedSummary(PUBMED);
    expect(work).toMatchObject({
      type: 'journal-article',
      title: 'Molegro Virtual Docker for Docking',
      year: '2019',
      container: 'Methods in molecular biology',
      volume: '2053',
      pages: '149-167',
      doi: '10.1007/978-1-4939-9752-7_10',
      pmid: '31452104',
    });
    expect(work?.authors).toEqual([
      { family: 'Bitencourt-Ferreira', given: 'G.' },
      { family: 'de Azevedo', given: 'W. F.' },
    ]);
    // A work with no DOI is cited by its PubMed page.
    expect(bare).toMatchObject({ pmid: '1', url: 'https://pubmed.ncbi.nlm.nih.gov/1/' });
    expect(bare?.doi).toBeUndefined();
    expect(parsePubmedSummary('{}')).toEqual([]);
  });

  it('writes an entry with its PubMed number and no address where there is a DOI', () => {
    const [work, bare] = parsePubmedSummary(PUBMED);
    const entry = bibtexOf('bitencourtferreira2019', work!);
    expect(entry).toContain('@article{bitencourtferreira2019,');
    expect(entry).toContain('author = {Bitencourt-Ferreira, G. and de Azevedo, W. F.}');
    expect(entry).toContain('journal = {Methods in molecular biology}');
    expect(entry).toContain('pmid = {31452104}');
    expect(entry).not.toContain('url =');
    expect(bibtexOf('anon1975', bare!)).toContain('url = {https://pubmed.ncbi.nlm.nih.gov/1/}');
  });
});

describe('what a service’s text can do to the entry (#1603)', () => {
  const evil = {
    doi: '10.5281/zenodo.1}, note = {pwn',
    url: 'javascript:alert(1)}, x = {',
  };

  it('leaves out a DOI, an address or a number that is not one, and escapes the rest', () => {
    const work = {
      type: 'misc',
      title: 'T {x} \\ y',
      authors: [],
      editors: [],
      container: 'C}, evil = {',
      ...evil,
      pmid: '12}',
    };
    const entry = bibtexOf('k', work);
    expect(entry).not.toMatch(/doi =|url =|pmid =|note|javascript/);
    expect(entry).toContain('howpublished = {C, evil =}');
    expect(entry).toContain('title = {{T {x} \\textbackslash{} y}}');
    // Real ones stay as they are.
    const good = bibtexOf('k', {
      ...work,
      doi: '10.1000/a_b(1)',
      url: 'https://example.org/a?b=c#d',
      pmid: '31452104',
    });
    expect(good).toContain('doi = {10.1000/a_b(1)}');
    expect(
      bibtexOf('k', { ...work, doi: undefined, url: 'https://example.org/a?b=c#d' }),
    ).toContain('url = {https://example.org/a?b=c#d}');
    expect(good).toContain('pmid = {31452104}');
    expect(bibtexOf('k', { ...work, doi: undefined, url: 'https://x.org/"a"' })).not.toContain(
      'url =',
    );
  });

  it('holds for a DataCite record and a Crossref one', () => {
    const datacite = parseDataciteWork(
      JSON.stringify({ data: { attributes: { titles: [{ title: 'T' }], ...evil } } }),
    );
    expect(bibtexOf('k', datacite!)).not.toMatch(/doi =|url =|note|javascript/);
    const crossref = parseCrossrefWork(
      JSON.stringify({ message: { title: ['T'], DOI: evil.doi, URL: evil.url } }),
    );
    expect(bibtexOf('k', crossref!)).not.toMatch(/doi =|url =|note|javascript/);
  });

  it('takes only a PubMed number of digits as a work’s', () => {
    const json = JSON.stringify({
      result: { uids: ['abc}', '9'], 'abc}': { title: 'Bad' }, '9': { title: 'Good' } },
    });
    expect(parsePubmedSummary(json).map((work) => work.pmid)).toEqual(['9']);
  });

  it('keeps markup out of a title, whether it was written as markup or as entities', () => {
    const work = parseDataciteWork(
      JSON.stringify({
        data: { attributes: { titles: [{ title: 'A &lt;img src=x onerror=1&gt; <b>B</b>' }] } },
      }),
    );
    expect(work?.title).toBe('A B');
  });
});

describe('what BibTeX itself reads of a stranger’s text (#1603)', () => {
  const work = { type: 'misc', title: '', authors: [], editors: [] };
  /** The braces of a value are in pairs, and no brace is escaped, which BibTeX doesn't read. */
  const paired = (text: string) => {
    let depth = 0;
    for (const char of text) {
      depth += char === '{' ? 1 : char === '}' ? -1 : 0;
      if (depth < 0) return false;
    }
    return depth === 0 && !/\\[{}]/.test(text);
  };

  it('writes a title that tries to close the field as one field', () => {
    for (const title of ['}}, note = "x"', 'a } b', 'a { b', '{{{', '}{', 'x}}\n@article{evil,']) {
      const entry = bibtexOf('k', { ...work, title });
      const value = /title = (.*),?\n/.exec(entry)?.[1] ?? entry;
      expect(paired(value), title).toBe(true);
      expect(entry.match(/^@/gm)).toHaveLength(1);
      expect(entry.match(/^ {2}\w+ =/gm)).toHaveLength(1);
    }
    // Braces that pair are kept.
    expect(bibtexOf('k', { ...work, title: 'The {TeX}book' })).toContain(
      'title = {{The {TeX}book}}',
    );
  });

  it('refuses control characters in a DOI or an address', () => {
    const entry = bibtexOf('k', {
      ...work,
      title: 'T',
      doi: '10.1000/a\u0000b',
      url: 'https://x.org/a\u0007b',
    });
    expect(entry).not.toMatch(/doi =|url =/);
    expect(bibtexOf('k', { ...work, title: 'T', doi: '10.1000/a\u0085b' })).not.toContain('doi =');
  });

  it('keeps the characters of a DOI as the DOI has them, angle brackets too', () => {
    const doi = '10.1002/(SICI)1097-4571(199806)49:8<693::AID-ASI4>3.0.CO;2-O';
    const found = parseCrossrefWork(JSON.stringify({ message: { title: ['T'], DOI: doi } }));
    expect(found?.doi).toBe(doi);
    expect(bibtexOf('k', found!)).toContain(`doi = {${doi}}`);
  });
});
