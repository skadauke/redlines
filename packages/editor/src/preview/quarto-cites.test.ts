// @vitest-environment happy-dom
// Citations as chips (docs/research/quarto.md, Q9): `[@key]`, `[@a; @b, p. 4]` and a narrative
// `@key` are chips with the cited keys in a pandoc file; the kinds Quarto numbers are left to the
// cross-reference chips, and code, front matter and a `.md` file are text.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { citationsOf, printedCitations } from './quarto-cites.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  '---',
  'title: "Sepsis audit"',
  'bibliography: refs.bib',
  'note: "[@infront] in front matter"',
  '---',
  '',
  '## Background {#sec-background}',
  '',
  'Early recognition matters [@smith2020; @jones2021, p. 4] and @lee2019 agrees [-@kim2018].',
  '',
  'See @fig-flow and [@fig-flow], mail ada@example.org, or `[@incode]`.',
  '',
  '```{r}',
  '# [@inchunk]',
  '```',
  '',
  '<!--cmt c2bd-->Marked [@marked2020]<!--/c2bd-->',
  '',
].join('\n');

function editorAt(doc: string, cursor: number, dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: cursor } });
  open.push(editor);
  return editor;
}

const chips = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll('.rl-cite')].map((chip) => chip.textContent);

describe('an escaped @ is text, and an escaped [ is a literal bracket (#1628)', () => {
  const text = [
    '---',
    'bibliography: refs.bib',
    '---',
    '',
    'escaped \\@lee2019 and \\[@smith2020; @jones2021] but @lee2019 and \\\\@kim2018.',
    '',
  ].join('\n');

  it('reads no citation in `\\@key`, one after `\\[` and one after an escaped backslash', () => {
    const { doc } = editorAt(text, 0).view.state;
    expect(citationsOf(doc).map((each) => each.text)).toEqual([
      'smith2020',
      'jones2021',
      'lee2019',
      'kim2018',
    ]);
  });

  it('reads `[see \\@a and @b]` as the prefix "see @a and" and the key b', () => {
    const { doc } = editorAt('See [see \\@a and @b, p. 4].\n', 0).view.state;
    const [found] = citationsOf(doc);
    expect(found?.keys).toEqual(['b']);
    expect(found?.items).toEqual([
      { key: 'b', prefix: 'see @a and', suffix: 'p. 4', suppress: false },
    ]);
  });

  it('prints `\\@` and `\\[` as the text they stand for, and leaves code alone', () => {
    const { state } = editorAt(text, 0).view;
    expect(
      printedCitations(
        state,
        'escaped \\@sec-t and \\[@knuth1984] and \\@knuth1984, \\\\[@a] and `\\[@a] \\@a` and [see \\@a and @b]',
      ),
    ).toBe('escaped @sec-t and [knuth1984] and @knuth1984, \\a and `\\[@a] \\@a` and b');
  });
});

describe('citations as chips', () => {
  it('reads the citations of a document and leaves the rest as text', () => {
    const { doc } = editorAt(DOC, 0).view.state;
    expect(citationsOf(doc).map((each) => each.text)).toEqual([
      'smith2020; jones2021 p. 4',
      'lee2019',
      'kim2018',
      'marked2020',
    ]);
  });

  it('draws each as a chip, and a key that Quarto numbers is no citation', () => {
    const editor = editorAt(DOC, 0);
    expect(chips(editor)).toEqual([
      'smith2020; jones2021 p. 4',
      'lee2019',
      'kim2018',
      'marked2020',
    ]);
    expect(editor.view.dom.textContent).toContain('ada@example.org');
    expect(editor.view.dom.textContent).toContain('@fig-flow');
  });

  it('leaves links, addresses, math, indented code and changing citations as text', () => {
    const doc = [
      'A [see @smith](http://u.org), https://medium.com/@user/p and <https://x.com/@h>.',
      '',
      '[@a, see @fig-x] and [@smith<!--ins k3x9-->2020]<!--/k3x9-->.',
      '',
      '    indented @code',
      '',
      '$$ a @b $$',
      '',
      'Cited [see @a and @b, p. 2].',
      '',
    ].join('\n');
    const { doc: text } = editorAt(doc, 0).view.state;
    expect(citationsOf(text).map((each) => each.text)).toEqual(['a, b p. 2']);
  });

  it('shows the source while the caret is on the citation', () => {
    const at = DOC.indexOf('@lee2019') + 2;
    const editor = editorAt(DOC, at);
    expect(chips(editor)).not.toContain('lee2019');
    expect(editor.view.dom.textContent).toContain('@lee2019');
  });

  it('draws none in a Markdown file, where the characters are text', () => {
    expect(chips(editorAt(DOC, 0, 'gfm'))).toEqual([]);
  });
});

describe('citations from the bibliography (#1171)', () => {
  const BIB = [
    '@book{knuth1984, author = {Donald E. Knuth}, title = {The TeXbook}, year = {1984}}',
    '@article{lamport1994, author = {Lamport, Leslie}, title = {LaTeX}, year = {1994}}',
  ].join('\n');
  const FRONT = '---\ntitle: T\nbibliography: refs.bib\n---\n\n';

  function withHost(doc: string, files: Record<string, string>): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author,
      dialect: 'pandoc',
      includes: { read: (path) => Promise.resolve(files[path] ?? null), open: () => {} },
      citations: () => import('@redlines/citations'),
    });
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    editor.view.dispatch({ selection: { anchor: 0 } });
    open.push(editor);
    return editor;
  }

  const settled = async (editor: Editor, want: (text: (string | null)[]) => boolean) => {
    for (let i = 0; i < 100 && !want(chips(editor)); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  it('prints a citation as author and year, with a page, and one that is part of the sentence', async () => {
    const editor = withHost(
      `${FRONT}As @knuth1984 shows [@lamport1994, p. 4; @knuth1984], and [-@knuth1984].\n`,
      { 'refs.bib': BIB },
    );
    await settled(editor, (text) => text.includes('Knuth (1984)'));
    expect(chips(editor)).toEqual(['Knuth (1984)', '(Lamport 1994, 4; Knuth 1984)', '(1984)']);
    // The full reference shows on hover (quarto-hover.test.ts), so the chip has no title of its own.
    expect(editor.view.dom.querySelector('.rl-cite')?.hasAttribute('title')).toBe(false);
  });

  it('keeps the keys without a bibliography, for a key that is not in it, and without a host', async () => {
    const none = withHost(`${FRONT}See [@knuth1984].\n`, {});
    await new Promise((r) => setTimeout(r, 50));
    expect(chips(none)).toEqual(['knuth1984']);
    expect(chips(editorAt(`${FRONT}See [@knuth1984].\n`, 0))).toEqual(['knuth1984']);
  });

  it('prints a key the bibliography lacks as Quarto does, in bold with a question mark, and says why (#1354)', async () => {
    const editor = withHost(
      `${FRONT}See [@nobody1999], [@knuth1984; @nobody1999, p. 2] and @nobody1999.\n`,
      { 'refs.bib': BIB },
    );
    await settled(editor, (text) => text.includes('(nobody1999?)'));
    expect(chips(editor)).toEqual(['(nobody1999?)', '(Knuth 1984; nobody1999?, 2)', 'nobody1999?']);
    const chip = editor.view.dom.querySelector('.rl-cite')!;
    expect(chip.querySelector('strong')?.textContent).toBe('nobody1999?');
    // Its hover card says why (quarto-hover.test.ts).
  });

  it('never checks the spelling of a citation, drawn or under the caret (#1354)', async () => {
    const doc = `${FRONT}See [@nobody1999] and [@knuth1984].\n`;
    const editor = withHost(doc, { 'refs.bib': BIB });
    await settled(editor, (text) => text.includes('(Knuth 1984)'));
    for (const chip of editor.view.dom.querySelectorAll<HTMLElement>('.rl-cite')) {
      expect(chip.spellcheck).toBe(false);
    }
    editor.view.dispatch({ selection: { anchor: doc.indexOf('@nobody') + 2 } });
    const source = [...editor.view.dom.querySelectorAll('[spellcheck="false"]')].find((el) =>
      el.textContent?.includes('@nobody1999'),
    );
    expect(source).toBeDefined();
  });

  it('takes a locator in brackets after a citation that is part of the sentence as its own (#1540)', async () => {
    const doc = `${FRONT}As @knuth1984 [p. 97] says, @lamport1994 [emphasis mine] and @knuth1984 [see](u) and @nobody1999 [p. 4].\n`;
    const editor = withHost(doc, { 'refs.bib': BIB });
    await settled(editor, (text) => text.includes('Knuth (1984, 97)'));
    expect(chips(editor)).toEqual([
      'Knuth (1984, 97)',
      'Lamport (1994)',
      'Knuth (1984)',
      'nobody1999? (4)',
    ]);
    // The bracket that isn't a locator stays text, and so does a link.
    expect(editor.view.dom.textContent).toContain('[emphasis mine]');
    expect(editor.view.dom.textContent).not.toContain('[p. 97]');
    const missing = [...editor.view.dom.querySelectorAll('.rl-cite')].at(-1)!;
    expect(missing.querySelector('strong')?.textContent).toBe('nobody1999?');
    // Without a bibliography the chip says the key and its locator.
    const { doc: text } = editorAt(doc, 0).view.state;
    expect(citationsOf(text).map((each) => each.text)).toEqual([
      'knuth1984 p. 97',
      'lamport1994',
      'knuth1984',
      'nobody1999 p. 4',
    ]);
  });

  it('takes as a locator what the bibliography’s formatter takes, and nothing else (#1540)', async () => {
    const { isLocator } = await import('@redlines/citations');
    const cases = ['p. 97', 'pp. 33-35', '97', 'chap. 2, and elsewhere', 'vol. II', 'see also'];
    for (const where of cases) {
      const { doc } = editorAt(`${FRONT}As @knuth1984 [${where}] says.\n`, 0).view.state;
      const taken = citationsOf(doc)[0]?.text !== 'knuth1984';
      expect(taken, where).toBe(isLocator(where));
    }
  });

  it('letters an include’s citations with the document’s, and lists its works (#1540)', async () => {
    const bib = `${BIB}\n@article{knuth1984lp, author = {Knuth, Donald E.}, title = {Literate Programming}, year = {1984}}`;
    const doc = `${FRONT}Main @knuth1984lp and @knuth1984.\n\n{{< include _part.qmd >}}\n`;
    const part = 'The part cites @knuth1984 and [@lamport1994].\n';
    const editor = withHost(doc, { 'refs.bib': bib, '_part.qmd': part });
    const inPart = () =>
      [...editor.view.dom.querySelectorAll('.rl-include .rl-cite')].map((chip) => chip.textContent);
    await vi.waitFor(() => expect(inPart()).toEqual(['Knuth (1984b)', '(Lamport 1994)']));
    expect(chips(editor).slice(0, 2)).toEqual(['Knuth (1984a)', 'Knuth (1984b)']);
    // The list holds the include's work too.
    await vi.waitFor(() =>
      expect([...editor.view.dom.querySelectorAll('.rl-ref')].map((e) => e.textContent)).toEqual([
        expect.stringContaining('Knuth, Donald E. 1984a.'),
        expect.stringContaining('Knuth, Donald E. 1984b.'),
        expect.stringContaining('Lamport, Leslie. 1994.'),
      ]),
    );
  });

  it('letters the main text by the include’s citations too, and draws the include again when they change (#1540)', async () => {
    const bib = `${BIB}\n@article{knuth1984lp, author = {Knuth, Donald E.}, title = {Literate Programming}, year = {1984}}`;
    const doc = `${FRONT}Main @knuth1984.\n\n{{< include _part.qmd >}}\n\nEnd.\n`;
    const part = 'The part cites @knuth1984lp.\n';
    const editor = withHost(doc, { 'refs.bib': bib, '_part.qmd': part });
    const inPart = () =>
      [...editor.view.dom.querySelectorAll('.rl-include .rl-cite')].map((chip) => chip.textContent);
    await vi.waitFor(() => expect(inPart()).toEqual(['Knuth (1984a)']));
    expect(chips(editor)[0]).toBe('Knuth (1984b)');
    // The main text's citation taken out: the include's work is the only Knuth of 1984.
    const at = doc.indexOf(' @knuth1984');
    editor.view.dispatch({ changes: { from: at, to: at + ' @knuth1984'.length } });
    await vi.waitFor(() => expect(inPart()).toEqual(['Knuth (1984)']));
  });

  it('uses the csl file’s substitute for a repeated author in the list (#1602)', async () => {
    const bib = `${BIB}\n@article{knuth1984lp, author = {Knuth, Donald E.}, title = {Literate Programming}, year = {1984}}`;
    const csl =
      '<style><id>http://www.zotero.org/styles/chicago-author-date</id><bibliography subsequent-author-substitute="———"><layout/></bibliography></style>';
    const doc =
      '---\nbibliography: refs.bib\ncsl: s.csl\n---\n\nSee @knuth1984lp and @knuth1984.\n\n::: {#refs}\n:::\n';
    const editor = withHost(doc, { 'refs.bib': bib, 's.csl': csl });
    await vi.waitFor(() =>
      expect([...editor.view.dom.querySelectorAll('.rl-ref')].map((e) => e.textContent)).toEqual([
        expect.stringContaining('Knuth, Donald E. 1984a.'),
        expect.stringContaining('———. 1984b.'),
      ]),
    );
  });

  it('takes the style from the csl file the front matter names', async () => {
    const apa = '<style><id>http://www.zotero.org/styles/apa</id><title>APA</title></style>';
    const editor = withHost(
      '---\nbibliography: refs.bib\ncsl: apa.csl\n---\n\nSee [@knuth1984].\n',
      { 'refs.bib': BIB, 'apa.csl': apa },
    );
    await settled(editor, (text) => text.includes('(Knuth, 1984)'));
    expect(chips(editor)).toEqual(['(Knuth, 1984)']);
  });
});

describe('the list of works cited (#1354)', () => {
  const BIB = [
    '@book{knuth1984, author = {Knuth, Donald E.}, title = {The {TeX}book}, publisher = {Addison-Wesley}, year = {1984}}',
    '@book{lamport1994, author = {Lamport, Leslie}, title = {LaTeX}, publisher = {Addison-Wesley}, year = {1994}}',
    '@book{hopper1952, author = {Grace Hopper}, title = {Compilers}, year = {1952}}',
  ].join('\n');

  function withBib(doc: string, cursor = 0, printed?: { lists: number }): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author,
      dialect: 'pandoc',
      includes: {
        read: (path) => Promise.resolve(path === 'refs.bib' ? BIB : null),
        open: () => {},
      },
      // The formatter, with the lists it prints counted.
      citations: () =>
        import('@redlines/citations').then((api) => ({
          ...api,
          referenceList: (...args: Parameters<typeof api.referenceList>) => {
            if (printed) printed.lists++;
            return api.referenceList(...args);
          },
        })),
    });
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    editor.view.dispatch({ selection: { anchor: cursor } });
    open.push(editor);
    return editor;
  }

  const entries = (editor: Editor) =>
    [...editor.view.dom.querySelectorAll('.rl-ref')].map((entry) => entry.textContent);
  const listed = async (editor: Editor) => {
    for (let i = 0; i < 100 && entries(editor).length === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  const DOC = [
    '---',
    'bibliography: refs.bib',
    '---',
    '',
    'Lamport [@lamport1994] follows Knuth [@knuth1984; @nobody].',
    '',
    '# References',
    '',
    '::: {#refs}',
    ':::',
    '',
  ].join('\n');

  it('draws the works cited, sorted, in place of an empty refs div', async () => {
    const editor = withBib(DOC);
    await listed(editor);
    expect(entries(editor)).toEqual([
      'Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.',
      'Lamport, Leslie. 1994. LaTeX. Addison-Wesley.',
    ]);
    // The title in italics, no heading of its own, and no chip for the div.
    expect(editor.view.dom.querySelector('.rl-ref i')?.textContent).toBe('The TeXbook');
    expect(editor.view.dom.querySelector('.rl-refs-title')).toBeNull();
    expect(editor.view.dom.querySelector('.rl-div-chip')).toBeNull();
    // The list sits after the heading above the div.
    const list = editor.view.dom.querySelector('.rl-refs')!;
    const heading = [...editor.view.dom.querySelectorAll('.cm-line')].find(
      (line) => line.textContent === 'References',
    )!;
    expect(heading.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the div’s source while the caret is on it', async () => {
    const editor = withBib(DOC);
    await listed(editor);
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('::: {#refs}') + 2 } });
    expect(entries(editor)).toEqual([]);
    expect(editor.view.dom.textContent).toContain('{#refs}');
  });

  it('draws it after the last block, under “References”, when there is no refs div', async () => {
    const doc = DOC.replace('# References\n\n::: {#refs}\n:::\n', '');
    const editor = withBib(doc);
    await listed(editor);
    expect(editor.view.dom.querySelector('.rl-refs-title')?.textContent).toBe('References');
    expect(entries(editor)).toHaveLength(2);
    const lines = [...editor.view.dom.querySelectorAll('.cm-line')];
    const list = editor.view.dom.querySelector('.rl-refs')!;
    expect(lines.at(-1)!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING).toBe(0);
  });

  it('draws no heading of its own under a last heading that already says References', async () => {
    const doc = DOC.replace('::: {#refs}\n:::\n', '');
    const editor = withBib(doc);
    await listed(editor);
    expect(entries(editor)).toHaveLength(2);
    expect(editor.view.dom.querySelector('.rl-refs-title')).toBeNull();
    const titled = withBib(
      doc
        .replace(
          'bibliography: refs.bib',
          'bibliography: refs.bib\nreference-section-title: Works Cited',
        )
        .replace('# References', '# Works Cited'),
    );
    await listed(titled);
    expect(titled.view.dom.querySelector('.rl-refs-title')).toBeNull();
  });

  it('prints the list again only when the works cited change, not for typing or the caret', async () => {
    const printed = { lists: 0 };
    const editor = withBib(DOC, 0, printed);
    await listed(editor);
    const before = printed.lists;
    const at = DOC.indexOf('follows') - 1;
    for (let i = 0; i < 10; i++) {
      editor.view.dispatch({ changes: { from: at + i, insert: 'x' } });
      editor.view.dispatch({ selection: { anchor: 5 + i } });
    }
    expect(printed.lists).toBe(before);
    expect(entries(editor)).toHaveLength(2);
    // A citation added prints it again, with the new work.
    editor.view.dispatch({ changes: { from: at, insert: ' [@hopper1952]' } });
    expect(printed.lists).toBe(before + 1);
    expect(entries(editor)).toHaveLength(3);
  });

  it('adds what nocite names, takes the title the front matter gives, and draws none when suppressed', async () => {
    const noted = withBib(
      DOC.replace(
        'bibliography: refs.bib',
        'bibliography: refs.bib\nnocite: |\n  @hopper1952\nreference-section-title: Works Cited',
      ),
    );
    await listed(noted);
    expect(entries(noted)[0]).toBe('Hopper, Grace. 1952. Compilers.');
    expect(noted.view.dom.querySelector('.rl-refs-title')?.textContent).toBe('Works Cited');
    const suppressed = withBib(
      DOC.replace('bibliography: refs.bib', 'bibliography: refs.bib\nsuppress-bibliography: true'),
    );
    await settledCites(suppressed);
    expect(entries(suppressed)).toEqual([]);
    // The div is a chip again.
    expect(suppressed.view.dom.querySelector('.rl-div-chip')?.textContent).toBe('#refs');
  });

  it('draws none without a bibliography, and the div stays a chip', async () => {
    const editor = withBib(DOC.replace('refs.bib', 'missing.bib'));
    await new Promise((r) => setTimeout(r, 50));
    expect(entries(editor)).toEqual([]);
    expect(editor.view.dom.querySelector('.rl-div-chip')?.textContent).toBe('#refs');
  });

  async function settledCites(editor: Editor) {
    for (let i = 0; i < 100; i++) {
      if (chips(editor).includes('(Lamport 1994)')) return;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
});
