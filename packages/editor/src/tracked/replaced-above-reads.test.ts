// @vitest-environment happy-dom
// How often a drawing reads the original for a replaced block (#2287's reviews): a count of the
// format's `wholeBlocksOf` calls, not a time, and not a counter in the shipped code.
import { forceParsing } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import * as format from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { trackedDecorations } from './decorations.ts';

vi.mock('@redlines/format', async (original) => {
  const real = await original<typeof import('@redlines/format')>();
  return { ...real, wholeBlocksOf: vi.fn(real.wholeBlocksOf) };
});
const reads = () => vi.mocked(format.wholeBlocksOf).mock.calls.length;

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, tracking: true });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

/** `n` ids that the format reads as ids. */
const ids = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    [i % 10, Math.floor(i / 10) % 10, Math.floor(i / 100) % 10, Math.floor(i / 1000) % 10]
      .map((d) => 'bcdfghjkmn'[d])
      .join(''),
  );
const ledger = (all: string[]) =>
  `\n\n<!-- redlines\nversion: 1\nmarks:\n${all.map((id) => `  ${id}: {by: ada, at: 2026-12-22T09:30Z}`).join('\n')}\n-->\n`;
/** A replacement whose old text is two paragraphs, which the drawing reads the original for. */
const twoParagraphs = (id: string, i: number) =>
  `Para ${i}.\n\n<!--sub ${id} Old ${i}.\\n\\nMore ${i}.\\n-->\n\nNew ${i}.<!--/${id}-->`;

/** Whether the struck blocks widget stands on the line of the opener of `id`. */
function drawnAsBlocks(state: EditorState, id: string): boolean {
  const at = state.doc.toString().indexOf(`<!--sub ${id} `);
  const line = state.doc.lineAt(at);
  let found = false;
  trackedDecorations(state).between(line.from, line.to + 1, (_from, _to, value) => {
    const widget = (value.spec as { widget?: { constructor: { name: string } } }).widget;
    if (widget?.constructor.name === 'StruckWidget') found = true;
  });
  return found;
}

describe('the reads of the original a drawing makes', () => {
  it('reads it for at most 200 replacements on load, and few on a keystroke', () => {
    const all = ids(5000);
    const doc = all.map(twoParagraphs).join('\n\n') + ledger(all);
    expect(doc.length).toBeGreaterThan(400_000);
    const start = reads();
    const editor = load(doc);
    // Two drawings on load: the first over what the parse had reached, then the whole after it;
    // each reads at most 200 times, and the second none of what the first kept.
    expect(reads() - start).toBeLessThanOrEqual(400);
    for (const at of [0, Math.floor(doc.length / 2), doc.indexOf('New 4900.')]) {
      const before = reads();
      editor.view.dispatch({ changes: { from: at, insert: 'x' } });
      expect(reads() - before, `a key at ${at}`).toBeLessThanOrEqual(2);
    }
  }, 120_000);

  it('draws a list replaced by a list past the 200th replacement as blocks, on load and after a key beside it', () => {
    const all = ids(300);
    const body = all
      .map((id, i) =>
        i === 249
          ? `Para ${i}.\n\n<!--sub ${id} - a\\n- b-->\n- c\n- d<!--/${id}-->`
          : twoParagraphs(id, i),
      )
      .join('\n\n');
    const editor = load(body + ledger(all));
    const list = all[249]!;
    expect(drawnAsBlocks(editor.view.state, list)).toBe(true);
    const beside = editor.getDoc().indexOf('Para 249.');
    editor.view.dispatch({ changes: { from: beside, insert: 'x' } });
    expect(drawnAsBlocks(editor.view.state, list)).toBe(true);
    // A replacement of paragraphs early in the file is drawn as blocks, too.
    expect(drawnAsBlocks(editor.view.state, all[3]!)).toBe(true);
  });
});
