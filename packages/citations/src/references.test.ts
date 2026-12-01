import { describe, expect, it } from 'vitest';
import {
  bracketPieces,
  listOptions,
  makeContext,
  parseBracket,
  parseBibtex,
  parseCslJson,
  referenceList,
  type Run,
  type StyleName,
  type Substitute,
  substituteOfCsl,
} from './index.ts';

const BIB = `
@book{knuth1984,
  author    = {Knuth, Donald E.},
  title     = {The {TeX}book},
  publisher = {Addison-Wesley},
  year      = {1984}
}
@article{literate,
  author  = {Donald E. Knuth},
  title   = {Literate Programming},
  journal = {The Computer Journal},
  volume  = {27},
  number  = {2},
  pages   = {97--111},
  year    = {1984},
  doi     = {10.1093/comjnl/27.2.97}
}
@incollection{notes,
  author    = {Ada Lovelace},
  title     = {Notes on the Engine},
  booktitle = {Scientific Memoirs},
  editor    = {Richard Taylor},
  pages     = {666--731},
  publisher = {Richard and John E. Taylor},
  address   = {London},
  year      = {1843}
}
@book{lamport1994,
  author    = {Lamport, Leslie},
  title     = {{LaTeX}: A Document Preparation System},
  publisher = {Addison-Wesley},
  address   = {Reading, MA},
  year      = {1994}
}
@article{pair,
  author = {Ada Lovelace and Charles Babbage},
  title  = {Sketch of the Analytical Engine},
  journal = {Bibliothèque Universelle},
  year   = {1843}
}
@article{three,
  author = {Anna Berg and Hans M{\\"u}ller and Li Ng},
  title  = {Three Hands},
  journal = {Notes},
  year   = {2001}
}
@book{edited,
  editor = {Grace Hopper},
  title  = {Compilers},
  publisher = {Remington Rand},
  year   = {1952}
}
@phdthesis{thesis,
  author = {Barbara Liskov},
  title  = {A Program to Play Chess Endgames},
  school = {Stanford University},
  year   = {1968}
}
@techreport{org,
  author = {{World Health Organization}}, title = {Report}, year = {2020}
}
@misc{nodate, author = {Someone Else}, title = {Undated}, url = {https://example.org/u}}
@online{page,
  author = {Quarto Team},
  title = {Citations},
  organization = {Quarto},
  journaltitle = {Quarto},
  year = {2024},
  url = {https://quarto.org/docs/authoring/citations.html},
  urldate = {2026-11-28}
}
`;

const bib = parseBibtex(BIB);
/** The runs as Markdown says them: italics between asterisks. */
const said = (runs: Run[]) => runs.map((run) => (run.italic ? `*${run.text}*` : run.text)).join('');
const list = (
  keys: string[],
  style: StyleName = 'chicago-author-date',
  nocite: string[] = [],
  substitute?: Substitute,
) =>
  referenceList(makeContext(bib, style, keys, substitute), keys, nocite).map((each) =>
    each.label ? `[${each.label}] ${said(each.runs)}` : said(each.runs),
  );

describe('the list of works cited, Chicago author-date', () => {
  it('prints a book, an article and a chapter as Quarto does', () => {
    expect(list(['knuth1984'])).toEqual(['Knuth, Donald E. 1984. *The TeXbook*. Addison-Wesley.']);
    expect(list(['literate'])).toEqual([
      'Knuth, Donald E. 1984. “Literate Programming.” *The Computer Journal* 27 (2): 97–111. https://doi.org/10.1093/comjnl/27.2.97.',
    ]);
    expect(list(['notes'])).toEqual([
      'Lovelace, Ada. 1843. “Notes on the Engine.” In *Scientific Memoirs*, edited by Richard Taylor. London: Richard and John E. Taylor.',
    ]);
    expect(list(['lamport1994'])).toEqual([
      'Lamport, Leslie. 1994. *LaTeX: A Document Preparation System*. Reading, MA: Addison-Wesley.',
    ]);
  });

  it('prints lists of authors, editors, an organization, a thesis and a work with no date', () => {
    expect(list(['pair'])).toEqual([
      'Lovelace, Ada, and Charles Babbage. 1843. “Sketch of the Analytical Engine.” *Bibliothèque Universelle*.',
    ]);
    expect(list(['three'])).toEqual([
      'Berg, Anna, Hans Müller, and Li Ng. 2001. “Three Hands.” *Notes*.',
    ]);
    expect(list(['edited'])).toEqual(['Hopper, Grace, ed. 1952. *Compilers*. Remington Rand.']);
    expect(list(['thesis'])).toEqual([
      'Liskov, Barbara. 1968. “A Program to Play Chess Endgames.” PhD diss., Stanford University.',
    ]);
    expect(list(['org'])).toEqual(['World Health Organization. 2020. *Report*.']);
    expect(list(['nodate'])).toEqual(['Else, Someone. n.d. *Undated*. https://example.org/u.']);
    expect(list(['page'])).toEqual([
      'Team, Quarto. 2024. “Citations.” Quarto. Accessed November 28, 2026. https://quarto.org/docs/authoring/citations.html.',
    ]);
  });

  it('sorts by author and year, tells one author’s works of a year apart, and prints the author again, as Pandoc does (#1602)', () => {
    expect(list(['notes', 'literate', 'knuth1984', 'lamport1994'])).toEqual([
      'Knuth, Donald E. 1984a. “Literate Programming.” *The Computer Journal* 27 (2): 97–111. https://doi.org/10.1093/comjnl/27.2.97.',
      'Knuth, Donald E. 1984b. *The TeXbook*. Addison-Wesley.',
      'Lamport, Leslie. 1994. *LaTeX: A Document Preparation System*. Reading, MA: Addison-Wesley.',
      'Lovelace, Ada. 1843. “Notes on the Engine.” In *Scientific Memoirs*, edited by Richard Taylor. London: Richard and John E. Taylor.',
    ]);
  });

  it('uses the substitute a CSL file sets, by its rule (#1602)', () => {
    const keys = ['notes', 'literate', 'knuth1984', 'lamport1994'];
    const csl = (attrs: string) => `<style><bibliography ${attrs}><layout/></bibliography></style>`;
    const dashes = substituteOfCsl(csl('subsequent-author-substitute="———"'));
    expect(dashes).toEqual({ text: '———', rule: 'complete-all' });
    expect(list(keys, 'chicago-author-date', [], dashes)).toEqual([
      'Knuth, Donald E. 1984a. “Literate Programming.” *The Computer Journal* 27 (2): 97–111. https://doi.org/10.1093/comjnl/27.2.97.',
      '———. 1984b. *The TeXbook*. Addison-Wesley.',
      'Lamport, Leslie. 1994. *LaTeX: A Document Preparation System*. Reading, MA: Addison-Wesley.',
      'Lovelace, Ada. 1843. “Notes on the Engine.” In *Scientific Memoirs*, edited by Richard Taylor. London: Richard and John E. Taylor.',
    ]);
    const each = substituteOfCsl(
      csl('subsequent-author-substitute="--" subsequent-author-substitute-rule="complete-each"'),
    );
    expect(each?.rule).toBe('complete-each');
    expect(list(['literate', 'knuth1984'], 'chicago-author-date', [], each)[1]).toBe(
      '--. 1984b. *The TeXbook*. Addison-Wesley.',
    );
    expect(substituteOfCsl(csl('class="in-text"'))).toBeUndefined();
    expect(
      substituteOfCsl('<style><bibliography subsequent-author-substitute="">'),
    ).toBeUndefined();
  });

  it('finds the bibliography tag past a comment and a > in an attribute (#1602)', () => {
    expect(
      substituteOfCsl(
        '<!-- <bibliography x> --><style><bibliography note="a > b" subsequent-author-substitute="&amp;&gt;"><layout/></bibliography></style>',
      ),
    ).toEqual({ text: '&>', rule: 'complete-all' });
  });

  it('does not match an editor with an author of the same name (#1602)', () => {
    const mixed = parseBibtex(
      '@book{w, author = {Knuth, Donald E.}, title = {Written}, year = {1989}}\n@book{e, editor = {Knuth, Donald E.}, title = {Edited}, year = {1990}}',
    );
    const dashes: Substitute = { text: '———', rule: 'complete-all' };
    const lines = referenceList(makeContext(mixed, 'chicago-author-date', ['w', 'e'], dashes), [
      'w',
      'e',
    ]).map((each) => said(each.runs));
    expect(lines).toEqual([
      'Knuth, Donald E. 1989. *Written*.',
      'Knuth, Donald E., ed. 1990. *Edited*.',
    ]);
  });

  it('lists each work once, leaves out a key the bibliography lacks, and adds what nocite names', () => {
    expect(list(['knuth1984', 'knuth1984', 'nobody'])).toHaveLength(1);
    expect(list(['knuth1984'], 'chicago-author-date', ['org'])).toEqual([
      'Knuth, Donald E. 1984. *The TeXbook*. Addison-Wesley.',
      'World Health Organization. 2020. *Report*.',
    ]);
    expect(list([], 'chicago-author-date', ['*'])).toHaveLength(bib.size);
  });
});

describe('the list of works cited, APA and numbers', () => {
  it('prints APA’s book, article and chapter', () => {
    expect(list(['knuth1984'], 'apa')).toEqual([
      'Knuth, D. E. (1984). *The TeXbook*. Addison-Wesley.',
    ]);
    expect(list(['literate'], 'apa')).toEqual([
      'Knuth, D. E. (1984). Literate Programming. *The Computer Journal*, *27*(2), 97–111. https://doi.org/10.1093/comjnl/27.2.97',
    ]);
    expect(list(['notes'], 'apa')).toEqual([
      'Lovelace, A. (1843). Notes on the Engine. In R. Taylor (Ed.), *Scientific Memoirs* (pp. 666–731). Richard and John E. Taylor.',
    ]);
    expect(list(['pair', 'three'], 'apa')).toEqual([
      'Berg, A., Müller, H., & Ng, L. (2001). Three Hands. *Notes*.',
      'Lovelace, A., & Babbage, C. (1843). Sketch of the Analytical Engine. *Bibliothèque Universelle*.',
    ]);
    expect(list(['edited'], 'apa')).toEqual([
      'Hopper, G. (Ed.). (1952). *Compilers*. Remington Rand.',
    ]);
  });

  it('prints the author in every APA entry, year in parentheses after it (#1602)', () => {
    expect(list(['literate', 'knuth1984'], 'apa')).toEqual([
      'Knuth, D. E. (1984a). Literate Programming. *The Computer Journal*, *27*(2), 97–111. https://doi.org/10.1093/comjnl/27.2.97',
      'Knuth, D. E. (1984b). *The TeXbook*. Addison-Wesley.',
    ]);
    expect(list(['org'], 'apa')).toEqual(['World Health Organization. (2020). *Report*.']);
    expect(
      list(['literate', 'knuth1984'], 'apa', [], { text: '———', rule: 'complete-all' })[1],
    ).toBe('———. (1984b). *The TeXbook*. Addison-Wesley.');
  });

  it('puts the title first, ahead of the year, where an APA work has no author (#1602)', () => {
    const anon = parseBibtex(
      '@book{anon, title = {Unsigned Work}, year = {2001}, publisher = {Press}}',
    );
    const runs = referenceList(makeContext(anon, 'apa', ['anon']), ['anon'])[0]?.runs ?? [];
    expect(said(runs)).toBe('*Unsigned Work*. (2001). Press.');
  });

  it('numbers the works in the order they are first cited', () => {
    expect(list(['literate', 'knuth1984'], 'numeric')).toEqual([
      '[1] D. E. Knuth, “Literate Programming,” *The Computer Journal*, vol. 27, no. 2, pp. 97–111, 1984, doi: 10.1093/comjnl/27.2.97.',
      '[2] D. E. Knuth, *The TeXbook*. Addison-Wesley, 1984.',
    ]);
    expect(list(['notes'], 'numeric')).toEqual([
      '[1] A. Lovelace, “Notes on the Engine,” in *Scientific Memoirs*, R. Taylor, Ed., London: Richard and John E. Taylor, 1843, pp. 666–731.',
    ]);
  });
});

describe('a CSL JSON entry', () => {
  it('has the same facts as a BibTeX one', () => {
    const json = parseCslJson(
      JSON.stringify([
        {
          id: 'literate',
          type: 'article-journal',
          author: [{ family: 'Knuth', given: 'Donald E.' }],
          title: 'Literate Programming',
          'container-title': 'The Computer Journal',
          volume: 27,
          issue: '2',
          page: '97-111',
          issued: { 'date-parts': [[1984]] },
          DOI: '10.1093/comjnl/27.2.97',
        },
      ]),
    );
    const ctx = makeContext(json, 'chicago-author-date', ['literate']);
    expect(referenceList(ctx, ['literate']).map((each) => said(each.runs))).toEqual([
      'Knuth, Donald E. 1984. “Literate Programming.” *The Computer Journal* 27 (2): 97–111. https://doi.org/10.1093/comjnl/27.2.97.',
    ]);
  });
});

describe('a citation of a key the bibliography lacks', () => {
  const pieces = (text: string, style: StyleName = 'chicago-author-date') =>
    bracketPieces(parseBracket(text) ?? [], makeContext(bib, style, ['knuth1984']));

  it('is printed as Quarto prints it, the key with a question mark', () => {
    expect(pieces('[@nobody]')).toEqual([
      { text: '(' },
      { text: 'nobody?', missing: true },
      { text: ')' },
    ]);
    expect(pieces('[@knuth1984; see @nobody, p. 4]')).toEqual([
      { text: '(Knuth 1984; see ' },
      { text: 'nobody?', missing: true },
      { text: ', 4)' },
    ]);
    expect(pieces('[@knuth1984; @nobody]', 'numeric')).toEqual([
      { text: '[1, ' },
      { text: 'nobody?', missing: true },
      { text: ']' },
    ]);
  });
});

describe('what the front matter says of the list', () => {
  it('reads nocite, suppress-bibliography and reference-section-title', () => {
    expect(listOptions('---\ntitle: T\n---\n')).toEqual({ nocite: [], suppress: false });
    expect(
      listOptions(
        '---\nnocite: |\n  @item1, @item2\nsuppress-bibliography: true\nreference-section-title: "Works Cited"\n---\n',
      ),
    ).toEqual({ nocite: ['item1', 'item2'], suppress: true, title: 'Works Cited' });
    expect(listOptions("---\nnocite: '@*'\n---\n").nocite).toEqual(['*']);
  });
});

describe('where the small engine differed from citeproc-js (#1603)', () => {
  const made = parseBibtex(`
@incollection{shapes,
  author    = {Mira Voss},
  title     = {Notes on Shapes},
  booktitle = {Collected Geometry},
  editor    = {Quill, J.-P. and Marsh, E. W. and Hale, C. A. R.},
  publisher = {Orchard Press},
  pages     = {83--174},
  year      = {1972}
}
@article{tides,
  author  = {Mira Voss},
  title   = {Reading the Tides},
  journal = {The Harbor Review},
  volume  = {27},
  number  = {2},
  pages   = {97--111},
  year    = {1984},
  doi     = {10.1000/tides.97}
}
@book{lanterns,
  author    = {Quill, Jean-Paul},
  title     = {Lanterns},
  publisher = {Orchard Press},
  year      = {1990}
}
`);
  const print = (keys: string[], style: StyleName) =>
    referenceList(makeContext(made, style, keys), keys).map((each) =>
      each.label ? `[${each.label}] ${said(each.runs)}` : said(each.runs),
    );

  it('Chicago leaves out the pages of a chapter', () => {
    expect(print(['shapes'], 'chicago-author-date')[0]).toBe(
      'Voss, Mira. 1972. “Notes on Shapes.” In *Collected Geometry*, edited by J. P. Quill, E. W. Marsh, and C. A. R. Hale. Orchard Press.',
    );
  });

  it('Chicago prints hyphenated initials as separate initials, and a hyphenated name whole', () => {
    expect(print(['shapes'], 'chicago-author-date')[0]).toContain('edited by J. P. Quill');
    expect(print(['lanterns'], 'chicago-author-date')[0]).toBe(
      'Quill, Jean-Paul. 1990. *Lanterns*. Orchard Press.',
    );
  });

  it('IEEE puts a comma before a DOI, and after "Eds."', () => {
    const [first] = print(['tides'], 'numeric');
    expect(first).toBe(
      '[1] M. Voss, “Reading the Tides,” *The Harbor Review*, vol. 27, no. 2, pp. 97–111, 1984, doi: 10.1000/tides.97.',
    );
    expect(print(['shapes'], 'numeric')[0]).toBe(
      '[1] M. Voss, “Notes on Shapes,” in *Collected Geometry*, J.-P. Quill, E. W. Marsh, and C. A. R. Hale, Eds., Orchard Press, 1972, pp. 83–174.',
    );
  });

  it('IEEE keeps the period before the DOI of a book, a chapter and a thesis', () => {
    const more = parseBibtex(`
@book{atlas,
  author = {Mira Voss}, title = {Atlas}, publisher = {Orchard Press}, year = {1990},
  doi = {10.1000/atlas}
}
@incollection{reef,
  author = {Mira Voss}, title = {The Reef}, booktitle = {Collected Geometry},
  publisher = {Orchard Press}, pages = {1--9}, year = {1972}, doi = {10.1000/reef}
}
@phdthesis{moss,
  author = {Mira Voss}, title = {On Moss}, school = {Fern University}, year = {1985},
  doi = {10.1000/moss}
}
`);
    const out = referenceList(makeContext(more, 'numeric', ['atlas', 'reef', 'moss']), [
      'atlas',
      'reef',
      'moss',
    ]).map((each) => said(each.runs));
    expect(out[0]).toMatch(/1990\. doi: 10\.1000\/atlas\.$/);
    expect(out[1]).toMatch(/1972, pp\. 1–9\. doi: 10\.1000\/reef\.$/);
    expect(out[2]).toMatch(/1985\. doi: 10\.1000\/moss\.$/);
  });

  it('APA is unchanged', () => {
    expect(print(['shapes'], 'apa')[0]).toBe(
      'Voss, M. (1972). Notes on Shapes. In J.-P. Quill, E. W. Marsh, & C. A. R. Hale (Eds.), *Collected Geometry* (pp. 83–174). Orchard Press.',
    );
  });
});
