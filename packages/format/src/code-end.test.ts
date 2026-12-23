// A code block at the end of the document, changed with Track Changes on (#2019, format §3.5 and
// §3.12): the replacement's closer stands alone on the body's last line and takes the line break
// in front of it, so that the views, accepting and rejecting end as the untracked file does.

import { describe, expect, it } from 'vitest';
import { suggestReplace } from './agent.ts';
import { applyChanges } from './changes.ts';
import { acceptAll, reject, rejectAll } from './decide.ts';
import { ada, bo, context, everyOrder, expectEveryOrderAlike, exactly } from './test-helpers.ts';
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

// The review of #2310: the rule holds only where the closer could not share the line above it (a
// closing fence, a line of indented code) and the old text ends with no line break; everything else
// reads as before, and the writer's bytes are as they were.
describe('the review of #2310', () => {
  /** `text` with `insert` typed over its last `word` (`at` past its start) by Ada, tracked. */
  const over = (text: string, word: string, insert: string, length = 0, at = 0): string => {
    const from = text.lastIndexOf(word) + at;
    return applyChanges(
      text,
      trackedEdit(
        text,
        { from, to: from + length, insert },
        context(ada, ['k3x9', 'm4n5', 'p6q7']),
      ),
    );
  };

  it('C1: a code block with more than one final line break keeps them all', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const final of [eol + eol, eol + eol + eol]) {
        const before = ['```', 'apples pears', '```'].join(eol) + final;
        expectEnds(over(before, 'apples', 'x'), before.replace('apples', 'xapples'), before);
      }
    }
  });

  it('C1: a fence never closed keeps the final line break the file had', () => {
    const file = over('```\napples pears\n', 'apples', 'x');
    expect(newestView(file).text).toMatch(/\n$/);
    expect(applyChanges(file, acceptAll(file))).toMatch(/\n$/);
  });

  it('C2: a Return typed at the end of a replacement that ends the document is kept', () => {
    // A paragraph and a heading. An item at the end reads with a line break too many on the Epic too
    // (the writer's split there, not a closer that took its line break), which is older than #2310.
    for (const before of ['apples pears\n', '# apples pears\n']) {
      const want = before.replace('pears', 'plums\n');
      expectEnds(over(before, 'pears', 'plums\n', 5), want, before);
    }
  });

  it("C3: an agent's replacement in indented code at the end is written, not refused", () => {
    const before = '# Plan\n\n    make all\n    make test\n';
    const file = applyChanges(
      before,
      suggestReplace(before, 'make test', 'make check', context(ada, ['k3x9'])).changes,
    );
    expectEnds(file, before.replace('make test', 'make check'), before);
  });

  it("C3: a letter after another person's replacement of indented code is written", () => {
    const before = '    apples pears\n\n';
    const theirs = typed(before, 'pears', 'ripe ', bo, ['b2c4']);
    const file = over(theirs, 'pears', 'x', 0, 5);
    expectEnds(file, '    apples ripe pearsx\n\n', before);
  });

  it('C3: a Return in a replacement of indented code that ends the document is written: known, the orders differ by a trailing line break (#2318)', () => {
    // Ada's own, and Bo's. Every order reads alike as CommonMark reads it, and the newest view and
    // Accept All are the Return made with Track Changes off; only the run of line breaks at the
    // file's end differs by the order of deciding the two (#2318 places the inner closer).
    for (const final of ['', '\n']) {
      for (const who of [ada, bo]) {
        const before = `    apples pears${final}`;
        const theirs = typed(before, 'pears', 'ripe ', who, ['b2c4']);
        const label = `${who.handle} ${JSON.stringify(final)}`;
        const file = over(theirs, 'pears', '\n');
        const off = `    apples ripe \npears${final}`;
        expect(newestView(file).text.replace(/\n+$/, ''), label).toBe(off.replace(/\n+$/, ''));
        expect(applyChanges(file, rejectAll(file)), label).toBe(before);
        expectEveryOrderAlike(label, file);
        const bytes = everyOrder(file, exactly).outcomes;
        const trimmed = [...bytes.values()].map(
          (results) => new Set([...results].map((text) => text.replace(/\n+$/, ''))).size,
        );
        expect(
          trimmed.every((size) => size === 1),
          label,
        ).toBe(true);
      }
    }
  });

  it('C5: rejecting in a file that an older build wrote there still works', () => {
    const old =
      '<!--sub b2c4     apples pears-->\n\n<!--sub k3x9     apples ripe pears-->\n\n    apples ripe \npears\n<!--/k3x9-->\n<!--/b2c4-->\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace, email: ada@example.org}\n  bo: {name: Bo Chen, email: bo@example.org}\nmarks:\n  b2c4: {by: bo, at: 2026-10-31T09:00Z}\n  k3x9: {by: ada, at: 2026-10-31T09:00Z}\n-->\n';
    expect(() => applyChanges(old, reject(old, 'k3x9'))).not.toThrow();
  });

  it('C4: two closers on one line after a definition read alike in every order', () => {
    const theirs = typed('![a][pic]\n\n[pic]: picture.png\n', 'ure.png', 'x', bo, ['b2c4']);
    const at = theirs.lastIndexOf('png') + 2;
    const file = applyChanges(
      theirs,
      trackedEdit(theirs, { from: at, to: at + 1, insert: '' }, context(ada, ['k3x9'])),
    );
    expect(file).toMatch(/\n<!--\/k3x9--><!--\/b2c4-->\n\n<!-- redlines/);
    expectEveryOrderAlike('every order', file, exactly);
  });
});
