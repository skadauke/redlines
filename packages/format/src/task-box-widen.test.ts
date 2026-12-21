import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';
import { boxesAfterOpeners, readsOtherMicromark } from './widen.ts';

// A task's box is the item's, as its bullet is, and stands in front of every opener (format §3.3).
// A unit whose replacement would leave an opener between an item's bullet and a box (the item's
// text, with the box in it) is no write, and the list is replaced (#2043).

const IDS = ['p7qd', 'q4wx', 'r5zt', 's6bc', 't7dv', 'v8gh', 'w9jk', 'x2mn'];

/** `insert` at the caret (`‸`) of `body`, by Ada, with Track Changes on. */
function typed(
  body: string,
  insert: string,
): { before: string; after: string; changes: ReturnType<typeof trackedEdits>['changes'] } {
  const at = body.indexOf('‸');
  const before = file(body.replace('‸', ''), {});
  const { changes } = trackedEdits(before, [{ from: at, to: at, insert }], context(ada, IDS));
  return { before, after: applyChanges(before, changes), changes };
}

const body = (text: string) => bodyOf(text).replace(/\n+$/, '');

describe('an item with code after a task: the list is replaced, with the boxes in front of every opener (#2043)', () => {
  for (const [name, doc, insert, written, newest] of [
    [
      'an item that holds code, after a task',
      '- [ ] one\n- [x] two‸',
      '\n- [ ] pqa\n  ```\n  pqb\n  ```',
      '<!--sub p7qd - [ ] one\\n- [x] two-->\n- [ ] one\n- [x] two\n- [ ] pqa\n  ```\n  pqb\n  ```\n<!--/p7qd-->',
      '- [ ] one\n- [x] two\n- [ ] pqa\n  ```\n  pqb\n  ```\n\n',
    ],
    [
      'an item that holds code, into an empty task',
      '- [ ] one\n- [ ] ‸',
      'pqa\n  ```\n  pqb\n  ```',
      '<!--sub p7qd - [ ] one\\n- [ ] -->\n- [ ] one\n- [ ] pqa\n  ```\n  pqb\n  ```\n<!--/p7qd-->',
      '- [ ] one\n- [ ] pqa\n  ```\n  pqb\n  ```\n\n',
    ],
  ] as const) {
    it(name, () => {
      const { before, after, changes } = typed(doc, insert);
      expect(body(after)).toBe(written);
      expect(boxesAfterOpeners(after)).toBe(0);
      expect(readsOtherMicromark(before, changes, true)).toBe(false);
      // The closer's line, after the fence, is a blank line of the item in the newest view.
      expect(newestView(after).text.replace(/[ \t]+$/gm, '')).toBe(newest);
      expect(originalView(after).text).toBe(originalView(before).text);
      // Rejecting gives the task back as it was, box and all; accepting, the items.
      expect(body(applyChanges(after, reject(after, 'p7qd')))).toBe(doc.replace('‸', ''));
      const accepted = bodyOf(applyChanges(after, accept(after, 'p7qd')));
      expect(accepted.replace(/[ \t]+$/gm, '').trimEnd()).toBe(newest.trimEnd());
    });
  }
});

describe('tasks pasted into an item with no box: the list is replaced, with the boxes in it (#2043)', () => {
  for (const [name, doc, insert, written] of [
    [
      'into an empty item between two others',
      '- one\n- ‸\n- three',
      '[ ] pqa\n- [x] pqb',
      '<!--sub p7qd - one\\n- \\n- three-->\n- one\n- [ ] pqa\n- [x] pqb\n- three<!--/p7qd-->',
    ],
    [
      'at the start of an item',
      '- one\n- ‸two\n- three',
      '[ ] pqa\n- [x] pqb\n- ',
      '<!--sub p7qd - one\\n- two\\n- three-->\n- one\n- [ ] pqa\n- [x] pqb\n- two\n- three<!--/p7qd-->',
    ],
    [
      'into an empty item in a quote',
      '> - one\n> - ‸',
      '[ ] pqa\n> - [x] pqb',
      '> <!--sub p7qd - one\\n> - -->\n>\n> - one\n> - [ ] pqa\n> - [x] pqb<!--/p7qd-->',
    ],
  ] as const) {
    it(name, () => {
      const { before, after, changes } = typed(doc, insert);
      expect(body(after)).toBe(written);
      expect(boxesAfterOpeners(after)).toBe(0);
      expect(readsOtherMicromark(before, changes, true)).toBe(false);
      expect(body(applyChanges(after, reject(after, 'p7qd')))).toBe(doc.replace('‸', ''));
    });
  }
});

describe('boxesAfterOpeners', () => {
  it('counts a box behind an opener at the start of an item, on its line or under it', () => {
    expect(boxesAfterOpeners('- <!--ins k3x9-->[ ] a<!--/k3x9-->')).toBe(1);
    expect(boxesAfterOpeners('- <!--ins k3x9-->\n  [ ] a<!--/k3x9-->')).toBe(1);
    expect(boxesAfterOpeners('> - <!--sub k3x9 [x] b-->\n>   [ ] a<!--/k3x9-->')).toBe(1);
  });
  it('counts no box in front of an opener, nor one that is text', () => {
    expect(boxesAfterOpeners('- [ ] <!--ins k3x9-->a<!--/k3x9-->')).toBe(0);
    expect(boxesAfterOpeners('- [ ] <!--ins k3x9-->\n  a<!--/k3x9-->')).toBe(0);
    expect(boxesAfterOpeners('A <!--ins k3x9-->[ ] a<!--/k3x9-->')).toBe(0);
    expect(boxesAfterOpeners('- <!--ins k3x9-->[ ]a<!--/k3x9-->')).toBe(0);
  });
});
