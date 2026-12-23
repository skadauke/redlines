// An edit inside the author's own pending insertion that starts at a list item's marker (#2367):
// selecting a marker in your own new text and typing over it is an ordinary key. The newest view is
// the edit asked for, the insertion stays one insertion of yours, and rejecting it gives the file
// before the insertion.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { expectSound } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

/** `body` with the selection `[…]` replaced by `insert`, as Ada's tracked edit. */
function typeOver(body: string, insert: string, marks: Record<string, string>) {
  const from = body.indexOf('[');
  const to = body.indexOf(']') - 1;
  const clean = body.replace('[', '').replace(']', '');
  const text = file(clean, marks);
  const { changes } = trackedEdits(text, [{ from, to, insert }], context(ada, ['k3x9', 'm4b2']));
  const out = applyChanges(text, changes);
  const want = applyChanges(newestView(text).text, []);
  return { text, out, want, clean, from, to };
}

const OWN = { zcb9: 'ada', zdb9: 'ada' };
const ROWS: [name: string, body: string, insert: string, newest: string][] = [
  [
    'a nested marker and the text after it, replaced',
    '1. a<!--ins zcb9--><!--split zdb9-->\n   [1. - ]<!--/zcb9-->\n',
    '- x',
    '1. a\n   - x\n',
  ],
  [
    'a numbered marker turned to a bullet',
    '1. a<!--ins zcb9--><!--split zdb9-->\n   [1.] - <!--/zcb9-->\n',
    '-',
    '1. a\n   - - \n',
  ],
  [
    'a bullet in own text turned to a number',
    'a<!--ins zcb9-->\n\n[-] one\n- two<!--/zcb9-->\n',
    '1.',
    'a\n\n1. one\n- two\n',
  ],
];

describe('an edit at an item marker in your own insertion (#2367)', () => {
  for (const [name, body, insert, newest] of ROWS) {
    it(name, () => {
      const { text, out } = typeOver(body, insert, OWN);
      expect(bodyOf(newestView(out).text).trimEnd()).toBe(newest.trimEnd());
      expect(bodyOf(newestView(applyChanges(out, rejectAll(out))).text)).toBe(
        bodyOf(newestView(applyChanges(text, rejectAll(text))).text),
      );
      expectSound(name, out);
    });
  }
});
