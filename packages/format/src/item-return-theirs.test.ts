// Return at the start of an item's text that begins with another person's pending change, Track
// Changes on (#2406). The split went past their opener, inside their insertion, and rejecting the
// author's changes no longer gave the file back. It stands in front of the opener now, which
// follows the new item's bullet: their change stays whole, and theirs. A deletion there, one
// marker with its text in it, goes down with the item's text too: behind it, rejecting the split
// left a line break in the item.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const MARKS: [string, string][] = [
  ['an insertion', '<!--ins k3x9-->Z<!--/k3x9-->'],
  ['a substitution', '<!--sub k3x9 old="Y"-->Z<!--/k3x9-->'],
];
const LISTS: [string, string][] = [
  ['a task', '- [ ] '],
  ['a bullet', '- '],
  ['a plus', '+ '],
  ['a number', '1. '],
  ['a quoted bullet', '> - '],
  ['a nested bullet', '  - '],
];

describe('Return at the start of an item whose text begins with another person’s change (#2406)', () => {
  for (const [list, bullet] of LISTS) {
    for (const [kind, mark] of MARKS) {
      const head = list === 'a nested bullet' ? '- top\n' : '';
      const first = bullet.replace(/^(\s*>?\s*)1\./, '$11.');
      const body = `${head}${first}aa\n${bullet}${mark}bb cc\n`;
      const doc = file(body, { k3x9: 'bo' });
      const opener = doc.indexOf('<!--', doc.indexOf('aa'));
      for (const [side, at] of [
        ['in front of the opener', opener],
        ['behind it', doc.indexOf('-->', opener) + 3],
      ] as const) {
        it(`${list}, ${kind}, the caret ${side}`, () => {
          const typed = `\n${bullet.replace(/^\s*(?:>\s*)?/, '').replace(/^\s+/, '')}`;
          const prefix = bullet.slice(0, bullet.length - bullet.trimStart().length);
          const quote = bullet.startsWith('>') ? '> ' : '';
          const insert = `\n${quote}${prefix}${typed.slice(1)}`;
          const { changes } = trackedEdits(
            doc,
            [{ from: at, to: at, insert }],
            context(ada, ['m2bd']),
          );
          const after = applyChanges(doc, changes);
          // Their change is whole, and theirs.
          expect(parse(after).marks.map((m) => m.id)).toContain('k3x9');
          expect(after).toContain(`${mark}bb cc`);
          expect(after).toMatch(/<!--split m2bd-->\n/);
          // Rejecting the author's changes gives the file back.
          const back = applyChanges(
            after,
            rejectAll(after, (m) => m.entry.by === 'ada'),
          );
          expect(bodyOf(back)).toBe(bodyOf(doc));
          expectSound(`${list}, ${kind}, ${side}`, after);
        });
      }
    }
  }
});

describe('Return behind another person’s deletion at the start of an item’s text', () => {
  it('takes their deletion down with the text, whole and theirs', () => {
    const doc = file('- aa\n- <!--del k3x9 Z-->bb cc\n', { k3x9: 'bo' });
    const at = doc.indexOf('-->', doc.indexOf('<!--del')) + 3;
    const { changes } = trackedEdits(
      doc,
      [{ from: at, to: at, insert: '\n- ' }],
      context(ada, ['m2bd']),
    );
    const after = applyChanges(doc, changes);
    expect(after).toContain('- <!--split m2bd-->\n- <!--del k3x9 Z-->bb cc');
    const back = applyChanges(
      after,
      rejectAll(after, (m) => m.entry.by === 'ada'),
    );
    expect(bodyOf(back)).toBe(bodyOf(doc));
    expectSound('a deletion', after);
  });
});
