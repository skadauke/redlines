// @vitest-environment happy-dom
// The preview past the end of a tree cut short (#1650, the preview's twin of #1423). A transaction
// parses again for at most 20 ms of the clock (CodeMirror's `Work.Apply`), and keeps a tree that
// stops short of the text's end when that runs out, as on a slow machine. The preview drawn there
// before is kept, mapped, until the parse reaches it, and only what the parse reads otherwise is
// drawn again: a keystroke in a long document never draws the whole text.
import { forceParsing, syntaxTree } from '@codemirror/language';
import type { DecorationSet } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { keptPreviewDecorations, previewDecorations, previewStats } from './decorations.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** A long document of every kind of block the preview draws. */
function documentOf(blocks: number): string {
  const parts: string[] = [];
  for (let n = 0; n < blocks; n++) {
    parts.push(
      [
        `## Section ${n}`,
        `Paragraph ${n} with *emphasis*, **bold**, \`code\` and [a link](https://example.com/${n}).`,
        `- an item\n- second *item*\n  1. nested one\n  2. nested two`,
        `> a quote ${n}\n> more`,
        '```ts\nconst x = 1;\n```',
        `line with a hard break  \nnext line ${n}`,
      ][n % 6]!,
    );
  }
  return parts.join('\n\n') + '\n';
}

/** What a set draws, as text: positions, sides and what the decoration is made of. */
function show(set: DecorationSet): string[] {
  const lines: string[] = [];
  for (const cursor = set.iter(); cursor.value; cursor.next()) {
    const { value } = cursor;
    const spec = value.spec as { class?: string; attributes?: object; widget?: object };
    lines.push(
      [
        cursor.from,
        cursor.to,
        value.startSide,
        spec.class ?? '',
        JSON.stringify(spec.attributes ?? null),
        spec.widget ? spec.widget.constructor.name : '',
      ].join('|'),
    );
  }
  return lines;
}

describe('the preview when a keystroke’s reparse is cut short (#1650)', () => {
  it('draws windows, never the whole text, and is the whole text’s drawing once the parse ends', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: documentOf(6_000), author: ada, view: 'redlines' });
    open.push(editor);
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 60_000);
    const at = view.state.doc.toString().indexOf('Paragraph 3001') + 'Paragraph 30'.length;
    previewStats.windowed = previewStats.whole = 0;
    // The clock steps 30 ms a call: each transaction's reparse runs out of its 20 ms.
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 30));
    try {
      view.dispatch({ changes: { from: at, insert: 'x' }, selection: { anchor: at + 1 } });
      expect(syntaxTree(view.state).length).toBeLessThan(view.state.doc.length);
      view.dispatch({ changes: { from: at + 1, insert: 'y' }, selection: { anchor: at + 2 } });
      expect(syntaxTree(view.state).length).toBeLessThan(view.state.doc.length);
    } finally {
      now.mockRestore();
    }
    // The background parse, in steps, to the end.
    for (let to = syntaxTree(view.state).length; to < view.state.doc.length;) {
      to = Math.min(view.state.doc.length, to + 40_000);
      forceParsing(view, to, 10_000);
    }
    expect(syntaxTree(view.state).length).toBe(view.state.doc.length);
    expect(previewStats.whole).toBe(0);
    expect(previewStats.windowed).toBeGreaterThan(2);
    expect(show(keptPreviewDecorations(view.state))).toEqual(show(previewDecorations(view.state)));
  }, 60_000);

  it('draws again what an edit past the tree’s end changed, once the parse reaches it', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: documentOf(6_000), author: ada, view: 'redlines' });
    open.push(editor);
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 60_000);
    const doc = view.state.doc.toString();
    const first = doc.indexOf('Paragraph 1003');
    // Far below the first edit, past where its reparse stops: a paragraph made a heading.
    const far = doc.indexOf('Paragraph 4999');
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 30));
    try {
      view.dispatch({ changes: { from: first, insert: 'x' } });
      expect(syntaxTree(view.state).length).toBeLessThan(far);
      view.dispatch({ changes: { from: far, insert: '# ' }, selection: { anchor: far + 2 } });
    } finally {
      now.mockRestore();
    }
    forceParsing(view, view.state.doc.length, 60_000);
    expect(show(keptPreviewDecorations(view.state))).toEqual(show(previewDecorations(view.state)));
  }, 60_000);
});
