import { describe, expect, it } from 'vitest';
import { addWork, findWorks, prepareWork } from './citation-insert.ts';

const KNUTH = {
  type: 'journal-article',
  title: ['Literate Programming'],
  author: [{ given: 'Donald E.', family: 'Knuth' }],
  issued: { 'date-parts': [[1984]] },
  DOI: '10.1093/comjnl/27.2.97',
};

/** A folder in memory: the files by path, with what Insert Citation asks of the host. */
function folder(files: Record<string, string> = {}) {
  const asked: string[] = [];
  const written: [string, string][] = [];
  const host = {
    lookupCitation: (url: string) => {
      asked.push(url);
      return Promise.resolve(
        JSON.stringify(
          url.includes('/works/')
            ? { message: KNUTH }
            : { message: { items: [KNUTH, { ...KNUTH, DOI: '10.1/other' }] } },
        ),
      );
    },
    readNamed: (path: string) => {
      const name = path.replace('/proj/', '');
      return name in files ? Promise.resolve(files[name] ?? '') : Promise.reject(new Error('none'));
    },
    appendBibliography: (path: string, text: string) => {
      written.push([path, text]);
      const name = path.replace('/proj/', '');
      files[name] = `${files[name] ?? ''}${text}`;
      return Promise.resolve();
    },
  };
  return { host, asked, written, files };
}

const resolve = (path: string) => (path.startsWith('..') ? null : `/proj/${path}`);

describe('looking a work up (#1603)', () => {
  it('asks for a DOI by itself, and searches for words', async () => {
    const { host, asked } = folder();
    expect(await findWorks(host, '  ')).toEqual([]);
    expect(asked).toEqual([]);
    const one = await findWorks(host, 'doi: 10.1093/comjnl/27.2.97');
    expect(one).toHaveLength(1);
    expect(asked).toEqual(['https://api.crossref.org/works/10.1093%2Fcomjnl%2F27.2.97']);
    expect(await findWorks(host, 'literate programming')).toHaveLength(2);
    expect(asked[1]).toContain('/works?query.bibliographic=literate%20programming');
  });
});

describe('looking a work up in DataCite or PubMed (#1603)', () => {
  const DATACITE = JSON.stringify({
    data: {
      attributes: {
        doi: '10.5281/zenodo.1',
        titles: [{ title: 'A Dataset' }],
        creators: [{ familyName: 'Ada', givenName: 'Lovelace' }],
        publicationYear: 2020,
        types: { bibtex: 'misc' },
      },
    },
  });
  const SUMMARY = JSON.stringify({
    result: {
      uids: ['7'],
      '7': { uid: '7', title: 'Found.', pubdate: '2001', authors: [{ name: 'Lee K' }] },
    },
  });
  /** A host that answers by the service asked, and keeps what it was asked. */
  const services = () => {
    const asked: string[] = [];
    const host = {
      lookupCitation: (url: string) => {
        asked.push(url);
        if (url.includes('datacite')) return Promise.resolve(DATACITE);
        if (url.includes('esearch')) {
          return Promise.resolve('{"esearchresult":{"idlist":["7"]}}');
        }
        return Promise.resolve(SUMMARY);
      },
    };
    return { host, asked };
  };

  it('asks DataCite for a DOI, and nothing else', async () => {
    const { host, asked } = services();
    const [work] = await findWorks(host, 'https://doi.org/10.5281/zenodo.1', 'datacite');
    expect(work).toMatchObject({ title: 'A Dataset', year: '2020', doi: '10.5281/zenodo.1' });
    expect(asked).toEqual(['https://api.datacite.org/dois/10.5281%2Fzenodo.1']);
  });

  it('searches DataCite for words', async () => {
    const { host, asked } = services();
    await findWorks(host, 'a dataset', 'datacite');
    expect(asked).toEqual(['https://api.datacite.org/dois?query=a%20dataset&page%5Bsize%5D=6']);
  });

  it('says DataCite has no such DOI where its answer holds no work', async () => {
    const host = { lookupCitation: () => Promise.resolve('{"data":null}') };
    await expect(findWorks(host, '10.5281/zenodo.9', 'datacite')).rejects.toThrow(
      'DataCite has no work with that DOI.',
    );
  });

  it('searches PubMed and then asks for the summaries of the numbers it lists', async () => {
    const { host, asked } = services();
    const found = await findWorks(host, 'lee 2001', 'pubmed');
    expect(found).toMatchObject([{ title: 'Found', pmid: '7' }]);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain('/esearch.fcgi?db=pubmed&retmode=json&retmax=6&term=lee%202001');
    expect(asked[1]).toContain('/esummary.fcgi?db=pubmed&retmode=json&id=7');
  });

  it('takes a PubMed number straight to its summary, and finds a DOI by its article id', async () => {
    const a = services();
    await findWorks(a.host, 'PMID: 7', 'pubmed');
    expect(a.asked).toHaveLength(1);
    expect(a.asked[0]).toContain('/esummary.fcgi');
    const b = services();
    const [work] = await findWorks(b.host, '10.1000/xyz', 'pubmed');
    expect(b.asked[0]).toContain('term=%2210.1000%2Fxyz%22%5BAID%5D');
    expect(work?.doi).toBe('10.1000/xyz');
  });

  it('finds nothing without a second question when PubMed lists no number', async () => {
    const asked: string[] = [];
    const host = {
      lookupCitation: (url: string) => {
        asked.push(url);
        return Promise.resolve('{"esearchresult":{"idlist":[]}}');
      },
    };
    expect(await findWorks(host, 'no such thing', 'pubmed')).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  it('sends a PubMed number to PubMed, not to the services that would search for it as words', async () => {
    const { host, asked } = services();
    await expect(findWorks(host, '31452104', 'crossref')).rejects.toThrow(/Choose PubMed/);
    await expect(findWorks(host, '31452104', 'datacite')).rejects.toThrow(/Choose PubMed/);
    expect(asked).toEqual([]);
  });
});

describe('adding a work to the bibliography (#1603)', () => {
  it('writes references.bib and the field of a document with no bibliography', async () => {
    const f = folder();
    const [work] = await findWorks(f.host, '10.1093/comjnl/27.2.97');
    const doc = '---\ntitle: T\n---\n\nText\n';
    const added = await addWork({ host: f.host, text: () => doc, resolve }, work!);
    expect(added).toMatchObject({ key: 'knuth1984', file: 'references.bib', reused: false });
    expect(added.field?.insert).toBe('bibliography: references.bib\n');
    expect(f.written).toHaveLength(1);
    expect(f.written[0]?.[0]).toBe('/proj/references.bib');
    expect(f.written[0]?.[1]).toContain('@article{knuth1984,');
  });

  it('writes the first .bib the front matter names, under a key that file and the others lack', async () => {
    const f = folder({
      'a.bib': '@book{knuth1984, title = {T}, year = {1984}}',
      'b.bib': '@book{knuth1984literate, title = {U}, year = {1984}}',
    });
    const [work] = await findWorks(f.host, '10.1093/comjnl/27.2.97');
    const doc = '---\nbibliography: [a.bib, b.bib]\n---\n\nText\n';
    const added = await addWork({ host: f.host, text: () => doc, resolve }, work!);
    expect(added.key).toBe('knuth1984literatea');
    expect(added.field).toBeUndefined();
    expect(f.written[0]?.[0]).toBe('/proj/a.bib');
  });

  it('cites a work the bibliography has already, by its DOI, and writes nothing', async () => {
    const f = folder({
      'refs.bib': '@article{kn, title = {Literate}, year = {1984}, doi = {10.1093/comjnl/27.2.97}}',
    });
    const [work] = await findWorks(f.host, '10.1093/comjnl/27.2.97');
    const doc = '---\nbibliography: refs.bib\n---\n';
    const added = await addWork({ host: f.host, text: () => doc, resolve }, work!);
    expect(added).toMatchObject({ key: 'kn', reused: true });
    expect(f.written).toEqual([]);
  });

  it('refuses a bibliography it can’t write, with a line to show', async () => {
    const f = folder();
    const [work] = await findWorks(f.host, '10.1093/comjnl/27.2.97');
    await expect(
      addWork({ host: f.host, text: () => '---\nbibliography: ../x.bib\n---\n', resolve }, work!),
    ).rejects.toThrow('outside the project');
    await expect(
      addWork({ host: f.host, text: () => '---\nbibliography: refs.json\n---\n', resolve }, work!),
    ).rejects.toThrow('BibTeX');
    expect(f.written).toEqual([]);
  });

  it('writes nothing until it is told to, so that a refused citation leaves no entry (#1603)', async () => {
    const f = folder();
    const [work] = await findWorks(f.host, '10.1093/comjnl/27.2.97');
    const prepared = await prepareWork({ host: f.host, text: () => 'Text\n', resolve }, work!);
    expect(prepared.key).toBe('knuth1984');
    expect(f.written).toEqual([]);
    await prepared.write();
    expect(f.written).toHaveLength(1);
  });

  it('takes a key from CSL JSON bibliographies and an inline references: too (#1603)', async () => {
    const f = folder({
      'a.bib': '@book{x, title = {T}}',
      'b.json': JSON.stringify([{ id: 'knuth1984', type: 'book', title: 'T' }]),
    });
    const [work] = await findWorks(f.host, '10.1093/comjnl/27.2.97');
    const doc =
      '---\nbibliography: [a.bib, b.json]\nreferences:\n- id: knuth1984literate\n  title: U\n---\n';
    const added = await addWork({ host: f.host, text: () => doc, resolve }, work!);
    expect(added.key).toBe('knuth1984literatea');
  });
});

describe('the addresses a tab may ask (#1603)', () => {
  it('takes the three lookups, and no address that a browser would read as another', async () => {
    const { citationService } = await import('./host.ts');
    expect(citationService('https://api.crossref.org/works/10.1%2Fx')).toBe('Crossref');
    expect(citationService('https://api.datacite.org/dois?query=a')).toBe('DataCite');
    expect(
      citationService('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed'),
    ).toBe('PubMed');
    for (const url of [
      'https://api.crossref.org/works/../members',
      'https://api.crossref.org/works/%2e%2e/members',
      'https://api.crossref.org/worksheet',
      'https://api.crossref.org:8443/works',
      'https://user@api.crossref.org/works',
      'http://api.crossref.org/works',
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?id=1',
      'not an address',
    ]) {
      expect(citationService(url), url).toBeNull();
    }
  }, 60_000);
});
