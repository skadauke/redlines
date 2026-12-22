// A code block at the end of the document, changed with Track Changes on (#2019, format §3.5 and
// §3.12): the replacement's closer stands alone on the body's last line and takes the line break
// in front of it, so that the views, accepting and rejecting end as the untracked file does.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { ada, bo, context, expectEveryOrderAlike, exactly } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView } from './views.ts';

/** Types `insert` in front of the last `word` of `text` as `author`, Track Changes on. */
function typed(text: string, word: string, insert: string, author = ada, ids = ['k3x9']): string {
  const at = text.lastIndexOf(word);
  return applyChanges(text, trackedEdit(text, { from: at, to: at, insert }, context(author, ids)));
}

/** The four ends of a tracked file: as `newest` and `original` say, whichever way it is read. */
function expectEnds(file: string, newest: string, original: string): void {
  expect(newestView(file).text).toBe(newest);
  expect(applyChanges(file, acceptAll(file))).toBe(newest);
  expect(originalView(file).text).toBe(original);
  expect(applyChanges(file, rejectAll(file))).toBe(original);
  expectEveryOrderAlike('every order', file, exactly);
}

describe('a code block at the end of the document, a letter typed in it', () => {
  const blocks = {
    backticks: '```\napples pears\n```',
    'a tilde fence with an info string': '~~~ js\napples pears\n~~~',
    'indented code': '    apples pears',
    'a paragraph above': 'Some words.\n\n```\napples pears\n```',
  };
  for (const [name, block] of Object.entries(blocks)) {
    for (const [eol, final] of [
      ['\n', '\n'],
      ['\n', ''],
      ['\r\n', '\r\n'],
      ['\r\n', ''],
    ] as const) {
      it(`${name}, ${eol === '\n' ? 'LF' : 'CRLF'}, ${final ? 'a final line break' : 'none'}: reads as the untracked file`, () => {
        const before = block.replaceAll('\n', eol) + final;
        const file = typed(before, 'apples', 'x');
        // Alone on its line (a file of one line has no line break to follow: it is written in LF).
        expect(file).toMatch(/\n<!--\/k3x9-->/);
        expectEnds(file, before.replace('apples', 'xapples'), before);
      });
    }
  }

  it('in a file that has a ledger already', () => {
    const before = typed('Some words.\n\n```\napples pears\n```\n', 'words', 'kind ', bo, ['b2c4']);
    const file = typed(before, 'apples', 'x');
    expect(newestView(file).text).toBe('Some kind words.\n\n```\nxapples pears\n```\n');
    expect(originalView(file).text).toBe('Some words.\n\n```\napples pears\n```\n');
    expectEveryOrderAlike('every order', file, exactly);
  });

  it('in a block another person replaced: both closers alone at the end, every order alike', () => {
    const theirs = typed('```\napples pears\n```\n', 'pears', 'ripe ', bo, ['b2c4']);
    const file = typed(theirs, 'apples', 'x');
    expect(file).toMatch(/```\n<!--\/k3x9-->\n<!--\/b2c4-->\n\n<!-- redlines/);
    expectEnds(file, '```\nxapples ripe pears\n```\n', '```\napples pears\n```\n');
  });
});

describe('what the rule leaves as it was', () => {
  it('a code block with text after it: the closer stands in the blank line, which stays', () => {
    const before = '```\napples pears\n```\n\nMore words.\n';
    expectEnds(typed(before, 'apples', 'x'), before.replace('apples', 'xapples'), before);
  });

  it("an insertion's closer alone on the last line: the line break in front of it is inserted text", () => {
    const file = '<!--ins k3x9-->More\n<!--/k3x9-->';
    expect(newestView(file).text).toBe('More\n');
    expect(originalView(file).text).toBe('');
  });
});
