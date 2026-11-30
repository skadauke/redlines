// @vitest-environment happy-dom
// Includes of a Quarto file (#1358): a line that holds an include shortcode alone is drawn in place,
// as the document is, read-only, with the file's name and Open; references reach across it both
// ways, and the outline lists its headings.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type IncludeHost } from '../index.ts';
import { includeDecorations, includedHeadings, includePath, summaryOf } from './quarto-include.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const PART = [
  'The part, with a <!--ins k3x9-->new <!--/k3x9-->word.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  'marks:',
  '  k3x9: {by: ada, at: 2026-11-17T10:00Z}',
  '-->',
  '',
].join('\n');

const DOC = '# Host\n\n{{< include _part.qmd >}}\n\nAfter.\n';

function editorAt(
  doc: string,
  cursor: number,
  includes?: IncludeHost,
  dialect: 'gfm' | 'pandoc' = 'pandoc',
): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect, ...(includes ? { includes } : {}) });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: cursor } });
  open.push(editor);
  return editor;
}

/** Waits until the include is drawn with the file's text. */
const drawn = (editor: Editor) =>
  vi.waitFor(() =>
    expect(editor.view.contentDOM.querySelector('.rl-include-body .cm-content')).not.toBeNull(),
  );

describe('the include line', () => {
  it('is a shortcode alone on its line, in any spacing or quotes', () => {
    expect(includePath('{{< include _part.qmd >}}')).toBe('_part.qmd');
    expect(includePath('{{<  include   "dir/a b.qmd"  >}}')).toBe('dir/a b.qmd');
    expect(includePath("  {{< include 'x.qmd' >}}  ")).toBe('x.qmd');
    expect(includePath('Text {{< include x.qmd >}}')).toBeNull();
    expect(includePath('{{< include x.qmd >}} and more')).toBeNull();
    expect(includePath('{{< video x.mp4 >}}')).toBeNull();
  });

  it('counts the pending changes of a file and gives its newest text', () => {
    const { pending, newest } = summaryOf(PART);
    expect(pending).toBe(1);
    expect(newest).toContain('new word');
    expect(newest).not.toContain('<!--');
  });
});

describe('the include block', () => {
  it('replaces the line while the caret is away, and not while it is on it', () => {
    const away = editorAt(DOC, 0);
    let blocks = 0;
    includeDecorations(away.view.state).between(0, DOC.length, () => void blocks++);
    expect(blocks).toBe(1);
    const at = DOC.indexOf('{{<') + 4;
    const on = editorAt(DOC, at);
    blocks = 0;
    includeDecorations(on.view.state).between(0, DOC.length, () => void blocks++);
    expect(blocks).toBe(0);
  });

  it('is none in a Markdown file or inside code', () => {
    const md = editorAt(DOC, 0, undefined, 'gfm');
    expect(includeDecorations(md.view.state).size).toBe(0);
    const code = editorAt('```\n{{< include _part.qmd >}}\n```\n', 0);
    expect(includeDecorations(code.view.state).size).toBe(0);
  });

  it('draws the file in place, read-only, with its name and Open', async () => {
    const read = vi.fn(() => Promise.resolve(PART));
    const openFile = vi.fn();
    const editor = editorAt(DOC, 0, { read, open: openFile });
    await drawn(editor);
    const block = editor.view.contentDOM.querySelector<HTMLElement>('.rl-include')!;
    expect(read).toHaveBeenCalledWith('_part.qmd');
    expect(block.querySelector('.rl-include-name')?.textContent).toBe('_part.qmd');
    // Drawn as the document is, in a reading view: no marker and no ledger show.
    const body = block.querySelector<HTMLElement>('.rl-include-body .cm-content')!;
    expect(body.getAttribute('contenteditable')).toBe('false');
    expect(body.textContent).toContain('The part, with a new word.');
    expect(body.textContent).not.toContain('<!--');
    block
      .querySelector('.rl-include-open')!
      .dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    expect(openFile).toHaveBeenCalledWith('_part.qmd');
    // Nothing of the included file went into this document.
    expect(editor.view.state.doc.toString()).toBe(DOC);
  });

  it('opens the file in a window of its own on a ⇧-click, and its hint says so (#1587)', async () => {
    const openFile = vi.fn();
    const editor = editorAt(DOC, 0, { read: () => Promise.resolve(PART), open: openFile });
    await drawn(editor);
    const button = editor.view.contentDOM.querySelector<HTMLButtonElement>('.rl-include-open')!;
    // A click does what it did: the file opens here, with the call as it was.
    button.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    expect(openFile).toHaveBeenLastCalledWith('_part.qmd');
    // A ⇧-click asks for a new window.
    button.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, shiftKey: true }));
    expect(openFile).toHaveBeenLastCalledWith('_part.qmd', { newWindow: true });
    // The keys say the same: Return opens it here, ⇧-Return in a new window.
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(openFile).toHaveBeenLastCalledWith('_part.qmd');
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }),
    );
    expect(openFile).toHaveBeenLastCalledWith('_part.qmd', { newWindow: true });
    expect(openFile).toHaveBeenCalledTimes(4);
    // Resting on it says both, in the app's hint (a title, which the window draws as its hint).
    expect(button.title).toBe('Open _part.qmd. ⇧-click opens it in a new window.');
    expect(button.getAttribute('aria-label')).toBe('Open _part.qmd');
    // Nothing went into this document.
    expect(editor.view.state.doc.toString()).toBe(DOC);
  });

  it('draws Open as a light gray pill, in the theme’s tokens (#1587)', async () => {
    const editor = editorAt(DOC, 0, { read: () => Promise.resolve(PART), open: vi.fn() });
    await drawn(editor);
    const rule = (selector: string) =>
      Array.from(document.styleSheets)
        .flatMap((sheet) => Array.from(sheet.cssRules as ArrayLike<CSSRule>))
        .map((each) => each.cssText)
        .find((text) =>
          new RegExp(`${selector.replace('.', '\\.')}\\s*\\{`).test(text.split('{')[0] + '{'),
        );
    const pill = rule('.rl-include-open');
    expect(pill, 'the rule is there').toBeDefined();
    expect(pill).toMatch(/background-color:\s*var\(--rl-tint\)/);
    expect(pill).toMatch(/border-radius:\s*999px/);
    expect(pill).toMatch(/color:\s*var\(--rl-ink-2\)/);
    expect(rule('.rl-include-open:hover')).toMatch(/background-color:\s*var\(--rl-pressed\)/);
  });

  it('offers to open the file when typed in, and changes nothing', async () => {
    const editor = editorAt(DOC, 0, { read: () => Promise.resolve(PART), open: vi.fn() });
    await drawn(editor);
    const block = editor.view.contentDOM.querySelector<HTMLElement>('.rl-include')!;
    block.dispatchEvent(
      new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }),
    );
    block.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }),
    );
    expect(block.querySelector('.rl-include-note')?.textContent).toBe(
      'is a file of its own: open it to edit it.',
    );
    expect(editor.view.state.doc.toString()).toBe(DOC);
  });

  it('draws the file again when it changed on disk and the window comes back', async () => {
    let text = PART;
    const read = vi.fn(() => Promise.resolve(text));
    const editor = editorAt(DOC, 0, { read, open: vi.fn() });
    await drawn(editor);
    text = 'Changed elsewhere.\n';
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() =>
      expect(
        editor.view.contentDOM.querySelector('.rl-include-body .cm-content')?.textContent,
      ).toContain('Changed elsewhere.'),
    );
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.length } });
    expect(includeDecorations(editor.view.state).size).toBe(1);
  });

  it('reaches the include’s targets from the document, and the document’s from the include', async () => {
    const part = '## Part {#sec-part}\n\nBack to @sec-host.\n';
    const doc = '# Host {#sec-host}\n\nSee @sec-part.\n\n{{< include _part.qmd >}}\n\nEnd.\n';
    const editor = editorAt(doc, doc.length, { read: () => Promise.resolve(part), open: vi.fn() });
    await drawn(editor);
    await vi.waitFor(() =>
      expect(editor.view.contentDOM.querySelector('.cm-line .rl-xref')?.textContent).toBe('Part'),
    );
    expect(editor.view.contentDOM.querySelector('.rl-include-body .rl-xref')?.textContent).toBe(
      'Host',
    );
    // The outline's list holds the include's heading, at its include line.
    expect(includedHeadings(editor.view.state)).toEqual([
      { from: doc.indexOf('{{<'), level: 2, text: 'Part' },
    ]);
  });

  it('draws an include of an include, and its headings', async () => {
    const files: Record<string, string> = {
      '_a.qmd': '## A\n\n{{< include _b.qmd >}}\n',
      '_b.qmd': '## B {#sec-b}\n\nThe inner one.\n',
    };
    const doc = 'See @sec-b.\n\n{{< include _a.qmd >}}\n';
    const editor = editorAt(doc, 0, {
      read: (path) => Promise.resolve(files[path] ?? null),
      open: vi.fn(),
    });
    await vi.waitFor(() =>
      expect(editor.view.contentDOM.querySelectorAll('.rl-include .rl-include')).toHaveLength(1),
    );
    expect(editor.view.contentDOM.textContent).toContain('The inner one.');
    expect(includedHeadings(editor.view.state).map((heading) => heading.text)).toEqual(['A', 'B']);
    await vi.waitFor(() =>
      expect(editor.view.contentDOM.querySelector('.cm-line .rl-xref')?.textContent).toBe('B'),
    );
  });

  it('draws a chain of includes four deep, and says where it stops', async () => {
    // d1 includes d2, which includes d3, and so on to d6.
    const files: Record<string, string> = {};
    for (let n = 1; n <= 6; n++) {
      files[`d${n}.qmd`] = `Part ${n}.\n\n${n < 6 ? `{{< include d${n + 1}.qmd >}}\n` : ''}`;
    }
    const doc = 'Top.\n\n{{< include d1.qmd >}}\n';
    const editor = editorAt(doc, 0, {
      read: (path) => Promise.resolve(files[path] ?? null),
      open: vi.fn(),
    });
    await vi.waitFor(() => expect(editor.view.contentDOM.textContent).toContain('Part 4.'));
    expect(editor.view.contentDOM.textContent).not.toContain('Part 5.');
    expect(editor.view.contentDOM.textContent).not.toContain('{{<');
    const notes = [...editor.view.contentDOM.querySelectorAll('.rl-include-note')].map(
      (note) => note.textContent,
    );
    expect(notes).toContain('nested too deeply');
  });

  it('reads only a new include when the text changes, and every one when the window comes back', async () => {
    const read = vi.fn((path: string) => Promise.resolve(`The ${path}.\n`));
    const editor = editorAt(DOC, 0, { read, open: vi.fn() });
    await drawn(editor);
    expect(read).toHaveBeenCalledTimes(1);
    // Typing before the include reads nothing again.
    editor.view.dispatch({ changes: { from: 0, insert: 'More ' } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(read).toHaveBeenCalledTimes(1);
    // A second include is read alone.
    const end = editor.view.state.doc.length;
    editor.view.dispatch({ changes: { from: end, insert: '\n{{< include _other.qmd >}}\n' } });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read).toHaveBeenLastCalledWith('_other.qmd');
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  });

  it('draws none in front matter or in a math block', () => {
    const front = editorAt('---\ninclude: {{< include a.qmd >}}\n{{< include b.qmd >}}\n---\n', 0);
    expect(includeDecorations(front.view.state).size).toBe(0);
    const math = editorAt('$$\n{{< include c.qmd >}}\n$$\n', 0);
    expect(includeDecorations(math.view.state).size).toBe(0);
  });

  it('says so when the file can’t be read, and has no buttons without a host', async () => {
    const missing = editorAt(DOC, 0, { read: () => Promise.resolve(null), open: vi.fn() });
    await vi.waitFor(() =>
      expect(missing.view.contentDOM.querySelector('.rl-include-note')?.textContent).toBe(
        'not found',
      ),
    );
    expect(missing.view.contentDOM.querySelector('.rl-include-body')).toBeNull();
    const bare = editorAt(DOC, 0);
    expect(bare.view.contentDOM.querySelector('.rl-include-open')).toBeNull();
    expect(bare.view.contentDOM.querySelector('.rl-include-name')?.textContent).toBe('_part.qmd');
  });
});
