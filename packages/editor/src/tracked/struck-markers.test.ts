// @vitest-environment happy-dom
// Struck text draws no Markdown a reader didn't write as text (#2193): a deleted heading's closing
// `##`, and the quote markers after a deleted line break in a quote (from #2201's and #2038's
// reviews).
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.view.destroy();
  document.body.replaceChildren();
});

function load(body: string, showLineBreakMarks = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: body + LEDGER,
    author: { handle: 'ada', name: 'Ada' },
    view: 'redlines',
    showLineBreakMarks,
  });
  editors.push(editor);
  return editor;
}

const struck = (editor: Editor) =>
  [...editor.view.contentDOM.querySelectorAll('.rl-del')].map((el) => el.textContent);

describe('struck text, without the Markdown around it', () => {
  it('a deleted heading is drawn without its closing sequence', () => {
    expect(struck(load('Before.<!--del k3x9 \\n\\n## Title ##-->\n\nAfter.'))).toEqual(['Title']);
    expect(struck(load('Before.<!--del k3x9 \\n\\n### C# notes-->\n\nAfter.'))).toEqual([
      'C# notes',
    ]);
  });

  it('a line break deleted in a quote is drawn without the quote’s markers', () => {
    // Bo joined two lines of a quote: a space, no `>`.
    const join = '> One line.<!--sub k3x9 \\n> Two-->\n>Two<!--/k3x9--> line.\n\nAfter.';
    expect(struck(load(join))).toEqual([' Two']);
    expect(struck(load(join, true))).toEqual(['¶Two']);
    // Two quotes deep, the same.
    const deep = '> > One line.<!--del k3x9 \\n> > Two.-->\n\nAfter.';
    expect(struck(load(deep))).toEqual([' Two.']);
    expect(struck(load(deep, true))).toEqual(['¶Two.']);
  });

  it('a `>` that is text, in the middle of a line, is drawn', () => {
    expect(struck(load('One <!--del k3x9 a > b -->two.\n\nAfter.'))).toEqual(['a > b ']);
  });
});
