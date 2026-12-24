// A letter typed right after a hard break's backslash in a file with CRLF line breaks, where another
// person's insertion stands in the next line (#2456): a backslash before the carriage return is a
// hard break, as before a line feed, so the change takes the backslash in and leaves the line break
// whole, as with LF. Accepted it reads as the letter typed; rejected, the file as it was.
import { describe, expect, it } from 'vitest';
import {
  acceptAll,
  applyChanges,
  newestView,
  originalView,
  parse,
  rejectAll,
  trackedEdit,
} from './index.ts';

const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-12-23T10:00Z' };
const ledger = (eol: string) =>
  [
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  bo: {name: Bo}',
    'marks:',
    '  zbb9: {by: bo, at: 2026-12-22T09:30Z}',
    '-->',
    '',
  ].join(eol);

describe('a letter after a hard break’s backslash, another person’s insertion below (#2456)', () => {
  const bodies = [
    'Prev.⏎⏎One\\‸⏎t<!--ins zbb9-->w<!--/zbb9-->o.⏎',
    'One\\‸⏎<!--ins zbb9-->two<!--/zbb9-->⏎',
    '- One\\‸⏎  t<!--ins zbb9-->w<!--/zbb9-->o.⏎',
    '> One\\‸⏎> t<!--ins zbb9-->w<!--/zbb9-->o.⏎',
  ];
  for (const body of bodies) {
    for (const eol of ['\n', '\r\n']) {
      it(`${body} (${eol === '\n' ? 'LF' : 'CRLF'})`, () => {
        const marked = body.replaceAll('⏎', eol) + ledger(eol);
        const at = marked.indexOf('‸');
        const doc = marked.replace('‸', '');
        const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert: 'x' }, ctx));
        const off = applyChanges(doc, [{ from: at, to: at, insert: 'x' }]);
        // No carriage return torn from its line feed, and every line break as the file has it.
        expect(file.split('<!-- redlines')[0]).not.toMatch(
          eol === '\n' ? /\r/ : /\r(?!\n)|(?<!\r)\n/,
        );
        expect(parse(file).marks.find((mark) => mark.id === 'zbb9')?.kind).toBe('ins');
        expect(originalView(file).text).toBe(originalView(doc).text);
        expect(newestView(file).text).toBe(newestView(off).text);
        const ada = (id: string) => id !== 'zbb9';
        expect(
          newestView(
            applyChanges(
              file,
              acceptAll(file, (m) => ada(m.id)),
            ),
          ).text,
        ).toBe(newestView(off).text);
        expect(
          newestView(
            applyChanges(
              file,
              rejectAll(file, (m) => ada(m.id)),
            ),
          ).text,
        ).toBe(newestView(doc).text);
      });
    }
  }
});
