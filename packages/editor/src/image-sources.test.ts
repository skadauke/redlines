// @vitest-environment happy-dom
// The local images a document shows (#1367), which the app asks the sizes of before it draws them.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(doc: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, tracking: false });
  mounted.push(editor);
  return editor;
}

describe('the local images of a document', () => {
  it('are its Markdown and HTML pictures, decoded, each once, and no remote or embedded one', () => {
    const editor = mount(
      [
        '# Pictures',
        '',
        '![One](one.png)',
        '',
        'Inline ![two](images/Photo%20%232.jpg) in a line.',
        '',
        '<img src="three.png" alt="Three" width="200">',
        '',
        '![Remote](https://example.com/far.png) and ![data](data:image/png;base64,AAAA)',
        '',
        '![One again](one.png)',
        '',
      ].join('\n'),
    );
    expect(editor.localImages()).toEqual(['one.png', 'images/Photo #2.jpg', 'three.png']);
  });

  it('are none in a document without pictures', () => {
    expect(mount('Only words.\n').localImages()).toEqual([]);
  });

  it('are none of the ledger’s, which is never drawn', () => {
    const editor = mount(
      [
        'A ![picture](shown.png) in the text.',
        '',
        '<!-- redlines',
        'version: 1',
        'comments:',
        '  cbcd: {by: ada, at: 2026-11-01T10:00Z, text: "![not drawn](ledger.png) <img src=\\"z.png\\">"}',
        '-->',
        '',
      ].join('\n'),
    );
    expect(editor.localImages()).toEqual(['shown.png']);
  });

  it('are of the lines in view only, when asked so', () => {
    const editor = mount('![Near](near.png)\n\nWords.\n');
    expect(editor.localImages(true)).toEqual(['near.png']);
  });

  it('follow the text as it changes', () => {
    const editor = mount('Words.\n');
    editor.view.dispatch({ changes: { from: 0, insert: '![New](new.png)\n\n' } });
    expect(editor.localImages()).toEqual(['new.png']);
  });
});
