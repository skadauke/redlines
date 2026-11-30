// Spaces typed at the start of a list item's text (format §3.2, #1565). One to four spaces after a
// marker are the marker's own, and five or more make the item's text indented code: every writer
// keeps the spaces an edit starts with only as far as they leave four after the marker, and writes
// nothing for an edit that is nothing but those spaces. Judged by micromark 4.0.2 with GFM.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { itemStartSpaces } from './item-spaces.ts';
import { expectSound } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

/** A body with the caret (`‸`), and the edit that inserts `insert` there. */
function at(body: string, insert: string): { text: string; edit: TextChange } {
  const from = body.indexOf('‸');
  return { text: body.replace('‸', ''), edit: { from, to: from, insert } };
}

const untracked = (text: string, edit: TextChange) =>
  applyChanges(text, untrackedEdit(text, edit, {}));

const tracked = (text: string, edit: TextChange) =>
  applyChanges(text, trackedEdits(text, [edit], context(ada, ['k3x9', 'q2hw'])).changes);

const noCode = (text: string) =>
  expect(micromark(newestView(text).text), text).not.toContain('<pre>');

describe('spaces at the start of an item’s text', () => {
  // Item lines whose spaces after the marker reach four with the edit's: the spaces past four are
  // left out, and so is an edit of nothing else.
  const cases: [string, string, string][] = [
    ['-    ‸', ' ', '-    '],
    ['-    ‸', ' Again', '-    Again'],
    ['-    one\n-    ‸', ' ', '-    one\n-    '],
    ['-    a\n     -    two\n     -    ‸', '  three', '-    a\n     -    two\n     -    three'],
    ['-    ‸abc', ' ', '-    abc'],
    ['-    ‸abc', ' x', '-    xabc'],
    ['- ‸abc', '     x', '-    xabc'],
    ['-  ‸  abc', ' ', '-    abc'],
    ['1.   ‸', '  a', '1.    a'],
    ['> -    ‸', ' a', '> -    a'],
    ['- -    ‸', ' a', '- -    a'],
    ['* [ ] a\n*    ‸', ' b', '* [ ] a\n*    b'],
  ];
  for (const [body, insert, want] of cases) {
    it(`${JSON.stringify(body)} + ${JSON.stringify(insert)}, Track Changes off`, () => {
      const { text, edit } = at(body, insert);
      const written = untracked(text, edit);
      expect(written).toBe(want);
      noCode(written);
    });
  }

  // `1.    a`: four spaces after `1.` and one at the start of the text, which the rule keeps.
  it('keeps the spaces that leave four after the marker', () => {
    const { text, edit } = at('- ‸', '  a');
    expect(untracked(text, edit)).toBe('-   a');
    expect(itemStartSpaces(text, edit)).toEqual(edit);
  });

  // Anywhere but an item's start, the spaces are text as typed.
  const asTyped: string[] = [
    '```\n-    ‸\n```',
    'Text\n\n        -    ‸code',
    '<!-- note\n-    ‸\n-->',
    'a -    ‸',
    '-    a‸',
    '- a\n\n    ‸more',
  ];
  for (const body of asTyped) {
    it(`${JSON.stringify(body)}: the spaces as typed`, () => {
      const { text, edit } = at(body, ' ');
      expect(itemStartSpaces(text, edit)).toEqual(edit);
      expect(untracked(text, edit)).toBe(applyChanges(text, [edit]));
    });
  }

  it('Track Changes on: the space into a new item writes nothing, and is no refusal', () => {
    const text = file('-    one<!--ins k3x9--><!--split q2hw-->\n-    <!--/k3x9-->', {
      k3x9: 'ada',
      q2hw: 'ada',
    });
    const caret = text.indexOf('<!--/k3x9-->');
    const edit = { from: caret, to: caret, insert: ' ' };
    expect(trackedEdits(text, [edit], context(ada)).changes).toEqual([]);
    const typed = tracked(text, { ...edit, insert: ' Again' });
    expect(bodyOf(typed)).toContain('\n-    Again<!--/k3x9-->');
    noCode(typed);
    expectSound('typed', typed);
  });

  it('Track Changes on: a space and a word at the start of an item’s text', () => {
    const text = file('-    Parent\n\n     -    one\n     -    two');
    const from = text.indexOf('two');
    const typed = tracked(text, { from, to: from, insert: ' x' });
    expect(bodyOf(typed)).not.toMatch(/- {5}/);
    expect(newestView(typed).text).toContain('     -    xtwo');
    noCode(typed);
    expectSound('typed', typed);
  });
});
