// The first word typed into an empty Quarto callout with Track Changes on (#2268): a plain insertion,
// its opener alone on the line under the opening fence (format §9.4), judged in pandoc's reading of
// the fences (§12). Before #2268 it was refused ("Changes on a ::: line can't be tracked") and the
// editor asked to make it without tracking. In a `.md` file the `:::` lines are text.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { withDialect } from './dialect.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

/** A callout whose body is one empty line, `blank`, its fences behind `prefix`. */
const inside = (prefix: string, blank: string) => [
  `${prefix}::: {.callout-note}`,
  blank,
  `${prefix}:::`,
];

/** Each place, with its callout's prefix and its empty line's own text, where the caret stands at
 * its end. */
const SHAPES: [string, string[], string, string][] = [
  ['the top level', ['Intro.', '', ...inside('', ''), '', 'After.'], '', ''],
  ['a quote', ['> Intro.', '>', ...inside('> ', '>'), '', 'After.'], '> ', '>'],
  [
    'a quote, its empty line with a space',
    ['> Intro.', '>', ...inside('> ', '> '), '', 'After.'],
    '> ',
    '> ',
  ],
  ['a list item', ['- Intro.', '', ...inside('  ', '  '), '', 'After.'], '  ', '  '],
  [
    'a titled callout',
    ['Intro.', '', '::: {.callout-note title="Tip"}', '', ':::', '', 'After.'],
    '',
    '',
  ],
];

/** Bo's marks beside the callout: none, an insertion above and below, a comment above. */
const BESIDE: [string, (body: string) => string, Record<string, string>, string[]][] = [
  ['alone', (body) => body, {}, []],
  [
    'under Bo’s insertion',
    (b) => b.replace('Intro.', 'Intro <!--ins b2cd-->new<!--/b2cd-->.'),
    { b2cd: 'bo' },
    [],
  ],
  [
    'above Bo’s insertion',
    (b) => b.replace('After.', 'After <!--ins b2cd-->new<!--/b2cd-->.'),
    { b2cd: 'bo' },
    [],
  ],
  [
    'under Bo’s comment',
    (b) => b.replace('Intro.', '<!--cmt c3de-->Intro<!--/c3de-->.'),
    {},
    thread('c3de', 'bo'),
  ],
];

describe('the first word typed into an empty callout (#2268)', () => {
  for (const [shape, lines, prefix, blank] of SHAPES) {
    for (const [beside, mark, marks, threads] of BESIDE) {
      for (const eol of ['\n', '\r\n']) {
        it(`${shape}, ${beside}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
          const before = file(mark(lines.join('\n')), marks, threads).replaceAll('\n', eol);
          const fence = before.indexOf(':::');
          const at = before.indexOf(eol, fence) + eol.length + blank.length;
          console.log(
            'W',
            shape,
            JSON.stringify(
              bodyOf(
                applyChanges(
                  before,
                  trackedEdits(
                    before,
                    [{ from: at, to: at, insert: 'Hi' }],
                    context(ada, ['k3x9', 'w8nn'], { dialect: 'pandoc' }),
                  ).changes,
                ),
              ),
            ),
          );
          const { changes } = trackedEdits(
            before,
            [{ from: at, to: at, insert: 'Hi' }],
            context(ada, ['k3x9', 'w8nn'], { dialect: 'pandoc' }),
          );
          const after = applyChanges(before, changes);
          const label = JSON.stringify(bodyOf(after));
          expect(
            parse(after)
              .marks.filter((m) => m.id === 'k3x9')
              .map((m) => m.kind),
            label,
          ).toEqual(['ins']);
          expect(after, label).toMatch(
            new RegExp(`:::[^\\r\\n]*${eol}${blank.replace('>', '\\>')}<!--ins k3x9-->${eol}`),
          );
          for (const line of bodyOf(after).split(/\r?\n/)) {
            if (/^[ \t>]*:{3,}/.test(line)) expect(line, label).not.toMatch(/<!--/);
          }
          const view = newestView(after).text;
          expect(view.replace(/\r\n/g, '\n'), label).toContain(`${blank}Hi\n${prefix}:::`);
          expect(originalView(after).text, label).toBe(originalView(before).text);
          withDialect('pandoc', () => expectSound(label, after));
          // Rejecting it gives the file back.
          const back = applyChanges(after, rejectAll(after, undefined, 'pandoc'));
          expect(bodyOf(back).trimEnd(), label).toBe(
            bodyOf(applyChanges(before, rejectAll(before, undefined, 'pandoc'))).trimEnd(),
          );
        });
      }
    }
  }
});
