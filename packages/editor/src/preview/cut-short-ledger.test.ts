// @vitest-environment happy-dom
// The preview past a tree cut short when an edit takes the ledger away (#1650's stretches; CI of
// #1764). The ledger is never drawn, and where it was, and where it is, are drawn again after an
// edit that moves it otherwise than the edit maps it: where it was is a place in the text before the
// edit. Taken as a place in the text after an edit that shortens the text, it ran past the text's
// end. Past a tree cut short that window became a stretch of the kept preview that ended past the
// text, and the next transaction's map of it threw (`RangeError: Position … is out of range for
// changeset of length …`).
import { forceParsing, syntaxTree } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { keptPreviewDecorations, previewDecorations } from './decorations.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  'marks:',
  '  kbcd: {by: ada, at: 2026-11-01T10:00Z}',
  '-->',
].join('\n');

/** A long document of paragraphs, the last with an insertion, and the ledger. */
function documentOf(blocks: number): string {
  const parts: string[] = [];
  for (let n = 0; n < blocks; n++) parts.push(`Paragraph ${n} with *emphasis* and \`code\`.`);
  parts.push('The last <!--ins kbcd-->new<!--/kbcd--> paragraph.');
  return `${parts.join('\n\n')}\n\n${LEDGER}\n`;
}

/** What a set draws, as text: positions and the decoration's class or widget. */
function show(state: Parameters<typeof previewDecorations>[0], kept: boolean): string[] {
  const set = kept ? keptPreviewDecorations(state) : previewDecorations(state);
  const lines: string[] = [];
  for (const cursor = set.iter(); cursor.value; cursor.next()) {
    const spec = cursor.value.spec as { class?: string; widget?: object };
    lines.push(`${cursor.from}|${cursor.to}|${spec.class ?? spec.widget?.constructor.name ?? ''}`);
  }
  return lines;
}

describe('the preview past a tree cut short, when an edit takes the ledger away', () => {
  it('keeps no stretch past the end of the text, and maps what it keeps', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: documentOf(6_000), author: ada, view: 'redlines' });
    open.push(editor);
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 60_000);
    const doc = view.state.doc.toString();
    // The insertion accepted: its markers go, and with its entry the ledger, the last of the text.
    const opener = doc.indexOf('<!--ins kbcd-->');
    const closer = doc.indexOf('<!--/kbcd-->');
    const ledger = doc.indexOf('\n\n<!-- redlines');
    // Paragraphs above it go too, so that the text ends before where the ledger did.
    const cut = doc.indexOf('Paragraph 5990 ');
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 30));
    try {
      view.dispatch({
        changes: [
          { from: cut, to: doc.indexOf('Paragraph 5999 ') },
          { from: opener, to: opener + '<!--ins kbcd-->'.length },
          { from: closer, to: closer + '<!--/kbcd-->'.length },
          { from: ledger, to: doc.length - 1 },
        ],
        selection: { anchor: cut },
      });
      expect(syntaxTree(view.state).length).toBeLessThan(view.state.doc.length);
      // The next transaction maps what is kept past the tree.
      view.dispatch({ changes: { from: cut, insert: 'x' }, selection: { anchor: cut + 1 } });
    } finally {
      now.mockRestore();
    }
    forceParsing(view, view.state.doc.length, 60_000);
    expect(show(view.state, true)).toEqual(show(view.state, false));
  }, 60_000);
});
