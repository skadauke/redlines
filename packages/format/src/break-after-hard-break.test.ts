// A line break typed right after a hard break's backslash, with another person's insertion or
// deletion right after the first letter of the next line (#2478, from the review of #2463): the
// backslash, the break and that letter are replaced, and the change stops in front of their mark,
// which stays theirs. Before, the change was widened over the whole next line and took it in.
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import {
  accept,
  acceptAll,
  applyChanges,
  newestView,
  originalView,
  parse,
  reject,
  rejectAll,
  trackedEdit,
} from './index.ts';

const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-12-24T10:00Z' };
const ledger = (id: string) =>
  `\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  ${id}: {by: bo, at: 2026-12-22T09:30Z}\n-->\n`;
const bodyOf = (text: string) => text.slice(0, text.indexOf('<!-- redlines')).trimEnd();
const read = (text: string) => micromark(text);

describe('a line break after a hard break’s backslash, their mark in the next line (#2478)', () => {
  const shapes = {
    para: 'Prev.\n\nOne\\‸\nW\n\nNext.\n',
    item: '- One\\‸\n  W\n- Next\n',
    nested: '- a\n  - One\\‸\n    W\n',
    quote: '> One\\‸\n> W\n',
    'quote-item': '> - One\\‸\n>   W\n',
    three: 'One\\\\\\‸\nW\n',
  };
  const marks = {
    ins: ['t<!--ins m2b4-->w<!--/m2b4-->o.', 'm2b4'],
    del: ['t<!--del m3b4 X-->wo.', 'm3b4'],
  };
  for (const [where, shape] of Object.entries(shapes)) {
    for (const [kind, [line, id]] of Object.entries(marks)) {
      // (A blank line typed in an item ends it, and takes the list's replacement still: #2191. In a
      // quote it would leave a line out of the quote where one split is rejected alone, so it is
      // written as before, and takes their mark in: #2538.)
      for (const insert of where === 'para' || where === 'three' ? ['\n', '\n\n'] : ['\n']) {
        it(`${where}, ${kind}, ${JSON.stringify(insert)}`, () => {
          const marked = shape.replace('W', line!) + ledger(id!);
          const at = marked.indexOf('‸');
          const doc = marked.replace('‸', '');
          const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, ctx));
          const off = applyChanges(doc, [{ from: at, to: at, insert }]);
          expect(parse(file).marks.find((mark) => mark.id === id)?.kind).toBe(kind);
          expect(bodyOf(file)).not.toMatch(/<!-\\-/);
          expect(bodyOf(file)).toContain(line!.slice(1));
          expect(read(newestView(file).text)).toBe(read(newestView(off).text));
          expect(originalView(file).text).toBe(originalView(doc).text);
          const ada = (markId: string) => markId !== id;
          const accepted = applyChanges(
            file,
            acceptAll(file, (m) => ada(m.id)),
          );
          expect(read(newestView(accepted).text)).toBe(read(newestView(off).text));
          const rejected = applyChanges(
            file,
            rejectAll(file, (m) => ada(m.id)),
          );
          expect(bodyOf(rejected)).toBe(bodyOf(doc));
        });
      }
    }
  }

  it('writes the smallest case as the issue has it', () => {
    const marked = `Prev.\n\nOne\\‸\nt<!--ins m2b4-->w<!--/m2b4-->o.\n${ledger('m2b4')}`;
    const at = marked.indexOf('‸');
    const doc = marked.replace('‸', '');
    const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert: '\n' }, ctx));
    expect(bodyOf(file)).toMatch(
      /^Prev\.\n\nOne<!--sub [a-z0-9]{4} \\\\\\nt--><!--split [a-z0-9]{4}-->\\\n\nt<!--\/[a-z0-9]{4}--><!--ins m2b4-->w<!--\/m2b4-->o\.$/,
    );
  });
});

// I1 of #2510's review: their mark anywhere on the break's line or the next, text typed before the
// line break, and an entity as the next line's first letter: the same narrow write, their mark
// outside it. LF and CRLF, the bytes pinned (Ada's ids read as `A1` and `A2`).
describe('the narrow write wherever their mark is on those lines (#2478, I1)', () => {
  const rows: [string, string, string, string][] = [
    [
      'at the next line’s end',
      'Prev.⏎⏎One\\‸⏎two<!--ins m2b4-->.<!--/m2b4-->',
      '⏎',
      'Prev.⏎⏎One<!--sub A1 \\\\\\nt--><!--split A2-->\\⏎⏎t<!--/A1-->wo<!--ins m2b4-->.<!--/m2b4-->',
    ],
    [
      'later in the next line, x⏎',
      'Prev.⏎⏎One\\‸⏎two <!--ins m2b4-->bo<!--/m2b4-->.',
      'x⏎',
      'Prev.⏎⏎One<!--sub A1 \\\\\\nt-->\\x<!--split A2-->⏎⏎t<!--/A1-->wo <!--ins m2b4-->bo<!--/m2b4-->.',
    ],
    [
      'at the first line’s end, x⏎',
      'Prev.⏎⏎On<!--ins m2b4-->e<!--/m2b4-->\\‸⏎two.',
      'x⏎',
      'Prev.⏎⏎On<!--ins m2b4-->e<!--/m2b4--><!--sub A1 \\\\\\nt-->\\x<!--split A2-->⏎⏎t<!--/A1-->wo.',
    ],
    [
      'after an entity',
      'Prev.⏎⏎One\\‸⏎&amp;<!--ins m2b4-->w<!--/m2b4-->o.',
      '⏎',
      'Prev.⏎⏎One<!--sub A1 \\\\\\n&amp;--><!--split A2-->\\⏎⏎&amp;<!--/A1--><!--ins m2b4-->w<!--/m2b4-->o.',
    ],
    [
      'before a break of two spaces (#2535)',
      'Prev.⏎⏎One‸  ⏎t<!--ins m2b4-->w<!--/m2b4-->o.',
      '⏎',
      'Prev.⏎⏎One<!--sub A1   \\nt--><!--split A2-->⏎  ⏎t<!--/A1--><!--ins m2b4-->w<!--/m2b4-->o.',
    ],
    [
      'before a break of two spaces, x⏎ (#2535)',
      'Prev.⏎⏎One‸  ⏎two <!--ins m2b4-->bo<!--/m2b4-->.',
      'x⏎',
      'Prev.⏎⏎One<!--sub A1   \\nt-->x<!--split A2-->⏎  ⏎t<!--/A1-->wo <!--ins m2b4-->bo<!--/m2b4-->.',
    ],
  ];
  for (const [name, shape, typed, body] of rows) {
    for (const eol of ['\n', '\r\n']) {
      it(`${name}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const marked = (shape + '⏎' + ledger('m2b4'))
          .replaceAll('⏎', eol)
          .replaceAll('\n', eol)
          .replaceAll('\r\r', '\r');
        const at = marked.indexOf('‸');
        const doc = marked.replace('‸', '');
        const insert = typed.replaceAll('⏎', eol);
        const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, ctx));
        const off = applyChanges(doc, [{ from: at, to: at, insert }]);
        const ids = [
          ...new Set(
            [...bodyOf(file).matchAll(/<!--(?:sub|split|ins|del) ([a-z0-9]{4})/g)].map(
              (m) => m[1]!,
            ),
          ),
        ].filter((id) => id !== 'm2b4');
        let named = bodyOf(file);
        ids.forEach((id, i) => (named = named.replaceAll(id, `A${i + 1}`)));
        expect(named).toBe(body.replaceAll('⏎', eol));
        expect(parse(file).marks.find((mark) => mark.id === 'm2b4')?.entry.by).toBe('bo');
        expect(bodyOf(file)).not.toMatch(/<!-\\-/);
        expect(read(newestView(file).text)).toBe(read(newestView(off).text));
        const accepted = applyChanges(
          file,
          acceptAll(file, (m) => m.id !== 'm2b4'),
        );
        expect(read(newestView(accepted).text)).toBe(read(newestView(off).text));
        const rejected = applyChanges(
          file,
          rejectAll(file, (m) => m.id !== 'm2b4'),
        );
        expect(bodyOf(rejected)).toBe(bodyOf(doc));
      });
    }
  }
});

/**
 * Each of the author's new marks decided alone, accepted and then rejected: every line of the
 * result's views is a line of the start's views or of the edit's newest view (a local copy of
 * `expectEachLineOldOrNew`, #2423).
 */
function expectEachLineOldOrNew(start: string, file: string): void {
  const lines = (text: string) => bodyOf(text).replaceAll('\r\n', '\n').split('\n');
  const known = new Set([
    ...lines(newestView(start).text),
    ...lines(originalView(start).text),
    ...lines(newestView(file).text),
  ]);
  for (const mark of parse(file).marks.filter((m) => m.entry.by === 'ada')) {
    for (const decide of [accept, reject]) {
      const after = applyChanges(file, decide(file, mark.id));
      for (const view of [newestView(after).text, originalView(after).text]) {
        for (const line of lines(view)) {
          expect(known.has(line), `${decide.name} ${mark.id}: ${JSON.stringify(line)}`).toBe(true);
        }
      }
    }
  }
}

// C1 and I2 of #2510's second review: the narrow write only inside one paragraph, and, in a quote
// or an item, only where every new line keeps the container's marks. Elsewhere the edit is written
// as before: one decision alone leaves no line that neither view has.
describe('a line break by a hard break before another block, or a blank line in a container', () => {
  const rows: readonly (readonly [string, string, string])[] = [
    // [the file, ‸ the caret; what is typed; the body after]
    [
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\‸\n# Head\n',
      '\n',
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\\n\n# Head',
    ],
    [
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\‸\n- item\n',
      '\n',
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\\n\n- item',
    ],
    [
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\‸\n> q\n',
      '\n',
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\\n\n> q',
    ],
    [
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\‸\n1. item\n',
      '\n',
      'Prev t<!--ins m2b4-->b<!--/m2b4-->\\\n\n1. item',
    ],
    [
      '> One\\‸\n> two <!--ins m2b4-->bo<!--/m2b4-->.\n',
      '\n\n',
      '> One<!--sub zbb9 \\\\\\n> two-->\\\n\n\n> two<!--/zbb9--> <!--ins m2b4-->bo<!--/m2b4-->.',
    ],
    [
      '- One\\‸\n  two <!--ins m2b4-->bo<!--/m2b4-->.\n',
      '\n\n',
      '- One<!--sub zbb9 \\\\\\n  two-->\\\n\n\n  two<!--/zbb9--> <!--ins m2b4-->bo<!--/m2b4-->.',
    ],
  ];
  for (const [shape, typed, body] of rows) {
    for (const crlf of [false, true]) {
      it(`${JSON.stringify(shape)}, ${JSON.stringify(typed)}${crlf ? ', CRLF' : ''}`, () => {
        const nl = crlf ? '\r\n' : '\n';
        const start = (shape.replace('‸', '') + ledger('m2b4')).replaceAll('\n', nl);
        const at = shape.replaceAll('\n', nl).indexOf('‸');
        const insert = typed.replaceAll('\n', nl);
        const file = applyChanges(start, trackedEdit(start, { from: at, to: at, insert }, ctx));
        // (The new mark's id is drawn at random: read as zbb9.)
        expect(
          bodyOf(file)
            .replaceAll('\r\n', '\n')
            .replace(/(?<=<!--(?:sub |\/))(?!m2b4)[a-z\d]{4}/g, 'zbb9'),
        ).toBe(body);
        expect(parse(file).marks.find((mark) => mark.id === 'm2b4')?.entry.by).toBe('bo');
        const off = applyChanges(newestView(start).text, [
          {
            from: newestView(start).map.fromSource(at),
            to: newestView(start).map.fromSource(at),
            insert,
          },
        ]);
        expect(read(newestView(file).text)).toBe(read(off));
        const rejected = applyChanges(
          file,
          rejectAll(file, (m) => m.id !== 'm2b4'),
        );
        // (Before another block the blank line reads as nothing, and is written as it is typed, as
        // at the Epic: rejecting reads as the start.)
        expect(read(newestView(rejected).text)).toBe(read(newestView(start).text));
        expectEachLineOldOrNew(start, file);
      });
    }
  }
});

// C1′ and I2′ of #2510's third review: the narrow write only where the break's own block is a
// paragraph (not an ATX heading's line, nor a setext heading's text), and, in a quote or an item,
// not where a typed line holds only its marks. Elsewhere the edit is written as at the Epic: every
// row is the Epic's write, byte for byte.
describe('a line break after a backslash in a heading, or a quote line of only its marks', () => {
  const rows: readonly (readonly [string, string, string])[] = [
    // [the file, ‸ the caret; what is typed; the body after, as at the Epic]
    [
      '# One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo.\n',
      '\n',
      '# One <!--ins m2b4-->b<!--/m2b4-->\\\n\ntwo.',
    ],
    [
      'One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n==\n',
      '\n\n> ',
      'One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n\n> \ntwo<!--/zbb9-->\n==',
    ],
    [
      '> One <!--ins m2b4-->b<!--/m2b4-->\\‸\n> two\n',
      '\n> \n',
      '> One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\n> two-->\\\n> \n\n> two<!--/zbb9-->',
    ],
    [
      '# One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n',
      '\n\n',
      '# One <!--ins m2b4-->b<!--/m2b4-->\\\n\n\ntwo',
    ],
    [
      '# One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n',
      '\nx',
      '# One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\-->\\\nx<!--/zbb9-->\ntwo',
    ],
    [
      '# One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n',
      '\n> ',
      '# One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n> \ntwo<!--/zbb9-->',
    ],
    [
      '# One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n',
      '\n  ',
      '# One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n  \ntwo<!--/zbb9-->',
    ],
    [
      '# One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n',
      '\n> \n> ',
      '# One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n> \n> \ntwo<!--/zbb9-->',
    ],
    [
      'One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n==\n',
      '\n> \n> ',
      'One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n> \n> \ntwo<!--/zbb9-->\n==',
    ],
    [
      'One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n==\n',
      '\n>   \n>   ',
      'One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n>   \n>   \ntwo<!--/zbb9-->\n==',
    ],
    [
      'One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n==\n',
      '\n>\n> ',
      'One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n>\n> \ntwo<!--/zbb9-->\n==',
    ],
    [
      'One <!--ins m2b4-->b<!--/m2b4-->\\‸\ntwo\n==\n',
      '\n>\n>   ',
      'One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\ntwo-->\\\n>\n>   \ntwo<!--/zbb9-->\n==',
    ],
    [
      '> - One <!--ins m2b4-->b<!--/m2b4-->\\‸\n> two\n',
      '\n> \n> ',
      '> - One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\n> two-->\\\n> \n> \n> two<!--/zbb9-->',
    ],
    [
      '> - One <!--ins m2b4-->b<!--/m2b4-->\\‸\n> two\n',
      '\n> \n',
      '> - One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\n> two-->\\\n> \n\n> two<!--/zbb9-->',
    ],
    [
      '> - One <!--ins m2b4-->b<!--/m2b4-->\\‸\n> two\n',
      '\n>   \n>   ',
      '> - One <!--ins m2b4-->b<!--/m2b4--><!--sub zbb9 \\\\\\n> two-->\\\n>   \n>   \n> two<!--/zbb9-->',
    ],
  ];
  for (const [shape, typed, body] of rows) {
    for (const crlf of [false, true]) {
      it(`${JSON.stringify(shape)}, ${JSON.stringify(typed)}${crlf ? ', CRLF' : ''}`, () => {
        const nl = crlf ? '\r\n' : '\n';
        const start = (shape.replace('‸', '') + ledger('m2b4')).replaceAll('\n', nl);
        const at = shape.replaceAll('\n', nl).indexOf('‸');
        const insert = typed.replaceAll('\n', nl);
        const file = applyChanges(start, trackedEdit(start, { from: at, to: at, insert }, ctx));
        const written = bodyOf(file);
        expect(written.includes('\r\n') || !crlf).toBe(true);
        expect(
          written
            .replaceAll('\r\n', '\n')
            .replace(/(?<=<!--(?:sub |\/))(?!m2b4)[a-z\d]{4}/g, 'zbb9'),
        ).toBe(body);
        expect(parse(file).marks.find((mark) => mark.id === 'm2b4')?.entry.by).toBe('bo');
        expectEachLineOldOrNew(start, file);
      });
    }
  }
});
