// @vitest-environment happy-dom
// ⇟ and ↓ at the end of a row that hidden closers end (#491, #650), on the state of a real editor
// with the layout given, since happy-dom lays nothing out (the journey `page-down-closers.spec.ts`
// shows the case in WebKit, before a task item). A move whose caret lands on the far edge of
// the closers and the break after them, the start of the next block's line, is taken back to the
// end of the row above when it aimed at that row, or at the space between the blocks (#491), and is
// left where it landed when it aimed at the next block's own row, its goal in the block's indent
// (#650).
import { forceParsing } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { settleVertical } from './motion.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const BODY = 'Above.\n\nb<!--ins k3x9-->x<!--/k3x9-->\n\n- item after';
const LEDGER =
  '\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-10-13T22:30Z}\n-->\n';

/** The rows, as the page lays them out: `Above.`, the short row, a gap, the item's row. */
const ROWS = { above: [0, 20], short: [100, 120], item: [140, 160] } as const;

function setUp() {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: BODY + LEDGER,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking: false,
    view: 'clean',
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  const real = editor.view;
  const closers = BODY.indexOf('<!--/k3x9-->');
  const itemLine = BODY.indexOf('- item');
  const coords = (pos: number, side = 1) => {
    const row =
      pos < BODY.indexOf('b<!--')
        ? ROWS.above
        : pos < itemLine || side < 0
          ? ROWS.short
          : ROWS.item;
    const left = row === ROWS.above ? 8 * (pos - 0) : row === ROWS.short ? 16 : 0;
    return { left, right: left, top: row[0], bottom: row[1] };
  };
  const view = new Proxy(real, {
    get(target, key) {
      if (key === 'coordsAtPos') return coords;
      if (key === 'contentDOM') return { getBoundingClientRect: () => ({ left: 0, top: 0 }) };
      if (key === 'defaultLineHeight') return 20;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
  return { view, closers, itemLine };
}

describe('⇟ onto the next block after a row that hidden closers end (#491, #650)', () => {
  // From `Above.`, the goal at column 4 (32 px), right of the short row's end (16 px): CodeMirror
  // lands on the far edge of the closers, the start of the item's line.
  const start = EditorSelection.cursor(4);

  it('aimed at the item’s own row: lands there, on the item (#650)', () => {
    const { view, itemLine } = setUp();
    const moved = settleVertical(view, start, EditorSelection.cursor(itemLine), true, 125);
    expect(moved.head).toBe(itemLine);
  });

  it('aimed at the short row: the end of that row, in front of the closers (#491)', () => {
    const { view, closers } = setUp();
    const moved = settleVertical(
      view,
      start,
      EditorSelection.cursor(BODY.indexOf('- item')),
      true,
      90,
    );
    expect(moved.head).toBe(closers);
  });

  it('aimed between the blocks: the end of the short row, as before (#491)', () => {
    const { view, closers } = setUp();
    const moved = settleVertical(
      view,
      start,
      EditorSelection.cursor(BODY.indexOf('- item')),
      true,
      110,
    );
    expect(moved.head).toBe(closers);
  });

  it('↓ (no distance) from the row above the short row: the end of the short row (#491)', () => {
    const { view, closers } = setUp();
    // A row right above the short one, half a line down aims inside the short row.
    const above = EditorSelection.cursor(4);
    const near = new Proxy(view, {
      get(target, key) {
        if (key === 'coordsAtPos') {
          return (pos: number, side: 1 | -1 = 1) => {
            const c = target.coordsAtPos(pos, side)!;
            return pos === 4 ? { ...c, top: 80, bottom: 100 } : c;
          };
        }
        return Reflect.get(target, key, target) as unknown;
      },
    });
    const moved = settleVertical(near, above, EditorSelection.cursor(BODY.indexOf('- item')), true);
    expect(moved.head).toBe(closers);
  });

  it('a goal left of the short row’s end is the move’s own, as before', () => {
    const { view, itemLine } = setUp();
    const moved = settleVertical(
      view,
      EditorSelection.cursor(1),
      EditorSelection.cursor(itemLine),
      true,
      90,
    );
    expect(moved.head).toBe(itemLine);
  });
});
