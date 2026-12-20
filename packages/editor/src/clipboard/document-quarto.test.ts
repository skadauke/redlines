// @vitest-environment happy-dom
// A Quarto file's printed page (#1484): the page draws the file as the editor does, and not as plain
// Markdown. Callouts are boxes with their titles, columns stand side by side, no fence, heading
// attribute or chip shows, citations print from the bibliography and cross-references as their
// target's name, `H~2~O` and `x^2^` are lowered and raised, an include is the included file's text in
// place, a table has its caption and the list of works cited stands where `{#refs}` is. A Markdown
// file keeps every one of these characters as the text it is.

import { forceParsing } from '@codemirror/language';
import * as citations from '@redlines/citations';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, editorDocumentHtml } from '../index.ts';
import { documentHtml } from './document-html.ts';
import { type PageQuarto, pageQuarto, type QuartoParts } from './document-quarto.ts';
import { includeTextsField } from '../preview/include-texts.ts';
import { loadedBibliography } from '../preview/quarto-cites.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const BIB = [
  '@book{knuth1984, author = {Knuth, Donald E.}, title = {The TeXbook}, year = {1984}}',
  '@book{lamport1994, author = {Lamport, Leslie}, title = {LaTeX}, year = {1994}}',
].join('\n');

const PART = [
  'This paragraph comes from the include. It points back to @sec-methods and @knuth1984.',
  '',
  '::: {.callout-tip}',
  '## A tip from the include',
  '',
  'This callout is in the included file too.',
  ':::',
  '',
  '<!-- redlines',
  'version: 1',
  'view: redlines',
  'people:',
  '  bo: {name: Bo}',
  'marks:',
  '  w9rs: {by: bo, at: 2026-11-29T09:04Z}',
  '-->',
  '',
].join('\n');

const DOC = [
  '---',
  'title: "Print check"',
  'bibliography: refs.bib',
  '---',
  '',
  '# Introduction {#sec-intro}',
  '',
  'This file has callouts, columns, references, citations and an include.',
  '',
  '::: {.callout-note}',
  '## A note',
  '',
  'A note says something the reader should know.',
  ':::',
  '',
  '::: {.callout-warning title="Mind the gap"}',
  'A warning with a title in its attributes.',
  ':::',
  '',
  '::: {.callout-tip collapse="true"}',
  '## A folded tip',
  '',
  'A tip that starts folded.',
  ':::',
  '',
  '- A list item that holds a callout:',
  '',
  '  ::: {.callout-important}',
  '  ## Inside an item',
  '',
  '  The callout belongs to the item above it.',
  '  :::',
  '',
  '::: {.columns}',
  '::: {.column width="40%"}',
  'The left column holds a few words.',
  ':::',
  '::: {.column}',
  '- one',
  '- two',
  ':::',
  ':::',
  '',
  '::: {.aside}',
  'A div with a class of its own.',
  ':::',
  '',
  '# Methods {#sec-methods}',
  '',
  'The method is in @sec-intro and the result in @fig-sketch and @tbl-owners. It follows the work of Knuth [@knuth1984] and, with a page, Lamport [@lamport1994, p. 4; @knuth1984]. As @knuth1984 shows, the text and the program are one. One key is missing [@nobody2001, p. 4].',
  '',
  'Water is H~2~O, a square is x^2^, and about ~5 and ~6 are no subscript.',
  '',
  '![A pencil sketch](sketch.png){#fig-sketch width=50%}',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '',
  ': Who owns what {#tbl-owners}',
  '',
  '{{< include _part.qmd >}}',
  '',
  '# References {#sec-refs}',
  '',
  '::: {#refs}',
  ':::',
  '',
].join('\n');

/** An editor open on `doc` in `dialect`, with its files in `files`, and the page it prints. */
async function printed(
  doc: string,
  files: Record<string, string> = { 'refs.bib': BIB, '_part.qmd': PART },
  dialect: 'gfm' | 'pandoc' = 'pandoc',
  /** What the window has read before the page is printed: the bibliography, the include. */
  read: { bibliography: boolean } = { bibliography: true },
): Promise<{ editor: Editor; page: HTMLElement; html: string }> {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    dialect,
    resolveImage: (path) => `file:///project/${path}`,
    includes: { read: (path) => Promise.resolve(files[path] ?? null), open: () => {} },
    citations: () => import('@redlines/citations'),
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  open.push(editor);
  if (dialect === 'pandoc') {
    // The window reads the bibliography and the included files; the page prints what it has read.
    await vi.waitFor(() => {
      expect(editor.view.state.field(includeTextsField).has('_part.qmd')).toBe(true);
      if (read.bibliography) expect(loadedBibliography(editor.view.state)).not.toBeNull();
    });
  }
  const html = editorDocumentHtml(editor.view);
  const page = document.createElement('div');
  page.innerHTML = html;
  return { editor, page, html };
}

const texts = (page: ParentNode, selector: string) =>
  [...page.querySelectorAll(selector)].map((element) => element.textContent);

/** The last block of a page. */
const last = (page: ParentNode) => page.querySelector('[data-redlines]')?.lastElementChild;

describe('a Quarto file’s printed page', () => {
  it('shows none of the Quarto layer as source', async () => {
    const { page } = await printed(DOC);
    const text = page.textContent ?? '';
    expect(text).not.toMatch(/:::|\{#|\{\{<|\[@|@sec-|@fig-|@tbl-|@knuth|~2~|\^2\^/);
    expect(text).not.toContain('collapse=');
    expect(text).not.toContain('{.');
    expect(texts(page, 'h1')).toEqual(['Introduction', 'Methods', 'References']);
  });

  it('draws each callout as a box with its title, from the heading, the attribute or its type', async () => {
    const { page } = await printed(DOC);
    expect(texts(page, '.rl-callout-note .rl-callout-title')).toEqual(['A note']);
    expect(texts(page, '.rl-callout-warning .rl-callout-title')).toEqual(['Mind the gap']);
    // A folded callout prints open: the page has all of the text.
    expect(texts(page, '.rl-callout-tip .rl-callout-title')).toEqual([
      'A folded tip',
      'A tip from the include',
    ]);
    expect(page.textContent).toContain('A tip that starts folded.');
    expect(page.textContent).toContain('A note says something the reader should know.');
    // The title that a heading gave is no heading of the body.
    expect(texts(page, 'h2')).toEqual([]);
    // A callout in a list item stays in it.
    expect(texts(page, 'li .rl-callout-important .rl-callout-title')).toEqual(['Inside an item']);
    expect(page.querySelectorAll('blockquote.rl-callout')).toHaveLength(5);
  });

  it('draws columns side by side at their widths, and a div of its own class with no fence', async () => {
    const { page } = await printed(DOC);
    const columns = page.querySelectorAll('.rl-columns > .rl-column');
    expect(columns).toHaveLength(2);
    // The unsized column takes what is left.
    expect((columns[0] as HTMLElement).style.width).toBe('40%');
    expect((columns[1] as HTMLElement).style.width).toBe('60%');
    expect(columns[0]!.textContent).toBe('The left column holds a few words.');
    expect(texts(columns[1]!, 'li')).toEqual(['one', 'two']);
    expect(page.querySelector('.rl-div')?.textContent).toBe('A div with a class of its own.');
  });

  it('prints citations from the bibliography, and a key it lacks as Quarto does', async () => {
    const { page } = await printed(DOC);
    expect(texts(page, '.rl-cite')).toEqual([
      '(Knuth 1984)',
      '(Lamport 1994, 4; Knuth 1984)',
      'Knuth (1984)',
      '(nobody2001?, 4)',
      'Knuth (1984)',
    ]);
    expect(page.querySelector('.rl-cite strong')?.textContent).toBe('nobody2001?');
  });

  it('prints a cross-reference as its target’s name', async () => {
    const { page } = await printed(DOC);
    expect(texts(page, '.rl-xref')).toEqual(['Introduction', 'Figure 1', 'Table 1', 'Methods']);
  });

  it('lowers and raises pandoc’s subscripts and superscripts, and no other tildes', async () => {
    const { page } = await printed(DOC);
    expect(texts(page, 'sub')).toEqual(['2']);
    expect(texts(page, 'sup')).toEqual(['2']);
    expect(page.textContent).toContain('about ~5 and ~6 are no subscript');
  });

  it('draws an include as the included file’s text in place, and the references reach across it', async () => {
    const { page } = await printed(DOC);
    expect(page.textContent).toContain('This paragraph comes from the include.');
    // Its callout is a box, its citation prints, and no change or comment of its own shows.
    expect(page.textContent).toContain('This callout is in the included file too.');
    expect(page.innerHTML).not.toMatch(/<!--|version: 1|w9rs/);
    expect(texts(page, 'p')).toContain(
      'This paragraph comes from the include. It points back to Methods and Knuth (1984).',
    );
  });

  it('draws a table with its caption and its label, and a picture with no attribute block', async () => {
    const { page } = await printed(DOC);
    expect(texts(page, '.rl-table-caption')).toEqual(['Table 1: Who owns what']);
    expect(texts(page, '.rl-table-caption-label')).toEqual(['Table 1: ']);
    const picture = page.querySelector('img');
    expect(picture?.getAttribute('src')).toBe('file:///project/sketch.png');
    expect(picture?.getAttribute('width')).toBeNull();
    expect((picture as HTMLElement).style.width).toBe('50%');
  });

  it('draws the list of works cited where the empty refs div is', async () => {
    const { page } = await printed(DOC);
    const list = page.querySelector('.rl-refs');
    expect(list).not.toBeNull();
    expect(texts(page, '.rl-refs .rl-ref')).toEqual([
      'Knuth, Donald E. 1984. The TeXbook.',
      'Lamport, Leslie. 1994. LaTeX.',
    ]);
    // It follows its own heading, and the refs div is gone.
    expect(list!.previousElementSibling?.tagName).toBe('H1');
    expect(page.querySelector('.rl-div:empty')).toBeNull();
  });

  it('keeps the keys of the citations where no bibliography is read', async () => {
    const { page } = await printed(DOC, { '_part.qmd': PART }, 'pandoc', { bibliography: false });
    expect(texts(page, '.rl-cite').slice(0, 2)).toEqual([
      'knuth1984',
      'lamport1994 p. 4; knuth1984',
    ]);
    expect(page.querySelector('.rl-refs')).toBeNull();
  });

  it('leaves a part it can’t read as written: an include that is not found', async () => {
    const { page } = await printed(DOC, { 'refs.bib': BIB });
    expect(page.textContent).toContain('{{< include _part.qmd >}}');
  });

  it('prints the text of a Markdown file as it is: the characters are text there', async () => {
    const doc =
      '# Intro {#sec-intro}\n\n::: {.callout-note}\nWater is H~2~O and see @fig-x [@knuth1984].\n:::\n';
    const { page } = await printed(doc, {}, 'gfm');
    expect(page.textContent).toContain('{#sec-intro}');
    expect(page.textContent).toContain(':::');
    expect(page.textContent).toContain('H~2~O');
    expect(page.textContent).toContain('[@knuth1984]');
    expect(page.querySelector('.rl-callout, .rl-columns, sub')).toBeNull();
  });
});

/** The bibliography as the window reads it, for a page drawn with no window. */
function bibliographyOf(
  front: string,
  bib: string = BIB,
): NonNullable<QuartoParts['bibliography']> {
  const entries = citations.parseBibliography('refs.bib', bib);
  return {
    stamp: 'test',
    api: citations,
    options: citations.listOptions(front),
    context: (cited: string[]) => citations.makeContext(entries, 'chicago-author-date', cited),
  };
}

/** A pandoc file's page, drawn with no window, from the files and the bibliography given. */
function pageOf(source: string, parts: QuartoParts = {}): HTMLElement {
  const quarto: PageQuarto = pageQuarto(parts);
  const page = document.createElement('div');
  page.innerHTML = documentHtml(source, 'clean', {
    quarto,
    resolveImage: (path) => `file:///project/${path}`,
  });
  return page;
}

describe('the divs of a Quarto page', () => {
  it('leaves an unclosed div, a stray closing fence and a fence of two indents as written', () => {
    const page = pageOf(
      [
        '::: {.callout-note}',
        'Never closed.',
        '',
        'A paragraph.',
        '',
        '- item',
        '',
        '  ::: {.callout-tip}',
        '  Closed at another indent.',
        ':::',
        '',
      ].join('\n'),
    );
    // Nothing is lost: each fence that can't be drawn is the text it is, and no box is made.
    expect(page.querySelector('.rl-callout')).toBeNull();
    expect(page.textContent).toContain('::: {.callout-note}');
    expect(page.textContent).toContain('Never closed.');
    expect(page.textContent).toContain('Closed at another indent.');
  });

  it('draws a callout around a list, a code block and a table, closed where the text ends', () => {
    const page = pageOf(
      [
        '::: {.callout-warning}',
        '## Careful',
        '- one',
        '- two',
        ':::',
        '',
        '::: {.callout-caution}',
        '```r',
        'x <- 1',
        '```',
        ':::',
        '',
        `::: {.callout-important title='A <b> & "c"'}`,
        '| a | b |',
        '|---|---|',
        '| 1 | 2 |',
        ':::',
        'After.',
      ].join('\n'),
    );
    const boxes = [...page.querySelectorAll('blockquote.rl-callout')];
    expect(boxes.map((box) => box.className)).toEqual([
      'rl-callout rl-callout-warning',
      'rl-callout rl-callout-caution',
      'rl-callout rl-callout-important',
    ]);
    expect(texts(boxes[0]!, 'li')).toEqual(['one', 'two']);
    expect(boxes[1]!.querySelector('pre code')?.textContent).toBe('x <- 1');
    expect(boxes[1]!.querySelector('.rl-callout-title')?.textContent).toBe('Caution');
    expect(boxes[2]!.querySelector('.rl-callout-title')?.textContent).toBe('A <b> & "c"');
    expect(boxes[2]!.querySelector('table')).not.toBeNull();
    // The text after the closing fence is outside every box.
    expect(last(page)?.tagName).toBe('P');
    expect(last(page)?.textContent).toBe('After.');
  });

  it('draws a callout inside another, each with its title', () => {
    const page = pageOf(
      [
        '::: {.callout-note}',
        '## Outer',
        '',
        '::: {.callout-tip}',
        '## Inner',
        'Inside.',
        ':::',
        ':::',
        '',
      ].join('\n'),
    );
    const outer = page.querySelector('blockquote.rl-callout-note')!;
    expect(outer.querySelector(':scope > .rl-callout-title')?.textContent).toBe('Outer');
    expect(
      outer.querySelector(':scope > blockquote.rl-callout-tip .rl-callout-title')?.textContent,
    ).toBe('Inner');
  });

  it('stacks the content of columns that hold anything but columns, and shares the width evenly', () => {
    const odd = pageOf(
      ['::: {.columns}', 'Not a column.', '::: {.column}', 'One.', ':::', ':::', ''].join('\n'),
    );
    expect(odd.querySelector('.rl-columns')).toBeNull();
    expect(odd.textContent).toContain('Not a column.');
    expect(odd.textContent).toContain('One.');
    const even = pageOf(
      [
        '::: {.columns}',
        '::: {.column}',
        'A',
        ':::',
        '',
        '::: {.column}',
        'B',
        ':::',
        '::: {.column}',
        'C',
        ':::',
        ':::',
      ].join('\n'),
    );
    const widths = [...even.querySelectorAll<HTMLElement>('.rl-column')].map((c) => c.style.width);
    expect(widths).toEqual(['33.33%', '33.33%', '33.33%']);
  });

  it('draws columns inside a callout, which the editor leaves open', () => {
    const page = pageOf(
      [
        '::: {.callout-note}',
        '::: {.columns}',
        '::: {.column width="50%"}',
        'L',
        ':::',
        '::: {.column width="50%"}',
        'R',
        ':::',
        ':::',
        ':::',
      ].join('\n'),
    );
    expect(page.querySelectorAll('blockquote.rl-callout .rl-columns > .rl-column')).toHaveLength(2);
  });
});

describe('a Quarto page’s own syntax', () => {
  it('hides a heading’s attributes, in a setext heading too, and shows text in braces', () => {
    const page = pageOf(
      [
        '## Methods {#sec-methods .unnumbered}',
        '',
        'Setext {#sec-setext}',
        '-------',
        '',
        '## Not attributes {braces}',
        '',
        '# Trailing {.x} #',
        '',
      ].join('\n'),
    );
    expect(texts(page, 'h1, h2')).toEqual([
      'Methods',
      'Setext',
      'Not attributes {braces}',
      'Trailing',
    ]);
  });

  it('draws a picture’s attribute block as its width, and not a block that is not one', () => {
    const page = pageOf(
      [
        '![One](a.png){width=300 #fig-a}',
        '',
        '![Two](b.png){width="25%"} and ![Three](c.png) {#after-a-space}',
        '',
        '![Four](d.png){fig-alt="has *emphasis* and _more_" .lightbox}',
        '',
        'A *picture ![Five](e.png){width=50%} inside* emphasis.',
        '',
      ].join('\n'),
    );
    const pictures = [...page.querySelectorAll('img')];
    expect(pictures.map((picture) => picture.getAttribute('alt'))).toEqual([
      'One',
      'Two',
      'Three',
      'Four',
      'Five',
    ]);
    expect(pictures[0]!.getAttribute('width')).toBe('300');
    expect((pictures[1] as HTMLElement).style.width).toBe('25%');
    expect(
      pictures[2]!.hasAttribute('width') || (pictures[2] as HTMLElement).style.width,
    ).toBeFalsy();
    expect((pictures[4] as HTMLElement).style.width).toBe('50%');
    // Nothing of a block is text, even where it holds marks of its own; a block after a space is text.
    const text = page.textContent ?? '';
    expect(text).not.toMatch(/\{width|#fig-a|fig-alt|lightbox|emphasis and/);
    expect(text).toContain('{#after-a-space}');
    expect(page.querySelectorAll('em')).toHaveLength(1);
    expect(page.querySelector('em')?.textContent).toBe('picture  inside');
  });

  it('centers a figure, as Quarto prints one, and leaves any other picture at the left (#1866)', () => {
    const page = pageOf(
      [
        '![A sketch](a.png){#fig-a width=300}',
        '',
        '![Sized](b.png){width=300}',
        '',
        '![Plain](c.png)',
        '',
        '![Among](d.png){#fig-d} words.',
        '',
      ].join('\n'),
    );
    const placed = [...page.querySelectorAll('img')].map(
      (picture) => (picture.parentElement as HTMLElement).style.textAlign,
    );
    expect(placed).toEqual(['center', '', '', '']);
  });

  it('reads no subscript or superscript in a footnote’s mark, an inline note, an escape or code', () => {
    const page = pageOf(
      [
        'A claim[^1][^2] and an inline note^[its text^], an escaped \\~x\\~, `H~2~O` in code and H~2~O in prose.',
        '',
        '[^1]: First.',
        '[^2]: Second.',
        '',
      ].join('\n'),
    );
    expect(texts(page, 'sub')).toEqual(['2']);
    expect(texts(page, 'sup').join('|')).not.toContain('][');
    expect(page.querySelector('code')?.textContent).toBe('H~2~O');
  });

  it('prints a reference as written where it has no target, and a citation inside a table or heading', () => {
    const page = pageOf(
      [
        '## Cited [@knuth1984] and @fig-none',
        '',
        '| a | b |',
        '|---|---|',
        '| [@knuth1984] | @sec-here |',
        '',
        '## Here {#sec-here}',
        '',
      ].join('\n'),
      { bibliography: bibliographyOf('bibliography: refs.bib') },
    );
    expect(texts(page, 'h2')[0]).toBe('Cited (Knuth 1984) and @fig-none');
    expect(texts(page, 'td')).toEqual(['(Knuth 1984)', 'Here']);
  });
});

describe('the list of works cited', () => {
  const FRONT = '---\nbibliography: refs.bib\n---\n';
  const bibliography = (front = FRONT) => bibliographyOf(front);

  it('follows the last block, under a heading of its own, where there is no refs div', () => {
    const page = pageOf(`${FRONT}\n# Intro\n\nSee [@knuth1984].\n`, {
      bibliography: bibliography(),
    });
    expect(texts(page, '.rl-refs-title')).toEqual(['References']);
    expect(texts(page, '.rl-ref')).toHaveLength(1);
    expect(last(page)?.className).toBe('rl-refs');
  });

  it('takes the front matter’s title, and adds none after a heading that says it already', () => {
    const titled = bibliography(
      `${FRONT.replace('---\n', '---\nreference-section-title: Works\n')}`,
    );
    const page = pageOf(`${FRONT}\nSee [@knuth1984].\n`, { bibliography: titled });
    expect(texts(page, '.rl-refs-title')).toEqual(['Works']);
    const said = pageOf(`${FRONT}\nSee [@knuth1984].\n\n## References\n`, {
      bibliography: bibliography(),
    });
    expect(said.querySelector('.rl-refs-title')).toBeNull();
    expect(last(said)?.className).toBe('rl-refs');
  });

  it('follows a refs div that holds something, inside the file’s own order', () => {
    const page = pageOf(
      `${FRONT}\nSee [@knuth1984].\n\n::: {#refs}\nMy own words.\n:::\n\nAfter.\n`,
      { bibliography: bibliography() },
    );
    const refs = page.querySelector('.rl-div')!;
    expect(refs.textContent).toBe('My own words.');
    expect(refs.nextElementSibling?.className).toBe('rl-refs');
    expect(refs.nextElementSibling?.nextElementSibling?.textContent).toBe('After.');
  });

  it('is none with suppress-bibliography, with no work cited and with no bibliography', () => {
    const body = '\nSee [@knuth1984].\n';
    const off = bibliography(FRONT.replace('---\nbib', '---\nsuppress-bibliography: true\nbib'));
    expect(pageOf(`${FRONT}${body}`, { bibliography: off }).querySelector('.rl-refs')).toBeNull();
    expect(
      pageOf(`${FRONT}\nNo citation.\n`, { bibliography: bibliography() }).querySelector(
        '.rl-refs',
      ),
    ).toBeNull();
    expect(pageOf(`${FRONT}${body}`).querySelector('.rl-refs')).toBeNull();
  });
});

describe('the includes of a Quarto page', () => {
  it('reads an include of an include, and one that includes itself stays a line', () => {
    const includes = new Map<string, string | null>([
      ['a.qmd', 'In a.\n\n{{< include b.qmd >}}\n'],
      ['b.qmd', 'In b.\n\n{{< include a.qmd >}}\n'],
    ]);
    const page = pageOf('Top.\n\n{{< include a.qmd >}}\n\nEnd.\n', { includes });
    expect(texts(page, 'p')).toEqual(['Top.', 'In a.', 'In b.', '{{< include a.qmd >}}', 'End.']);
  });

  it('numbers the targets of the file and its includes together', () => {
    const includes = new Map<string, string | null>([['a.qmd', '![Two](b.png){#fig-two}\n']]);
    const page = pageOf(
      '![One](a.png){#fig-one}\n\n{{< include a.qmd >}}\n\nSee @fig-two and @fig-one.\n',
      { includes },
    );
    expect(texts(page, '.rl-xref')).toEqual(['Figure 2', 'Figure 1']);
  });

  it('shows an include as it was in the Original', () => {
    const includes = new Map<string, string | null>([
      [
        'a.qmd',
        'Old <!--sub k3x9 gone-->here<!--/k3x9-->.\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-11-29T09:00Z}\n-->\n',
      ],
    ]);
    const quarto = pageQuarto({ includes });
    const html = documentHtml('{{< include a.qmd >}}\n', 'original', { quarto });
    expect(html).toContain('Old gone.');
    expect(documentHtml('{{< include a.qmd >}}\n', 'clean', { quarto })).toContain('Old here.');
  });
});
