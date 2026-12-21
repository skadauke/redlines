// @vitest-environment happy-dom
// A line of pictures alone (#1848): what the view draws as its pictures, with no row of text, in any
// container, and nothing else.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from './index.ts';
import { picturesOn } from './picture-line.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** The pictures of the last line of `doc`, as the text of each, or null. */
function picturesOfLastLine(doc: string, dialect: 'gfm' | 'pandoc' = 'gfm'): string[] | null {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, dialect, author: { handle: 'ada', name: 'Ada' } });
  open.push(editor);
  const { state } = editor.view;
  forceParsing(editor.view, state.doc.length, 5000);
  const spans = picturesOn(editor.view.state, state.doc.line(state.doc.lines));
  return spans && spans.map(({ from, to }) => state.sliceDoc(from, to));
}

describe('a line of pictures alone', () => {
  it('is one in every container, past its syntax and the markers of changes', () => {
    for (const [doc, pictures] of [
      ['![p](p.png)', ['![p](p.png)']],
      ['- ![p](p.png)', ['![p](p.png)']],
      ['12. ![p](p.png)', ['![p](p.png)']],
      ['- [ ] ![p](p.png)', ['![p](p.png)']],
      ['* [X] ![p](p.png)', ['![p](p.png)']],
      ['- a\n  - ![p](p.png)', ['![p](p.png)']],
      ['> - > ![p](p.png)', ['![p](p.png)']],
      ['- item\n\n  ![p](p.png)  ', ['![p](p.png)']],
      ['<img src="p.png" width="100">', ['<img src="p.png" width="100">']],
      ['- [![p](p.png)](https://example.com)', ['[![p](p.png)](https://example.com)']],
      ['- ![a](a.png) ![b](b.png)', ['![a](a.png)', '![b](b.png)']],
      // No marker starts a line (format §3.2): one stands after a picture.
      ['- ![p](p.png)<!--ins k3x9--> ![q](q.png)<!--/k3x9-->', ['![p](p.png)', '![q](q.png)']],
    ] as const) {
      expect(picturesOfLastLine(doc), doc).toEqual(pictures);
    }
  });

  it('takes a pandoc file’s attribute block as the picture’s', () => {
    expect(picturesOfLastLine('![p](p.png){width=50%}', 'pandoc')).toEqual([
      '![p](p.png){width=50%}',
    ]);
    expect(picturesOfLastLine('![p](p.png){width=50%}')).toBeNull();
  });

  it('is none where the line holds text a caret can type in', () => {
    for (const doc of [
      'Words',
      '- ![p](p.png) and words',
      '- [x] words ![p](p.png)',
      '- [![p](p.png) and words](https://example.com)',
      '- ![p][none]',
      '<span>![p](p.png)</span>',
      '- ',
    ]) {
      expect(picturesOfLastLine(doc), doc).toBeNull();
    }
  });
});
