// @vitest-environment happy-dom
// ⌘A by steps (#2354): from each kind of place, what each press selects, out to the document; the
// table's own steps first, as before; ⇧⌘A the document at once; and a step never cuts a change.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { newestView, originalView } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { expectSound } from '../../format/src/oracle.ts';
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

  // The first two presses are a table's own, as before (#2354); the third, which was the document,
  // is now the section the table is in, as everywhere: a document with a heading shows it.
  it('in a table cell: the cell, the table (as before), then on outward', () => {
    const seen = steps(DOC, '12');
    expect(seen[0]).toBe('12');
    // The table's own second step, cells selected: from the first cell's text to the last's.
    expect(seen[1]).toBe(between('a |', '34'));
    expect(seen.slice(2)).toEqual([supplies, harbor, DOC]);
  });

  it('in a task: its text without the box, the item, the list, …', () => {
    const doc = 'Intro.\n\n- [ ] Trim the wicks\n- [x] Fill the oil\n\nAfter.\n';
    expect(steps(doc, 'wicks')).toEqual([
      'Trim the wicks',
      '- [ ] Trim the wicks',
      '- [ ] Trim the wicks\n- [x] Fill the oil',
      doc,
    ]);
  });

  it('in a callout: its body without the [!NOTE] line, the paragraph, the quote, …', () => {
    const doc = 'Intro.\n\n> [!NOTE]\n> The lamp burns\n> all night.\n\nAfter.\n';
    expect(steps(doc, 'lamp')).toEqual([
      'The lamp burns\n> all night.',
      '[!NOTE]\n> The lamp burns\n> all night.',
      '> [!NOTE]\n> The lamp burns\n> all night.',
      doc,
    ]);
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

  it('⇧⌘A goes by the letter: not the key in A’s place when it types another letter', () => {
    const shifted = (key: string, code: string) => {
      const editor = load(DOC, DOC.indexOf('Nested one') + 2);
      const before = selected(editor);
      for (const init of [{ metaKey: true }, { ctrlKey: true }]) {
        const event = new KeyboardEvent('keydown', { key, code, shiftKey: true, ...init });
        runScopeHandlers(editor.view, event, 'editor');
      }
      return selected(editor) === DOC ? 'all' : selected(editor) === before ? 'none' : 'other';
    };
    // AZERTY: the key in A's place types Q, and the key in Q's place types A.
    expect(shifted('Q', 'KeyA')).toBe('none');
    expect(shifted('A', 'KeyQ')).toBe('all');
    // A layout without Latin letters (Russian): the place decides.
    expect(shifted('Ф', 'KeyA')).toBe('all');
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
    const doc = [
      '# Log',
      'The <!--ins k3x9-->new lamp<!--/k3x9--> burns.',
      '- one\n  - nested <!--del m4p2 old-->kept\n- two',
      '> A quote line.',
      '```js\nlamp();\n```',
      '| a | b |\n| - | - |\n| cell | 34 |',
      'After.\n',
    ].join('\n\n');
    const file = doc + LEDGER.replace('-->', '  m4p2: {by: bo, at: 2026-10-31T09:31Z}\n-->');
    expectSound('before', file);
    const unsound: string[] = [];
    for (const at of ['new lamp', 'burns', 'nested', 'two', 'quote', 'lamp()', 'cell', 'Log']) {
      for (let presses = 1; presses <= 3; presses++) {
        const stepped = load(file, file.indexOf(at) + 1);
        stepped.setTracking(true, { inFile: false });
        for (let i = 0; i < presses; i++) press(stepped);
        const { from, to } = stepped.view.state.selection.main;
        const byHand = load(file, 0);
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
          const ids = [...new Set(text.match(/\b(?!k3x9|m4p2)[a-z0-9]{4}(?=(:| |-->))/g) ?? [])];
          return ids.reduce((all, id, n) => all.replaceAll(id, `id${n}`), text);
        };
        const label = `${at}, ${presses} presses`;
        expect(write(stepped), label).toBe(write(byHand));
        // Taken, not refused, tracked whole: rejecting every change gives the file as it was, and
        // the file reads alike in every order of decisions.
        expect(newestView(stepped.getDoc()).text, label).toContain('X');
        expect(originalView(stepped.getDoc()).text, label).toBe(originalView(file).text);
        try {
          expectSound(label, stepped.view.state.doc.toString());
        } catch {
          unsound.push(label);
        }
      }
    }
    // Typing over a whole paragraph that holds someone's insertion isn't sound, by hand too (the
    // writes are equal, above): #2401. Nothing else is.
    expect(unsound).toEqual(['new lamp, 1 presses', 'burns, 1 presses']);
    // Every order of decisions, for 24 files: some seconds.
  }, 60_000);
});
