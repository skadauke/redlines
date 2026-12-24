// Code over part of another person's highlight or comment (the review of #2493, round 2): a marker
// can't stand in a code span, so their anchor takes the whole span in, as an anchor whose end falls
// in a code span does (format §5, #1601), and Ada's format is written beside it. Where §5 widens no
// such end (a backtick or `*`, `_` or `~` right outside), it is refused in words that name their
// highlight or comment; never "accept or reject it first", as nothing of theirs is pending.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { drainAnchorNotices, trackedFormat, untrackedFormat } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file, thread } from './test-helpers.ts';
import { newestView } from './views.ts';

const CODE = { kind: 'inline', format: 'code', on: true } as const;

/** `body` with the selection between ‹ and ›, its file, and the range. */
function selected(body: string, marks: Record<string, string>, threads: string[] = []) {
  const text = file(body.replace('‹', '').replace('›', ''), marks, threads);
  return { text, range: { from: body.indexOf('‹'), to: body.indexOf('›') - 1 } };
}

const bodyOf = (text: string) => text.slice(0, parse(text).ledgerRange?.from ?? text.length);

function refusal(run: () => unknown): EditError {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error;
    throw error;
  }
  throw new Error('The edit went through');
}

describe('Code over part of another person’s anchor', () => {
  it('takes their highlight out to the code span’s edges, and says so', () => {
    const { text, range } = selected(
      'Alpha bravo ‹ch<!--hl b2b2-->arlie›<!--/b2b2--> delta echo.',
      {
        b2b2: 'bo',
      },
    );
    drainAnchorNotices();
    const after = applyChanges(
      text,
      trackedFormat(text, range, CODE, context(ada, ['k3x9'])).changes,
    );
    expect(bodyOf(after)).toBe(
      'Alpha bravo <!--hl b2b2--><!--fmt k3x9 +code-->`charlie`<!--/k3x9--><!--/b2b2--> delta echo.',
    );
    // His entry as it was: nothing is written in his name.
    expect(parse(after).ledger.marks.b2b2).toEqual(parse(text).ledger.marks.b2b2);
    expectSound('highlight', after);
    expect(drainAnchorNotices(after)).toEqual(["Bo Chen's highlight now covers all of the code."]);
  });

  it('takes the closer of a comment that starts before the selection out to its end', () => {
    const { text, range } = selected(
      'Alpha <!--cmt c8d2-->bravo ‹ch<!--/c8d2-->arlie› delta echo.',
      {},
      thread('c8d2', 'bo'),
    );
    drainAnchorNotices();
    const after = applyChanges(
      text,
      trackedFormat(text, range, CODE, context(ada, ['k3x9'])).changes,
    );
    expect(bodyOf(after)).toBe(
      'Alpha <!--cmt c8d2-->bravo <!--fmt k3x9 +code-->`charlie`<!--/k3x9--><!--/c8d2--> delta echo.',
    );
    expect(parse(after).ledger.comments).toEqual(parse(text).ledger.comments);
    expectSound('comment', after);
    expect(drainAnchorNotices(after)).toEqual(["Bo Chen's comment is now on all of the code."]);
  });

  it('rejecting Ada’s format leaves his highlight grown and the words as they were', () => {
    const { text, range } = selected(
      'Alpha bravo ‹c<!--hl b2b2-->harli<!--/b2b2-->e› delta echo.',
      {
        b2b2: 'bo',
      },
    );
    const after = applyChanges(
      text,
      trackedFormat(text, range, CODE, context(ada, ['k3x9'])).changes,
    );
    const view = newestView(after).text;
    expect(view.startsWith('Alpha bravo `charlie` delta echo.')).toBe(true);
    expect(bodyOf(after)).toContain('<!--hl b2b2--><!--fmt k3x9 +code-->`charlie`');
  });

  it('writes the same text with Track Changes off', () => {
    const { text, range } = selected(
      'Alpha bravo ‹ch<!--hl b2b2-->arlie›<!--/b2b2--> delta echo.',
      {
        b2b2: 'bo',
      },
    );
    const after = applyChanges(text, untrackedFormat(text, range, CODE));
    expect(bodyOf(after)).toBe('Alpha bravo <!--hl b2b2-->`charlie`<!--/b2b2--> delta echo.');
    expect(parse(after).warnings).toEqual([]);
  });

  it('refuses where §5 widens no end: an emphasis delimiter right outside', () => {
    const { text, range } = selected('Alpha _bravo ‹ch<!--hl b2b2-->arlie›<!--/b2b2-->_ echo.', {
      b2b2: 'bo',
    });
    const error = refusal(() => trackedFormat(text, range, CODE, context(ada, ['k3x9'])));
    expect(error.message).toBe(
      "Code can't be made across Bo Chen's highlight here. Remove the highlight or pick the text beside it.",
    );
  });

  it('refuses where his marker already starts a line of text, which the format warns of', () => {
    // `line-start-marker`: the file breaks §3.3 already, and no format mark beside the marker reads
    // right in every order.
    const { text, range } = selected(
      '<!--cmt c8d2-->‹Alpha bravo charlie delta echo›<!--/c8d2-->.',
      {},
      thread('c8d2', 'bo'),
    );
    expect(parse(text).warnings.map((w) => w.code)).toEqual(['line-start-marker']);
    const error = refusal(() => trackedFormat(text, range, CODE, context(ada, ['k3x9'])));
    expect(error.message).toBe(
      "Code can't be made across Bo Chen's comment here. Remove the comment or pick the text beside it.",
    );
  });

  it('gives an opener moved to the start of a block a line of its own', () => {
    const { text, range } = selected(
      '‹A<!--hl b2b2-->lpha bravo charlie delta ech<!--/b2b2-->o›.',
      { b2b2: 'bo' },
    );
    const after = applyChanges(
      text,
      trackedFormat(text, range, CODE, context(ada, ['k3x9'])).changes,
    );
    expect(parse(after).warnings).toEqual([]);
    expect(bodyOf(after)).toContain('<!--hl b2b2-->\n\n');
    expectSound('block start', after);
  });
});
