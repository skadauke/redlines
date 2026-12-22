// @vitest-environment happy-dom
// A picture dropped on a list item lands in that item (#2191): under the block of the item the
// pointer is over, the innermost where items nest, as the item's own paragraph, after a blank
// line, at the item's indent (with `>` on the blank line in a quote). The list becomes loose, as
// any list with a blank line between its items' blocks is. Above a list's first item, below its
// last and between two lists, the pointer is over no item's line, and the picture goes between
// the blocks, as before.
import { forceParsing } from '@codemirror/language';
import { acceptAll, applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type EditorOptions } from './index.ts';
import { PROJECT_IMAGE_TYPE } from './image-drop.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor with no layout of its own: line n is 20 px high, from (n - 1) × 20. */
function load(doc: string, options: Partial<EditorOptions> = {}) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking: false,
    projectImageLink: (path) => `img/${path.split('/').at(-1)}`,
    ...options,
  });
  open.push(editor);
  const { view } = editor;
  forceParsing(view, view.state.doc.length, 1000);
  const box = (n: number) => {
    const line = view.state.doc.line(n);
    return { from: line.from, to: line.to, top: (n - 1) * 20, bottom: (n - 1) * 20 + 20 };
  };
  type Block = ReturnType<typeof view.lineBlockAt>;
  vi.spyOn(view, 'documentTop', 'get').mockReturnValue(0);
  vi.spyOn(view, 'lineBlockAt').mockImplementation(
    (pos) => box(view.state.doc.lineAt(pos).number) as Block,
  );
  vi.spyOn(view, 'lineBlockAtHeight').mockImplementation(
    (height) =>
      box(Math.min(view.state.doc.lines, Math.max(1, Math.floor(height / 20) + 1))) as Block,
  );
  vi.spyOn(view, 'coordsAtPos').mockImplementation((pos) => {
    const n = view.state.doc.lineAt(pos).number;
    return { top: (n - 1) * 20 + 2, bottom: n * 20 - 2, left: pos, right: pos };
  });
  return editor;
}

/** Drops the sidebar's picture with the pointer over line `n`. */
function dropOnLine(editor: Editor, n: number) {
  const data = new DataTransfer();
  data.setData(PROJECT_IMAGE_TYPE, '/p/shot.png');
  const event = new MouseEvent('drop', {
    clientX: 10,
    clientY: (n - 1) * 20 + 10,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'dataTransfer', { value: data });
  editor.view.contentDOM.dispatchEvent(event);
}

const P = '![](img/shot.png)';

/** The document, the line the pointer is over, and the file the drop writes. */
const rows: [name: string, doc: string, line: number, file: string][] = [
  ['the second of three items', '- a\n- b\n- c\n', 2, `- a\n- b\n\n  ${P}\n\n- c\n`],
  ['the first item', '- a\n- b\n', 1, `- a\n\n  ${P}\n\n- b\n`],
  ['the last item', '- a\n- b\n\nAfter.\n', 2, `- a\n- b\n\n  ${P}\n\nAfter.\n`],
  ['the last item, at the end of the file', '- a\n- b\n', 2, `- a\n- b\n\n  ${P}\n`],
  ['a nested item: the innermost', '- a\n  - b\n- c\n', 2, `- a\n  - b\n\n    ${P}\n\n- c\n`],
  [
    'an item over its nested list: under its own paragraph, in it',
    '- a\n  - b\n',
    1,
    `- a\n\n  ${P}\n\n  - b\n`,
  ],
  ['a task: the box is its text', '- [ ] t\n- [x] u\n', 1, `- [ ] t\n\n  ${P}\n\n- [x] u\n`],
  ['a numbered item', '1. a\n2. b\n', 1, `1. a\n\n   ${P}\n\n2. b\n`],
  ['an item in a quote', '> - a\n> - b\n', 1, `> - a\n>\n>   ${P}\n>\n> - b\n`],
  ['an item’s second paragraph', '- a\n\n  more\n- b\n', 3, `- a\n\n  more\n\n  ${P}\n\n- b\n`],
  ['an empty item: its text', '- \n- b\n', 1, `- ${P}\n- b\n`],
  ['above a list: before it', 'Para.\n\n- a\n', 2, `Para.\n\n${P}\n\n- a\n`],
  ['below a list: after it', '- a\n\nPara.\n', 2, `- a\n\n${P}\n\nPara.\n`],
  ['between two lists', '- a\n\n1. b\n', 2, `- a\n\n${P}\n\n1. b\n`],
];

describe('a picture dropped on a list item (#2191)', () => {
  for (const [name, doc, line, file] of rows) {
    it(name, () => {
      const editor = load(doc);
      dropOnLine(editor, line);
      expect(editor.view.state.doc.toString()).toBe(file);
    });
    it(`${name}, Track Changes on`, () => {
      const editor = load(doc, { tracking: true });
      dropOnLine(editor, line);
      const text = editor.getDoc();
      // One change: an insertion, or, where the edit is widened (a numbered list), a replacement.
      const kinds = parse(text).marks.map((m) => m.kind);
      expect(
        kinds.filter((k) => k !== 'split'),
        'one change',
      ).toHaveLength(1);
      expect(newestView(text).text).toBe(newestView(file).text);
      expect(newestView(applyChanges(text, rejectAll(text))).text).toBe(doc);
      expect(newestView(applyChanges(text, acceptAll(text))).text).toBe(file);
    });
  }

  it('onto an item with another person’s pending insertion: theirs stays theirs', () => {
    const ledger =
      '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:30Z}\n-->\n';
    const doc = `- a <!--ins k3x9-->bo<!--/k3x9-->\n- b\n${ledger}`;
    const editor = load(doc, { tracking: true });
    dropOnLine(editor, 1);
    const text = editor.getDoc();
    const theirs = (file: string) =>
      parse(file)
        .marks.filter((m) => m.entry.by === 'bo')
        .map((m) => `${m.id} ${m.kind}`);
    expect(theirs(text)).toEqual(['k3x9 ins']);
    expect(text).toContain('<!--ins k3x9-->bo<!--/k3x9-->');
    expect(newestView(text).text).toBe(`- a bo\n\n  ${P}\n\n- b\n`);
    const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
    expect(newestView(applyChanges(text, rejectAll(text, mine))).text).toBe(newestView(doc).text);
  });
});
