// @vitest-environment happy-dom
// A figure's caption in a pandoc file (#1585): an image with a `{#fig-…}` id on a line of its own is
// drawn as its picture with the caption under it, "Figure 1: …", numbered as Quarto numbers figures
// and in the style of a table's caption. The caption's words are the image's alt text, which stays
// text in the line, edited in place; the syntax around it is hidden.
//
// The attributes (#1586) are a chip after the caption that says the id, or, for a picture with no id,
// its first attribute; a press on it opens just the braces, as source at the body's size, with the
// picture and the caption still drawn.

import { forceParsing, syntaxTreeAvailable } from '@codemirror/language';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type IncludeHost } from '../index.ts';
import { setViewModeEffect } from '../tracked/field.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  'See @fig-first and @fig-sketch.',
  '',
  '![The first sketch](first.png){#fig-first}',
  '',
  '![A pencil sketch of the red caret](sketch.png){#fig-sketch width=50%}',
  '',
  '![No id](plain.png)',
  '',
  'Some text and ![inline](inline.png){#fig-inline} in a line.',
  '',
  'Last.',
  '',
].join('\n');

function editorOf(
  doc: string,
  options: {
    dialect?: 'gfm' | 'pandoc';
    tracking?: boolean;
    includes?: IncludeHost;
    math?: () => Promise<{ renderToString(tex: string): string }>;
  } = {},
): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    dialect: options.dialect ?? 'pandoc',
    tracking: options.tracking ?? false,
    resolveImage: (src) => `file:///project/${src}`,
    ...(options.includes ? { includes: options.includes } : {}),
    ...(options.math ? { math: options.math } : {}),
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: doc.length } });
  open.push(editor);
  return editor;
}

const lines = (editor: Editor) => [
  ...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line'),
];
const figures = (editor: Editor) =>
  lines(editor).filter((line) => line.classList.contains('rl-figure'));

describe('a figure with an id', () => {
  it('is drawn with its caption under the picture, in each look', () => {
    const editor = editorOf(DOC);
    for (const mode of ['redlines', 'simple', 'clean'] as const) {
      editor.view.dispatch({ effects: setViewModeEffect.of(mode) });
      const [first, second, more] = figures(editor);
      expect(first, mode).toBeDefined();
      expect(second, mode).toBeDefined();
      expect(more, `${mode}: the other lines are no figures`).toBeUndefined();
      // The picture first, then the label and the words: the line's text is the caption.
      const picture = first?.querySelector('.rl-image');
      const label = first?.querySelector('.rl-figure-label');
      expect(picture?.querySelector('img'), mode).not.toBeNull();
      expect(label?.textContent).toBe('Figure 1: ');
      expect(
        picture!.compareDocumentPosition(label!) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${mode}: the label follows the picture`,
      ).toBeTruthy();
      expect(first?.textContent).toBe('Figure 1: The first sketch#fig-first');
      // The chip says the id: the other attributes (`width=50%`) are in the source it opens.
      expect(second?.textContent).toBe('Figure 2: A pencil sketch of the red caret#fig-sketch');
      expect(second?.querySelector('.rl-attr-chip')?.textContent).toBe('#fig-sketch');
      // Nothing of the syntax shows.
      for (const line of [first, second]) {
        expect(line?.textContent).not.toMatch(/!\[|\]\(|\.png|\{#|width/);
      }
    }
  });

  it('is numbered as the cross-references to it are, in the order of the document', () => {
    const editor = editorOf(DOC);
    const refs = () =>
      [...editor.view.contentDOM.querySelectorAll('.rl-xref')].map((link) => link.textContent);
    expect(refs()).toEqual(['Figure 1', 'Figure 2']);
    // A figure above the others renumbers them, and their captions follow.
    const at = DOC.indexOf('![The first sketch]');
    editor.view.dispatch({ changes: { from: at, insert: '![Zero](zero.png){#fig-zero}\n\n' } });
    expect(refs()).toEqual(['Figure 2', 'Figure 3']);
    expect(
      figures(editor).map((line) => line.querySelector('.rl-figure-label')?.textContent),
    ).toEqual(['Figure 1: ', 'Figure 2: ', 'Figure 3: ']);
  });

  it('keeps its words as text of the document, which are edited in place', () => {
    const editor = editorOf(DOC);
    expect(editor.getDoc()).toBe(DOC);
    const at = DOC.indexOf('first sketch');
    // The caret in the words shows no source: the picture and the label stay.
    editor.view.dispatch({ selection: { anchor: at } });
    const [line] = figures(editor);
    expect(line?.querySelector('.rl-image img')).not.toBeNull();
    expect(line?.textContent).toBe('Figure 1: The first sketch#fig-first');
    editor.view.dispatch(editor.view.state.replaceSelection('very '), { userEvent: 'input.type' });
    expect(editor.getDoc()).toContain('![The very first sketch](first.png){#fig-first}');
    const [after] = figures(editor);
    expect(after?.textContent).toBe('Figure 1: The very first sketch#fig-first');
    expect(after?.querySelector('.rl-image img')).not.toBeNull();
  });

  it('opens just its attributes, as source, while the caret is in them', () => {
    const editor = editorOf(DOC);
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('#fig-sketch') } });
    const [first, second] = figures(editor);
    // The picture and the caption stay drawn, and the chip is the braces, as they are written.
    expect(second?.querySelector('.rl-image img')).not.toBeNull();
    expect(second?.querySelector('.rl-figure-label')?.textContent).toBe('Figure 2: ');
    expect(second?.querySelector('.rl-attr-chip')).toBeNull();
    expect(second?.querySelector('.rl-attr-source')?.textContent).toBe('{#fig-sketch width=50%}');
    expect(second?.textContent).toBe(
      'Figure 2: A pencil sketch of the red caret{#fig-sketch width=50%}',
    );
    // The other figure keeps its chip, and nothing is shown as the whole image's source.
    expect(first?.querySelector('.rl-attr-chip')?.textContent).toBe('#fig-first');
    expect(lines(editor).some((line) => line.textContent?.includes('sketch.png'))).toBe(false);
    // The caret leaves: the chip again.
    editor.view.dispatch({ selection: { anchor: DOC.length } });
    expect(figures(editor)[1]?.querySelector('.rl-attr-chip')?.textContent).toBe('#fig-sketch');
    expect(editor.getDoc()).toBe(DOC);
  });

  it('opens its attributes on a press on the chip, with the caret after the brace', () => {
    const editor = editorOf(DOC);
    editor.view.focus = () => {};
    editor.view.contentDOM.focus = () => {};
    const chip = figures(editor)[1]!.querySelector('.rl-attr-chip')!;
    chip.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    expect(editor.view.state.selection.main.head).toBe(DOC.indexOf('#fig-sketch'));
    expect(figures(editor)[1]?.querySelector('.rl-attr-source')?.textContent).toBe(
      '{#fig-sketch width=50%}',
    );
    expect(figures(editor)[1]?.querySelector('.rl-image img')).not.toBeNull();
  });

  it('has its attributes edited as text, in a figure and in a change', () => {
    for (const tracking of [false, true]) {
      const editor = editorOf(DOC, { tracking });
      editor.view.dispatch({ selection: { anchor: DOC.indexOf('50%}') + 1 } });
      editor.view.dispatch(editor.view.state.replaceSelection('0'), { userEvent: 'input.type' });
      // The edit's parse has a budget of time (CodeMirror's 20 ms): on a busy machine it can stop
      // short of the figure's attributes, which the view then draws once the rest of the parse is
      // done in the background (#2619). The row reads the view after that parse, as `editorOf`
      // does after the first.
      forceParsing(editor.view, editor.view.state.doc.length, 10_000);
      expect(editor.getDoc(), `tracking ${tracking}`).toContain(
        '![A pencil sketch of the red caret](sketch.png){#fig-sketch width=500%}',
      );
      expect(editor.getParsed().marks, `tracking ${tracking}`).toHaveLength(tracking ? 1 : 0);
      // Still a figure, still drawn, with its attributes open under the caret.
      const line = figures(editor).find((each) => each.textContent?.includes('A pencil'));
      expect(line?.querySelector('.rl-image img')).not.toBeNull();
      expect(line?.querySelector('.rl-attr-source')?.textContent).toBe('{#fig-sketch width=500%}');
    }
  });

  it('draws the attributes edited as text once a parse cut short is done (#2619)', () => {
    const editor = editorOf(DOC, { tracking: true });
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('50%}') + 1 } });
    // The edit's parse runs out of its time at once, as on a machine too busy to give it 20 ms.
    const real = Date.now.bind(Date);
    let skew = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + (skew += 30));
    try {
      editor.view.dispatch(editor.view.state.replaceSelection('0'), { userEvent: 'input.type' });
    } finally {
      clock.mockRestore();
    }
    expect(syntaxTreeAvailable(editor.view.state, editor.view.state.doc.length)).toBe(false);
    // The rest of the parse, as the view's background work does it: the attributes are drawn.
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    const line = figures(editor).find((each) => each.textContent?.includes('A pencil'));
    expect(line?.querySelector('.rl-image img')).not.toBeNull();
    expect(line?.querySelector('.rl-attr-source')?.textContent).toBe('{#fig-sketch width=500%}');
  });

  it('has no caption where it has no id, or is not on a line of its own, or is Markdown', () => {
    const editor = editorOf(DOC);
    const plain = lines(editor).find((line) => line.querySelector('img[src$="plain.png"]'));
    expect(plain?.classList.contains('rl-figure')).toBe(false);
    expect(plain?.querySelector('.rl-figure-label')).toBeNull();
    const inline = lines(editor).find((line) => line.textContent?.includes('Some text'));
    expect(inline?.querySelector('.rl-figure-label')).toBeNull();
    const markdown = editorOf(DOC, { dialect: 'gfm' });
    expect(markdown.view.contentDOM.querySelector('.rl-figure-label')).toBeNull();
  });

  it('leaves a duplicate id without its label: the first figure has it, as the reference reads', () => {
    const doc = [
      'See @fig-x and @fig-y.',
      '',
      '![First](a.png){#fig-x}',
      '',
      '![Second, with the same id](b.png){#fig-x}',
      '',
      '![Third](c.png){#fig-y}',
      '',
      'End.',
      '',
    ].join('\n');
    const editor = editorOf(doc);
    const [first, second, third] = figures(editor);
    // The reference reaches the first, and only the first is its label's.
    expect(first?.querySelector('.rl-figure-label')?.textContent).toBe('Figure 1: ');
    expect(second?.querySelector('.rl-figure-label')).toBeNull();
    // The duplicate is still the picture with its words and its chip.
    expect(second?.querySelector('.rl-image img')).not.toBeNull();
    expect(second?.textContent).toBe('Second, with the same id#fig-x');
    // A figure after it keeps the number the references give it: the reader counts the duplicate.
    expect(third?.querySelector('.rl-figure-label')?.textContent).toBe('Figure 3: ');
    expect(
      [...editor.view.contentDOM.querySelectorAll('.rl-xref')].map((link) => link.textContent),
    ).toEqual(['Figure 1', 'Figure 3']);
    // Taking the first away hands the label to the next one with the id.
    const at = doc.indexOf('![First]');
    editor.view.dispatch({ changes: { from: at, to: doc.indexOf('![Second'), insert: '' } });
    expect(figures(editor)[0]?.querySelector('.rl-figure-label')?.textContent).toBe('Figure 1: ');
  });

  it('has an empty caption read as its label alone, and edits there', () => {
    const doc = '![](empty.png){#fig-empty}\n\nEnd.\n';
    const editor = editorOf(doc);
    const [line] = figures(editor);
    expect(line?.textContent).toBe('Figure 1#fig-empty');
    editor.view.dispatch({ selection: { anchor: doc.indexOf('](') } });
    editor.view.dispatch(editor.view.state.replaceSelection('Words'), { userEvent: 'input.type' });
    expect(editor.getDoc()).toBe('![Words](empty.png){#fig-empty}\n\nEnd.\n');
    expect(figures(editor)[0]?.textContent).toBe('Figure 1: Words#fig-empty');
  });
});

describe('the marks in a figure’s caption (#1626)', () => {
  const CAPTION =
    '![A *very* **bold** `code` caption with $x^2$ and a [link](https://example.com)](sketch.png){#fig-x}';
  const MARKED = ['Intro.', '', CAPTION, '', 'End.', ''].join('\n');
  const math = () =>
    Promise.resolve({ renderToString: (tex: string) => `<span class="katex">${tex}</span>` });

  it('are drawn as a paragraph draws them, not shown as marks', async () => {
    const editor = editorOf(MARKED, { math });
    await vi.waitFor(() => expect(editor.view.contentDOM.querySelector('.rl-math')).not.toBeNull());
    const line = figures(editor)[0];
    expect(line?.querySelector('.rl-em')?.textContent).toBe('very');
    expect(line?.querySelector('.rl-strong')?.textContent).toBe('bold');
    expect(line?.querySelector('.rl-code')?.textContent).toBe('code');
    expect(line?.querySelector('.rl-link')?.textContent).toBe('link');
    expect(line?.textContent).toBe('Figure 1: A very bold code caption with x^2 and a link#fig-x');
    expect(line?.textContent).not.toMatch(/[*`[\]]|https/);
    // The picture is drawn, and the file is as it was written.
    expect(line?.querySelector('.rl-image img')).not.toBeNull();
    expect(editor.getDoc()).toBe(MARKED);
  });

  it('are no part of the picture’s alt text, which a screen reader reads as the plain words', () => {
    const editor = editorOf(MARKED, { math });
    const alt = () => figures(editor)[0]?.querySelector('.rl-image img')?.getAttribute('alt');
    expect(alt()).toBe('A very bold code caption with x^2 and a link');
    // A change in the words is read as its new text, without its markers.
    const doc = [
      '![A <!--ins k3x9-->new <!--/k3x9-->*very* \\*plain\\* word](a.png){#fig-a}',
      '',
      'End.',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada}',
      'marks:',
      '  k3x9: {by: ada, at: 2026-11-30T09:00Z}',
      '-->',
      '',
    ].join('\n');
    const tracked = editorOf(doc);
    expect(figures(tracked)[0]?.querySelector('.rl-image img')?.getAttribute('alt')).toBe(
      'A new very *plain* word',
    );
  });

  it('show their marks only where the caret is in the element, as a paragraph’s do', () => {
    const editor = editorOf(MARKED);
    editor.view.dispatch({ selection: { anchor: MARKED.indexOf('very') + 1 } });
    const line = figures(editor)[0];
    expect(line?.textContent).toContain('A *very* bold code');
    expect(line?.textContent).not.toContain('**bold**');
    expect(line?.textContent).not.toContain('`code`');
    // The picture stays drawn while the caret is in the words.
    expect(line?.querySelector('.rl-image img')).not.toBeNull();
  });

  it('are drawn in each look', () => {
    const editor = editorOf(MARKED);
    for (const mode of ['redlines', 'simple', 'clean'] as const) {
      editor.view.dispatch({ effects: setViewModeEffect.of(mode) });
      expect(figures(editor)[0]?.querySelector('.rl-em')?.textContent, mode).toBe('very');
    }
  });
});

describe('a figure in a document with includes', () => {
  const PART = [
    '![In the part](part.png){#fig-part}',
    '',
    '![Its twin](twin.png){#fig-twin}',
    '',
  ].join('\n');
  const host = (text: string): IncludeHost => ({
    read: () => Promise.resolve(text),
    open: vi.fn(),
  });
  const drawn = (editor: Editor) =>
    vi.waitFor(() =>
      expect(editor.view.contentDOM.querySelector('.rl-include-body .cm-content')).not.toBeNull(),
    );
  /** The labels of the figures drawn in the editor itself, not in the include's block. */
  const outside = (editor: Editor) =>
    figures(editor)
      .filter((line) => !line.closest('.rl-include'))
      .map((line) => line.querySelector('.rl-figure-label')?.textContent ?? null);

  it('numbers its own figures after the include’s, and labels each', async () => {
    const doc = '{{< include _part.qmd >}}\n\n![In the host](host.png){#fig-host}\n\nEnd.\n';
    const editor = editorOf(doc, { includes: host(PART) });
    editor.view.dispatch({ selection: { anchor: doc.length } });
    await drawn(editor);
    // The include has two figures: the host's is the third, as Quarto numbers the expanded file.
    expect(outside(editor)).toEqual(['Figure 3: ']);
  });

  it('leaves the label off a figure that repeats an id the include has first', async () => {
    const doc = [
      '{{< include _part.qmd >}}',
      '',
      '![Again](again.png){#fig-part}',
      '',
      '![Once](once.png){#fig-once}',
      '',
      'End.',
      '',
    ].join('\n');
    const editor = editorOf(doc, { includes: host(PART) });
    editor.view.dispatch({ selection: { anchor: doc.length } });
    await drawn(editor);
    expect(outside(editor)).toEqual([null, 'Figure 4: ']);
  });
});

describe('a figure whose words are typed in with Track Changes on', () => {
  it('is one change of the image, and stays drawn as a figure', () => {
    const editor = editorOf(DOC, { tracking: true });
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('first sketch') } });
    editor.view.dispatch(editor.view.state.replaceSelection('very '), { userEvent: 'input.type' });
    const parsed = editor.getParsed();
    expect(parsed.marks).toHaveLength(1);
    expect(parsed.marks[0]?.kind).toBe('sub');
    expect(editor.getDoc()).toContain('![The very first sketch](first.png){#fig-first}');
    // The next keys are in the change that is there already: still one.
    editor.view.dispatch(editor.view.state.replaceSelection('very '), { userEvent: 'input.type' });
    expect(editor.getParsed().marks).toHaveLength(1);
    expect(editor.getDoc()).toContain('![The very very first sketch](first.png){#fig-first}');
    const [line] = figures(editor);
    expect(line?.querySelector('.rl-image img')).not.toBeNull();
    expect(line?.querySelector('.rl-figure-label')?.textContent).toBe('Figure 1: ');
  });
});

describe('the caret and the keys at the edges of a figure', () => {
  const FIRST = '![The first sketch](first.png){#fig-first}';
  const start = DOC.indexOf(FIRST);
  const wordsFrom = start + 2;
  const wordsTo = wordsFrom + 'The first sketch'.length;
  const blockFrom = DOC.indexOf('{#fig-first}');
  const end = start + FIRST.length;

  /** Whether one atomic range of the editor covers `from`–`to` whole: a unit the caret steps over. */
  function unit(editor: Editor, from: number, to: number): boolean {
    let found = false;
    for (const atoms of editor.view.state.facet(EditorView.atomicRanges)) {
      atoms(editor.view).between(from, to, (a, b) => {
        if (a <= from && b >= to) found = true;
      });
    }
    return found;
  }
  const press = (editor: Editor, key: string) =>
    runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key }), 'editor');

  it('steps over the picture, over the link and over the chip as one unit each', () => {
    const editor = editorOf(DOC);
    expect(unit(editor, start, wordsFrom)).toBe(true);
    expect(unit(editor, wordsTo, blockFrom)).toBe(true);
    expect(unit(editor, blockFrom, end)).toBe(true);
    // No unit holds the link and the chip both: the caret reaches the chip's edge, which opens it.
    expect(unit(editor, wordsTo, end)).toBe(false);
  });

  it('selects the whole figure on a key that would take a piece of its syntax', () => {
    for (const [key, at] of [
      ['Backspace', wordsFrom],
      ['Backspace', blockFrom],
      ['Delete', start],
      ['Delete', wordsTo],
    ] as const) {
      const editor = editorOf(DOC);
      editor.view.dispatch({ selection: { anchor: at } });
      expect(press(editor, key), `${key} at ${at}`).toBe(true);
      expect(editor.getDoc(), `${key} at ${at} changes nothing`).toBe(DOC);
      const { from, to } = editor.view.state.selection.main;
      expect(editor.view.state.sliceDoc(from, to)).toBe(FIRST);
      // Drawn selected, with its picture outlined.
      expect(figures(editor)[0]?.querySelector('.rl-image-selected')).not.toBeNull();
    }
  });

  it('leaves the keys to the editor in the middle of the words, in the open braces and elsewhere', () => {
    const editor = editorOf(DOC);
    editor.view.dispatch({ selection: { anchor: wordsFrom + 3 } });
    press(editor, 'Backspace');
    expect(editor.getDoc()).toBe(DOC.replace('The first sketch', 'Th first sketch'));
    press(editor, 'Delete');
    expect(editor.getDoc()).toBe(DOC.replace('The first sketch', 'Thfirst sketch'));
    // At the end of the line the braces are open, and are text: Backspace takes the `}`, and the
    // figure is no figure until it is put back, as a heading's attributes are.
    const braces = editorOf(DOC);
    braces.view.dispatch({ selection: { anchor: end } });
    press(braces, 'Backspace');
    expect(braces.getDoc()).toBe(DOC.replace('{#fig-first}', '{#fig-first'));
    expect(braces.view.state.selection.main.empty).toBe(true);
    // Backspace at the start of the picture, and Delete at the end of the figure, take no syntax
    // of it: they join lines as they do anywhere.
    for (const [key, at] of [
      ['Backspace', start],
      ['Delete', end],
    ] as const) {
      const other = editorOf(DOC);
      other.view.dispatch({ selection: { anchor: at } });
      press(other, key);
      expect(other.getDoc(), key).toContain(key === 'Delete' ? '{#fig-first}' : FIRST);
      expect(other.view.state.selection.main.empty, key).toBe(true);
    }
  });
});

describe('a picture with attributes and no id', () => {
  const PICS = [
    '![A cat](cat.png){width=50% .wide}',
    '',
    '![A dog](dog.png){.wide #the-dog}',
    '',
    '![A bird](bird.png)',
    '',
    'Text ![inline](inline.png){width=20px} here.',
    '',
    'End.',
    '',
  ].join('\n');
  const pictures = (editor: Editor) =>
    lines(editor).filter((line) => line.classList.contains('rl-picture-attrs'));
  const press = (editor: Editor, key: string) =>
    runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key }), 'editor');

  it('shows its first attribute as a chip under it, or its id where it has one', () => {
    const editor = editorOf(PICS);
    const [cat, dog, more] = pictures(editor);
    expect(more, 'the bird and the inline picture have no chip').toBeUndefined();
    expect(cat?.querySelector('.rl-image img')).not.toBeNull();
    expect(cat?.querySelector('.rl-attr-chip')?.textContent).toBe('width=50%');
    expect(dog?.querySelector('.rl-attr-chip')?.textContent).toBe('#the-dog');
    // No caption: it is no figure, and its line holds the picture and the chip.
    expect(cat?.textContent).toBe('width=50%');
    expect(cat?.querySelector('.rl-figure-label')).toBeNull();
    expect(lines(editor).some((line) => line.classList.contains('rl-figure'))).toBe(false);
    const inline = lines(editor).find((line) => line.textContent?.includes('Text '));
    expect(inline?.querySelector('.rl-attr-chip')).toBeNull();
  });

  it('is drawn as before in a Markdown file', () => {
    const editor = editorOf(PICS, { dialect: 'gfm' });
    expect(editor.view.contentDOM.querySelector('.rl-attr-chip')).toBeNull();
    expect(editor.view.contentDOM.querySelector('.rl-picture-attrs')).toBeNull();
  });

  it('opens just its attributes on a press on the chip, the picture staying drawn', () => {
    const editor = editorOf(PICS);
    editor.view.focus = () => {};
    editor.view.contentDOM.focus = () => {};
    const chip = pictures(editor)[0]!.querySelector('.rl-attr-chip')!;
    chip.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    expect(editor.view.state.selection.main.head).toBe(PICS.indexOf('width=50%'));
    const [cat, dog] = pictures(editor);
    expect(cat?.querySelector('.rl-attr-source')?.textContent).toBe('{width=50% .wide}');
    expect(cat?.querySelector('.rl-attr-chip')).toBeNull();
    expect(cat?.querySelector('.rl-image img')).not.toBeNull();
    expect(dog?.querySelector('.rl-attr-chip')?.textContent).toBe('#the-dog');
    expect(editor.getDoc()).toBe(PICS);
  });

  it('is selected whole by a key at its edge, so that no attributes are left behind', () => {
    const blockFrom = PICS.indexOf('{width=50%');
    for (const [key, at] of [
      ['Backspace', blockFrom],
      ['Delete', 0],
    ] as const) {
      const editor = editorOf(PICS);
      editor.view.dispatch({ selection: { anchor: at } });
      expect(press(editor, key), `${key} at ${at}`).toBe(true);
      expect(editor.getDoc()).toBe(PICS);
      const { from, to } = editor.view.state.selection.main;
      expect(editor.view.state.sliceDoc(from, to)).toBe('![A cat](cat.png){width=50% .wide}');
    }
  });
});

describe('a figure in Quarto columns', () => {
  const COLUMNS = [
    '![Above the columns](above.png){#fig-above}',
    '',
    '::: {.columns}',
    '::: {.column width="50%"}',
    '![Left sketch](left.png){#fig-left}',
    ':::',
    '::: {.column width="50%"}',
    'Text on the right.',
    ':::',
    ':::',
    '',
    '![Below the columns](below.png){#fig-below}',
    '',
    'After.',
    '',
  ].join('\n');

  it('has its caption in its column, numbered with the figures outside it', () => {
    const editor = editorOf(COLUMNS);
    editor.view.dispatch({ selection: { anchor: COLUMNS.indexOf('After.') } });
    const column = editor.view.contentDOM.querySelector('.rl-columns .rl-column');
    expect(column, 'the columns are drawn').not.toBeNull();
    expect(column?.querySelector('.cm-line.rl-figure .rl-image img')).not.toBeNull();
    // The figure above the columns is the first: the column's is the second, as in Quarto's own count.
    expect(column?.querySelector('.rl-figure-label')?.textContent).toBe('Figure 2: ');
    expect(column?.querySelector('.rl-figure-words')?.textContent).toBe('Left sketch');
    // The figures outside the columns are drawn in the editor itself.
    const outside = [...editor.view.contentDOM.querySelectorAll('.cm-line.rl-figure')]
      .filter((line) => !line.closest('.rl-columns'))
      .map((line) => line.querySelector('.rl-figure-label')?.textContent);
    expect(outside).toEqual(['Figure 1: ', 'Figure 3: ']);
    expect(editor.getDoc()).toBe(COLUMNS);
  });
});
