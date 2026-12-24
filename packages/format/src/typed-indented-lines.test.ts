// Lines typed indented on an empty line between paragraphs (#2415): a tab makes indented code as four
// spaces do, and the block is one piece; one to three spaces make a paragraph, whose break is read
// with the first line's spaces, as the file reads it. Written as an insertion, which reads as the
// text typed once accepted and gives the file back once rejected.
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
/** The blocks as they read: a blank line more after code, or at the end, is the writer's. */
const blocks = (text: string) => text.replace(/\n{3,}/g, '\n\n').trimEnd();

describe('lines typed indented on an empty line, as an insertion (#2415)', () => {
  const docs = [
    'para\n\n\n\nend\n',
    'para\n\n',
    'pa <!--ins k3x9-->bo<!--/k3x9--> ra\n\n\n\nend\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:30Z}\n-->\n',
  ];
  const typed = [
    '\tpqc\n\tpqd',
    '\tpqc\n\n\tpqd',
    '\tpqc',
    ' pqc\n pqd',
    '  pqc\n  pqd',
    '   pqc\n\n   pqd',
  ];
  for (const doc of docs) {
    for (const insert of typed) {
      it(`${JSON.stringify(doc.split('\n<!--')[0])} ← ${JSON.stringify(insert)}`, () => {
        const at = doc.indexOf('\n\n') + 2;
        const file = applyChanges(doc, trackedEdit(doc, { from: at, to: at, insert }, ctx));
        const off = applyChanges(doc, [{ from: at, to: at, insert }]);
        const mine = parse(file).marks.filter((mark) => mark.entry.by === 'ada');
        expect(mine.map((mark) => mark.kind).filter((kind) => kind !== 'split')).toEqual(['ins']);
        const bos = (text: string) =>
          parse(text)
            .marks.filter((m) => m.entry.by === 'bo')
            .map((m) => m.id);
        expect(bos(file)).toEqual(bos(doc));
        expect(blocks(newestView(file).text)).toBe(blocks(newestView(off).text));
        expect(originalView(file).text).toBe(originalView(doc).text);
        const ids = mine.map((mark) => mark.id);
        expect(
          blocks(
            newestView(
              applyChanges(
                file,
                acceptAll(file, (m) => ids.includes(m.id)),
              ),
            ).text,
          ),
        ).toBe(blocks(newestView(off).text));
        expect(
          newestView(
            applyChanges(
              file,
              rejectAll(file, (m) => ids.includes(m.id)),
            ),
          ).text,
        ).toBe(newestView(doc).text);
      });
    }
  }
});
