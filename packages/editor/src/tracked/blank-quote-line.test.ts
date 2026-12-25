// @vitest-environment happy-dom
// A letter typed at the start of a blank `>` line of a quote, the caret in front of the `>` that the
// view hides (#2419): it goes into the quote, after the `>`, as a person reads that line, and another
// person's pending change in the quote stays theirs.

import {
  accept,
  applyChanges,
  newestView,
  parse,
  reject,
  rejectAll,
  suggestionOf,
} from '@redlines/format';
import { problemsOf } from '../../../format/src/test-helpers.ts';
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

describe('a letter on a blank quote line, round 2 of the review of #2429', () => {
  const bodyOf = (t: string) => t.split(/\r?\n\r?\n<!-- redlines/)[0]!;
  const ledgerOf = (id: string) =>
    `\n\n<!-- redlines\nversion: 1\nmarks:\n  ${id}: {by: bo, at: 2026-10-31T09:30Z}\n-->\n`;
  /** Bo's marks as written, byte for byte, in front of Ada's own. */
  const spansOf = (text: string) =>
    [
      ...bodyOf(text).matchAll(
        /<!--(?:ins|del|sub|fmt|split|cmt) (bdf\d)[^]*?(?:<!--\/\1-->|-->)/g,
      ),
    ].map((m) => m[0]);
  /** Bo's marks are as they were and his, in no payload of Ada's, and rejecting hers gives the body
   * back. */
  function keepsBo(doc: string, text: string): void {
    expect(spansOf(text), text).toEqual(spansOf(doc));
    for (const mark of parse(text).marks.filter((m) => m.entry.by === 'ada'))
      expect(mark.payload ?? '', text).not.toMatch(/bdf\d/);
    const ids = parse(text)
      .marks.filter((m) => m.entry.by === 'ada')
      .map((m) => m.id);
    const back = applyChanges(
      text,
      rejectAll(text, (m) => ids.includes(m.id)),
    );
    expect(bodyOf(back), text).toBe(bodyOf(doc));
  }

  it('in front of a callout’s title, the letter is written as typed: the callout stays', () => {
    const doc = '> [!NOTE] Title\n> one';
    for (const col of [0, 1]) {
      const editor = load(doc, false);
      typeAt(editor, col, 'x');
      expect(editor.view.state.doc.toString()).toBe(doc.slice(0, col) + 'x' + doc.slice(col));
    }
  });

  const FMT = '> <!--fmt bdf5 +bold-->**one**<!--/bdf5-->\n>\n> two' + ledgerOf('bdf5');
  for (const typed of ['x', '7'])
    for (const col of [0, 1])
      it(`Bo’s format change on the line above, \`${typed}\` at column ${col}: his mark stays his`, () => {
        const editor = load(FMT, true);
        typeAt(editor, editor.view.state.doc.line(2).from + col, typed);
        const text = editor.view.state.doc.toString();
        keepsBo(FMT, text);
        // A paragraph of its own, in front of the block below, with the caret after the letter.
        expect(newestView(text).text.split('\n').slice(0, 5)).toEqual([
          '> **one**',
          '>',
          `> ${typed}`,
          '>',
          '> two',
        ]);
        const { head } = editor.view.state.selection.main;
        expect(editor.view.state.sliceDoc(head - 1, head)).toBe(typed);
      });

  for (const [name, doc] of [
    ['Bo’s insertion above', '> one <!--ins bdf2-->new<!--/bdf2-->\n>\n> two' + ledgerOf('bdf2')],
    ['Bo’s deletion above', '> one <!--del bdf3 old-->\n>\n> two' + ledgerOf('bdf3')],
    [
      'Bo’s deletion over the blank line',
      '> one<!--del bdf6 \\n>\\n> more-->\n>\n> two' + ledgerOf('bdf6'),
    ],
  ] as const)
    for (const typed of ['*', '-', '+', '#'])
      it(`a lone \`${typed}\` at the end of the blank line after ${name} is written as typed, and keeps his mark`, () => {
        const editor = load(doc, true);
        typeAt(editor, editor.view.state.doc.line(2).from + 1, typed);
        const text = editor.view.state.doc.toString();
        expect(spansOf(text), text).toEqual(spansOf(doc));
      });

  for (const above of ['> ---', '> ***'])
    it(`under \`${above}\`, the end of the blank line is written as typed, as before`, () => {
      const doc = `> one\n${above}\n>\n> two`;
      for (const typed of ['x', '7']) {
        const editor = load(doc, true);
        typeAt(editor, editor.view.state.doc.line(3).from + 1, typed);
        const text = editor.view.state.doc.toString();
        // Not refused: a change of Ada's that rejecting gives back.
        expect(text, text).not.toBe(doc);
        keepsBo(doc, text);
      }
    });

  // Return twice leaves a pending line break above a blank line; a letter there goes on that line at
  // either end, and never moves another person's break (#111).
  const CONTAINERS: [string, (s: string) => string][] = [
    ['a quote', (s) => s],
    ['a quote in an item', (s) => s.replace(/^/gm, '  ').replace(/^/, '- item\n\n')],
    ['a nested quote', (s) => s.replace(/^>/gm, '> >')],
    ['a callout', (s) => '> [!NOTE]\n' + s],
  ];
  for (const [where, wrap] of CONTAINERS)
    for (const who of ['ada', 'bo'])
      for (const crlf of [false, true])
        it(`under ${who}’s pending line break in ${where}${crlf ? ', CRLF' : ''}: the letter goes on the line`, () => {
          const id = who === 'bo' ? 'bdf8' : 'cdf3';
          const ledger = `\n\n<!-- redlines\nversion: 1\nmarks:\n  ${id}: {by: ${who}, at: 2026-10-31T09:30Z}\n-->\n`;
          const lf = wrap(`> one<!--split ${id}-->\n>\n> two`) + ledger;
          const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
          const lineNo =
            lf.split('\n').findIndex((l) => /^[ >]*>$/.test(l) && !l.includes('one')) + 1;
          for (const tracking of [false, true]) {
            const written = [false, true].map((end) => {
              const editor = load(doc, tracking);
              const line = editor.view.state.doc.line(lineNo);
              typeAt(editor, end ? line.to : line.from, 'x');
              return editor.view.state.doc.toString();
            });
            // With Track Changes off the key is refused as before, and another person's break
            // is never moved. (With it on, Bo's break is folded as at the base: #2189.)
            if (!tracking) {
              for (const text of written) expect(text).toBe(lf);
              continue;
            }
            if (who === 'bo') continue;
            // Both ends of the line write the same, but for the ids drawn.
            const ids = (t: string) =>
              t
                .replace(/(<!--(?:ins|del|sub|split) )(?!cdf3)[a-z0-9]{4}/g, '$1id')
                .replace(/<!--\/(?!cdf3)[a-z0-9]{4}-->/g, '<!--/id-->')
                .replace(/^ {2}(?!cdf3)[a-z0-9]{4}:/gm, '  id:');
            expect(ids(written[0]!)).toBe(ids(written[1]!));
            const text = written[0]!;
            // The letter goes on the line the break opened, right under `one`.
            const lines = newestView(text).text.split(/\r?\n/);
            const at = lines.findIndex((l) => /one$/.test(l));
            expect(lines[at + 1], text).toMatch(/^[ >]*> x$/);
          }
        });
});

describe('a letter on a blank quote line under Bo’s format change, above a block that is no paragraph (round 3 of the review of #2429)', () => {
  const ledger =
    '\n\n<!-- redlines\nversion: 1\nmarks:\n  bdf5: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';
  const ABOVE = '> <!--fmt bdf5 +bold-->**one**<!--/bdf5-->\n>\n';
  /** Ada's ids, which the run picks, as `ID`. */
  const bodyOf = (t: string) => {
    const body = t.split('\n\n<!-- redlines')[0]!;
    const ids = [...body.matchAll(/<!--(?:ins|sub|split) (\w{4})/g)].map((m) => m[1]!);
    return ids.reduce((b, id) => b.replaceAll(id, 'ID'), body);
  };
  // Written as typed, through the tracked layer, as before #2429: the block below keeps its syntax.
  // At column 0 the Epic's write is a replacement from the line above (the bytes below are pinned).
  const BELOW: [string, string, string | null][] = [
    [
      'fmt-above-item-below',
      '> - two',
      '<!--sub ID > <!-\\-fmt bdf5 +bold-\\->**one**<!-\\-/bdf5-\\->\\n>\\n> - two-->\n\n> **one**\nx>\n> - two<!--/ID-->',
    ],
    [
      'fmt-above-nested-below',
      '> > two',
      '<!--sub ID > <!-\\-fmt bdf5 +bold-\\->**one**<!-\\-/bdf5-\\->\\n>\\n> > two-->\n\n> **one**\nx>\n> > two<!--/ID-->',
    ],
    [
      'fmt-above-fence-below',
      '> ```\n> two\n> ```',
      '<!--sub ID > <!-\\-fmt bdf5 +bold-\\->**one**<!-\\-/bdf5-\\->\\n>\\n> \\x60\\x60\\x60\\n> two\\n> \\x60\\x60\\x60-->\n\n> **one**\nx>\n> ```\n> two\n> ```\n<!--/ID-->',
    ],
    [
      'fmt-above-table-below',
      '> | a |\n> | - |\n> | two |',
      '<!--sub ID > <!-\\-fmt bdf5 +bold-\\->**one**<!-\\-/bdf5-\\->\\n>\\n> \\| a \\|\\n> \\| - \\|\\n> \\| two \\|-->\n\n> **one**\nx>\n> | a |\n> | - |\n> | two |<!--/ID-->',
    ],
    ['fmt-above-numbered-below', '> 1. two', null],
    ['fmt-above-heading-below', '> # two', null],
    ['fmt-above-rule-below', '> ---', null],
    ['fmt-above-html-below', '> <div>\n> two\n> </div>', null],
    ['fmt-above-code-below', '>     two', null],
  ];
  for (const [name, below, atZero] of BELOW)
    for (const col of [0, 1])
      it(`${name}, column ${col}: written as typed, and the block below stays what it was`, () => {
        const doc = ABOVE + below + ledger;
        const editor = load(doc, true);
        typeAt(editor, editor.view.state.doc.line(2).from + col, 'x');
        const text = editor.view.state.doc.toString();
        if (col === 1) {
          expect(bodyOf(text)).toBe(
            `> <!--fmt bdf5 +bold-->**one**<!--/bdf5--><!--sub ID \\n>-->\n>x<!--/ID-->\n${below}`,
          );
        } else if (atZero !== null) {
          expect(bodyOf(text)).toBe(atZero);
        }
        // The block below, line for line, in the newest view.
        const lines = newestView(text).text.split('\n');
        const start = lines.findIndex((l) => l === below.split('\n')[0]);
        expect(lines.slice(start, start + below.split('\n').length).join('\n'), text).toBe(below);
      });
});

describe('under an empty item, the guards of the paragraph written in front of the block below', () => {
  it('a `-` under a paragraph is a setext underline, not an empty item: its heading stays', () => {
    const doc = '> one\n> -\n>\n> two';
    for (const col of [0, 1]) {
      const editor = load(doc, true);
      typeAt(editor, editor.view.state.doc.line(3).from + col, 'x');
      const lines = newestView(editor.view.state.doc.toString()).text.split('\n');
      expect(lines.slice(0, 2)).toEqual(['> one', '> -']);
    }
  });
  for (const below of ['> - two', '> > two', '> # two'])
    it(`under an empty item, \`${below}\` below keeps its syntax`, () => {
      const doc = `> -\n>\n${below}`;
      const editor = load(doc, true);
      typeAt(editor, editor.view.state.doc.line(2).from, 'x');
      const text = editor.view.state.doc.toString();
      expect(newestView(text).text.split('\n'), text).toContain(below);
    });
});

// The bytes of the paragraph written under an empty item, LF and CRLF, at either end of the blank
// line (#2526's review, M2), and where the line below is no paragraph's line at the quote's own
// column, or a second blank line (C1, M1).
describe('under an empty item, the bytes written', () => {
  const BO = '<!--ins wq3m-->new<!--/wq3m-->';
  const INS = '<!--ins d4nj-->';
  const OPEN: [string, string, string][] = [
    ['> - ', '>', '> '],
    ['> -', '>', '> '],
    ['> - a\n> -', '>', '> '],
    ['> 1.', '>', '> '],
    ['> > -', '> >', '> > '],
  ];
  const ROWS: [string, string, number, boolean, boolean, string][] = [];
  for (const [item, blank, pre] of OPEN)
    for (const end of [false, true]) {
      const doc = `${item}\n${blank}\n${pre}two ${BO}`;
      const at = item.split('\n').length;
      ROWS.push([
        `\`${item.replaceAll('\n', '⏎')}\``,
        doc,
        at,
        end,
        true,
        `${item}\n${blank}\n${pre}${INS}\n${blank}\n${pre}x<!--/d4nj--><!--split thgm-->\n${blank}\n${pre}two ${BO}`,
      ]);
      ROWS.push([
        `\`${item.replaceAll('\n', '⏎')}\``,
        doc,
        at,
        end,
        false,
        `${item}\n${blank}\n${pre}x\n${blank}\n${pre}two ${BO}`,
      ]);
    }
  const BDF = '<!--ins bdf2-->new<!--/bdf2-->';
  // The line below is an item's content, past the quote's column: written as typed, as on the
  // Epic, and Bo's insertion stays his.
  for (const [item, at] of [
    ['> - ', 1],
    ['> - a\n>   -', 2],
    ['> - a\n>   - b\n>   -', 3],
  ] as const) {
    const doc = `${item}\n>\n>   two ${BDF}`;
    const name = `\`${item.replaceAll('\n', '⏎')}\` above \`>   two\``;
    ROWS.push([name, doc, at, true, false, `${item}\n>x\n>   two ${BDF}`]);
  }
  ROWS.push([
    '`> - ` above `>   two`',
    `> - \n>\n>   two ${BDF}`,
    1,
    true,
    true,
    `> - \n>${INS}\n>\n>x<!--/d4nj-->\n>   two ${BDF}`,
  ]);
  // Refused, as on the Epic: the empty sub-item's line is made only of formatting symbols.
  ROWS.push([
    '`> - a⏎>   -` above `>   two` (refused)',
    `> - a\n>   -\n>\n>   two ${BDF}`,
    2,
    true,
    true,
    `> - a\n>   -\n>\n>   two ${BDF}`,
  ]);
  ROWS.push([
    '`> - a⏎>   - b⏎>   -` above `>   two`',
    `> - a\n>   - b\n>   -\n>\n>   two ${BDF}`,
    3,
    true,
    true,
    `> - a\n>   - b\n>   -<!--sub d4nj \\n>-->\n>x<!--/d4nj-->\n>   two ${BDF}`,
  ]);
  // A paragraph above with Bo's change at its end, a paragraph indented past the quote's column
  // below: the paragraph is written after Bo's change, as on the Epic (#2526's review, round 2).
  for (const mark of [
    '<!--ins bdf2-->new<!--/bdf2-->',
    '<!--del bdf2 old-->',
    '<!--cmt bdf2-->new<!--/bdf2-->',
  ])
    ROWS.push([
      `\`> one ${mark}\` above \`>   two\``,
      `> one ${mark}\n>\n>   two`,
      1,
      false,
      true,
      `> one ${mark}<!--ins d4nj--><!--split thgm-->\n>\n> x<!--/d4nj-->\n>\n>   two`,
    ]);
  // On the second of two blank lines under an empty item, the caret at its start: the paragraph
  // takes its place. (At the line's end, the letter is typed where it is, as on the Epic: #2554.)
  ROWS.push([
    '`> -` above two blank lines, the caret on the second',
    `> -\n>\n>\n> two ${BDF}`,
    2,
    false,
    true,
    `> -\n>${INS}<!--split thgm-->\n> x<!--/d4nj-->\n>\n> two ${BDF}`,
  ]);
  // The second blank line written with its space (`> `): the letter is put in front of what the
  // line holds, an insertion, Bo's change outside it (#2526's review, round 3).
  ROWS.push([
    '`> -` above two blank lines, the second `> `',
    `> -\n>\n> \n> two ${BDF}`,
    2,
    false,
    true,
    `> -\n>${INS}<!--split thgm-->\n> x<!--/d4nj-->\n> \n> two ${BDF}`,
  ]);
  ROWS.push([
    '`> -` above two blank lines, the second `> `',
    `> -\n>\n> \n> two ${BDF}`,
    2,
    false,
    false,
    `> -\n>\n> x\n> \n> two ${BDF}`,
  ]);
  // Two blank lines: the paragraph takes the second's place, one blank line on each side.
  ROWS.push([
    '`> -` above two blank lines',
    '> -\n>\n>\n> two',
    1,
    false,
    false,
    '> -\n>\n> x\n>\n> two',
  ]);
  for (const [name, doc, at, end, tc, want] of ROWS)
    for (const nl of ['\n', '\r\n'])
      it(`${name}, caret at the ${end ? 'end' : 'start'}, Track Changes ${tc ? 'on' : 'off'}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
        seed = 11;
        const id = doc.includes('bdf2') ? 'bdf2' : 'wq3m';
        const entry = doc.includes('<!--cmt ')
          ? `comments:\n  ${id}:\n    by: bo\n    at: 2026-10-31T09:30Z\n    text: |-\n      Why?\n`
          : `marks:\n  ${id}: {by: bo, at: 2026-10-31T09:30Z}\n`;
        const ledger = `\n\n<!-- redlines\nversion: 1\n${entry}-->\n`;
        const editor = load((doc + ledger).replaceAll('\n', nl), tc);
        const line = editor.view.state.doc.line(at + 1);
        typeAt(editor, end ? line.to : line.from, 'x');
        const text = editor.getDoc();
        expect(text.slice(0, text.indexOf(`${nl}${nl}<!-- redlines`)), text).toBe(
          want.replaceAll('\n', nl),
        );
      });
});

// Either of two blank lines under an empty item, `>` or `> ` (#2526's review, round 3, and its
// final check): Ada's insertion and her split right after its opener, at the end of a line of quote
// marks only, are one suggestion, one group, one card (format §3.4). Deciding either id decides
// both, as the command line's decision by id does; every order with Bo's insertion or deletion,
// near the edit and far from it, reads as it should, and his marks stay byte for byte his, with
// their ledger entries (#2598).
describe('a letter on either of two blank lines under an empty item, its insertion and split one card', () => {
  const NEAR = { insertion: '<!--ins bdf2-->new<!--/bdf2-->', deletion: '<!--del bdf2 gone-->' };
  const FAR = ['<!--ins b5df-->b<!--/b5df-->', '<!--ins b6df-->a<!--/b6df-->'];
  const BO = ['bdf2', 'b5df', 'b6df'];
  for (const [line, where] of [
    [5, 'the second'],
    [4, 'the first'],
  ] as const)
    for (const [kind, BDF] of Object.entries(NEAR))
      for (const second of ['>', '> '])
        for (const nl of ['\n', '\r\n'])
          it(`${where}, \`${second}\`, Bo's ${kind} below${nl === '\r\n' ? ', CRLF' : ''}`, () => {
            seed = 11;
            const doc = `Before ${FAR[0]}.\n\n> -\n>\n${second}\n> two ${BDF}\n\nAfter ${FAR[1]}.`;
            const entries = BO.map((id) => `  ${id}: {by: bo, at: 2026-10-31T09:30Z}\n`).join('');
            const ledger = `\n\n<!-- redlines\nversion: 1\nmarks:\n${entries}-->\n`;
            const start = (doc + ledger).replaceAll('\n', nl);
            // The file holds Bo's marks, each with its entry, and reads with no problem.
            const before = parse(start);
            expect(before.marks.map((mark) => mark.id).sort()).toEqual([...BO].sort());
            expect(problemsOf(before)).toEqual([]);
            const editor = load(start, true);
            typeAt(editor, editor.view.state.doc.line(line).from, 'x');
            const text = editor.getDoc();
            const body = (file: string) => file.split(`${nl}${nl}<!-- redlines`)[0]!;
            expect(body(text)).toBe(
              `Before ${FAR[0]}.\n\n> -\n><!--ins d4nj--><!--split thgm-->\n> x<!--/d4nj-->\n${second}\n> two ${BDF}\n\nAfter ${FAR[1]}.`.replaceAll(
                '\n',
                nl,
              ),
            );
            // One suggestion: the card decides both.
            const parsed = parse(text);
            const group = parsed.marks.find((mark) => mark.id === 'd4nj')?.entry.group;
            expect(group).toBeDefined();
            expect(parsed.marks.find((mark) => mark.id === 'thgm')?.entry.group).toBe(group);
            expect(suggestionOf(parsed, 'thgm')).toEqual(['d4nj', 'thgm']);
            const missing = (file: string) =>
              problemsOf(parse(file)).filter((problem) => problem.includes('missing-entry'));
            expect(missing(text)).toEqual(missing(start));
            const original = (file: string) => body(applyChanges(file, rejectAll(file)));
            const sound = (
              before: string,
              after: string,
              how: 'accept' | 'reject',
              what: string,
            ) => {
              expect(parse(after).warnings, what).toEqual([]);
              expect(missing(after), what).toEqual(missing(start));
              if (how === 'accept')
                expect(newestView(after).text, what).toBe(newestView(before).text);
              else expect(original(after), what).toBe(original(before));
            };
            // Either id, accepted or rejected, decides both, as the card's Accept and Reject do.
            for (const how of ['accept', 'reject'] as const) {
              const decided = applyChanges(
                text,
                (how === 'accept' ? accept : reject)(text, 'thgm'),
              );
              expect(applyChanges(text, (how === 'accept' ? accept : reject)(text, 'd4nj'))).toBe(
                decided,
              );
              sound(text, decided, how, `${how} thgm`);
              expect(
                parse(decided)
                  .marks.map((mark) => mark.id)
                  .sort(),
              ).toEqual([...BO].sort());
              for (const id of BO)
                expect(body(decided)).toContain(FAR.concat(BDF).find((m) => m.includes(id))!);
              // Then each of Bo's, and in the other order.
              for (const id of BO)
                for (const bo of ['accept', 'reject'] as const) {
                  const then = applyChanges(
                    decided,
                    (bo === 'accept' ? accept : reject)(decided, id),
                  );
                  sound(decided, then, bo, `${how} thgm, ${bo} ${id}`);
                  const first = applyChanges(text, (bo === 'accept' ? accept : reject)(text, id));
                  sound(text, first, bo, `${bo} ${id}`);
                  expect(body(first)).toContain('<!--ins d4nj--><!--split thgm-->');
                  const both = applyChanges(
                    first,
                    (how === 'accept' ? accept : reject)(first, 'thgm'),
                  );
                  expect(both, `${bo} ${id}, ${how} thgm`).toBe(then);
                }
            }
            // The card: the editor's decision of the suggestion's ids, as Accept and Reject make it.
            for (const how of ['accept', 'reject'] as const) {
              const card = load(text, true);
              card[how](['d4nj', 'thgm']);
              expect(card.getDoc()).toBe(
                applyChanges(text, (how === 'accept' ? accept : reject)(text, 'thgm')),
              );
            }
          });
});
