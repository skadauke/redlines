// Spaces typed at the start of a list item's text (format §3.2, #1565). One to four spaces after a
// marker are the marker's own, and five or more make the item's text indented code: every writer
// keeps the spaces an edit starts with only as far as they leave four after the marker, and writes
// nothing for an edit that is nothing but those spaces. Judged by micromark 4.0.2 with GFM.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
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
  // Item lines whose marker has white space after it already: the spaces the edit starts with are
  // left out (each would move the column the item's text starts at), and so is an edit of nothing
  // else.
  const cases: [string, string, string][] = [
    ['-    ‸', ' ', '-    '],
    ['-    ‸', ' Again', '-    Again'],
    ['-    one\n-    ‸', ' ', '-    one\n-    '],
    ['-    a\n     -    two\n     -    ‸', '  three', '-    a\n     -    two\n     -    three'],
    ['-    ‸abc', ' ', '-    abc'],
    ['-    ‸abc', ' x', '-    xabc'],
    ['- ‸abc', '     x', '- xabc'],
    ['- ‸abc', ' ', '- abc'],
    ['-  ‸  abc', ' ', '-    abc'],
    ['1.   ‸', '  a', '1.   a'],
    ['> -    ‸', ' a', '> -    a'],
    ['- -    ‸', ' a', '- -    a'],
    ['* [ ] a\n*    ‸', ' b', '* [ ] a\n*    b'],
    // The item's own list under it stays at the column its text starts at (#1611's review).
    ['-   a\n-   ‸\n\n    -  child', ' b', '-   a\n-   b\n\n    -  child'],
    // A tab after the marker is its white space as well.
    ['-\t‸', '  x', '-\tx'],
    // A file with CR line breaks only.
    ['a\r\r-    ‸', ' x', 'a\r\r-    x'],
  ];
  for (const [body, insert, want] of cases) {
    it(`${JSON.stringify(body)} + ${JSON.stringify(insert)}, Track Changes off`, () => {
      const { text, edit } = at(body, insert);
      const written = untracked(text, edit);
      expect(written).toBe(want);
      noCode(written);
    });
  }

  // A bare marker needs one space before its text, and keeps one of those typed.
  it('keeps one space after a bare marker', () => {
    const one = at('- a\n-‸', ' b');
    expect(itemStartSpaces(one.text, one.edit)).toEqual(one.edit);
    expect(untracked(one.text, one.edit)).toBe('- a\n- b');
    const more = at('- a\n-‸', '     b');
    expect(untracked(more.text, more.edit)).toBe('- a\n- b');
    noCode(untracked(more.text, more.edit));
  });

  // A selection from an item's text into the next item, replaced by a space and a word.
  it('a replacement that reaches into the next item', () => {
    const text = '-    abc\n-    def';
    const edit = { from: text.indexOf('abc'), to: text.length, insert: ' x' };
    expect(untracked(text, edit)).toBe('-    x');
  });

  // Anywhere but an item's start, the spaces are text as typed.
  const asTyped: string[] = [
    '```\n-    ‸\n```',
    'Text\n\n        -    ‸code',
    '<!-- note\n-    ‸\n-->',
    '<div>\n-    ‸\n</div>',
    '- a\n\n  <section>\n  -    ‸\n  </section>',
    '---\ntitle: x\n-    ‸\n---\n\nText',
    'a -    ‸',
    '-    a‸',
    '- a\n\n    ‸more',
    'Intro\r\rSome text‸ here',
    'Intro\r\n\r\nSome\rtext‸ here',
    'Some text‸ here',
    '- Some text‸ here',
  ];
  for (const body of asTyped) {
    it(`${JSON.stringify(body)}: the spaces as typed`, () => {
      const { text, edit } = at(body, ' ');
      expect(itemStartSpaces(text, edit)).toEqual(edit);
      expect(untracked(text, edit)).toBe(applyChanges(text, [edit]));
      // With Track Changes on, the writer's own rules decide (front matter and HTML lines take no
      // tracked change yet); this rule only stays out of the way, and never throws.
      try {
        trackedEdits(text, [edit], context(ada, ['k3x9']));
      } catch (error) {
        expect(error).toBeInstanceOf(EditError);
      }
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

// #1639: a deletion from the start of an item's text leaves the space after it there, where it
// moves the column the text starts at (to code, after four spaces). The deletion takes it too.
describe('deleting the first word of an item’s text (#1639)', () => {
  const rows: [body: string, word: string, insert: string, untracked: string][] = [
    ['-    a\n     -    two words', 'two', '', '-    a\n     -    words'],
    ['-    two words', 'two', '', '-    words'],
    ['- two words', 'two', '', '- words'],
    ['-    two words', 'two', ' ', '-    words'],
    ['1.   two  words', 'two', '', '1.   words'],
    ['> -    two words', 'two', '', '> -    words'],
  ];
  for (const [body, word, insert, want] of rows) {
    it(`${JSON.stringify(body)}, ${JSON.stringify(word)} → ${JSON.stringify(insert)}`, () => {
      const from = body.indexOf(word);
      const edit = { from, to: from + word.length, insert };
      const off = untracked(body, edit);
      expect(off).toBe(want);
      noCode(off);
      const text = file(body);
      const at = text.indexOf(word);
      const on = tracked(text, { from: at, to: at + word.length, insert });
      noCode(on);
      expect(newestView(on).text.trimEnd()).toBe(want);
      expectSound('on', on);
    });
  }

  // A deletion that ends on a later line leaves that line's indentation alone: it is the next
  // block's, and an indented code block there stays code.
  const blocks: [body: string, deleted: string][] = [
    ['- one\n\n      code\n', 'one\n\n'],
    ['1. one\n\n       code\n', 'one\n\n'],
    // Tabs for the indentation.
    ['- one\n\n\t\tcode\n', 'one\n\n'],
  ];
  for (const [body, deleted] of blocks) {
    it(`${JSON.stringify(body)}, ${JSON.stringify(deleted)} deleted keeps the code`, () => {
      const edit = {
        from: body.indexOf(deleted),
        to: body.indexOf(deleted) + deleted.length,
        insert: '',
      };
      expect(micromark(body)).toContain('<pre>');
      const off = untracked(body, edit);
      expect(micromark(off), off).toContain('<pre>');
      const text = file(body);
      const at = text.indexOf(deleted);
      const on = tracked(text, { from: at, to: at + deleted.length, insert: '' });
      expect(micromark(newestView(on).text), on).toContain('<pre>');
      expectSound('on', on);
    });
  }

  // A lazy line (no blank line before it) is the item's text, not code, however far it is indented.
  for (const eol of ['\n', '\r\n']) {
    it(`a lazy line stays text${eol === '\n' ? '' : ' (CRLF)'}`, () => {
      const body = `- one${eol}        lazy${eol}`;
      const deleted = `one${eol}`;
      const from = body.indexOf(deleted);
      const off = untracked(body, { from, to: from + deleted.length, insert: '' });
      noCode(off);
      expect(newestView(off).text.trimEnd()).toBe('- lazy');
      const text = file(body);
      const at = text.indexOf(deleted);
      const on = tracked(text, { from: at, to: at + deleted.length, insert: '' });
      noCode(on);
      expect(newestView(on).text.trimEnd()).toBe('- lazy');
      expectSound('on', on);
    });
  }

  // Only the marker's own padding selected: nothing of the text goes, so no more than it goes.
  it('a selection of only spaces after the marker takes only those', () => {
    const body = '-    two words';
    const edit = { from: 2, to: 3, insert: '' };
    expect(itemStartSpaces(body, edit)).toEqual(edit);
  });

  it('a word that is not the first is deleted as it is', () => {
    const body = '-    two words';
    const from = body.indexOf('words');
    const edit = { from, to: from + 5, insert: '' };
    expect(itemStartSpaces(body, edit)).toEqual(edit);
  });

  // A tab after the marker is its white space as well: spaces typed after it are left out.
  it('a tab after the marker, then spaces and a word', () => {
    const { text, edit } = at('-\t‸', '  x');
    expect(untracked(text, edit)).toBe('-\tx');
    const tracking = file('- a\n-\tb');
    const after = tracking.indexOf('\tb') + 1;
    const on = tracked(tracking, { from: after, to: after, insert: '  ' });
    expect(newestView(on).text.trimEnd()).toBe('- a\n-\tb');
  });
});
