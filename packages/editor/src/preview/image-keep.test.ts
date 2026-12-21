// @vitest-environment happy-dom
// A picture that CodeMirror draws again keeps the element it has (#1573): a line whose decorations
// change (a selection across blocks makes it a whole block) is built again, and a new `<img>` is
// blank until it has loaded and decoded: the picture flashed as an empty box.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = 'An intro.\n\n![A cat](cat.png)\n\nAn outro.\n\n![Another](dog.png)\n\nThe end.\n';

function editorOf(doc = DOC): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    view: 'redlines',
    resolveImage: (src) => `app://${src}`,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: 0 } });
  open.push(editor);
  return editor;
}

const pictures = (editor: Editor) => [
  ...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-image-frame img'),
];

/** The pictures as the page has them once they have loaded: a page with no network loads none. */
function loaded(editor: Editor): HTMLElement[] {
  const found = pictures(editor);
  for (const img of found) {
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: 120 });
  }
  return found;
}

/** Whether each is the very element of the other: `toEqual` takes two alike for one. */
const same = (a: HTMLElement[], b: HTMLElement[]) =>
  a.length === b.length && a.every((el, i) => el === b[i]);

describe('a picture drawn again', () => {
  it('keeps its element when its line becomes a whole block of a selection', () => {
    const editor = editorOf();
    const before = loaded(editor);
    expect(before).toHaveLength(2);
    // A selection across the blocks: the lines of the pictures get the class of a whole block.
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.length } });
    const lines = [...editor.view.contentDOM.querySelectorAll('.cm-line')].filter((line) =>
      line.querySelector('.rl-image-frame'),
    );
    expect(lines.every((line) => line.classList.contains('rl-sel-whole'))).toBe(true);
    const after = pictures(editor);
    expect(after).toHaveLength(2);
    expect(after[0], 'the first picture is the element it was').toBe(before[0]);
    expect(after[1], 'the second picture too').toBe(before[1]);
    // And when the selection shrinks again.
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(pictures(editor)[0]).toBe(before[0]);
    expect(pictures(editor)[1]).toBe(before[1]);
  });

  it('is drawn at its size at the text size when handed over before its load was told (#1884)', () => {
    // The image had loaded (complete, with its size) and its load event was still to come when its
    // line was drawn again: the event went to listeners taken away, and the picture stayed at its
    // natural size, half its width at 200%.
    const editor = editorOf();
    const before = loaded(editor);
    expect(before[0]!.style.width).toBe('');
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.length } });
    const after = pictures(editor);
    expect(after[0]).toBe(before[0]);
    expect(after[0]!.style.width).toBe('calc(120px * var(--rl-text-scale, 1))');
  });

  it('keeps the element of one the selection passes, a block at a time', () => {
    const editor = editorOf();
    const before = loaded(editor);
    const cat = DOC.indexOf('![A cat]');
    // The head moves past the first picture and on to the second, as a drag at the edge moves it.
    for (const head of [cat - 4, cat + 30, DOC.indexOf('![Another]') - 2, DOC.length - 3]) {
      editor.view.dispatch({ selection: { anchor: 3, head } });
      expect(same(pictures(editor), before), `head at ${head}`).toBe(true);
    }
  });

  it('draws the same picture twice in two elements', () => {
    const doc = 'One.\n\n![A cat](cat.png)\n\nTwo.\n\n![A cat](cat.png)\n\nThree.\n';
    const editor = editorOf(doc);
    const before = loaded(editor);
    expect(before).toHaveLength(2);
    expect(before[0]).not.toBe(before[1]);
    editor.view.dispatch({ selection: { anchor: 0, head: doc.length } });
    const after = pictures(editor);
    expect(same(after, before)).toBe(true);
    expect(after[0]).not.toBe(after[1]);
  });

  it('keeps its element when the text above it was edited first', () => {
    // An edit above a picture moves its place: CodeMirror keeps the element (the widget is equal),
    // and the kept place must follow, or a selection across it hands nothing over (the blank box).
    const editor = editorOf();
    const before = loaded(editor);
    editor.view.dispatch({ changes: { from: 0, insert: 'Some more words. ' } });
    expect(same(pictures(editor), before), 'the edit leaves the elements as they were').toBe(true);
    editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
    expect(same(pictures(editor), before), 'a selection across them draws them again').toBe(true);
    // Edited again, and the selection shrunk and made again.
    editor.view.dispatch({ changes: { from: 3, insert: ' and more' } });
    editor.view.dispatch({ selection: { anchor: 0 } });
    editor.view.dispatch({ selection: { anchor: 2, head: editor.view.state.doc.length - 1 } });
    expect(same(pictures(editor), before)).toBe(true);
  });

  it('leaves the old picture’s listeners behind when its image moves to the new one', () => {
    const editor = editorOf();
    const before = loaded(editor);
    const oldWrap = before[0]!.closest('.rl-image');
    expect(oldWrap).not.toBeNull();
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.length } });
    const after = pictures(editor);
    expect(after[0], 'the image is the one that moved').toBe(before[0]);
    // An error on the moved image is the new picture's to hear; the old one is gone from the page,
    // and its wrap must not be drawn as missing by a listener it left on the image.
    after[0]!.dispatchEvent(new Event('error'));
    expect(oldWrap!.classList.contains('rl-image-missing')).toBe(false);
  });

  it('gives the moved image its width times the text size when it came before its load event', () => {
    // An image is complete, with its size, before its load event is dispatched: handed over in
    // between, it lost the listener that would have set its width times the text size, and was
    // drawn at its own pixels at 200% text (#1857).
    const editor = editorOf();
    const before = loaded(editor);
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.length } });
    const after = pictures(editor);
    expect(after[0], 'the image is the one that moved').toBe(before[0]);
    expect(after[0]!.style.getPropertyValue('width')).toBe('calc(120px * var(--rl-text-scale, 1))');
    after[0]!.dispatchEvent(new Event('load'));
    expect(after[0]!.style.getPropertyValue('width')).toBe('calc(120px * var(--rl-text-scale, 1))');
  });

  it('takes the new element when the old one has not loaded, or the picture is not the same', () => {
    const editor = editorOf();
    // Nothing loaded: the page has none, as a picture whose file is still being read.
    const before = pictures(editor);
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.length } });
    expect(same(pictures(editor), before), 'an image that has not loaded is not kept').toBe(false);
    // The picture's file changed: its address is another.
    const other = editorOf();
    const first = loaded(other);
    other.view.dispatch({
      changes: { from: DOC.indexOf('cat.png'), to: DOC.indexOf('cat.png') + 7, insert: 'bat.png' },
    });
    expect(pictures(other)[0], 'another file is another picture').not.toBe(first[0]);
  });
});
