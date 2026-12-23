// Another person's insertion at the start of a callout's body, its opener alone on the line under
// the opening fence (format §9.4, #2268), and an edit of the author's next to it (#2286, second
// look). In the opener's run (its line, the blank line under it, the white space and quote markers
// in front of its text, and that text's start) the edit is written as before #2286: a plain
// insertion there would be moved to the start of the text, so that the newest text would not be
// the edit, and once it was rejected their opener would start the line, which can't be written.
// And an edit that takes in the closing fence of such a div, or the line break after it, is written
// as before too, asked about where it was: the new reading of the fences would let it be widened
// with their opener held in the author's replacement.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { withoutFenceStarts } from './div-ends.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import type { TextChange } from './types.ts';

/** Each place, with the line under the fence: Bo's opener alone, a blank line, his text. */
const SHAPES: [string, string][] = [
  [
    'the top level',
    'Intro.\n\n::: {.callout-note}\n<!--ins b2cd-->\n\nHi<!--/b2cd--> there.\n:::\n\nAfter.\n',
  ],
  [
    'a quote',
    '> Intro.\n>\n> ::: {.callout-note}\n> <!--ins b2cd-->\n>\n> Hi<!--/b2cd--> there.\n> :::\n\nAfter.\n',
  ],
  [
    'a nested quote',
    '> > Intro.\n> >\n> > ::: {.callout-note}\n> > <!--ins b2cd-->\n> >\n> > Hi<!--/b2cd--> there.\n> > :::\n\nAfter.\n',
  ],
  [
    'a loose item',
    '- Intro.\n\n  ::: {.callout-note}\n  <!--ins b2cd-->\n\n  Hi<!--/b2cd--> there.\n  :::\n\n- Next.\n',
  ],
];

/** The file Ada's tracked edit writes, or the words it is refused with. */
const write = (doc: string, edit: TextChange): string =>
  withDialect('pandoc', () => {
    try {
      const { changes } = trackedEdits(doc, [edit], context(ada, ['k3x9'], { dialect: 'pandoc' }));
      return applyChanges(doc, changes);
    } catch (error) {
      if (error instanceof EditError) return `refused: ${error.message}`;
      throw error;
    }
  });

/** The same, as it was written before #2286 (and #2268): the line under a fence no block's start. */
const before = (doc: string, edit: TextChange) => withoutFenceStarts(() => write(doc, edit));

/** The file the edit writes with Track Changes off, or the words it is refused with. */
const writeOff = (doc: string, edit: TextChange): string => {
  try {
    return applyChanges(doc, untrackedEdit(doc, edit, { author: ada, dialect: 'pandoc' }));
  } catch (error) {
    if (error instanceof EditError) return `refused: ${error.message}`;
    throw error;
  }
};

describe('an edit beside another person’s opener alone under a fence', () => {
  for (const [shape, body] of SHAPES) {
    const doc = file(body, { b2cd: 'bo' });
    const opener = doc.indexOf('<!--ins b2cd-->');
    const run = doc.lastIndexOf('\n', opener) + 1;
    const text = doc.indexOf('Hi<!--/b2cd');

    it(`${shape}: a letter in the opener's run is written as before #2286`, () => {
      for (let at = run; at <= text; at++) {
        if (at > opener && at < opener + '<!--ins b2cd-->'.length) continue;
        const edit = { from: at, to: at, insert: 'Q' };
        const written = write(doc, edit);
        expect(written, `${shape}, at ${JSON.stringify(doc.slice(at - 4, at))}‸`).toBe(
          before(doc, edit),
        );
        // Never Ada's own opener alone under the fence, in front of Bo's text.
        expect(written).not.toContain('<!--ins k3x9-->\n');
      }
    });

    it(`${shape}: with Track Changes off, an edit in the opener's run is written as before`, () => {
      for (let at = run; at <= text; at++) {
        if (at > opener && at < opener + '<!--ins b2cd-->'.length) continue;
        for (const edit of [
          { from: at, to: at, insert: 'Q' },
          { from: at, to: at + 1, insert: '' },
        ]) {
          const written = writeOff(doc, edit);
          expect(written, `${shape}, ${JSON.stringify(edit)}`).toBe(
            withoutFenceStarts(() => writeOff(doc, edit)),
          );
          // Written, it is sound in pandoc's reading too.
          if (!written.startsWith('refused: '))
            withDialect('pandoc', () => expectSound(`${shape}, ${JSON.stringify(edit)}`, written));
        }
      }
    });

    it(`${shape}: joining the closing fence to what follows is written as before #2286`, () => {
      const close = doc.indexOf(':::\n\n', text);
      for (const at of [close + 3, close + 4]) {
        const edit = { from: at, to: at + 1, insert: '' };
        expect(write(doc, edit), `${shape}, at ${at - close}`).toBe(before(doc, edit));
      }
    });
  }
});
