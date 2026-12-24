// A line break typed right after a hard break's backslash, with another person's insertion or
// deletion right after the first letter of the next line (#2478, from the review of #2463): the
// backslash, the break and that letter are replaced, and the change stops in front of their mark,
// which stays theirs. Before, the change was widened over the whole next line and took it in.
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
      // (A blank line typed in an item ends it, and takes the list's replacement still: #2191.)
      for (const insert of where === 'para' || where === 'quote' || where === 'three'
        ? ['\n', '\n\n']
        : ['\n']) {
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
