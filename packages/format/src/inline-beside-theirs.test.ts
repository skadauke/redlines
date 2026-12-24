// An inline format on words beside another person's pending change in the same paragraph (#2488):
// the fine form writes the author's mark on their own words and leaves theirs outside, where it
// reads right in every order of deciding both. The Epic refused the fine form there, and the
// replacement it widened to took their change into its old text: accepting it accepted theirs.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import type { FormatOp } from './format-ops.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';

const OPS: [string, FormatOp][] = [
  ['Bold', { kind: 'inline', format: 'bold', on: true }],
  ['Italic', { kind: 'inline', format: 'italic', on: true }],
  ['Strikethrough', { kind: 'inline', format: 'strike', on: true }],
  ['Code', { kind: 'inline', format: 'code', on: true }],
  ['Subscript', { kind: 'inline', format: 'sub', on: true }],
  ['Link', { kind: 'link', url: 'https://example.org' }],
];

/** Bo's change, by kind, before or after the selected word. */
const THEIRS: [string, string][] = [
  ['insertion', '<!--ins b2b2-->his<!--/b2b2-->'],
  ['deletion', '<!--del b2b2 his-->'],
  ['substitution', '<!--sub b2b2 her-->his<!--/b2b2-->'],
  ['format', '<!--fmt b2b2 +italic-->*his*<!--/b2b2-->'],
];

const BLOCKS: [string, (line: string) => string][] = [
  ['paragraph', (line) => `${line}\n`],
  ['list item', (line) => `- ${line}\n- more\n`],
  ['quote', (line) => `> ${line}\n`],
  ['table cell', (line) => `| a | b |\n| - | - |\n| ${line} | c |\n`],
];

describe('an inline format beside their change (#2488)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [block, wrap] of BLOCKS)
      for (const [kind, mark] of THEIRS)
        for (const side of ['before', 'after'] as const) {
          const line = side === 'before' ? `Bo ${mark} and y` : `Bo and ${mark} y`;
          const text = file(wrap(line), { b2b2: 'bo' }).replaceAll('\n', eol);
          const from = text.indexOf('and');
          const range = { from, to: from + 3 };
          for (const [name, op] of OPS) {
            const label = `${name} ${side} Bo's ${kind}, ${block}, ${eol === '\n' ? 'LF' : 'CRLF'}`;
            it(label, () => {
              const done = trackedFormat(text, range, op, context(ada, ['k3x9']));
              const after = applyChanges(text, done.changes);
              // Bo's mark stands outside the author's, whole, and the author's mark is on `and`.
              const read = parse(after);
              const theirs = read.marks.find((m) => m.id === 'b2b2');
              const mine = read.marks.find((m) => m.id === 'k3x9');
              expect(theirs, after).toBeDefined();
              expect(mine?.kind, after).toBe('fmt');
              const body = after.slice(0, read.ledgerRange?.from ?? after.length);
              expect(body).toContain(mark);
              expectSound(label, after);
            });
          }
        }
});

describe('an inline format that reaches into their change (#2488)', () => {
  for (const [name, op] of OPS) {
    it(`${name} over Bo's insertion and the words beside it keeps his insertion outside`, () => {
      const text = file('Bo <!--ins b2b2-->his<!--/b2b2--> and y.\n', { b2b2: 'bo' });
      const from = text.indexOf('his');
      const range = { from, to: text.indexOf(' y.') };
      const done = trackedFormat(text, range, op, context(ada, ['k3x9', 'm4n5', 'p6q7']));
      const after = applyChanges(text, done.changes);
      // Accepting the author's change never accepts Bo's: his mark stands, outside any old text.
      const read = parse(after);
      expect(
        read.marks.find((m) => m.id === 'b2b2'),
        after,
      ).toBeDefined();
      expectSound(name, after);
    });
  }
});
