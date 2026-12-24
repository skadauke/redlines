// A letter typed right after a hard break's backslash in a file with CRLF line breaks, where another
// person's insertion stands in the next line (#2456): a backslash before the carriage return is a
// hard break, as before a line feed, so the change takes the backslash in and leaves the line break
// whole, as with LF. Accepted it reads as the letter typed; rejected, the file as it was.
import { micromark } from 'micromark';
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

/** A file's body: its text before the ledger. */
const bodyOf = (text: string) => text.slice(0, text.indexOf('<!-- redlines')).trimEnd() + '\n';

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
        // Rejected, the body as it was, byte for byte.
        expect(
          bodyOf(
            applyChanges(
              file,
              rejectAll(file, (m) => ada(m.id)),
            ),
          ),
        ).toBe(bodyOf(doc));
        // The issue's own input: the backslash and the letter replace the backslash, and the line
        // break stays outside, with Bo's insertion as it was.
        if (body.startsWith('Prev.')) {
          expect(bodyOf(file)).toMatch(
            new RegExp(
              `^Prev\\.${eol}${eol}One<!--sub [a-z0-9]{4} \\\\-->\\\\x<!--/[a-z0-9]{4}-->${eol}t<!--ins zbb9-->w<!--/zbb9-->o\\.\\n$`,
            ),
          );
        }
      });
    }
  }
});

// The review of #2463: a letter, or a line break, typed right after a hard break's backslash (one
// backslash, or three), in each container, with Bo's insertion, deletion or comment in the next
// line or no mark of his, in CRLF and in a file whose first break is CRLF and the rest LF.
describe('a letter or a line break after a hard break’s backslash, in CRLF (#2463)', () => {
  const contexts: Record<string, string> = {
    para: 'Prev.⏎⏎One‸⏎W',
    item: '- One‸⏎  W',
    nested: '- a⏎  - One‸⏎    W',
    quote: '> One‸⏎> W',
    'quote-item': '> - One‸⏎>   W',
  };
  const marks: Record<string, { line: string; id?: string }> = {
    none: { line: 'two.' },
    ins: { line: 't<!--ins m2b4-->w<!--/m2b4-->o.', id: 'm2b4' },
    del: { line: 't<!--del m3b4 X-->wo.', id: 'm3b4' },
    cmt: { line: '<!--cmt m5b4-->two<!--/m5b4-->.', id: 'm5b4' },
  };
  const ledgerOf = (eol: string, kind: string, id?: string) =>
    [
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  bo: {name: Bo}',
      ...(id && kind !== 'cmt' ? ['marks:', `  ${id}: {by: bo, at: 2026-12-22T09:30Z}`] : []),
      ...(id && kind === 'cmt'
        ? ['comments:', `  ${id}: {by: bo, at: 2026-12-22T09:30Z, text: Hm.}`]
        : []),
      '-->',
      '',
    ].join(eol);
  const read = (text: string) => micromark(text.replace(/\r\n?/g, '\n'));
  for (const [where, shape] of Object.entries(contexts)) {
    for (const [kind, { line, id }] of Object.entries(marks)) {
      for (const slashes of ['\\', '\\\\\\']) {
        for (const eols of ['crlf', 'mix1']) {
          for (const key of ['x', 'line break']) {
            // A line break beside Bo's mark widens over the whole next line and takes his mark in
            // (his insertion or deletion), or is refused (his comment on the line's first word), as
            // in LF: the older fold, which #2478 fixes. In a paragraph, beside his insertion or
            // deletion, the narrower write of #2483 (`keptOut`) keeps it out.
            const older =
              key === 'line break' &&
              kind !== 'none' &&
              !(where === 'para' && (kind === 'ins' || kind === 'del'));
            const name = `${where}, ${kind}, ${slashes.length} backslash, ${eols}, ${key}`;
            (older ? it.fails : it)(`${name}${older ? ' (#2478)' : ''}`, () => {
              const first = '\r\n';
              const rest = eols === 'crlf' ? '\r\n' : '\n';
              const parts = shape.replace('‸', `${slashes}‸`).replace('W', line).split('⏎');
              const marked =
                parts
                  .map((part, i) =>
                    i === 0 ? part : (i === parts.length - 1 ? first : rest) + part,
                  )
                  .join('') +
                rest +
                ledgerOf(rest, kind, id);
              const at = marked.indexOf('‸');
              const doc = marked.replace('‸', '');
              const insert = key === 'x' ? 'x' : doc.startsWith('\r\n', at) ? '\r\n' : '\n';
              const off = applyChanges(doc, [{ from: at, to: at, insert }]);
              const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, ctx));
              // Bo's mark is his, in no change of Ada's; the file reads as typed, its original view is
              // the file's, and rejected it is the file as it was.
              if (id) expect(bodyOf(file)).toMatch(new RegExp(`<!--(?:ins|del|cmt) ${id}`));
              expect(bodyOf(file)).not.toMatch(/<!-\\-/);
              expect(read(newestView(file).text)).toBe(read(newestView(off).text));
              expect(originalView(file).text).toBe(originalView(doc).text);
              const rejected = applyChanges(
                file,
                rejectAll(file, (m) => m.id !== id),
              );
              expect(bodyOf(rejected)).toBe(bodyOf(doc));
            });
          }
        }
      }
    }
  }
});

// A backslash before a lone carriage return with text after it is a hard break, as CommonMark
// reads a lone CR as a line's end (the review of #2463, m2): a letter typed after it leaves the CR
// whole, outside the change.
describe('a letter after a backslash before a lone CR (#2463)', () => {
  for (const marked of ['One\\‸\rtwo.\n', 'Prev.\r\rOne\\‸\rtwo.\r']) {
    it(JSON.stringify(marked), () => {
      const at = marked.indexOf('‸');
      const doc = marked.replace('‸', '');
      const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert: 'x' }, ctx));
      expect(file).toMatch(/One<!--sub [a-z0-9]{4} \\-->\\x<!--\/[a-z0-9]{4}-->\rtwo\./);
      expect(newestView(file).text).toBe(applyChanges(doc, [{ from: at, to: at, insert: 'x' }]));
      expect(originalView(file).text).toBe(doc);
    });
  }
});

// The same place, with Bo's insertion in the next line and a line break typed after the
// backslash: it widens over the whole next line and takes his insertion in, as in LF and CRLF
// (the older fold, #2478).
describe('a line break after a backslash before a lone CR, Bo’s insertion below (#2478)', () => {
  const marked = `One\\‸\rt<!--ins m2b4-->w<!--/m2b4-->o.\r${ledger('\r').replace('zbb9', 'm2b4')}`;
  it.fails(JSON.stringify(marked.split('\r<!--')[0]), () => {
    const at = marked.indexOf('‸');
    const doc = marked.replace('‸', '');
    const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert: '\r' }, ctx));
    expect(bodyOf(file)).toMatch(/t<!--ins m2b4-->w<!--\/m2b4-->o\./);
    expect(newestView(file).text).toBe(applyChanges(doc, [{ from: at, to: at, insert: '\r' }]));
  });
});
