// Text typed at the start of a callout's body, at the top level, in a list item or in a quote, with
// Track Changes on (#1994, #2268): a plain insertion. The opener can't stand on the `:::` line above
// (format §3.1, rule 9), so it stands alone on the line under the fence, behind the fence's own
// prefix, as at a block's start (§3.3, §9.4). Pandoc reads the fence as a line of its own, and so
// does the judge of a pandoc file (§12): every check here is made in that reading. (Before #2268
// the edit was a replacement of the unit that holds it.)

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { withDialect } from './dialect.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedEdits, widenedFirstEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

const DIV = ['::: {.callout-note}', 'Its body here.', ':::'];
const inside = (prefix: string) => DIV.map((line) => (prefix + line).replace(/[ \t]+$/, ''));
const doc = (...lines: string[]) => [...lines, '', 'After.'].join('\n');

/** The issue's places, each with the prefix of the callout's lines. */
const SHAPES: [string, string, string][] = [
  ['an item', doc('- An item', '', ...inside('  ')), '  '],
  ['a nested item', doc('- An item', '', '  - Inner', '', ...inside('    ')), '    '],
  ['an item three deep', doc('- A', '', '  - B', '', '    - C', '', ...inside('      ')), '      '],
  ['a numbered item', doc('1. An item', '', ...inside('   ')), '   '],
  ['a task', doc('- [ ] An item', '', ...inside('  ')), '  '],
  ['a quote in an item', doc('- An item', '', ...inside('  > ')), '  > '],
  ['an item in a quote', doc('> - An item', '>', ...inside('>   ')), '>   '],
  ['an item with an item after it', doc('- An item', '', ...inside('  '), '', '- Next'), '  '],
  ['the last item of the file', ['- An item', '', ...inside('  ')].join('\n'), '  '],
  ['a tight item', doc('- An item', ...inside('  ')), '  '],
  ['a quote', doc('> A quote', '>', ...inside('> ')), '> '],
  ['the top level', doc('Para', '', ...inside('')), ''],
];

/** Another person's change beside the edit: none, their insertion and their comment in the body. */
const BESIDE: [string, (body: string) => string, Record<string, string>, string[]][] = [
  ['alone', (body) => body, {}, []],
  [
    "beside Bo's insertion",
    (body) => body.replace('body here', 'body <!--ins b2cd-->new <!--/b2cd-->here'),
    { b2cd: 'bo' },
    [],
  ],
  [
    "beside Bo's comment",
    (body) => body.replace('body here', '<!--cmt b2cd-->body<!--/b2cd--> here'),
    {},
    thread('b2cd', 'bo'),
  ],
];

/** The text without the white space of lines that hold nothing else. */
const spaces = (text: string) =>
  text.replace(/(\r?\n)[ \t]+(?=\r?\n)/g, '$1').replace(/(\r?\n)\1+/g, '$1$1');

const IDS = ['k3x9', 'w8nn', 'p5qm'];
const QMD = { dialect: 'pandoc' } as const;

describe('text typed at the start of a callout body in a container (#1994, #2268)', () => {
  for (const [shape, body, prefix] of SHAPES) {
    for (const [beside, mark, marks, threads] of BESIDE) {
      for (const eol of ['\n', '\r\n']) {
        for (const write of [trackedEdits, widenedFirstEdits]) {
          it(`${shape}, ${beside}, ${eol === '\n' ? 'LF' : 'CRLF'}, ${write.name}`, () => {
            const before = file(mark(body), marks, threads).replaceAll('\n', eol);
            const at = before.indexOf('Its ');
            const { changes } = write(
              before,
              [{ from: at, to: at, insert: 'X' }],
              context(ada, IDS, QMD),
            );
            const after = applyChanges(before, changes);
            const label = JSON.stringify(bodyOf(after));
            // No marker on a fence line.
            for (const line of bodyOf(after).split(/\r?\n/)) {
              if (/^[ \t>]*:{3,}/.test(line)) expect(line, label).not.toMatch(/<!--/);
            }
            // (The closer's line leaves its prefix in the newest view, a line of spaces, as under a
            // code fence in an item: it reads as the blank line after it.)
            expect(spaces(newestView(after).text).trimEnd(), label).toBe(
              newestView(before).text.replace('Its ', 'XIts ').trimEnd(),
            );
            expect(originalView(after).text, label).toBe(originalView(before).text);
            withDialect('pandoc', () => expectSound(label, after));
            // Rejecting the edit gives the file back.
            let back = after;
            for (const { id } of parse(after).marks.filter((m) => IDS.includes(m.id))) {
              if (parse(back).marks.some((m) => m.id === id)) {
                back = applyChanges(back, reject(back, id));
              }
            }
            expect(bodyOf(back).trimEnd(), label).toBe(bodyOf(before).trimEnd());
            // A plain insertion of the letter, its opener alone under the opening fence, but in a
            // tight item, where its blank line would loosen the list, and for the writer that
            // replaces the unit at once: a replacement there.
            if (write === widenedFirstEdits || shape === 'a tight item') return;
            const ours = parse(after).marks.filter((m) => IDS.includes(m.id));
            expect(
              ours.map((m) => m.kind),
              label,
            ).toEqual(['ins']);
            expect(bodyOf(after), label).toContain(
              `::: {.callout-note}${eol}${prefix}<!--ins k3x9-->`,
            );
          }, 60_000);
        }
      }
    }
  }
});
