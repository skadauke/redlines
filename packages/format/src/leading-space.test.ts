// A space typed at the start of a paragraph's, a quote's or a task's text, with Track Changes on,
// where the write as typed would take another person's pending mark, of any kind, into the
// author's replacement of the paragraph (#2302): written as nothing, as at the start of an item's
// or a heading's text. Markdown reads no space there. A block with no such mark keeps the write as
// typed, so spaces typed one at a time still reach indented code; a tab, four spaces at once,
// spaces in front of another block's marker and a paragraph under a list, where Markdown reads
// them, are written as before. LF and CRLF files are written alike.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file, thread } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView } from './views.ts';

const BLOCKS: [string, string][] = [
  ['paragraph', ''],
  ['quote', '> '],
  ['done task', '- [x] '],
  ['task', '- [ ] '],
];
const MARKS: [string, string][] = [
  ['insertion', 'alpha<!--ins b7c8-->Z<!--/b7c8--> more'],
  ['deletion', 'alpha<!--del b7c8 Q--> more'],
  ['comment', 'alpha <!--cmt b7c8-->more<!--/b7c8-->'],
  ['highlight', 'alpha <!--hl b7c8-->more<!--/b7c8-->'],
  ['substitution', 'alpha <!--sub b7c8 old-->new<!--/b7c8--> more'],
  ['line break', 'alpha more<!--split b7c8-->\nnext'],
];

const typed = (doc: string, at: number, insert: string) =>
  applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, context(ada, ['k3x9', 'm7w2'])));

describe('a space at the start of a block’s text beside another person’s mark (#2302)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [block, prefix] of BLOCKS)
      for (const [mark, line] of MARKS) {
        const label = `${block}, Bo’s ${mark}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
        const body = `Intro.${eol}${eol}${prefix}${line}${eol}${eol}After.`;
        const doc =
          mark === 'comment' ? file(body, {}, thread('b7c8', 'bo')) : file(body, { b7c8: 'bo' });
        const at = doc.indexOf('alpha');
        it(`writes nothing for a space: ${label}`, () => {
          expect(typed(doc, at, ' '), label).toBe(doc);
          expect(typed(doc, at, '  '), label).toBe(doc);
        });
        // The block's replacement is never written here: the edit's fine form holds the word, and
        // Bo's mark stays live.
        it(`writes a word typed after a space as before, keeping Bo’s mark: ${label}`, () => {
          const after = typed(doc, at, ' x');
          expect(parse(after).marks.some((m) => m.id === 'b7c8')).toBe(true);
          expect(
            parse(after).marks.filter((m) => m.kind === 'sub' && m.entry.by === 'ada'),
          ).toEqual([]);
          expect(newestView(after).text.replaceAll('\r\n', '\n')).toContain('xalpha');
          // A letter typed at a task's text start is written as before (its own form, outside
          // #2302); in a paragraph and a quote it reads as Markdown in every order.
          if (!block.includes('task')) {
            expectSound(label, after);
            expectEveryOrderRead(label, after);
          }
        });
      }

  it('keeps the write as typed in a block with no other person’s mark', () => {
    for (const [, prefix] of BLOCKS) {
      const doc = file(`Intro.\n\n${prefix}alpha more\n\nAfter.`, {});
      const at = doc.indexOf('alpha');
      const after = typed(doc, at, ' ');
      expect(after).not.toBe(doc);
      expect(newestView(after).text).toContain(`${prefix} alpha more`);
    }
  });

  it('keeps the way to indented code, one space at a time, in a clean paragraph', () => {
    let doc = file('Intro.\n\nalpha more\n\nAfter.', {});
    const ids = ['k3x9', 'm7w2', 'h3k9', 'z5x8', 'q6r4', 't8v3', 'w2n6', 'g9s4'];
    for (let n = 0; n < 4; n++) {
      const at = newestView(doc).map.toSource(newestView(doc).text.indexOf('alpha') - n, 1);
      doc = applyChanges(
        doc,
        trackedEdit(doc, { from: at, to: at, insert: ' ' }, context(ada, ids.slice(2 * n))),
      );
    }
    expect(newestView(doc).text).toContain('\n\n    alpha more');
  });

  it('writes a tab and four spaces at once as before, beside Bo’s mark', () => {
    // Today's write takes Bo's insertion into the replacement that makes the code block: listed
    // on #2252 with the other changes of kind that keep another person's change live.
    const doc = file('Intro.\n\nalpha<!--ins b7c8-->Z<!--/b7c8--> more\n\nAfter.', { b7c8: 'bo' });
    const at = doc.indexOf('alpha');
    for (const insert of ['\t', '    ']) {
      expect(newestView(typed(doc, at, insert)).text).toContain(`\n\n${insert}alphaZ more`);
    }
  });

  it('takes spaces as typed past the text’s start and on a later line', () => {
    const doc = file('Intro.\n\nalpha<!--ins b7c8-->Z<!--/b7c8--> more\nnext line\n\nAfter.', {
      b7c8: 'bo',
    });
    expect(typed(doc, doc.indexOf('alpha') + 1, ' ')).not.toBe(doc);
    expect(typed(doc, doc.indexOf('next'), ' ')).not.toBe(doc);
  });

  // Where Markdown reads the spaces (the review of #2314): with Track Changes off they make a
  // paragraph an item's, nest an item, or indent a list's or a quote's marker.
  const READ: [string, string, string][] = [
    ['a paragraph under an item', '- a\n\n', ''],
    ['a paragraph under a nested item', '- a\n  - b\n\n', ''],
    ['a paragraph under a numbered item', '10. a\n\n', ''],
    ['a paragraph under an item in a quote', '> - a\n>\n', '> '],
    ['in front of an item', '- a\n\n', '- '],
    ['in front of a numbered item', '1. a\n\n', '2. '],
    ['in front of a quote', 'Intro.\n\n', '> '],
    ['in front of a heading', 'Intro.\n\n', '# '],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [where, above, start] of READ) {
      const label = `${where}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
      it(`writes the spaces as before where Markdown reads them: ${label}`, () => {
        const lf = file(`${above}${start}alpha<!--ins b7c8-->Z<!--/b7c8--> more\n\nAfter.`, {
          b7c8: 'bo',
        });
        const doc = eol === '\n' ? lf : lf.replaceAll('\n', '\r\n');
        // At the line's start, and (after a quote's marker) at the text's start under the item.
        const at =
          start === '> ' && above.startsWith('>')
            ? doc.indexOf('alpha')
            : doc.indexOf(start + 'alpha');
        let after: string;
        try {
          after = typed(doc, at, '  ');
        } catch {
          return; // Refused as before, in its own words: not written as nothing.
        }
        expect(after, label).not.toBe(doc);
      });
    }

  // CRLF reads its line breaks as one: a line under another line is no block's first line.
  for (const [where, above, start] of [
    ['a quote’s second line', 'Intro.\n\n> first\n', '> '],
    ['a paragraph’s second line', 'Intro.\n\nfirst\n', ''],
    ['a paragraph under a heading', 'Intro.\n\n# H\n', ''],
    ['a paragraph under a break', 'Intro.\n\n***\n', ''],
  ] as const) {
    it(`writes a space on ${where} alike in LF and CRLF`, () => {
      const lf = file(`${above}${start}alpha<!--ins b7c8-->Z<!--/b7c8--> more\n\nAfter.`, {
        b7c8: 'bo',
      });
      const crlf = lf.replaceAll('\n', '\r\n');
      const write = (doc: string) => {
        try {
          return typed(doc, doc.indexOf('alpha'), ' ');
        } catch (error) {
          return String(error);
        }
      };
      expect(write(crlf).replaceAll('\r\n', '\n'), where).toBe(write(lf));
      expect(write(lf), where).not.toBe(lf);
    });
  }
});
