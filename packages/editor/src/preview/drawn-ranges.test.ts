// The ranges the editor draws: those in view, and the main selection's lines, which CodeMirror keeps
// drawn when they are scrolled out of view (#2512).

import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { drawnRanges } from './drawn-ranges.ts';

const DOC = ['# One {#sec-one}', '', 'Two.', '', 'Three.', '', 'Four.'].join('\n');
const at = (text: string) => DOC.indexOf(text);

function viewOf(range: SelectionRange, visible: { from: number; to: number }[]) {
  return {
    state: EditorState.create({ doc: DOC, selection: EditorSelection.create([range]) }),
    visibleRanges: visible,
  };
}

describe('drawnRanges', () => {
  it('adds the line of a caret above what is in view', () => {
    const view = viewOf(EditorSelection.cursor(2), [{ from: at('Three.'), to: DOC.length }]);
    expect(drawnRanges(view)).toEqual([
      { from: 0, to: '# One {#sec-one}'.length },
      { from: at('Three.'), to: DOC.length },
    ]);
  });

  it('adds both ends of a selection, and joins what overlaps', () => {
    const view = viewOf(EditorSelection.range(at('Four.') + 1, 3), [
      { from: at('Two.'), to: at('Three.') + 2 },
    ]);
    expect(drawnRanges(view)).toEqual([
      { from: 0, to: '# One {#sec-one}'.length },
      { from: at('Two.'), to: at('Three.') + 2 },
      { from: at('Four.'), to: DOC.length },
    ]);
  });

  it('is what is in view when the caret is in it', () => {
    const view = viewOf(EditorSelection.cursor(at('Two.')), [{ from: 0, to: DOC.length }]);
    expect(drawnRanges(view)).toEqual([{ from: 0, to: DOC.length }]);
  });
});
