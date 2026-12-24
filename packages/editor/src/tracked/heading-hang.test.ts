// @vitest-environment happy-dom
// A heading replaced whole draws its old text above the new, and the new text starts under the old
// (#2153): in a quote, in a list item and indented too (#2193, from #2249's review).
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { headingMarks, quoteMarkers } from './decorations.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\nmarks:\n  k3x9: {by: ada, at: 2026-11-01T10:00Z}\n-->\n';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.view.destroy();
  document.body.replaceChildren();
});

function load(prefix: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: `Intro.\n\n${prefix}<!--sub k3x9 Old title-->New title<!--/k3x9-->\n\nEnd.${LEDGER}`,
    author: { handle: 'ada', name: 'Ada' },
    view: 'redlines',
  });
  editors.push(editor);
  return editor;
}

const hang = (editor: Editor) =>
  editor.view.contentDOM.querySelector<HTMLElement>('.rl-del + .rl-heading-hang');

describe('a heading replaced whole, in a container or indented', () => {
  it('reads the quote markers before a heading’s marks, and none past an item’s marker', () => {
    expect(quoteMarkers('> ## ')).toBe('> ');
    expect(quoteMarkers('> > ### ')).toBe('> > ');
    expect(quoteMarkers('>## ')).toBe('>');
    expect(quoteMarkers('## ')).toBe('');
    expect(quoteMarkers('- ## ')).toBe('');
    expect(quoteMarkers('> - ## ')).toBe('');
  });

  it('reads the heading’s marks after a quote’s or an item’s markers', () => {
    expect(headingMarks('## ')).toBe('## ');
    expect(headingMarks('> ## ')).toBe('## ');
    expect(headingMarks('> > ### ')).toBe('### ');
    expect(headingMarks('- ## ')).toBe('## ');
    expect(headingMarks('  1. ## ')).toBe('## ');
    expect(headingMarks('  ## ')).toBe('  ## ');
    expect(headingMarks('- text ## ')).toBeNull();
    expect(headingMarks('> text')).toBeNull();
  });

  for (const [where, prefix, marks, indent] of [
    ['in a quote', '> ## ', '## ', ''],
    ['in a list item', '- ## ', '## ', ''],
    ['indented', '  ## ', '  ## ', '  '],
  ] as const) {
    it(`${where}: the old text above, and the room of what stands before it`, () => {
      const editor = load(prefix);
      const h = hang(editor);
      expect(h, 'drawn as a whole replacement, the old above the new').not.toBeNull();
      expect(h!.dataset['rlMarks']).toBe(marks);
      // The indent's room is kept whether the marks show or not.
      expect(h!.dataset['rlIndent']).toBe(indent);
    });
  }
});
