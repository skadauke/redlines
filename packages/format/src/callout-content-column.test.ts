// Text typed under a callout's opening fence is a plain insertion with its opener alone on the line
// only at the line's content column, and not where the body starts with, or becomes, a heading
// (#2268, the review of #2286): inside the container prefix, before a body's bullet, and at a
// heading, the edit is written as before, and its newest view is the edit.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { divFenceLines } from './div-ends.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { UNTRACKED_SELF_CHECK, untrackedEdit } from './untracked.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';

/** A body, the needle the edit is put at (its first character), how far past it, and the text. */
const ROWS: [string, string, string, number, string][] = [
  [
    'in a quote, between `>` and its space',
    '> Intro.\n>\n> ::: {.callout-note}\n> Body.\n> :::',
    '> Body.',
    1,
    'Q',
  ],
  [
    'in a quote, before `>`',
    '> Intro.\n>\n> ::: {.callout-note}\n> Body.\n> :::',
    '> Body.',
    0,
    'Q',
  ],
  [
    'in an item, at column 0',
    '- Intro.\n\n  ::: {.callout-note}\n  Body.\n  :::',
    '  Body.',
    0,
    'Q',
  ],
  [
    'in an item, inside its indent',
    '- Intro.\n\n  ::: {.callout-note}\n  Body.\n  :::',
    '  Body.',
    1,
    'Q',
  ],
  [
    'a line break before a body’s bullet',
    '- Intro.\n\n  ::: {.callout-note}\n  - one\n  - two\n  :::\n\n- Next.',
    '- one',
    0,
    '\n',
  ],
  ['a letter before a body’s bullet', '::: {.callout-note}\n- one\n- two\n:::', '- one', 0, 'Q'],
  ['before a body’s quote', '::: {.callout-note}\n> one\n:::', '> one', 0, 'Q'],
  ['a heading pasted into an empty callout', '::: {.callout-note}\n\n:::', '\n:::', 0, '## Tip'],
  ['`#` typed into an empty callout', '::: {.callout-note}\n\n:::', '\n:::', 0, '#'],
  ['`## ` typed in front of the body', '::: {.callout-note}\nBody.\n:::', 'Body.', 0, '## '],
  ['a letter in front of a heading', '::: {.callout-note}\n## Tip\n\nBody.\n:::', '## Tip', 0, 'Q'],
];

/** Whether the file has an opener alone on a line right in front of a heading's line. */
const openerOverHeading = (text: string) =>
  /^[ \t>]*<!--(?:ins|sub|del) [a-z0-9]{4}[^>]*-->\r?\n(?:[ \t>]*\r?\n)?[ \t>]*#{1,6}[ \t]/m.test(
    text,
  );

describe('text typed under a callout’s fence, not at its content column or at a heading (#2286)', () => {
  for (const [name, body, needle, past, insert] of ROWS) {
    it(name, () => {
      withDialect('pandoc', () => {
        const before = file(`Intro.\n\n${body}\n\nAfter.`);
        const at = before.indexOf(needle, before.indexOf(':::')) + past;
        const edit: TextChange = { from: at, to: at, insert };
        let after: string;
        try {
          after = applyChanges(
            before,
            trackedEdits(
              before,
              [edit],
              context(ada, ['k3x9', 'w8nn', 'p5qm'], { dialect: 'pandoc' }),
            ).changes,
          );
        } catch (error) {
          expect(error, 'refused with a reason').toBeInstanceOf(EditError);
          return;
        }
        const label = JSON.stringify(bodyOf(after));
        // The newest view is the edit, as typed where it was typed.
        // (but for blank lines and spaces at line ends, which a widened write may leave otherwise).
        const tidy = (t: string) =>
          bodyOf(t)
            .replace(/[ \t]+$/gm, '')
            .replace(/\n{3,}/g, '\n\n')
            .trimEnd();
        expect(tidy(newestView(after).text), label).toBe(tidy(applyChanges(before, [edit])));
        expectSound(label, after);
        expect(openerOverHeading(bodyOf(after)), `${label}: no line in front of a heading`).toBe(
          false,
        );
      });
    });
  }
});

describe('the fences the judge reads (#2286)', () => {
  it('are no lines inside a marker’s payload, the ledger or an HTML comment', () => {
    withDialect('pandoc', () => {
      const text = file(
        '<!--sub fb37 ::::: {.outer}\n::: {.panel-tabset}\nx\n:::\n-->\n\nb\n<!--/fb37-->\n' +
          'a-b\n:::::\n\n<!--\n::: {.note}\n-->\n\n::::: {.outer}\nBody.\n:::::',
        { fb37: 'ada' },
      );
      const lines = divFenceLines(text).map((range) => text.slice(range.from, range.to));
      expect(lines.toSorted()).toEqual([':::::', '::::: {.outer}']);
      expect(divFenceLines(text).every((range) => range.from > text.indexOf('Body.') - 20)).toBe(
        true,
      );
    });
  });
});

describe('the opening fences the judge reads (#2286)', () => {
  for (const [line, fence] of [
    ['::: {.callout-note}', true],
    ['::: callout-note', true],
    [':::: {.columns} ::::', true],
    ['::: {.callout-note} trailing words', false],
    [':::<!--/k3x9-->beta', false],
    ['::: two words', false],
  ] as const) {
    it(`${line}: ${fence ? 'a fence' : 'text'}`, () => {
      withDialect('pandoc', () => {
        const text = `Intro.\n\n${line}\nBody.\n:::\n`;
        expect(divFenceLines(text).length).toBe(fence ? 2 : 0);
      });
    });
  }
});

describe('an untracked edit that would make the rest of the file code (#2286)', () => {
  it('is refused in words that name no change where there is none', () => {
    withDialect('pandoc', () => {
      const text = file('Intro.\n\n::: {.callout-note}\n```\nx\n```\n:::\n\nAfter.');
      const at = text.indexOf('}\n```') + 1;
      expect(() =>
        untrackedEdit(
          text,
          { from: at, to: at + 1, insert: '' },
          { author: ada, dialect: 'pandoc' },
        ),
      ).toThrow(UNTRACKED_SELF_CHECK);
      expect(UNTRACKED_SELF_CHECK).not.toMatch(/those changes/);
    });
  });
});
