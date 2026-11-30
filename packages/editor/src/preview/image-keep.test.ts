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
