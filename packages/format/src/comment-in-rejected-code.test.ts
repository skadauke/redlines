// A comment's marker never stands inside a code span that rejecting a pending replacement or deletion
// puts together around it (#1757, format §3.1): the marker moves to the span's nearest edge, as it
// does out of an entity, a tag or a link (#467), and every order of decisions reads alike.

import { describe, expect, it } from 'vitest';
import { addComment } from './comments.ts';
import { applyChanges } from './changes.ts';
import { addHighlight } from './highlights.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { ada, bo, claudeAda, context, expectNoDecisionRefused, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const body = (text: string) => text.split('<!-- redlines')[0] ?? '';

/** `who` replaces (or deletes, with `insert` empty) the first `piece` in `text`. */
function edit(text: string, piece: string, insert: string, who: typeof bo, ids: string[]) {
  const at = text.indexOf(piece);
  const { changes } = trackedEdits(
    text,
    [{ from: at, to: at + piece.length, insert }],
    context(who, ids),
  );
  return applyChanges(text, changes);
}

/** Ada comments on the last `on` in the body of `text`. */
function comment(text: string, on: string) {
  const at = body(text).lastIndexOf(on);
  const { changes } = addComment(
    text,
    { from: at, to: at + on.length },
    'note',
    context(ada, ['f3gg']),
  );
  return applyChanges(text, changes);
}

describe('a comment on a backtick whose pair is in a change’s old text (#1757)', () => {
  it('stays out of the code span that rejecting the replacement makes, in a table’s cell', () => {
    // The suite's own file, at fuzz 6000: Claude (for Ada) replaces "`x" with "q", and Ada comments
    // on the closing backtick.
    let text = file('|`x\\|y`\n| -----\n|b\n|alpha');
    text = edit(text, '`x', 'q', claudeAda, ['r4st']);
    text = comment(text, '`');
    expect(body(text)).not.toMatch(/y<!--cmt f3gg-->`/);
    expectEveryOrderRead('table', text);
    expectSound('table', text);
    expectNoDecisionRefused('table', text);
  });

  it('does the same in a paragraph', () => {
    let text = file('Run `x y` now.');
    text = edit(text, '`x', 'q', claudeAda, ['r4st']);
    text = comment(text, '`');
    expectEveryOrderRead('paragraph', text);
    expectSound('paragraph', text);
    expectNoDecisionRefused('paragraph', text);
  });

  it('does the same for a deletion', () => {
    let text = file('Run `x y` now.');
    text = edit(text, '`x', '', bo, ['d8fg']);
    text = comment(text, '`');
    expectEveryOrderRead('deletion', text);
    expectSound('deletion', text);
    expectNoDecisionRefused('deletion', text);
  });

  it('does the same for a change in a replacement’s new text, rejected on its own (review of #2014)', () => {
    // Bo types a backtick, which is written as a replacement of the block; Claude deletes it (or
    // replaces it with the `x` after it), inside that new text; Ada comments on `y`. Rejecting
    // Claude's change alone, with Bo's kept, puts the backtick back and makes a span around `y`: the
    // comment takes the span in.
    for (const run of ['`', '``']) {
      for (const [piece, insert] of [
        [run, ''],
        [`${run}x`, 'x'],
      ] as const) {
        const label = `${run} ${JSON.stringify(piece)}`;
        let text = file(`Run x y${run} now.`);
        const at = text.indexOf('x');
        const typed = trackedEdits(
          text,
          [{ from: at, to: at, insert: run }],
          context(bo, ['n5pq']),
        );
        text = applyChanges(text, typed.changes);
        text = edit(text, `${run}x`.slice(0, piece.length), insert, claudeAda, ['d8fg']);
        expect(body(text), label).toContain('<!--sub n5pq');
        expect(body(text), label).toMatch(insert ? /<!--sub d8fg/ : /<!--del d8fg/);
        // A highlight's ends go where a comment's do.
        const y = body(text).lastIndexOf('y');
        const lit = addHighlight(text, { from: y, to: y + 1 }, context(ada, ['h4kz']));
        for (const made of [comment(text, 'y'), applyChanges(text, lit.changes)]) {
          expectEveryOrderRead(label, made);
          expectSound(label, made);
          expectNoDecisionRefused(label, made);
        }
      }
    }
  });

  it('counts an emoji in old text as two units, as the file does: a comment after it stays on its word', () => {
    // Bo deletes the emoji and the `&a` of an entity; Ada comments on the word right after it. Read
    // with the emoji as one unit, every place after it was one off, inside the entity that rejecting
    // the deletion puts back, and the comment moved off its word.
    let text = file('A 😀 b &amp;y');
    text = edit(text, '😀', '', bo, ['d8fg']);
    text = edit(text, '&a', '', bo, ['g9hj']);
    text = comment(text, 'y');
    expect(body(text)).toContain('<!--cmt f3gg-->y<!--/f3gg-->');
    expectEveryOrderRead('emoji', text);
  });

  it('leaves a comment where it was when no change’s old text makes the span', () => {
    let text = file('Run `x y` now, and q.');
    text = edit(text, 'q', 'z', claudeAda, ['r4st']);
    text = comment(text, 'now');
    expect(body(text)).toContain('<!--cmt f3gg-->now<!--/f3gg-->');
  });
});
