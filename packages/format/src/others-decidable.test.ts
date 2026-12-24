// `othersDecidable` (#2289): a write that leaves another person's mark undecidable in some order is
// never kept. The row is a quote put in front of Bo's highlight on a line of its own, which reads
// right but is stuck in one order: reject his highlight, and rejecting Ada's insertion is refused.

import { describe, expect, it } from 'vitest';
import { othersDecidable } from './formatting.ts';
import { ada, context, file, thread } from './test-helpers.ts';

const LEDGER = [
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  mvs3: {by: bo, at: 2026-10-31T09:00Z}',
  '  tqq8: {by: ada, at: 2026-10-31T09:00Z}',
  '-->',
  '',
].join('\n');
const BEFORE = '<!--hl mvs3-->\n\nFar above one<!--/mvs3-->.\n' + LEDGER;
const ctx = context(ada);

describe('othersDecidable (#2289)', () => {
  it('is false where one order is stuck: the quote on a line of its own before his opener', () => {
    const stuck =
      '<!--ins tqq8-->\n\n> <!--/tqq8--><!--hl mvs3-->\n>\n> Far above one<!--/mvs3-->.\n';
    const from = 0;
    const to = BEFORE.indexOf('.\n') + 2;
    const changes = [{ from, to, insert: stuck }];
    expect(othersDecidable(BEFORE, changes, ctx)).toBe(false);
  });

  it('is true for a write beside his mark that leaves it as it was', () => {
    const at = BEFORE.indexOf('.\n') + 1;
    const changes = [{ from: at, to: at, insert: '<!--ins tqq8--> More<!--/tqq8-->' }];
    expect(othersDecidable(BEFORE, changes, ctx)).toBe(true);
  });

  it('reads past a comment of his, which is neither accepted nor rejected', () => {
    const doc = file(
      'One <!--cmt c8d2-->two<!--/c8d2-->.\n',
      { tqq8: 'ada' },
      thread('c8d2', 'bo'),
    );
    const at = doc.indexOf('.\n') + 1;
    const changes = [{ from: at, to: at, insert: '<!--ins tqq8--> More<!--/tqq8-->' }];
    expect(othersDecidable(doc, changes, ctx)).toBe(true);
  });
});
