// @vitest-environment happy-dom
// The cards of cross-references and citations (#1355): a pointer at rest on one shows what it points
// to, with "⌘-click to go" under it where there is somewhere to go; ⌘-click on a citation goes to its
// entry in the list of works cited, and a plain click still puts the caret in it.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const BIB = [
  '@book{knuth1984, author = {Knuth, Donald E.}, title = {The {TeX}book}, publisher = {Addison-Wesley}, year = {1984}}',
  '@book{lamport1994, author = {Lamport, Leslie}, title = {LaTeX}, publisher = {Addison-Wesley}, year = {1994}}',
].join('\n');

const DOC = [
  '---',
  'bibliography: refs.bib',
  '---',
  '',
  '# Introduction {#sec-intro}',
  '',
  'The first paragraph of the *introduction* cites [@knuth1984] and @fig-sketch.',
  '',
  'See @sec-intro, @fig-sketch, @tbl-owners and @eq-mass. Knuth [@knuth1984], and [@nobody2001].',
  '',
  '![A pencil sketch](sketch.png){#fig-sketch}',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '',
  ': Who owns what {#tbl-owners}',
  '',
  '$$ E = mc^2 $$ {#eq-mass}',
  '',
  '# References',
  '',
  '::: {#refs}',
  ':::',
  '',
].join('\n');

function editorWith(doc = DOC): Editor {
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
    citations: () => import('@redlines/citations'),
    resolveImage: (src) => `https://images.test/${src}`,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: 0 } });
  open.push(editor);
  return editor;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(test: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !test(); i++) await wait(10);
}

/** The drawn link whose text is `text`. */
function link(editor: Editor, text: string): HTMLElement {
  const found = [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-xref, .rl-cite')].find(
    (each) => each.textContent === text,
  );
  if (!found) throw new Error(`no link “${text}”`);
  return found;
}

/** Rests the pointer on `element` past the pause, and answers the card that shows, if one does. */
async function hover(editor: Editor, element: HTMLElement): Promise<HTMLElement | null> {
  element.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  await wait(450);
  return editor.view.dom.querySelector<HTMLElement>('.rl-xref-card');
}

const ready = (editor: Editor) =>
  until(() => editor.view.dom.querySelectorAll('.rl-ref').length > 0);

describe('the card of a citation', () => {
  it('shows the full reference, and says ⌘-click goes to it', async () => {
    const editor = editorWith();
    await ready(editor);
    const card = await hover(editor, link(editor, '(Knuth 1984)'));
    expect(card?.querySelector('.rl-xref-card-entry')?.textContent).toBe(
      'Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.',
    );
    expect(card?.querySelector('i')?.textContent).toBe('The TeXbook');
    expect(card?.querySelector('.rl-xref-card-hint')?.textContent).toMatch(
      /^(⌘|Ctrl)-click to go$/,
    );
    // Read once, from the chip: the card is hidden from a screen reader.
    expect(card?.getAttribute('aria-hidden')).toBe('true');
  });

  it('gives a screen reader the full reference, and offers Command-click only where it goes', async () => {
    const editor = editorWith();
    await ready(editor);
    const knuth = link(editor, '(Knuth 1984)');
    expect(knuth.getAttribute('aria-description')).toBe(
      'Knuth, Donald E. 1984. The TeXbook. Addison-Wesley.',
    );
    expect(knuth.getAttribute('aria-label')).toBe(
      'Citation: (Knuth 1984). Click to edit, Command-click to go to its reference',
    );
    const nobody = link(editor, '(nobody2001?)');
    expect(nobody.getAttribute('aria-description')).toBe(
      'The bibliography has no entry “nobody2001”.',
    );
    expect(nobody.getAttribute('aria-label')).toBe('Citation: (nobody2001?). Click to edit');
  });

  it('says the bibliography lacks a key, with nowhere to go', async () => {
    const editor = editorWith();
    await ready(editor);
    const card = await hover(editor, link(editor, '(nobody2001?)'));
    expect(card?.textContent).toBe('The bibliography has no entry “nobody2001”.');
    expect(card?.querySelector('.rl-xref-card-hint')).toBeNull();
  });

  it('goes away when the pointer leaves, and shows nothing before the pause', async () => {
    const editor = editorWith();
    await ready(editor);
    link(editor, '(Knuth 1984)').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    await wait(100);
    expect(editor.view.dom.querySelector('.rl-xref-card')).toBeNull();
    await wait(400);
    expect(editor.view.dom.querySelector('.rl-xref-card')).not.toBeNull();
    editor.view.scrollDOM.dispatchEvent(new MouseEvent('mouseleave'));
    expect(editor.view.dom.querySelector('.rl-xref-card')).toBeNull();
  });
});

describe('the card of a cross-reference', () => {
  it('shows a section’s heading and the start of its first paragraph', async () => {
    const editor = editorWith();
    await ready(editor);
    const card = await hover(editor, link(editor, 'Introduction'));
    expect(card?.querySelector('.rl-xref-card-title')?.textContent).toBe('Introduction');
    // As the preview draws it: no marks' characters, a citation printed, a reference by its label.
    expect(card?.querySelector('.rl-xref-card-text')?.textContent).toBe(
      'The first paragraph of the introduction cites (Knuth 1984) and Figure 1.',
    );
    expect(card?.querySelector('.rl-xref-card-hint')).not.toBeNull();
  });

  it('shows a figure’s picture and caption, a table’s caption and an equation', async () => {
    const editor = editorWith();
    const figure = await hover(editor, link(editor, 'Figure 1'));
    expect(figure?.querySelector('.rl-xref-card-title')?.textContent).toBe(
      'Figure 1: A pencil sketch',
    );
    expect(figure?.querySelector('img')?.getAttribute('src')).toBe(
      'https://images.test/sketch.png',
    );
    editor.view.scrollDOM.dispatchEvent(new MouseEvent('mouseleave'));
    const table = await hover(editor, link(editor, 'Table 1'));
    expect(table?.querySelector('.rl-xref-card-title')?.textContent).toBe('Table 1: Who owns what');
    editor.view.scrollDOM.dispatchEvent(new MouseEvent('mouseleave'));
    const equation = await hover(editor, link(editor, 'Equation 1'));
    expect(equation?.querySelector('.rl-xref-card-title')?.textContent).toBe('Equation 1');
    // Without the engine, its TeX.
    expect(equation?.querySelector('.rl-xref-card-math')?.textContent).toBe('E = mc^2');
  });
});

describe('the card of a table reference (#1584)', () => {
  const TABLES = [
    'See @tbl-owners and @tbl-small.',
    '',
    '| Milestone | Owner | Due |',
    '|:----------|------:|-----|',
    '| Review    | Ada   | `Mon` |',
    '| **Beta**  | Bo    | Tue [link](https://example.com) |',
    '| Ship      | Cy    | Wed |',
    '| Retro     | Di    | Thu |',
    '| Party     | Ed    | Fri |',
    '',
    ': Who owns *what* {#tbl-owners}',
    '',
    '| A |',
    '|---|',
    '| 1 |',
    '',
    ': Tiny {#tbl-small}',
    '',
  ].join('\n');
  const rowsOf = (card: HTMLElement | null) =>
    [...(card?.querySelectorAll('.rl-xref-card-table tr') ?? [])].map((row) =>
      [...row.children].map((cell) => cell.textContent),
    );

  it('shows the caption, the header and the first rows, and how many more there are', async () => {
    const editor = editorWith(TABLES);
    const card = await hover(editor, link(editor, 'Table 1'));
    expect(card?.querySelector('.rl-xref-card-title')?.textContent).toBe('Table 1: Who owns what');
    // The header and the first three rows, their cells as the table draws them: no marks.
    expect(rowsOf(card)).toEqual([
      ['Milestone', 'Owner', 'Due'],
      ['Review', 'Ada', 'Mon'],
      ['Beta', 'Bo', 'Tue link'],
      ['Ship', 'Cy', 'Wed'],
    ]);
    expect(card?.querySelectorAll('.rl-xref-card-table th')).toHaveLength(3);
    expect(card?.querySelector('.rl-xref-card-more')?.textContent).toBe('… 2 more rows');
    // A column's alignment is kept.
    const owner = card?.querySelectorAll<HTMLElement>('.rl-xref-card-table tr')[1]?.children[1];
    expect((owner as HTMLElement | undefined)?.style.textAlign).toBe('right');
    expect(card?.querySelector('.rl-xref-card-hint')?.textContent).toMatch(
      /^(⌘|Ctrl)-click to go$/,
    );
    // Nothing is written to the file.
    expect(editor.getDoc()).toBe(TABLES);
  });

  it('shows a table of one row whole, with nothing said of more', async () => {
    const editor = editorWith(TABLES);
    const card = await hover(editor, link(editor, 'Table 2'));
    expect(rowsOf(card)).toEqual([['A'], ['1']]);
    expect(card?.querySelector('.rl-xref-card-more')).toBeNull();
  });

  it('shows each cell as the table draws it, tracked cells too (#1679)', async () => {
    const doc = [
      'See @tbl-cells.',
      '',
      '| Name | Note |',
      '|------|------|',
      '| snake_case_name | \\*lit\\* |',
      '| <!--del k3x9 gone--> | <!--del w2rf gone too--> |',
      '| <!--ins p7qd-->new<!--/p7qd--> | <!--sub g5nb old-->fresh<!--/g5nb--> |',
      '| `a\\|b` | $$z$$ |',
      '| [x [y]](u (v)) | patient_id |',
      '',
      ': Cells {#tbl-cells}',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  bo: {name: Bo}',
      'marks:',
      '  k3x9: {by: bo, at: 2026-11-29T09:04Z}',
      '  w2rf: {by: bo, at: 2026-11-29T09:04Z}',
      '  p7qd: {by: bo, at: 2026-11-29T09:04Z}',
      '  g5nb: {by: bo, at: 2026-11-29T09:04Z}',
      '-->',
      '',
    ].join('\n');
    const editor = editorWith(doc);
    const card = await hover(editor, link(editor, 'Table 1'));
    // The row of deletions is no row; the substitution reads as its new text.
    expect(rowsOf(card)).toEqual([
      ['Name', 'Note'],
      ['snake_case_name', '*lit*'],
      ['new', 'fresh'],
      ['a|b', 'z'],
    ]);
    expect(card?.querySelector('.rl-xref-card-more')?.textContent).toBe('… 1 more row');
    expect(editor.getDoc()).toBe(doc);
  });

  it('goes to the table on ⌘-click, as it does', () => {
    const editor = editorWith(TABLES);
    link(editor, 'Table 1').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, metaKey: true }),
    );
    const line = editor.view.state.doc.lineAt(editor.view.state.selection.main.head);
    expect(line.text).toBe('| Milestone | Owner | Due |');
  });
});

describe('a reference whose target is missing', () => {
  it('stays text, with no card and nowhere to go, as Quarto prints it', () => {
    const editor = editorWith(DOC.replace('See @sec-intro', 'See @sec-missing'));
    expect(() => link(editor, 'sec-missing')).toThrow();
    expect(editor.view.dom.textContent).toContain('@sec-missing');
  });

  it('⌘-click on one that has a target goes there', () => {
    const editor = editorWith();
    link(editor, 'Table 1').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, metaKey: true }),
    );
    const line = editor.view.state.doc.lineAt(editor.view.state.selection.main.head);
    expect(line.text).toBe('| Milestone | Owner |');
  });
});

describe('⌘-click on a citation', () => {
  const press = (element: HTMLElement, metaKey: boolean) =>
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, metaKey }));

  it('goes to its entry in the list, and leaves the caret where it was', async () => {
    const editor = editorWith();
    await ready(editor);
    const before = editor.view.state.selection.main.head;
    press(link(editor, '(Knuth 1984)'), true);
    await until(() => editor.view.dom.querySelector('.rl-ref-found') !== null);
    const found = editor.view.dom.querySelector<HTMLElement>('.rl-ref-found');
    expect(found?.dataset['key']).toBe('knuth1984');
    expect(editor.view.state.selection.main.head).toBe(before);
  });

  it('goes nowhere for a key the bibliography lacks', async () => {
    const editor = editorWith();
    await ready(editor);
    press(link(editor, '(nobody2001?)'), true);
    await wait(50);
    expect(editor.view.dom.querySelector('.rl-ref-found')).toBeNull();
  });

  it('a plain click still puts the caret in it, to edit', async () => {
    const editor = editorWith();
    await ready(editor);
    press(link(editor, '(Knuth 1984)'), false);
    expect(editor.view.dom.textContent).toContain('[@knuth1984]');
  });
});

describe('the card of a cross-reference with no target in the file (#1531)', () => {
  it('says the target is not in this file, with nowhere to go', async () => {
    const editor = editorWith('# Part\n\nThe method is in @sec-methods.\n');
    const el = link(editor, '?@sec-methods');
    expect(el.getAttribute('aria-description')).toBe(
      'The target “sec-methods” isn’t in this file.',
    );
    const card = await hover(editor, el);
    expect(card?.textContent).toBe('The target “sec-methods” isn’t in this file.');
    expect(card?.querySelector('.rl-xref-card-hint')).toBeNull();
  });
});
