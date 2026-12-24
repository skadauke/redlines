// A `- ` line right under a paragraph is the underline of a setext heading; typing after it makes it
// a list item. At the end of the body, the underline's trailing space is the text's end, and the
// edit, clamped in front of it, took the whole break after the line, out to the ledger: the write
// that holds only the underline's line was refused, and the paragraph with another person's pending
// insertion was replaced instead (#2427). The edit is the editor's (`underlineItemEdit`): from the
// end of the line above to the end of the underline's line.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

/** The body, without the blank line and the ledger after it. */
const bodyOf = (text: string) => text.slice(0, text.indexOf('\n\n<!-- redlines'));

/** The body, and the underline's line. */
const SHAPES: [string, string, string][] = [
  ['at the end of the text', 'two <!--ins wq3m-->new<!--/wq3m-->\n- ', '- '],
  ['in a quote, at the end', '> two <!--ins wq3m-->new<!--/wq3m-->\n> - ', '> - '],
  ['a block after it', 'two <!--ins wq3m-->new<!--/wq3m-->\n- \n\nend', '- '],
  ['in a quote, a block after it', '> two <!--ins wq3m-->new<!--/wq3m-->\n> - \n\nend', '> - '],
];

describe('a letter on a setext underline under another person’s insertion (#2427)', () => {
  for (const [name, lf, line] of SHAPES)
    for (const nl of ['\n', '\r\n'])
      it(`${name}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
        const text = file(lf.replaceAll('\n', nl), { wq3m: 'bo' });
        const from = text.indexOf(`${nl}${line}`);
        const rest = text.slice(from + nl.length).search(/[\r\n]/);
        const to = from + nl.length + rest;
        const typed = `${nl}${line}x`;
        const written = trackedEdits(
          text,
          [{ from, to, insert: typed }],
          context(ada, ['bbbb', 'cccc', 'dddd', 'ffff']),
        );
        const out = applyChanges(text, written.changes);
        // Only the underline's line is Ada's: Bo's insertion is as it was, outside her change.
        const head = lf.slice(0, lf.indexOf(`\n${line}`)).replaceAll('\n', nl);
        const after = lf.slice(lf.indexOf(`\n${line}`) + 1 + line.length).replaceAll('\n', nl);
        expect(bodyOf(out)).toBe(
          `${head}<!--sub bbbb \\n${line}--><!--split cccc-->${nl}${line}x<!--/bbbb-->${after}`,
        );
        const theirs = parse(out).marks.find((mark) => mark.id === 'wq3m');
        expect(theirs?.entry.by).toBe('bo');
        for (const mark of parse(out).marks.filter((m) => m.entry.by === 'ada'))
          expect(mark.payload ?? '', out).not.toContain('wq3m');
        // The views read as typed, and as before.
        const want = applyChanges(text, [{ from, to, insert: typed }]);
        expect(newestView(out).text).toBe(newestView(want).text);
        expect(originalView(out).text).toBe(originalView(text).text);
      });
});

// A replacement that retypes a `= ` underline and goes on to a line after it, at the end of the
// body: written wide, as before #2427, since splits inside it would leave the underline after a
// marker, where it is no underline (#2495's review).
describe('a replacement that retypes an underline and goes on past it', () => {
  const ROWS: [string, string, string][] = [
    ['two new\n= ', '', '<!--sub bbbb two new\\n= -->\n\ntwo new\n= \nx<!--/bbbb-->'],
    [
      '> two new\n> = ',
      '> ',
      '> <!--sub bbbb two new\\n> = -->\n>\n> two new\n> = \n> x<!--/bbbb-->',
    ],
  ];
  for (const [lf, prefix, want] of ROWS)
    for (const nl of ['\n', '\r\n'])
      it(`${JSON.stringify(lf)}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
        const text = file(lf.replaceAll('\n', nl));
        const from = text.indexOf('new');
        const to = bodyOf(text).length;
        const insert = `new${nl}${prefix}= ${nl}${prefix}x`;
        const written = trackedEdits(
          text,
          [{ from, to, insert }],
          context(ada, ['bbbb', 'cccc', 'dddd', 'ffff']),
        );
        const out = applyChanges(text, written.changes);
        expect(bodyOf(out)).toBe(want.replaceAll('\n', nl));
        const typed = applyChanges(text, [{ from, to, insert }]);
        expect(newestView(out).text).toBe(newestView(typed).text);
      });
});

// The same past a blank line, or with only blank lines after the retyped underline (#2495's
// review, round 2): written wide, as on the Epic, since the typed text doesn't end on the
// underline's line.
describe('a replacement that retypes an underline and goes on past a blank line', () => {
  const ROWS: [string, string, string, string][] = [
    [
      'in an item, `=` then a blank line and text',
      '- two new\n  = ',
      'new\n  = \n\n\n  x',
      '- <!--sub bbbb two new\\n  = -->\n  two new\n  = \n\n\n  x<!--/bbbb-->',
    ],
    [
      'in a quote in an item',
      '> - two new\n>   = ',
      'new\n>   = \n\n>\n>   x',
      '> - <!--sub bbbb two new\\n>   = -->\n>   two new\n>   = \n\n>\n>   x<!--/bbbb-->',
    ],
    [
      'blank lines only',
      'two new\n- ',
      'new\n- \n\n',
      '<!--sub bbbb two new\\n- -->\n\ntwo new\n- \n\n<!--/bbbb-->',
    ],
    [
      'in an item, `==  `',
      '- two new\n  ==  ',
      'new\n  ==  \n\n\n  x',
      '- <!--sub bbbb two new\\n  ==  -->\n  two new\n  ==  \n\n\n  x<!--/bbbb-->',
    ],
  ];
  for (const [name, lf, insert, want] of ROWS)
    for (const nl of ['\n', '\r\n'])
      it(`${name}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
        const text = file(lf.replaceAll('\n', nl));
        const from = text.indexOf('new');
        const to = bodyOf(text).length;
        const typed = insert.replaceAll('\n', nl);
        const written = trackedEdits(
          text,
          [{ from, to, insert: typed }],
          context(ada, ['bbbb', 'cccc', 'dddd', 'ffff']),
        );
        const out = applyChanges(text, written.changes);
        expect(bodyOf(out)).toBe(want.replaceAll('\n', nl));
        expect(newestView(out).text).toBe(
          newestView(applyChanges(text, [{ from, to, insert: typed }])).text,
        );
      });
});
