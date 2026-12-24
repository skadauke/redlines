// #2470: the space that completes a task's box typed at a sub-item's text start, Bo's insertion in
// the parent item. In a numbered sub-item the box is the item's change of type, its number kept;
// in a quote, where no change of type is written, the edit is asked about and Make Edit writes the
// box, all in Ada's own pending insertion, and the space as the item's text. Either way the file
// reads a task item as its newest view does, every order of decisions reads alike, and Bo's
// insertion stays live and his.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { trackedEdits } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';

const BO = '<!--ins zbb9-->bo<!--/zbb9-->';
const EOLS = ['\n', '\r\n'];
const crlf = (eol: string) => (eol === '\n' ? '' : ', CRLF');

/** Ada's box, typed: her pending insertion at the item's text start, its opener on the item's line
 * and the box under it, as the writer puts an item's text that a marker starts. */
function typed(lead: string, pad: string, box: string, eol: string): string {
  return file(`${lead}<!--ins m2b4-->\n${pad}${box}<!--/m2b4-->sw\n`, {
    zbb9: 'bo',
    m2b4: 'ada',
  }).replaceAll('\n', eol);
}

/** What holds for every row: no warning, every order read alike, Bo's insertion live and his. */
function holds(label: string, after: string): void {
  expect(parse(after).warnings, label).toEqual([]);
  expectEveryOrderRead(label, after);
  const bo = parse(after).marks.find((mark) => mark.id === 'zbb9');
  expect(bo?.kind, label).toBe('ins');
  expect(bo?.entry.by, label).toBe('bo');
  expect(bodyOf(applyChanges(after, accept(after, 'zbb9'))), label).toContain('- pw bo');
  expect(bodyOf(applyChanges(after, reject(after, 'zbb9'))), label).toMatch(/- pw \r?\n/);
}

describe('a task’s box typed in a numbered sub-item beside Bo’s insertion (#2470)', () => {
  // [the marker, the box, the body written]
  const ROWS: [string, string, string][] = [
    ['1.', '[ ]', `- pw ${BO}\n  1. [ ] <!--fmt k3x9 was=ol-->\n     sw<!--/k3x9-->\n`],
    ['1)', '[x]', `- pw ${BO}\n  1) [x] <!--fmt k3x9 was=ol=1)\\x20-->\n     sw<!--/k3x9-->\n`],
  ];
  for (const [marker, box, wanted] of ROWS) {
    for (const eol of EOLS) {
      const label = `${marker} ${box}${crlf(eol)}`;
      it(label, () => {
        const before = file(`- pw ${BO}\n  ${marker} sw\n`, { zbb9: 'bo' }).replaceAll('\n', eol);
        const text = typed(`- pw ${BO}\n  ${marker} `, ' '.repeat(marker.length + 3), box, eol);
        // The space typed at the end of her insertion, in it, as the editor places it.
        const at = text.indexOf('<!--/m2b4-->');
        const ctx = context(ada, ['q7wd', 'k3x9', 'h4nv', 'p8cz']);
        const done = trackedEdits(text, [{ from: at, to: at, insert: ' ' }], ctx);
        const after = applyChanges(text, done.changes);
        expect(bodyOf(after).replaceAll('\r\n', '\n'), label).toBe(wanted);
        holds(label, after);
        // Rejected, the item as it was, its number too.
        expect(bodyOf(applyChanges(after, reject(after, 'k3x9'))), label).toBe(bodyOf(before));
      });
    }
  }
});

describe('Make Edit on a task’s box typed in a quoted sub-item beside Bo’s insertion (#2470)', () => {
  for (const box of ['[ ]', '[x]']) {
    for (const eol of EOLS) {
      for (const inside of [true, false]) {
        const label = `${box}${crlf(eol)}, the caret ${inside ? 'in' : 'after'} her insertion`;
        it(label, () => {
          const text = typed(`> - pw ${BO}\n>   - `, '>     ', box, eol);
          const closer = text.indexOf('<!--/m2b4-->');
          const at = inside ? closer : closer + '<!--/m2b4-->'.length;
          const changes = untrackedEdit(text, { from: at, to: at, insert: ' ' }, { author: ada });
          const after = applyChanges(text, changes);
          expect(bodyOf(after), label).toBe(`> - pw ${BO}${eol}>   - ${box} sw${eol}`);
          expect(
            parse(after).marks.map((mark) => mark.id),
            label,
          ).toEqual(['zbb9']);
          holds(label, after);
        });
      }
    }
  }

  it('another person’s box is never taken in', () => {
    const text = typed(`> - pw ${BO}\n>   - `, '>     ', '[ ]', '\n').replace(
      'm2b4: {by: ada',
      'm2b4: {by: bo',
    );
    const at = text.indexOf('<!--/m2b4-->');
    const after = applyChanges(
      text,
      untrackedEdit(text, { from: at, to: at, insert: ' ' }, { author: ada }),
    );
    expect(parse(after).marks.map((mark) => mark.id)).toContain('m2b4');
  });
});
