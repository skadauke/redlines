// A line after a blank line that the typed text starts with a tab, at the margin, under a quote (or
// an item in one): out of the quote it is indented code at the top level, and it is written whole,
// its closer on the line after it, as four spaces are (#2518). Before, the tab was left to the
// narrower write as a line of the container, whose closer would be code: the edit was refused, or
// widened to the quote with another person's marks in its old text.
import { describe, expect, it } from 'vitest';
import { applyChanges, newestView, parse, trackedEdit } from './index.ts';
import { expectSound } from './oracle.ts';
import { problemsOf } from './test-helpers.ts';

const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-12-24T10:00Z' };
const ledger =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  m2bd: {by: bo, at: 2026-11-01T10:00Z}\n  n8fx: {by: bo, at: 2026-11-01T10:00Z}\n  m3bd: {by: bo, at: 2026-11-01T10:00Z}\n  m4bd: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
const bodyOf = (text: string) => text.slice(0, text.indexOf('<!-- redlines')).trimEnd();

describe('a tab-indented line typed out of a quote (#2518)', () => {
  const rows: readonly (readonly [string, string, string])[] = [
    // [the file, ‸ the caret; what is typed; the body after, the new marks read as zbb9, zcb9]
    [
      '> text<!--ins m2bd--><!--split n8fx-->\n>\n> - ‸<!--/m2bd-->',
      'pqa\n\n\tpqb',
      '> text<!--ins m2bd--><!--split n8fx-->\n>\n> - <!--/m2bd--><!--ins zbb9-->\n>   pqa<!--split zcb9-->\n\n\tpqb\n<!--/zbb9-->',
    ],
    [
      '> text<!--ins m2bd--><!--split n8fx-->\n>\n> - a‸<!--/m2bd-->',
      'pqa\n\n\tpqb',
      '> text<!--ins m2bd--><!--split n8fx-->\n>\n> - a<!--/m2bd--><!--ins zbb9-->pqa<!--split zcb9-->\n\n\tpqb\n<!--/zbb9-->',
    ],
    [
      '> text<!--ins m2bd--><!--split n8fx-->\n>\n> ‸<!--/m2bd-->',
      'pqa\n\n\tpqb\n\n\tpqc',
      '> text<!--ins m2bd--><!--split n8fx-->\n>\n> <!--/m2bd--><!--ins zbb9-->\n>\n> pqa<!--split zcb9-->\n\n\tpqb\n\n\tpqc\n<!--/zbb9-->',
    ],
    ['> - a‸', 'pqa\n\n\tpqb', '> - a<!--ins zbb9-->pqa<!--split zcb9-->\n\n\tpqb\n<!--/zbb9-->'],
    // Bo's marks far from the edit, a block before and a block after (#2598).
    [
      'Far <!--ins m3bd-->up<!--/m3bd-->.\n\n> - a‸\n\nAfter <!--ins m4bd-->down<!--/m4bd-->.',
      'pqa\n\n\tpqb',
      'Far <!--ins m3bd-->up<!--/m3bd-->.\n\n> - a<!--ins zbb9-->pqa<!--split zcb9-->\n\n\tpqb\n<!--/zbb9-->\n\nAfter <!--ins m4bd-->down<!--/m4bd-->.',
    ],
  ];
  for (const [shape, typed, body] of rows) {
    for (const crlf of [false, true]) {
      it(`${JSON.stringify(shape)}, ${JSON.stringify(typed)}${crlf ? ', CRLF' : ''}`, () => {
        const nl = crlf ? '\r\n' : '\n';
        const start = (shape.replace('‸', '') + ledger).replaceAll('\n', nl);
        const at = shape.replaceAll('\n', nl).indexOf('‸');
        const insert = typed.replaceAll('\n', nl);
        const file = applyChanges(start, trackedEdit(start, { from: at, to: at, insert }, ctx));
        const ids = new Map<string, string>();
        const named = bodyOf(file).replace(
          /(?<=<!--(?:ins |split |\/))(?!m2bd|n8fx|m3bd|m4bd)[a-z\d]{4}/g,
          (id) => {
            if (!ids.has(id)) ids.set(id, ids.size === 0 ? 'zbb9' : 'zcb9');
            return ids.get(id)!;
          },
        );
        expect(named.includes('\r\n')).toBe(crlf);
        expect(named.replaceAll('\r\n', '\n')).toBe(body);
        for (const id of ['m2bd', 'n8fx', 'm3bd', 'm4bd'].filter((id) => shape.includes(id))) {
          expect(parse(file).marks.find((mark) => mark.id === id)?.entry.by).toBe('bo');
        }
        const view = newestView(start);
        const off = applyChanges(view.text, [
          { from: view.map.fromSource(at), to: view.map.fromSource(at), insert },
        ]);
        // (The closer's own line reads as one more blank line before a block after the code, as it
        // does for four spaces: #2189.)
        const runs = (text: string) => text.replace(/(\r?\n){3,}/g, nl + nl);
        expect(runs(bodyOf(newestView(file).text))).toBe(
          runs(bodyOf(off + '<!-- redlines').trimEnd()),
        );
        expectSound(shape, file);
        // No ledger entry of Bo's is dropped (#2598).
        const before = new Set(problemsOf(parse(start)));
        expect(problemsOf(parse(file)).filter((p) => !before.has(p))).toEqual([]);
      });
    }
  }
});
