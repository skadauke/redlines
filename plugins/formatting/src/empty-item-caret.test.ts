// @vitest-environment happy-dom
// The caret after a list command on an item with no text (#2106): in the new item, after its marker,
// with Track Changes on (the list replaced whole) and off, and a letter typed then goes in the item,
// as part of the author's own replacement.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { createEditor, type Editor, editSourceFacet } from '@redlines/editor';
import { newestView, parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** The editor on `doc` (`‸` the caret, `⏎` a line break), with the caret placed. */
function mount(notated: string, tracking: boolean, eol: string, id?: string): Editor {
  const doc = notated.replace('‸', '').replaceAll('⏎', eol);
  const parent = document.createElement('div');
  document.body.append(parent);
  const extensions =
    id === undefined ? [] : [editSourceFacet.of({ now: () => new Date(), random: idBytes(id) })];
  const editor = createEditor(parent, { doc, author, tracking, onNotice: () => {}, extensions });
  open.push({ editor, remove: createFormatting(editor, { author, notice: () => {} }) });
  // The caret's offset in the editor's text, whose line breaks are one character.
  const at = notated.indexOf('‸');
  editor.view.dispatch({ selection: { anchor: at } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

const FIRST = 'bcdfghjkmnpqrstvwxz';
const REST = 'bcdfghjkmnpqrstvwxz23456789';
/** Bytes that draw `id` as the first id. */
const idBytes = (id: string) => {
  const bytes = [...id].map((c, i) => (i === 0 ? FIRST : REST).indexOf(c));
  let at = 0;
  return (n: number) => Uint8Array.from(bytes.slice(at, (at += n)));
};

/** The caret's line and its column. */
function caret(editor: Editor): { line: string; column: number } {
  const { state } = editor.view;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return { line: line.text, column: head - line.from };
}

const typed = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });

// (Written on the last item, the replacement keeps a blank line after the list, as at the Epic.)
const newest = (editor: Editor) =>
  newestView(editor.getDoc()).text.replace(/\r\n/g, '\n').replace(/\n+$/, '\n');

describe('Numbered List on an item with no text (#2106)', () => {
  for (const eol of ['\n', '\r\n']) {
    for (const tracking of [false, true]) {
      const label = `Track Changes ${tracking ? 'on' : 'off'}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
      it.each([
        [
          'under a heading',
          '# Notes⏎⏎- Write⏎- ‸⏎- Read⏎⏎After.⏎',
          '1. ',
          '# Notes\n\n- Write\n1. x\n- Read\n\nAfter.\n',
        ],
        ['the last item', '- a⏎- ‸⏎', '1. ', '- a\n1. x\n'],
        ['a nested item', '- Top⏎  - a⏎  - ‸⏎  - b⏎', '  1. ', '- Top\n  - a\n  1. x\n  - b\n'],
      ])(`puts the caret in the new item, %s (${label})`, (_, doc, line, after) => {
        const editor = mount(doc, tracking, eol);
        expect(editor.commands.run('block.ol')).toBe(true);
        expect(caret(editor)).toEqual({ line, column: line.length });
        typed(editor, 'x');
        expect(caret(editor)).toEqual({ line: `${line}x`, column: line.length + 1 });
        expect(newest(editor)).toBe(after);
        if (tracking) {
          // The letter is the author's own replacement's: no second mark.
          const { marks } = parse(editor.getDoc());
          expect(marks.map((mark) => mark.kind)).toEqual(['sub']);
        } else expect(editor.getDoc().replace(/\r\n/g, '\n')).toBe(after);
      });
    }
  }
});

// C3 of #1899's sweep: on an item with no text, Bulleted List, Numbered List and Checkboxes write
// the item's new marker, between every two of the three kinds, with the caret after it.
describe('a list command on an item with no text, to another kind', () => {
  for (const eol of ['\n', '\r\n']) {
    for (const tracking of [false, true]) {
      const label = `Track Changes ${tracking ? 'on' : 'off'}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
      it.each([
        ['block.task', 'a bullet', '- a⏎- ‸⏎- b⏎', '- [ ] ', '- a\n- [ ] x\n- b\n'],
        ['block.task', 'the first bullet', '- ‸⏎- b⏎', '- [ ] ', '- [ ] x\n- b\n'],
        ['block.task', 'a number', '1. a⏎2. ‸⏎3. b⏎', '- [ ] ', '1. a\n- [ ] x\n3. b\n'],
        ['block.ul', 'a number', '1. a⏎2. ‸⏎3. b⏎', '- ', '1. a\n- x\n3. b\n'],
        ['block.ul', 'the last number', '1. a⏎2. ‸⏎', '- ', '1. a\n- x\n'],
        ['block.ul', 'a box', '- [ ] a⏎- [ ] ‸⏎- [ ] b⏎', '- ', '- [ ] a\n- x\n- [ ] b\n'],
        ['block.ol', 'a box', '- [ ] a⏎- [ ] ‸⏎- [ ] b⏎', '1. ', '- [ ] a\n1. x\n- [ ] b\n'],
      ])(`%s on %s (${label})`, (command, _, doc, line, after) => {
        const editor = mount(doc, tracking, eol);
        expect(editor.getUiState().disabledReasons[command]).toBeUndefined();
        expect(editor.commands.run(command)).toBe(true);
        expect(caret(editor)).toEqual({ line, column: line.length });
        typed(editor, 'x');
        expect(newest(editor)).toBe(after);
        if (tracking) {
          const { marks } = parse(editor.getDoc());
          expect(marks.map((mark) => mark.kind)).toEqual(['sub']);
        } else expect(editor.getDoc().replace(/\r\n/g, '\n')).toBe(after);
      });
    }
  }
});

describe('the list commands an item with no text refuses leave the caret in it', () => {
  for (const tracking of [false, true]) {
    it.each([
      ['block.ul', '- a⏎- ‸⏎- b⏎', '- '],
      ['block.p', '- a⏎- ‸⏎- b⏎', '- '],
      ['block.ol', '> - a⏎> - ‸⏎> - b⏎', '> - '],
      ['block.p', '> - a⏎> - ‸⏎> - b⏎', '> - '],
    ])(`%s on %s (Track Changes ${tracking ? 'on' : 'off'})`, (command, doc, line) => {
      const editor = mount(doc, tracking, '\n');
      const before = editor.getDoc();
      editor.commands.run(command);
      expect(editor.getDoc()).toBe(before);
      expect(caret(editor)).toEqual({ line, column: line.length });
    });
  }
});

describe('the caret in a replaced item whose text is also in the replacement’s id', () => {
  it('stays in the text, not at the replacement’s start', () => {
    // Bulleted List on `b` takes it out of the list: the list is replaced, as `bbbb`.
    const editor = mount('- ⏎- ‸b⏎', true, '\n', 'bbbb');
    expect(editor.commands.run('block.ul')).toBe(true);
    expect(editor.getDoc()).toMatch(/^<!--sub bbbb /);
    expect(caret(editor)).toEqual({ line: 'b<!--/bbbb-->', column: 0 });
  });
});

// After every list command on an item with no text the caret sits where the item's text goes, so
// that the next words fill the item (the review of #2179): tight and loose lists, nested, a bare
// marker, the first, middle and last item, Track Changes on and off. The file then reads as the
// Track Changes off file with the words in the item.
describe('words typed after a list command on an item with no text (#2179 review)', () => {
  // The shapes and commands that put the caret out of the item before the fix (the second look:
  // the others were right already, and guarded nothing).
  const shapes: [string, string][] = [
    ['loose first', '- ‸⏎⏎- beta⏎⏎- gamma⏎'],
    ['loose middle', '- alpha⏎⏎- ‸⏎⏎- gamma⏎'],
    ['loose last', '- alpha⏎⏎- beta⏎⏎- ‸⏎'],
    ['nested last', '- alpha⏎  - one⏎  - ‸⏎- gamma⏎'],
    ['bare marker', '- alpha⏎-‸⏎- gamma⏎'],
  ];
  const ITEM_WITH_WORDS = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?Feed$/;
  for (const eol of ['\n', '\r\n'])
    for (const command of ['block.ol', 'block.task'])
      for (const [shape, doc] of shapes)
        it(`${command}, ${shape} ${JSON.stringify(eol)}`, () => {
          const off = mount(doc, false, eol);
          const before = off.getDoc();
          off.commands.run(command);
          // Nothing to compare where Track Changes off writes nothing.
          if (off.getDoc() === before) return;
          const wanted = newest(off);
          for (const tracking of [false, true]) {
            const editor = mount(doc, tracking, eol);
            editor.commands.run(command);
            if (editor.getDoc() === before) continue;
            typed(editor, 'Feed');
            const read = newest(editor);
            const label = `Track Changes ${tracking ? 'on' : 'off'}: ${JSON.stringify(read)}`;
            const line = read.split('\n').find((text) => text.includes('Feed'));
            expect(line, label).toMatch(ITEM_WITH_WORDS);
            expect(read.replace('Feed', ''), label).toBe(wanted);
          }
        });
});

describe('the caret after a list command and Make Edit on accepting (#2179, second look)', () => {
  // Your own pending words in the list: a list command on its empty item asks to accept them first,
  // and Make Edit rewrites the list. The caret stays in the item: it went to the top of the file,
  // and the words typed next landed before the list. (The item your own Return just made changes
  // type without a question, #2209: \`return-type.test.ts\`.)
  for (const eol of ['\n', '\r\n'])
    for (const [doc, command, item] of [
      ['- alpha⏎- ⏎- gamma⏎', 'block.task', '- [ ] '],
      ['- alpha⏎- ⏎- gamma⏎', 'block.ol', '1. '],
      ['- alpha⏎⏎- ⏎⏎- gamma⏎', 'block.task', '- [ ] '],
      ['1. alpha⏎2. ⏎3. gamma⏎', 'block.ul', '- '],
      ['- [ ] alpha⏎- [ ] ⏎- [ ] gamma⏎', 'block.ul', '- '],
      ['Intro.⏎⏎- alpha⏎- ⏎⏎After.⏎', 'block.ol', '1. '],
    ] as const)
      it(`${command} on ${JSON.stringify(doc)} ${eol === '\n' ? 'LF' : 'CRLF'}`, async () => {
        const text = doc.replaceAll('⏎', eol);
        const parent = document.createElement('div');
        document.body.append(parent);
        const asked: string[] = [];
        const editor = createEditor(parent, {
          doc: text,
          author,
          tracking: true,
          onNotice: () => {},
          askUntracked: {
            ask: (_reason, words) => {
              asked.push(words.title);
              return Promise.resolve('make');
            },
            skip: () => false,
          },
        });
        open.push({ editor, remove: createFormatting(editor, { author, notice: () => {} }) });
        forceParsing(editor.view, editor.view.state.doc.length, 5000);
        // Your own words typed in the first item, pending.
        const al = editor.view.state.doc.toString().indexOf('alpha') + 2;
        editor.view.dispatch({ selection: { anchor: al } });
        typed(editor, 'Z');
        const empty = /^(?:- (?:\[ \] )?|2\. )$/m.exec(editor.view.state.doc.toString())!;
        editor.view.dispatch({ selection: { anchor: empty.index + empty[0].length } });
        forceParsing(editor.view, editor.view.state.doc.length, 5000);
        const reason = editor.getUiState().disabledReasons[command];
        expect(editor.commands.run(command), reason).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(asked).toHaveLength(1);
        typed(editor, 'Feed');
        const lines = newest(editor).split('\n');
        expect(lines, newest(editor)).toContain(`${item}Feed`);
        expect(lines[0], newest(editor)).not.toContain('Feed');
      });
});
