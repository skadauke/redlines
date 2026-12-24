// A list item's type, changed and changed back, gives the file back byte for byte (#2477): a wider
// marker moves the lines under the item in with its text, and a narrower one moves them back out,
// so that toggling never walks a sublist into indented code.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, reject, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { asOlderReader } from './format-blocks.ts';
import { readHtml } from './micromark-read.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

const at = (text: string) => {
  const i = text.indexOf('a');
  return { from: i, to: i };
};

const off = (text: string, to: BlockType) =>
  applyChanges(text, untrackedFormat(text, at(text), { kind: 'block', to }, { author: ada }));

const on = (text: string, to: BlockType) =>
  applyChanges(
    text,
    trackedFormat(text, at(text), { kind: 'block', to }, context(ada, ['m2bd', 'n8fx', 'p7qd']))
      .changes,
  );

/** The file after each of six toggles, Numbered first. */
const toggles = (text: string, write: (text: string, to: BlockType) => string, first = 'ol') => {
  const out: string[] = [];
  let now = text;
  for (let i = 0; i < 6; i++) {
    now = write(now, (i % 2 === 0) === (first === 'ol') ? 'ol' : 'ul');
    out.push(now);
  }
  return out;
};

describe('a list item toggled between Numbered and Bulleted (#2477)', () => {
  const rows: [string, string, string][] = [
    // [the bulleted file, the numbered one, what]
    ['- a\n  - b\n', '1. a\n   - b\n', 'a sublist'],
    ['- a\n  - b\n    - c\n      - d\n', '1. a\n   - b\n     - c\n       - d\n', 'three levels'],
    ['- a\n\n  more\n', '1. a\n\n   more\n', 'a continuation paragraph'],
    ['- a\n  ```\n  x\n  ```\n', '1. a\n   ```\n   x\n   ```\n', 'a code fence'],
    ['- a\n  - b\n- c\n', '1. a\n   - b\n- c\n', 'a sibling after it'],
    ['- a\r\n  - b\r\n', '1. a\r\n   - b\r\n', 'CRLF'],
    ['- a\n  - b\nlazy\n', '1. a\n   - b\n lazy\n', 'a lazy line under the sublist'],
    ['- a\n  > q\n  > r\n', '1. a\n   > q\n   > r\n', 'a quote under the item'],
  ];
  for (const [bulleted, numbered, what] of rows) {
    it(`gives the file back, Track Changes off: ${what}`, () => {
      const seen = toggles(bulleted, off);
      expect(seen[0]).toBe(numbered);
      for (const [i, now] of seen.entries())
        expect(now, `toggle ${i + 1}`).toBe(i % 2 ? bulleted : numbered);
    });
    it(`decides to the same files, Track Changes on: ${what}`, () => {
      const written = on(bulleted, 'ol');
      // (Accepted, a closer after a fence leaves its line at the end of the file, as at the Epic.)
      expect(applyChanges(written, acceptAll(written)).trimEnd(), 'accepted').toBe(
        numbered.trimEnd(),
      );
      expect(applyChanges(written, rejectAll(written)), 'rejected').toBe(bulleted);
      // Changed back by its author, the file reads as it was: the change goes (or, where the first
      // was written as a replacement, as with a fence, the replacement's new text is the old file).
      const back = on(written, 'ul');
      expect(applyChanges(back, acceptAll(back)).trimEnd()).toBe(bulleted.trimEnd());
      if (what !== 'a code fence') expect(bodyOf(back)).toBe(bodyOf(bulleted));
      // From the numbered file: the narrower marker moves them out, and back in when rejected.
      // Where a fence ends the lines, its closer has no place after the fence, and the item's
      // replacement, accepted, would leave a line of its own after it, a blank line more at each
      // toggle: the lines stay where they stand, as at the Epic (#2189).
      const narrowed = on(numbered, 'ul');
      expect(applyChanges(narrowed, acceptAll(narrowed)).trimEnd(), 'accepted').toBe(
        what === 'a code fence' ? '- a\n   ```\n   x\n   ```' : bulleted.trimEnd(),
      );
      expect(applyChanges(narrowed, rejectAll(narrowed)), 'rejected').toBe(numbered);
    });
  }

  it('moves them back by the width of `10. `', () => {
    expect(off('10. a\n    - b\n', 'ul')).toBe('- a\n  - b\n');
    expect(toggles('- a\n  - b\n', off).at(-1)).toBe('- a\n  - b\n');
  });

  it('moves them with a task, whose box is part of its text', () => {
    expect(off('1. a\n   - b\n', 'task')).toBe('- [ ] a\n  - b\n');
  });

  it('moves a quote under the item one past its text with the text, both ways', () => {
    // A quote is no child to the item's sublists (its lines are read at another quote depth), and
    // moves with the text as they do.
    expect(toggles('- a\n   > q\n', off)).toEqual(
      Array.from({ length: 6 }, (_, i) => (i % 2 ? '- a\n   > q\n' : '1. a\n    > q\n')),
    );
  });

  it('leaves a sublist indented by a tab as it was: the wider marker is refused, as before', () => {
    expect(() => off('- a\n\t- b\n', 'ol')).toThrow(EditError);
    // From a numbered item, the tab stays and no space is taken from it.
    expect(off('1. a\n\t- b\n', 'ul')).toBe('- a\n\t- b\n');
  });

  it('keeps a line it can give nothing back from where it is, and walks no further', () => {
    // The lazy line has no space to give back: nothing moves, and the next toggles go back and forth.
    const seen = toggles('1. a\n   - b\nlazy\n', off, 'ul');
    expect(seen.slice(2)).toEqual([seen[0], seen[1], seen[0], seen[1]]);
    expect(seen.every((now) => !/\n {4,}- b/.test(now.replace(/^1\. a\n {4}/, '')))).toBe(true);
  });

  // The mark a narrower marker writes, `was=column=N` wider than the item's marker now, is new in
  // #2477. A Redlines from before it (its `blockUndo` refused that column) reads the list as this
  // one does and accepts the change; it refuses to reject it, and changes nothing (format §2.6).
  for (const [numbered, bulleted] of [
    ['1. a\n   - b\n', '- a\n  - b\n'],
    ['10. a\n    - b\n- c\n', '- a\n  - b\n- c\n'],
    ['1. a\n   - b\n\n   more\n', '- a\n  - b\n\n  more\n'],
  ] as const) {
    it(`is read by a Redlines from before it: ${JSON.stringify(numbered)}`, () => {
      const written = on(numbered, 'ul');
      expect(written).toContain('was=column=');
      const html = readHtml(written);
      asOlderReader(() => {
        expect(readHtml(written), 'reads alike').toBe(html);
        expect(applyChanges(written, accept(written, 'm2bd')), 'accepted').toBe(bulleted);
        expect(applyChanges(written, acceptAll(written)), 'all accepted').toBe(bulleted);
        expect(() => reject(written, 'm2bd'), 'rejected').toThrow(EditError);
        expect(applyChanges(written, rejectAll(written)), 'all rejected: nothing changes').toBe(
          written,
        );
      });
      expect(applyChanges(written, reject(written, 'm2bd')), 'rejected here').toBe(numbered);
    });
  }
});

describe("another person's change under the item (#2480's review)", () => {
  /** `text` with Bo's tracked insertion of `new ` before `word`. */
  const bos = (text: string, word: string) => {
    const i = text.indexOf(word);
    return applyChanges(
      text,
      trackedEdit(text, { from: i, to: i, insert: 'new ' }, context(bo, ['k3x9'])),
    );
  };
  const body = (text: string) => bodyOf(text).trimEnd();

  it.each([
    [
      'in a fence under the item',
      bos('1. a\n   ```\n   b\n   ```\n', 'b'),
      '- <!--fmt m2bd was=ol-->\n  a<!--/m2bd-->\n   <!--sub k3x9 \\x60\\x60\\x60\\n   b\\n   \\x60\\x60\\x60-->\n\n   ```\n   new b\n   ```\n   <!--/k3x9-->',
    ],
    [
      'in a quote under the item',
      bos('1. alpha one\n   > beta two\n   > gamma three\n', 'gamma'),
      '- <!--fmt m2bd was=ol-->\n  alpha one<!--/m2bd-->\n   > beta two<!--sub k3x9 \\n   > -->\n   > new <!--/k3x9-->gamma three',
    ],
  ])(
    '%s: his change stays his and live; the lines stand, as the Epic wrote',
    (_name, doc, wanted) => {
      const after = on(doc, 'ul');
      expect(body(after)).toBe(wanted);
      expect(
        parse(after)
          .marks.map((mark) => mark.id)
          .sort(),
      ).toEqual(['k3x9', 'm2bd']);
      // Accepting Ada's change leaves Bo's pending.
      const accepted = applyChanges(after, accept(after, 'm2bd'));
      expect(parse(accepted).marks.map((mark) => mark.id)).toEqual(['k3x9']);
      expect(body(applyChanges(after, reject(after, 'm2bd')))).toBe(body(doc));
    },
  );

  // The Epic's held replacement (#2325), not refused: the retry of a narrower move is the Epic's
  // write. The family is on #2189.
  it("at the start of the item's text: the Epic's write, never refused", () => {
    const doc = bos('1. a one\n   - beta two\n', 'a one');
    expect(body(on(doc, 'ul'))).toBe(
      '<!--sub m2bd 1. <!-\\-ins k3x9-\\->\\n   new <!-\\-/k3x9-\\->a one\\n   - beta two-->\n- new a one\n   - beta two<!--/m2bd-->',
    );
  });
});

describe("Reject of a narrower change moves back only the lines it moved (#2480's review)", () => {
  it("leaves a line typed short of the marker's text where it is", () => {
    const doc = file('- <!--fmt m2bd was=ol was=column=3-->\n  a\n  - b\n- c<!--/m2bd-->\n', {
      m2bd: 'ada',
    });
    expect(bodyOf(applyChanges(doc, reject(doc, 'm2bd'))).trimEnd()).toBe('1. a\n   - b\n- c');
  });
});
