// @vitest-environment happy-dom
// A local picture whose file isn't where its link says, as after a move made elsewhere (#1350): a
// box with the file's name, and Find… when the host can look; a remote picture that fails is its
// alt text, as before.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type EditorOptions } from './index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    resolveImage: (src) => `app://${src}`,
    ...options,
  });
  open.push(editor);
  // The caret is away from the pictures, which are drawn.
  editor.view.dispatch({ selection: { anchor: doc.length } });
  forceParsing(editor.view, doc.length, 5000);
  return editor;
}

/** The picture's file isn't there: its load fails. */
function failToLoad(editor: Editor): void {
  for (const img of editor.view.contentDOM.querySelectorAll('img')) {
    img.dispatchEvent(new Event('error'));
  }
}

const DOC = 'Intro.\n\n![The shot](images/my%20shot.png)\n\nAfter.\n';

describe('a missing picture (#1350)', () => {
  it('is a box with its file’s name, and Find… calls the host', () => {
    const findPictures = vi.fn();
    const editor = load(DOC, { findPictures });
    failToLoad(editor);
    const box = editor.view.contentDOM.querySelector<HTMLElement>('.rl-image-box');
    expect(box).not.toBeNull();
    expect(box!.querySelector('.rl-image-box-name')?.textContent).toBe('my shot.png');
    const find = box!.querySelector<HTMLButtonElement>('.rl-image-find');
    expect(find?.textContent).toBe('Find…');
    // Pressing it leaves the caret where it is.
    const head = editor.view.state.selection.main.head;
    find!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    find!.click();
    expect(findPictures).toHaveBeenCalledOnce();
    expect(editor.view.state.selection.main.head).toBe(head);
  });

  it('has no Find… where the host can’t look', () => {
    const editor = load(DOC);
    failToLoad(editor);
    const box = editor.view.contentDOM.querySelector('.rl-image-box');
    expect(box).not.toBeNull();
    expect(box!.querySelector('.rl-image-find')).toBeNull();
  });

  it('leaves a remote picture that fails as its alt text', () => {
    const editor = load('Intro.\n\n![A remote one](https://example.org/a.png)\n\nAfter.\n', {
      findPictures: vi.fn(),
    });
    failToLoad(editor);
    expect(editor.view.contentDOM.querySelector('.rl-image-box')).toBeNull();
    expect(editor.view.contentDOM.querySelector('.rl-image-missing')?.textContent).toBe(
      'A remote one',
    );
  });
});
