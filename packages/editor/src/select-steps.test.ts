// @vitest-environment happy-dom
// ⌘A by steps (#2354): from each kind of place, what each press selects, out to the document; the
// table's own steps first, as before; ⇧⌘A the document at once; and a step never cuts a change.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from './index.ts';

const DOC = [
  'Intro paragraph.',
  '',
  '# Harbor office',
  '',
  'Lamp text here.',
  '',
  '- First item',
  '  - Nested one',
  '  - Nested two',
  '- Second item',
  '',
  '> Quote line one',
  '> still quote.',
  '',
  '```js',
  'code();',
  '```',
  '',
  '## Supplies',
  '',
  '| a | b |',
  '| - | - |',
  '| 12 | 34 |',
  '',
  'Wicks.',
  '',
  '# Second part',
  '',
  'Last line.',
  '',
].join('\n');

const LEDGER =
  '\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, caret: number): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
  open.push(editor);
  forceParsing(editor.view, doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: caret } });
  return editor;
}

/** ⌘A (or ⇧⌘A), as the platform names it. */
function press(editor: Editor, shift = false): boolean {
  return [{ metaKey: true }, { ctrlKey: true }].some((init) =>
    runScopeHandlers(
      editor.view,
      new KeyboardEvent('keydown', { key: 'a', shiftKey: shift, ...init }),
      'editor',
    ),
  );
}

const selected = (editor: Editor) => {
  const { state } = editor.view;
  return state.sliceDoc(state.selection.main.from, state.selection.main.to);
};

/** What each press selects from the caret after `at` (+ `offset`), until the whole document. */
function steps(doc: string, at: string, offset = 1): string[] {
  const editor = load(doc, doc.indexOf(at) + offset);
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) {
    expect(press(editor)).toBe(true);
    seen.push(selected(editor));
    if (seen.at(-1) === doc) break;
  }
  return seen;
}

const between = (from: string, to: string, doc = DOC) =>
  doc.slice(doc.indexOf(from), doc.indexOf(to) + to.length);
const harbor = between('# Harbor office', 'Wicks.');
const supplies = between('## Supplies', 'Wicks.');

describe('⌘A by steps', () => {
  it('in a paragraph: the paragraph, its section, the document', () => {
    expect(steps(DOC, 'Lamp text')).toEqual(['Lamp text here.', harbor, DOC]);
  });

  it('before the first heading: the paragraph, then the document', () => {
    expect(steps(DOC, 'Intro')).toEqual(['Intro paragraph.', DOC]);
  });

  it('in a heading: its text, its section, the larger section, the document', () => {
    expect(steps(DOC, 'Supplies')).toEqual(['Supplies', supplies, harbor, DOC]);
  });

  it('in a nested item: its text, the item, the nested list, the parent item, the list, …', () => {
    expect(steps(DOC, 'Nested one')).toEqual([
      'Nested one',
      '- Nested one',
      '- Nested one\n  - Nested two',
      between('- First item', 'Nested two'),
      between('- First item', 'Second item'),
      harbor,
      DOC,
    ]);
  });

  it('in a list item: its text, the item, the list, …', () => {
    expect(steps(DOC, 'Second item')).toEqual([
      'Second item',
      '- Second item',
      between('- First item', 'Second item'),
      harbor,
      DOC,
    ]);
  });

  it('in a quote: the paragraph, the quote, …', () => {
    expect(steps(DOC, 'Quote line')).toEqual([
      'Quote line one\n> still quote.',
      '> Quote line one\n> still quote.',
      harbor,
      DOC,
    ]);
  });

  it('in a code block: the code, the block with its fences, …', () => {
    expect(steps(DOC, 'code();')).toEqual(['code();', '```js\ncode();\n```', harbor, DOC]);
  });

  it('in a table cell: the cell, the table (as before), then on outward', () => {
    const seen = steps(DOC, '12');
    expect(seen[0]).toBe('12');
    // The table's own second step, cells selected: from the first cell's text to the last's.
    expect(seen[1]).toBe(between('a |', '34'));
    expect(seen.slice(2)).toEqual([supplies, harbor, DOC]);
  });

  it('in an empty document: the document', () => {
    const editor = load('', 0);
    expect(press(editor)).toBe(true);
    expect(editor.view.state.selection.main).toMatchObject({ from: 0, to: 0 });
  });

  it('from a selection made by hand: the smallest thing that holds all of it', () => {
    const editor = load(DOC, 0);
    editor.view.dispatch({
      selection: { anchor: DOC.indexOf('Nested one'), head: DOC.indexOf('Second item') + 3 },
    });
    press(editor);
    expect(selected(editor)).toBe(between('- First item', 'Second item'));
  });

  it('⇧⌘A selects the whole document at once', () => {
    const editor = load(DOC, DOC.indexOf('Nested one') + 2);
    expect(press(editor, true)).toBe(true);
    expect(selected(editor)).toBe(DOC);
  });
});

describe('a step and the changes', () => {
  it('never ends inside a change’s markers', () => {
    const doc = `# Log\n\nThe <!--ins k3x9-->new lamp, and the <!--/k3x9-->wick.\n\n- <!--del k3x9 gone\\n- -->kept\n${LEDGER}`;
    for (const at of ['new lamp', 'and the', 'wick', 'kept', 'Log']) {
      const editor = load(doc, doc.indexOf(at) + 1);
      const parsed = editor.getParsed();
      for (let i = 0; i < 6; i++) {
        press(editor);
        const { from, to } = editor.view.state.selection.main;
        for (const mark of parsed.marks) {
          for (const segment of mark.segments) {
            const start = segment.open.from;
            const end = segment.close?.to ?? segment.content.to;
            expect(from <= start || from >= end, `${at}, step ${i}: from ${from}`).toBe(true);
            expect(to <= start || to >= end, `${at}, step ${i}: to ${to}`).toBe(true);
          }
        }
      }
    }
  });

  it('typing over a step’s selection writes what typing over the same selection by hand writes', () => {
    const doc = `# Log\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\n- one\n- two\n\nAfter.\n${LEDGER}`;
    for (const at of ['new lamp', 'burns', 'two', 'Log']) {
      for (let presses = 1; presses <= 3; presses++) {
        const stepped = load(doc, doc.indexOf(at) + 1);
        stepped.setTracking(true, { inFile: false });
        for (let i = 0; i < presses; i++) press(stepped);
        const { from, to } = stepped.view.state.selection.main;
        const byHand = load(doc, 0);
        byHand.setTracking(true, { inFile: false });
        byHand.view.dispatch({ selection: { anchor: from, head: to }, userEvent: 'select' });
        for (const editor of [stepped, byHand]) {
          editor.view.dispatch(editor.view.state.replaceSelection('X'), {
            userEvent: 'input.type',
          });
        }
        // The new marks' ids are drawn at random: the same write has other ids.
        const write = (editor: Editor) => {
          const text = editor.view.state.doc.toString();
          const ids = [...new Set(text.match(/\b(?!k3x9)[a-z0-9]{4}(?=(:| |-->))/g) ?? [])];
          return ids.reduce((all, id, n) => all.replaceAll(id, `id${n}`), text);
        };
        expect(write(stepped), `${at}, ${presses} presses`).toBe(write(byHand));
      }
    }
  });
});
