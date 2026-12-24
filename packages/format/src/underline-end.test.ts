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
        expect(out.startsWith(`${head}<!--sub `), out).toBe(true);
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
