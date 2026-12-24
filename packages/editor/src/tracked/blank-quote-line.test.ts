// @vitest-environment happy-dom
// A letter typed at the start of a blank `>` line of a quote, the caret in front of the `>` that the
// view hides (#2419): it goes into the quote, after the `>`, as a person reads that line, and another
// person's pending change in the quote stays theirs.

import { applyChanges, parse, rejectAll } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { editSourceFacet } from './typing.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

let seed = 11;
const random = (n: number) => {
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    bytes[i] = seed >>> 24;
  }
  return bytes;
};

function load(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const source = editSourceFacet.of({ now: () => new Date('2026-11-01T10:00:30Z'), random });
  const editor = createEditor(parent, { doc, author: ada, tracking, extensions: [source] });
  parsed(editor);
  open.push(editor);
  return editor;
}

function typeAt(editor: Editor, at: number, text: string): void {
  editor.view.dispatch({ selection: { anchor: at } });
  parsed(editor);
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });
}

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\nmarks:\n  wq3m: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';

const SHAPES: Record<string, string> = {
  'two paragraphs': '> one\n>\n> two',
  'a blank line with its space': '> one\n> \n> two',
  'Bo’s insertion in an item above': '> - item <!--ins wq3m-->new<!--/wq3m-->\n>\n> two' + LEDGER,
  'Bo’s insertion in the paragraph above':
    '> one <!--ins wq3m-->new<!--/wq3m-->\n>\n> two' + LEDGER,
  'a quote in a quote': '> > one\n> >\n> > two',
  'Bo’s insertion in the paragraph below':
    '> one\n>\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
  'a blank line between items': '> - one\n>\n> - two',
  'two blank lines': '> one <!--ins wq3m-->new<!--/wq3m-->\n>\n> \n> two' + LEDGER,
  // Under an empty item: in front of the paragraph below.
  'under an empty item': '> - \n>\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
  'under an empty item with no space': '> -\n>\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
  'under an empty item after an item':
    '> - a\n> -\n>\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
  'under an empty numbered item': '> 1.\n>\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
  'under an empty item, in a quote in a quote':
    '> > -\n> >\n> > two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER,
};

describe('a letter typed at the start of a blank quote line (#2419)', () => {
  for (const [name, doc] of Object.entries(SHAPES)) {
    for (const tracking of [true, false]) {
      it(`${name}, Track Changes ${tracking ? 'on' : 'off'}: goes into the quote`, () => {
        const editor = load(doc, tracking);
        // The last blank line of the quote.
        const blank = doc.split('\n').findLastIndex((l) => /^(?:> ?)+$/.test(l));
        const line = editor.view.state.doc.line(blank + 1);
        typeAt(editor, line.from, 'x');
        const text = editor.view.state.doc.toString();
        // The letter is a paragraph of the quote's own, between blank lines of the quote.
        const lines = text.split('\n');
        const typed = lines.findIndex((l) => /x/.test(l.replace(/<!--[^]*?-->/g, '')));
        expect(lines[typed], text).toMatch(/^(?:> ?)+(?:<!--ins \w{4}-->)?x/);
        expect(lines[typed - 1], text).toMatch(/^(?:> ?)*> ?$/);
        expect(lines[typed + 1], text).toMatch(/^(?:> ?)*> ?$/);
        expect(
          editor.view.state.sliceDoc(
            editor.view.state.selection.main.head - 1,
            editor.view.state.selection.main.head,
          ),
        ).toBe('x');
        const marks = parse(text).marks;
        if (doc.includes('wq3m')) {
          const bo = marks.find((mark) => mark.id === 'wq3m');
          expect(bo?.entry.by, text).toBe('bo');
          // Bo's insertion is in no old text of Ada's.
          for (const mark of marks.filter((m) => m.entry.by === 'ada')) {
            expect(mark.payload ?? '', text).not.toContain('wq3m');
          }
        }
        if (tracking) {
          // One insertion of Ada's, and the split it makes: no replacement.
          const ada = marks.filter((m) => m.entry.by === 'ada');
          expect(new Set(ada.map((m) => m.kind)), text).toEqual(new Set(['ins', 'split']));
          // Rejecting them gives the file's body back.
          const ids = ada.map((m) => m.id);
          const back = applyChanges(
            text,
            rejectAll(text, (mark) => ids.includes(mark.id)),
          );
          const bodyOf = (t: string) => t.split('\n\n<!-- redlines')[0];
          expect(bodyOf(back)).toBe(bodyOf(doc));
        }
      });
    }
  }

  it('Track Changes off: the file reads one, x and two as three paragraphs of the quote', () => {
    const editor = load('> one\n>\n> two', false);
    typeAt(editor, editor.view.state.doc.line(2).from, 'x');
    expect(editor.view.state.doc.toString()).toBe('> one\n>\n> x\n>\n> two');
  });

  it('in front of the marks of a line of text, the letter goes where its text starts', () => {
    const editor = load('> one\n>   two', false);
    typeAt(editor, editor.view.state.doc.line(2).from, 'x');
    expect(editor.view.state.doc.toString()).toBe('> one\n>   xtwo');
  });

  it('in front of a quote line’s text, the letter goes after the marks', () => {
    const editor = load('> one\n>\n> two', false);
    typeAt(editor, editor.view.state.doc.line(3).from, 'x');
    expect(editor.view.state.doc.toString()).toBe('> one\n>\n> xtwo');
  });

  it('in front of an item’s marker, the letter goes where the item’s text starts', () => {
    const editor = load('> 1. one\n> - [ ] two', false);
    typeAt(editor, 0, 'x');
    typeAt(editor, editor.view.state.doc.line(2).from, 'y');
    expect(editor.view.state.doc.toString()).toBe('> 1. xone\n> - [ ] ytwo');
  });

  it('between the marks and an item’s marker, the letter goes where the item’s text starts', () => {
    const editor = load('> 1. one\n> - two', false);
    typeAt(editor, 2, 'x');
    typeAt(editor, editor.view.state.doc.line(2).from + 3, 'y');
    expect(editor.view.state.doc.toString()).toBe('> 1. xone\n> - ytwo');
  });

  it('typing an item’s marker after the marks is left as typed', () => {
    const editor = load('> ', false);
    for (const ch of ['-', ' ', 'a']) typeAt(editor, editor.view.state.doc.length, ch);
    expect(editor.view.state.doc.toString()).toBe('> - a');
  });

  it('an empty item’s line is no blank line: the letter goes in the item', () => {
    const editor = load('> - one\n> - \n> - two', false);
    typeAt(editor, editor.view.state.doc.line(2).from, 'x');
    expect(editor.view.state.doc.toString()).toBe('> - one\n> - x\n> - two');
  });

  it('under an empty item, a second letter goes on after the first, in one insertion', () => {
    const doc = '> -\n>\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER;
    const editor = load(doc, true);
    typeAt(editor, editor.view.state.doc.line(2).from, 'x');
    const { head } = editor.view.state.selection.main;
    editor.view.dispatch(editor.view.state.replaceSelection('y'), { userEvent: 'input.type' });
    const text = editor.view.state.doc.toString();
    expect(text.split('\n\n<!-- redlines')[0]).toMatch(
      /^> -\n>\n> <!--ins (\w{4})-->\n>\n> xy<!--\/\1--><!--split \w{4}-->\n>\n> two <!--ins wq3m-->new<!--\/wq3m-->$/,
    );
    expect(editor.view.state.selection.main.head).toBe(head + 1);
  });

  it('in a code block in a quote, nothing moves', () => {
    const editor = load('> ```\n>\n> ```', false);
    typeAt(editor, editor.view.state.doc.line(2).from + 1, 'x');
    expect(editor.view.state.doc.toString()).toBe('> ```\n>x\n> ```');
  });

  // The review of #2429.
  const bodyOf = (t: string) => t.split('\n\n<!-- redlines')[0];
  const others = (text: string) => parse(text).marks.filter((m) => m.entry.by !== 'ada');

  it('a `>` or a space typed in front of a text line’s hidden `>` is written as typed: no fold', () => {
    const doc = '> one <!--ins wq3m-->new<!--/wq3m-->\n>\n> two' + LEDGER;
    for (const typed of ['>', ' '])
      for (const at of [0, 1]) {
        const editor = load(doc, true);
        typeAt(editor, at, typed);
        const text = editor.view.state.doc.toString();
        expect(
          others(text).map((m) => m.id),
          text,
        ).toEqual(['wq3m']);
        for (const mark of parse(text).marks.filter((m) => m.entry.by === 'ada'))
          expect(mark.payload ?? '', text).not.toContain('wq3m');
      }
  });

  for (const [doc, col] of [
    ['> one\n>\n> two', 1],
    ['> one\n> \n> two', 2],
    ['> > one\n> >\n> > two', 3],
  ] as const)
    it(`at the end of a blank line (${JSON.stringify(doc)}, column ${col}) too`, () => {
      for (const tracking of [false, true]) {
        const editor = load(doc, tracking);
        typeAt(editor, editor.view.state.doc.line(2).from + col, 'x');
        const text = editor.view.state.doc.toString();
        const bare = doc.startsWith('> >') ? '> >' : '>';
        const first = doc.indexOf('\n');
        if (!tracking)
          expect(text).toBe(`${doc.slice(0, first)}\n${bare}\n${bare} x${doc.slice(first)}`);
        else {
          const ids = parse(text).marks.map((m) => m.id);
          const back = applyChanges(
            text,
            rejectAll(text, (m) => ids.includes(m.id)),
          );
          expect(bodyOf(back)).toBe(doc);
        }
      }
    });

  it('a blank line inside Bo’s insertion: never two marks of his, and Reject gives the file back', () => {
    const doc = '> one <!--ins wq3m-->new\n>\n> more<!--/wq3m--> two' + LEDGER;
    for (const tracking of [false, true]) {
      const editor = load(doc, tracking);
      typeAt(editor, editor.view.state.doc.line(2).from, 'x');
      const text = editor.view.state.doc.toString();
      // No mark of his that he never made. Track Changes off, the file as it was (the letter is
      // refused, as before); on, as before (his insertion in Ada's old text, which #2189 holds).
      expect(
        others(text)
          .map((m) => m.id)
          .filter((id) => id !== 'wq3m'),
        text,
      ).toEqual([]);
      if (!tracking) expect(text).toBe(doc);
      const ids = parse(text)
        .marks.filter((m) => m.entry.by === 'ada')
        .map((m) => m.id);
      const back = applyChanges(
        text,
        rejectAll(text, (m) => ids.includes(m.id)),
      );
      expect(bodyOf(back)).toBe(bodyOf(doc));
    }
  });

  it('a blank line inside Bo’s insertion that ends its paragraph: written after his closer', () => {
    const doc = '> one <!--ins wq3m-->new\n>\n> more<!--/wq3m-->\n>\n> two' + LEDGER;
    for (const tracking of [false, true]) {
      const editor = load(doc, tracking);
      typeAt(editor, editor.view.state.doc.line(2).from, 'x');
      const text = editor.view.state.doc.toString();
      expect(text).toContain('<!--ins wq3m-->new\n>\n> more<!--/wq3m-->');
      expect(others(text).map((m) => m.id)).toEqual(['wq3m']);
      if (!tracking)
        expect(bodyOf(text)).toBe(
          '> one <!--ins wq3m-->new\n>\n> more<!--/wq3m-->\n>\n> x\n>\n> two',
        );
      else {
        const ids = parse(text)
          .marks.filter((m) => m.entry.by === 'ada')
          .map((m) => m.id);
        const back = applyChanges(
          text,
          rejectAll(text, (m) => ids.includes(m.id)),
        );
        expect(bodyOf(back)).toBe(bodyOf(doc));
      }
    }
  });

  it('after an item whose paragraphs go on below, at the item’s content column', () => {
    const doc = '> - a\n>\n>   more';
    const off = load(doc, false);
    typeAt(off, off.view.state.doc.line(2).from, 'x');
    expect(off.view.state.doc.toString()).toBe('> - a\n>\n>   x\n>\n>   more');
    const on = load(doc, true);
    typeAt(on, on.view.state.doc.line(2).from, 'x');
    const text = on.view.state.doc.toString();
    const ids = parse(text).marks.map((m) => m.id);
    expect(
      bodyOf(
        applyChanges(
          text,
          rejectAll(text, (m) => ids.includes(m.id)),
        ),
      ),
    ).toBe(doc);
  });

  it('a paragraph’s first line with hidden spaces: the letter goes where its text starts', () => {
    const doc = '>    more\n>   more\n> two <!--ins wq3m-->new<!--/wq3m-->' + LEDGER;
    for (const tracking of [false, true])
      for (const at of [0, 1, 2, 4]) {
        const editor = load(doc, tracking);
        typeAt(editor, at, 'x');
        const text = editor.view.state.doc.toString();
        expect(
          others(text).map((m) => m.id),
          text,
        ).toEqual(['wq3m']);
        for (const mark of parse(text).marks.filter((m) => m.entry.by === 'ada'))
          expect(mark.payload ?? '', text).not.toContain('wq3m');
        if (!tracking) expect(bodyOf(text)).toBe(bodyOf(doc)!.replace('>    more', '>    xmore'));
      }
  });
});
