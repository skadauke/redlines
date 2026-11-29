// @vitest-environment happy-dom
// Citations as chips (docs/research/quarto.md, Q9): `[@key]`, `[@a; @b, p. 4]` and a narrative
// `@key` are chips with the cited keys in a pandoc file; the kinds Quarto numbers are left to the
// cross-reference chips, and code, front matter and a `.md` file are text.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { citationsOf } from './quarto-cites.ts';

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
    // The keys are the chip's title; the source shows under the caret.
    expect(editor.view.dom.querySelector('.rl-cite')?.getAttribute('title')).toBe('knuth1984');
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
    expect(chip.getAttribute('title')).toBe('The bibliography has no entry “nobody1999”.');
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
