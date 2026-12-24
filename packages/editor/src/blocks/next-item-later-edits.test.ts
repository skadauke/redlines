// @vitest-environment happy-dom
// Later edits of the next item while a code item's replacement is pending (#2311, #2440's review).
// The replacement is the whole list, so an edit of the next item's first word, or a list command on
// that item, is written inside its new text: another person's replacement stays whole and theirs,
// and their insertion in the item too, and no command is refused. A closer placed after that word
// made each of these rows fold the replacement into the later change's old text.

import { applyChanges, parse, trackedEdits } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { bo, context, file } from '../../../format/src/test-helpers.ts';
import { expectSound } from '../../../format/src/oracle.ts';
import { runScript, settle, type Step } from './script.ts';

const DOCS = [
  [
    'a closed fence',
    '- ```\n  let a = 1;\n  ```\n- bee cat <!--ins k3x9-->q<!--/k3x9-->\n- third\n',
  ],
  [
    'Bo’s insertion after the word',
    '- ```\n  let a = 1;\n  ```\n- bee<!--ins k3x9-->q<!--/k3x9--> cat\n- third\n',
  ],
  ['an open fence', '- ```\n  let a = 1;\n- bee cat <!--ins k3x9-->q<!--/k3x9-->\n- third\n'],
] as const;
const R = 'Shift-ArrowRight' as const;
const KEYS: [string, number, Step[]][] = [
  ['select the word, Backspace', 0, [R, R, R, 'Backspace']],
  ['select the word, Delete', 0, [R, R, R, 'Delete']],
  ['Backspace three times at its end', 3, ['Backspace', 'Backspace', 'Backspace']],
  ['Alt-ArrowUp', 1, ['Alt-ArrowUp']],
  ['Alt-ArrowDown', 1, ['Alt-ArrowDown']],
  ['Tab', 1, ['Tab']],
  ['Numbered List', 1, [{ command: 'block.ol' }]],
];
const IDS = ['p2bd', 'r4ct', 's5dv', 't6fw', 'v7gx', 'w8hz', 'x9jb', 'z2kc'];

/** The file with the code item's replacement pending, `n8fx`, as `owner`'s. */
function pending(body: string, owner: string): string {
  const doc = file(body, { k3x9: 'bo' });
  const at = doc.indexOf('let') + 1;
  const { changes } = trackedEdits(doc, [{ from: at, to: at, insert: 'x' }], context(bo, ['n8fx']));
  return applyChanges(doc, changes).replace(/(\n {2}n8fx: \{by: )bo/, `$1${owner}`);
}

/** Another person's marks that are marks of `text`, not held in a change's old text. */
const theirs = (text: string, editor = 'ada') =>
  parse(text)
    .marks.filter((mark) => mark.entry.by !== editor)
    .map((mark) => mark.id)
    .filter((id) => !new RegExp(`<!-\\\\-(?:ins|del|sub|split) ${id}`).test(text));

describe('later edits of the next item, the code item’s replacement pending (#2311)', () => {
  for (const [shape, body] of DOCS) {
    for (const owner of ['cy', 'ada']) {
      for (const [key, offset, keys] of KEYS) {
        it(`${shape}, ${owner === 'ada' ? 'Ada’s own' : 'Cy’s'} replacement: ${key}`, async () => {
          const start = pending(body, owner);
          const at = start.lastIndexOf('\n- bee') + 3 + offset;
          const result = runScript({
            name: key,
            doc: `${start.slice(0, at)}‸${start.slice(at)}`,
            keys,
            tc: true,
            ids: IDS,
            expect: {},
          });
          await settle();
          // Tab under an open fence is refused at the Epic's head too, with no replacement placed
          // (#2189's line on this file).
          const older = shape === 'an open fence' && key === 'Tab';
          expect(result.refusals.length).toBe(older ? 1 : 0);
          expect(theirs(result.file)).toEqual(theirs(start));
          expectSound(`${shape} ${key}`, result.file);
        });
      }
    }
    it(`${shape}: Bo deletes the word, as an agent writes it`, () => {
      const start = pending(body, 'cy');
      const at = start.lastIndexOf('\n- bee') + 3;
      const { changes } = trackedEdits(
        start,
        [{ from: at, to: at + 3, insert: '' }],
        context(bo, ['p2bd']),
      );
      const after = applyChanges(start, changes);
      expect(theirs(after, 'bo')).toEqual(theirs(start, 'bo'));
      expectSound(shape, after);
    });
  }
});
