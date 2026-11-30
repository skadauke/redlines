// A line break typed in front of indented text, after its line's container syntax (#1765): in a
// quote in a list item (`- a⏎⏎  > q⏎  >     ‸r`), the line it leaves holds only the quote's `>` and
// white space, a blank line that ends the paragraph. The fine write put the markers of the break on
// that line, after the white space of code, where some order of decisions reads them as text of the
// paragraph above, or as code. The edit is now written as a replacement of its unit, which reads
// alike in every order, or, where no unit holds it (another person's change in the item), refused
// with the words that ask "Make edit?", never written unsoundly. LF and CRLF.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { indentAfterQuote } from './widen.ts';

const IN_ITEM = '- a\n\n  > q\n  >     r';
const shapes: [label: string, body: string, at: string, insert: string, marks?: true][] = [
  ['a line break, in a quote in an item', IN_ITEM, '    r', '\n'],
  ['a blank line, in a quote in an item', IN_ITEM, '    r', '\n\n'],
  ['a line break and a quote mark, in a quote in an item', IN_ITEM, '    r', '\n> '],
  ['a line break, in a quote in a numbered item', '1. a\n\n   > q\n   >     r', '    r', '\n'],
  ['a blank line, in a quote', '> q\n>     r', '    r', '\n\n'],
  ['a blank line, in a quote in a quote', '> > q\n> >     r', '    r', '\n\n'],
  ['a line break, in a quote around an item', '> - one\n>     two', '    tw', '\n'],
  [
    'a line break, in a quote in an item with another person’s insertion',
    '- a<!--ins bcd2-->z<!--/bcd2-->\n\n  > q\n  >     r',
    '    r',
    '\n',
    true,
  ],
  [
    'a blank line, in a quote in an item with another person’s insertion',
    '- a<!--ins bcd2-->z<!--/bcd2-->\n\n  > q\n  >     r',
    '    r',
    '\n\n',
    true,
  ],
  // Tabs, counted to their stops: two after the `>` reach the white space of code.
  ['a blank line, tabs, in a quote', '> q\n>\t\tr', '\tr', '\n\n'],
  ['a line break, tabs, in a quote in an item', '- a\n\n  > q\n  >\t\tr', '\tr', '\n'],
];

/** Whether a line of the file is a quote's line with markers and nothing else after the white
 * space of code. */
const markersAfterIndent = (out: string) =>
  out.split(/\r?\n/).some((line) => {
    const found = /^([ \t>]*>[ \t]*)(?:<!--[^]*?-->)+[ \t]*$/.exec(line);
    return !!found && indentAfterQuote(found[1]!) >= 4;
  });

describe('a line break typed in front of indented text after a container’s syntax (#1765)', () => {
  for (const crlf of [false, true]) {
    for (const [label, body, at, insert, marks] of shapes) {
      it(`${label}${crlf ? ', CRLF' : ''}`, () => {
        let text = marks ? file(body, { bcd2: 'bo' }) : file(body);
        let from = text.indexOf(at) + at.length - 1;
        let typed = insert;
        if (crlf) {
          from += (text.slice(0, from).match(/\n/g) ?? []).length;
          text = text.replaceAll('\n', '\r\n');
          typed = insert.replaceAll('\n', '\r\n');
        }
        let out: string;
        try {
          const ids = ['k3x9', 'q2hw', 'g4hz', 'm7np'];
          out = applyChanges(
            text,
            trackedEdits(text, [{ from, to: from, insert: typed }], context(ada, ids)).changes,
          );
        } catch (error) {
          // Where no unit holds it: refused in words that ask whether to make it untracked, and
          // only beside another person's change.
          expect(error).toBeInstanceOf(EditError);
          expect((error as EditError).code).toBe('no-legal-placement');
          expect(marks).toBe(true);
          return;
        }
        expect(markersAfterIndent(out)).toBe(false);
        expectSound(label, out);
      }, 60_000);
    }
  }
});

// A tab right after the `>` is no code's white space: its stop is four columns from the line's
// start, one column is the quote's, and two are left (the review of #1776). The fine write the base
// made there reads alike, and stays: a line break before `r1` is no question.
describe('a line break after a quote’s > and a tab (#1765)', () => {
  for (const [label, body] of [
    ['a tab', '>\n>\tr1\n>\tr2\n>\tr3'],
    ['a space and a tab', '>\n> \tr1\n> \tr2'],
  ] as const) {
    for (const crlf of [false, true]) {
      it(`${label}${crlf ? ', CRLF' : ''}`, () => {
        const eol = crlf ? '\r\n' : '\n';
        const text = file(body.replaceAll('\n', eol));
        const from = text.indexOf('r1');
        const out = applyChanges(
          text,
          trackedEdits(text, [{ from, to: from, insert: eol }], context(ada, ['k3x9'])).changes,
        );
        expect(out).toContain('<!--split k3x9-->');
        expect(out).not.toContain('<!--sub ');
        expectSound(label, out);
      });
    }
  }

  it('counts columns as CommonMark does', () => {
    expect(indentAfterQuote('>\t')).toBe(2);
    expect(indentAfterQuote('> \t')).toBe(2);
    expect(indentAfterQuote('>\t\t')).toBe(6);
    expect(indentAfterQuote('>     ')).toBe(4);
    expect(indentAfterQuote('  >     ')).toBe(4);
    expect(indentAfterQuote('  >\t')).toBe(0);
    expect(indentAfterQuote('    ')).toBe(-1);
  });
});
