// A block's type changed where Markdown writes the block in a way a change can't give back (#1601,
// rows `type-indented` and `type-not-a-type`): with Track Changes off the change is made, the
// spaces, the closing #s or the bare `>` going with the old syntax, and tracked, where a unit holds
// it, it is a replacement of the block, which rejecting gives back byte for byte (format §2.6, §3.12).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import type { BlockType } from './format-ops.ts';
import { fineFormat, trackedFormat, untrackedFormat } from './formatting.ts';
import { expectEveryOrderRead, expectWidened } from './oracle.ts';
import { ada, bo, bodyOf, context, expectBlocksAs, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

const block = (to: BlockType) => ({ kind: 'block', to }) as const;

/** The block change at the word `word` with Track Changes off, judged by micromark's blocks. */
function off(text: string, word: string, to: BlockType): string {
  const at = text.indexOf(word);
  const after = applyChanges(
    text,
    untrackedFormat(text, { from: at, to: at }, block(to), { author: ada }),
  );
  expectBlocksAs(`${JSON.stringify(text)} to ${to}`, after, text, block(to), 1);
  return after;
}

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error.message;
    throw error;
  }
  return 'no error';
};

describe("a block's type where its syntax can't be given back (#1601)", () => {
  it('makes the change with Track Changes off', () => {
    for (const [text, word, to, out] of [
      // Indented by spaces, which show nothing.
      ['  One two.\n', 'One', 'h2', '## One two.\n'],
      ['   One two.\n', 'One', 'quote', '> One two.\n'],
      ['Intro.\n\n  One two.\n', 'One', 'ul', 'Intro.\n\n- One two.\n'],
      // A heading's closing #s.
      ['## Title ##\n', 'Title', 'p', 'Title\n'],
      ['## Title ##\n', 'Title', 'h1', '# Title\n'],
      ['# Title #   \n\nText.\n', 'Title', 'quote', '> Title\n\nText.\n'],
      // A quote with no space after its `>`.
      ['>One two.\n', 'One', 'p', 'One two.\n'],
      ['>One\n>two.\n', 'One', 'ul', '- One\ntwo.\n'],
      ['>One\n> two.\n', 'One', 'p', 'One\ntwo.\n'],
    ] as const) {
      expect(off(file(text), word, to), JSON.stringify(text)).toBe(file(out));
    }
  });

  it('is a replacement of the block, tracked, which rejecting gives back', () => {
    // (A quote with no space after its `>` has no unit that holds the replacement: refused.)
    for (const [text, word, to] of [
      ['  One two.\n', 'One', 'h2'],
      ['## Title ##\n', 'Title', 'p'],
      ['## Title ##\n', 'Title', 'h3'],
    ] as const) {
      const before = file(text);
      const at = before.indexOf(word);
      const range = { from: at, to: at };
      // The fine form still can't give the syntax back.
      expect(refusal(() => fineFormat(before, range, block(to), context(ada, ['k3x9'])))).not.toBe(
        'no error',
      );
      const { changes } = trackedFormat(before, range, block(to), context(ada, ['k3x9']));
      const after = expectWidened(JSON.stringify(text), before, changes);
      expect(bodyOf(after), text).toContain('<!--sub k3x9');
    }
  });

  it('keeps the refusal where a mark stands near the indented paragraph, or a tab indents it', () => {
    // The lines after it can read otherwise as the mark is decided.
    let near = file('  One two.\n\nAfter.\n');
    near = applyChanges(
      near,
      trackedEdit(
        near,
        { from: near.indexOf('After'), to: near.indexOf('After'), insert: 'zz ' },
        context(bo, ['bbbb']),
      ),
    );
    const at = near.indexOf('One');
    expect(
      refusal(() => untrackedFormat(near, { from: at, to: at }, block('h2'), { author: ada })),
    ).toMatch(/indented by spaces/);
    const tab = file(' \tOne two.\n');
    expect(
      refusal(() =>
        untrackedFormat(tab, { from: tab.indexOf('One'), to: tab.indexOf('One') }, block('h2'), {
          author: ada,
        }),
      ),
    ).not.toBe('no error');
    // An indented paragraph of more than one line: the lines under it would be read against the
    // new column (` a⏎    - [ ] c` made a numbered item nests the box under it).
    for (const [text, to] of [
      [' a\n    - [ ] c eff\n', 'ol'],
      ['  One\ntwo.\n', 'ol'],
    ] as const) {
      const lines = file(text);
      const at = lines.indexOf(text.trim().slice(0, 1));
      expect(
        refusal(() => untrackedFormat(lines, { from: at, to: at }, block(to), { author: ada })),
        text,
      ).toMatch(/indented by spaces/);
    }
    // A bare `>` or closing #s with a mark in the block after them, whose decisions could read the
    // lines after the new block otherwise.
    for (const [text, word, to] of [
      ['>one\n\n   code\n', 'one', 'ul'],
      ['## Title ##\n\n   code\n', 'Title', 'ul'],
    ] as const) {
      let marked = file(text);
      const code = marked.indexOf('code');
      marked = applyChanges(
        marked,
        trackedEdit(marked, { from: code, to: code, insert: 'zz ' }, context(bo, ['bbbb'])),
      );
      const at = marked.indexOf(word);
      expect(
        refusal(() => untrackedFormat(marked, { from: at, to: at }, block(to), { author: ada })),
        text,
      ).not.toBe('no error');
    }
    // A heading with nothing before its closing #s.
    const empty = file('## ##\n');
    expect(
      refusal(() => untrackedFormat(empty, { from: 1, to: 1 }, block('p'), { author: ada })),
    ).not.toBe('no error');
  });

  it('writes the block soundly or refuses it where its line ends in a hard break, in a list (#1823 review)', () => {
    // A closer can't go after a backslash: on a line of its own, between list items, it would end
    // the list. The base refused these; a write must read as its newest view in every order.
    const shapes = [
      '- item\n\nZed\\\n\n- item\n\nAfter.\n',
      '- item\n\nZed  \n\n- item\n\nAfter.\n',
      '1. item\n\nZed\\\n\n1. item\n',
      '> item\n\nZed\\\n\n> item\n',
      '- item\r\n\r\nZed\\\r\n\r\n- item\r\n',
      '1. item\nZed\\\n\n  indented\n',
    ];
    for (const shape of shapes) {
      let text = file(shape);
      const at = text.indexOf('Zed');
      text = applyChanges(
        text,
        trackedEdit(text, { from: at, to: at, insert: 'zz ' }, context(bo, ['bbbb'])),
      );
      const zed = text.indexOf('Zed');
      for (const to of ['ul', 'ol', 'task', 'quote', 'h2'] as const) {
        const range = { from: zed, to: zed };
        const label = `${JSON.stringify(shape)} to ${to}`;
        let tracked;
        try {
          tracked = trackedFormat(text, range, block(to), context(ada, ['k3x9']));
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
        }
        if (tracked && tracked.changes.length > 0) expectWidened(label, text, tracked.changes);
        let off;
        try {
          off = applyChanges(text, untrackedFormat(text, range, block(to), { author: ada }));
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
        }
        if (off) {
          expectBlocksAs(label, off, text, block(to), 1);
          expectEveryOrderRead(label, off);
        }
      }
    }
    // The review's case is refused tracked, as at the base.
    let text = file('- item\n\nZed\\\n\n- item\n\nAfter.\n');
    text = applyChanges(
      text,
      trackedEdit(
        text,
        { from: text.indexOf('Zed'), to: text.indexOf('Zed'), insert: 'zz ' },
        context(bo, ['bbbb']),
      ),
    );
    const zed = text.indexOf('Zed');
    expect(
      refusal(() =>
        trackedFormat(text, { from: zed, to: zed }, block('ul'), context(ada, ['k3x9'])),
      ),
    ).not.toBe('no error');
  });
});
