// A tracked edit that ends a quote around a list item, so that the item's last line is indented
// code in a new quote (#1518): a line break before a quote line's `>`, one right after it, and a
// deleted `>`. The unit's replacement wrote its closer at the end of that line, where micromark
// reads it as code (`two&lt;!--/zbb9--&gt;`), and the file read otherwise than its newest view.
// `riskyEnd` reads the new text's last line as the text itself reads it, so that no rung writes a
// closer after code (#1692, which refused these), and the quote that holds the item is a rung of
// its own, tried after the list it spans the same lines as: each edit is written as a replacement of
// the quote, whose closer stands alone on the line after the code, in LF and in CRLF files.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const shapes: [label: string, body: string, edit: { from: number; to: number; insert: string }][] =
  [
    [
      'a line break before a quote line’s >',
      '> - one\n>     two',
      { from: 8, to: 8, insert: '\n' },
    ],
    [
      'a line break right after a quote line’s >, under a numbered item',
      '> 1. one\n> two\n>     three',
      { from: 10, to: 10, insert: '\n' },
    ],
    [
      'a line break right after a quote line’s >, under a bullet',
      '> - one\n> two\n>     three',
      { from: 9, to: 9, insert: '\n' },
    ],
    [
      'a quote line’s > deleted',
      '> - one\n>\n>   two\n>     three',
      { from: 10, to: 11, insert: '' },
    ],
    [
      'a quote line’s > deleted, a numbered item under it',
      '> - one\n>\n>   1. two\n>     three',
      { from: 10, to: 11, insert: '' },
    ],
  ];

describe('an edit that ends a quote around an item, with code after it (#1518)', () => {
  for (const crlf of [false, true]) {
    for (const [label, body, edit] of shapes) {
      it(`${label}${crlf ? ', CRLF' : ''}`, () => {
        let text = file(body);
        let change = edit;
        if (crlf) {
          const lines = (text.slice(0, edit.from).match(/\n/g) ?? []).length;
          text = text.replaceAll('\n', '\r\n');
          change = {
            from: edit.from + lines,
            to: edit.to + lines,
            insert: edit.insert.replaceAll('\n', '\r\n'),
          };
        }
        const ids = ['k3x9', 'q2hw', 'g4hz', 'b5cd', 'm7np', 'r8st'];
        const out = applyChanges(text, trackedEdits(text, [change], context(ada, ids)).changes);
        // Written (refused before, #1692): no closer after code, and every order of decisions reads
        // alike.
        expect(out).not.toMatch(/\n> {5}\S[^\n]*<!--\/\w+-->/);
        expectSound(label, out);
      }, 60_000);
    }
  }
});

// The same three shapes with a block right after the quote, past a blank line: a paragraph, another
// quote, or a paragraph with another person's mark (the review of #1759). The quote's replacement
// wrote its closer in that blank line, and the paragraph went on from the closer's line, which the
// gate refused: no rung held the edit. The closer stands before the blank line now, which stays.
describe('the same, with a block after the quote (#1518)', () => {
  const tails: [label: string, tail: string, marks?: Record<string, string>][] = [
    ['a paragraph', '\n\nafter'],
    ['another quote', '\n\n> other'],
    [
      'a paragraph with another person’s insertion',
      '\n\nafter<!--ins bcd2-->z<!--/bcd2-->',
      { bcd2: 'bo' },
    ],
  ];
  for (const crlf of [false, true]) {
    for (const [label, body, edit] of shapes) {
      for (const [after, tail, marks] of tails) {
        it(`${label}, ${after}${crlf ? ', CRLF' : ''}`, () => {
          let text = file(body + tail, marks);
          let change = edit;
          if (crlf) {
            const lines = (text.slice(0, edit.from).match(/\n/g) ?? []).length;
            text = text.replaceAll('\n', '\r\n');
            change = {
              from: edit.from + lines,
              to: edit.to + lines,
              insert: edit.insert.replaceAll('\n', '\r\n'),
            };
          }
          const ids = ['k3x9', 'q2hw', 'g4hz', 'b5cd', 'm7np', 'r8st'];
          const out = applyChanges(text, trackedEdits(text, [change], context(ada, ids)).changes);
          // Written as the quote's replacement (refused before), and every order reads alike.
          expect(out).toContain('<!--sub ');
          expect(out).not.toMatch(/\n> {5}\S[^\n]*<!--\/\w+-->/);
          expectSound(`${label}, ${after}`, out);
        }, 60_000);
      }
    }
  }
});
