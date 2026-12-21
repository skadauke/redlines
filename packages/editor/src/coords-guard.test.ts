// @vitest-environment happy-dom
// A point over lines CodeMirror counts and hasn't drawn has a place, where the lookup threw
// (#1854). The state is made here as CodeMirror's given-up measure loop leaves it: its count holds
// a line at the point, and its page has no line there.
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { guardCoords } from './coords-guard.ts';

interface Internals {
  docView: { lineAt(pos: number, side: number): unknown };
}

describe('the place under a point whose line is counted and not drawn', () => {
  let view: EditorView;
  /** A point in the second line, by CodeMirror's count of the lines. */
  let point: { x: number; y: number };
  let second: number;

  beforeEach(() => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'One line.\nA second line.\nA third.\n' }),
    });
    second = view.state.doc.line(2).from;
    const block = view.lineBlockAt(second);
    point = { x: 5, y: view.documentTop + block.top + block.height / 2 };
    // The page holds no line there.
    (view as unknown as Internals).docView.lineAt = () => null;
  });

  afterEach(() => view.destroy());

  it('threw in CodeMirror’s own lookup, as the report’s hover check did', () => {
    // What this guards against: when CodeMirror answers here itself, this fails, and the guard
    // can go.
    expect(() => view.posAtCoords(point, false)).toThrow(TypeError);
    expect(() => view.posAtCoords(point)).toThrow(TypeError);
  });

  it('is the start of the line counted there, and nothing where the place must be exact', () => {
    guardCoords(view);
    expect(view.posAtCoords(point, false)).toBe(second);
    expect(view.posAtCoords(point)).toBeNull();
    expect(view.posAndSideAtCoords(point, false)).toEqual({ pos: second, assoc: 1 });
    expect(view.posAndSideAtCoords(point)).toBeNull();
  });

  it('is CodeMirror’s own answer where the line is drawn', () => {
    const plain = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'One line.\nA second line.\n' }),
    });
    const at = { x: 5, y: plain.documentTop + plain.lineBlockAt(0).height / 2 };
    const own = plain.posAtCoords(at, false);
    guardCoords(plain);
    expect(plain.posAtCoords(at, false)).toBe(own);
    plain.destroy();
  });

  it('lets any other error through', () => {
    guardCoords(view);
    (view as unknown as Internals).docView.lineAt = () => {
      throw new RangeError('No tile at position 3');
    };
    expect(() => view.posAtCoords(point, false)).toThrow(RangeError);
  });
});
