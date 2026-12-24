// @vitest-environment happy-dom
// Shift-Return, Return at the end of an HTML block, and the Option variants (design:
// block editing, "Shift-Return" and "Code, tables, front matter, HTML blocks and rules"; Return in a
// table cell is `table/cell-edit.test.ts`), with
// Track Changes off and on. A hard break is a backslash and a line break.
import { describe } from 'vitest';
import { type Script, scriptRows, type Step } from './script.ts';

interface Row {
  name: string;
  doc: string;
  keys: Step[];
  others?: string;
  dialect?: Script['dialect'];
  off: Script['expect'];
  on: Script['expect'];
  skipOff?: Script['skip'];
  skipOn?: Script['skip'];
}

/** Each row with Track Changes off and on. */
const both = (rows: Row[]): Script[] =>
  rows.flatMap((row) => [
    {
      name: `${row.name}, Track Changes off`,
      doc: row.doc,
      keys: row.keys,
      tc: false,
      expect: row.off,
      ...(row.others ? { others: row.others } : {}),
      ...(row.dialect ? { dialect: row.dialect } : {}),
      ...(row.skipOff ? { skip: row.skipOff } : {}),
    },
    {
      name: `${row.name}, Track Changes on`,
      doc: row.doc,
      keys: row.keys,
      tc: true,
      expect: row.on,
      ...(row.others ? { others: row.others } : {}),
      ...(row.dialect ? { dialect: row.dialect } : {}),
      ...(row.skipOn ? { skip: row.skipOn } : {}),
    },
  ]);

/** The same text and caret in both modes. */
const same = (caret: string) => ({ off: { caret }, on: { caret } });

/** The design's: Backspace right after a Return over a selection joins, the text stays deleted. */
const SELECTION_TAKE_BACK =
  'Backspace right after a Return over a selection joins the blocks again and leaves the deleted text deleted';

describe('Shift-Return', () => {
  scriptRows(
    both([
      {
        name: "in the middle of a paragraph's text: a hard line break",
        doc: 'One ‸two.',
        keys: ['Shift-Enter'],
        off: { file: 'One \\⏎two.', caret: 'One \\⏎‸two.' },
        on: { caret: 'One <split>\\⏎‸two.' },
      },
      {
        name: 'in the middle of a list item: the next line at the text column',
        doc: '- One ‸two.',
        keys: ['Shift-Enter'],
        off: { caret: '- One \\⏎  ‸two.' },
        on: { caret: '- One <split>\\⏎  ‸two.' },
      },
      {
        name: "in the middle of a quote: the next line takes the quote's marker",
        doc: '> One ‸two.',
        keys: ['Shift-Enter'],
        off: { caret: '> One \\⏎> ‸two.' },
        on: { caret: '> One <split>\\⏎> ‸two.' },
      },
      {
        name: "at the end of a paragraph's text: an empty line, the caret on it",
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter'],
        off: { file: 'One two.⏎⏎Next.', caret: 'One two.\\⏎‸·⏎⏎Next.' },
        on: { file: 'One two.⏎⏎Next.', caret: 'One two.<ins><split>\\⏎‸·</ins>⏎⏎Next.' },
      },
      {
        name: "at the start of an item's second paragraph: an empty paragraph above, no new item (#621)",
        doc: '- a⏎⏎  ‸b',
        keys: ['Shift-Enter'],
        // With Track Changes on, the same: the empty paragraph's lines go in at the end of the
        // item's first paragraph, as blank lines, no split (#2003).
        ...same('- a⏎⏎  ⏎⏎  ‸b'),
      },
      {
        name: 'the same under a code fence, and with Return (#621)',
        doc: '- a⏎⏎  ```⏎  x⏎  ```⏎  ‸b',
        keys: ['Enter'],
        // Track Changes on too: the lines that open the empty paragraph go in as they are, since the
        // file never gets them (#2003).
        ...same('- a⏎⏎  ```⏎  x⏎  ```⏎  ⏎⏎  ‸b'),
      },
      {
        // Delete then takes the empty paragraph's line break and the item's text out, as a deletion
        // (#2088's review): rejected, one blank line more than before, which reads alike.
        name: 'the same, Return under a code fence, then Delete',
        doc: '- a⏎⏎  ```⏎  x⏎  ```⏎  ‸b',
        keys: ['Enter', 'Delete'],
        off: { file: '- a⏎⏎  ```⏎  x⏎  ```⏎  ' },
        on: {
          newest: '- a⏎⏎  ```⏎  x⏎  ```⏎',
          original: '- a⏎⏎  ```⏎  x⏎  ```⏎⏎  b',
        },
      },
      {
        name: 'in a list item, at its end: an empty line at the text column',
        doc: '- One two.‸⏎⏎Next.',
        keys: ['Shift-Enter'],
        off: { file: '- One two.⏎⏎Next.', caret: '- One two.\\⏎  ‸·⏎⏎Next.' },
        on: { file: '- One two.⏎⏎Next.', caret: '- One two.<ins><split>\\⏎  ‸·</ins>⏎⏎Next.' },
      },
      {
        name: 'in a quote, at its end: an empty line after the quote marker',
        doc: '> One two.‸⏎⏎Next.',
        keys: ['Shift-Enter'],
        off: { file: '> One two.⏎⏎Next.', caret: '> One two.\\⏎> ‸·⏎⏎Next.' },
        on: { file: '> One two.⏎⏎Next.', caret: '> One two.<ins><split>\\⏎> ‸·</ins>⏎⏎Next.' },
      },
      // #2021: in an empty item a line break in the item, the marker given its space.
      {
        name: 'in an empty item: an empty line in the item, the file as it was (#2021)',
        doc: '- one⏎-‸⏎- two',
        keys: ['Shift-Enter'],
        off: { file: '- one⏎-⏎- two', caret: '- one⏎- \\⏎  ‸·⏎- two' },
        on: { file: '- one⏎-⏎- two', caret: '<sub - one⏎-⏎- two>⏎- one⏎- \\⏎  ‸·⏎- two</sub>' },
      },
      {
        // The empty line's take-back is the break and the line: the marker keeps the space it was
        // given, an empty item as the bare marker was (with Track Changes on, in the list's
        // replacement, which reads as the list did).
        name: 'in an empty item, a letter, then Backspace: the empty line again (#2021)',
        doc: '- one⏎-‸⏎- two',
        keys: ['Shift-Enter', { type: 'x' }, 'Backspace'],
        off: { file: '- one⏎- ⏎- two', caret: '- one⏎- \\⏎  ‸·⏎- two' },
        on: {
          file: '<sub - one⏎-⏎- two>⏎- one⏎- ⏎- two</sub>',
          caret: '<sub - one⏎-⏎- two>⏎- one⏎- \\⏎  ‸·⏎- two</sub>',
        },
      },
      {
        name: 'in an empty item, Return on the empty line (#2021)',
        doc: '- one⏎-‸⏎- two',
        keys: ['Shift-Enter', 'Enter'],
        // Return takes the line break back, and leaves the list from the empty item (#2004).
        off: { file: '- one⏎-⏎- two', caret: '- one⏎⏎‸⏎⏎- two' },
        on: { file: '- one⏎-⏎- two', caret: '<sub - one⏎-⏎- two>⏎- one⏎⏎‸⏎⏎- two</sub>' },
      },
      {
        name: 'in an empty task with its space: the box kept (#2021)',
        doc: '- [ ] one⏎- [ ] ‸⏎- [ ] two',
        keys: ['Shift-Enter', { type: 'x' }],
        off: { file: '- [ ] one⏎- [ ] \\⏎  x⏎- [ ] two' },
        on: { newest: '- [ ] one⏎- [ ] \\⏎  x⏎- [ ] two' },
      },
      {
        // A second ⇧↩ at the end of the item's second line: a third line, its break a backslash. In a
        // task its later lines were in no block, and wrote a soft break; with Track Changes on, before
        // the insertion's closer, Return's new item (#2065's review).
        name: 'in an empty item of a bullet: ⇧↩ x ⇧↩ y, three lines (#2021)',
        doc: '- one⏎-‸⏎- two',
        keys: ['Shift-Enter', { type: 'x' }, 'Shift-Enter', { type: 'y' }],
        off: { file: '- one⏎- \\⏎  x\\⏎  y⏎- two' },
        on: { newest: '- one⏎- \\⏎  x\\⏎  y⏎- two', original: '- one⏎-⏎- two' },
      },
      {
        name: 'in an empty item of a numbered item: ⇧↩ x ⇧↩ y, three lines (#2021)',
        doc: '1. one⏎2.‸⏎3. two',
        keys: ['Shift-Enter', { type: 'x' }, 'Shift-Enter', { type: 'y' }],
        off: { file: '1. one⏎2. \\⏎   x\\⏎   y⏎3. two' },
        on: { newest: '1. one⏎2. \\⏎   x\\⏎   y⏎3. two', original: '1. one⏎2.⏎3. two' },
      },
      {
        name: 'in an empty item of a task: ⇧↩ x ⇧↩ y, three lines (#2021)',
        doc: '- [ ] one⏎- [ ]‸⏎- [ ] two',
        keys: ['Shift-Enter', { type: 'x' }, 'Shift-Enter', { type: 'y' }],
        off: { file: '- [ ] one⏎- [ ] \\⏎  x\\⏎  y⏎- [ ] two' },
        on: {
          newest: '- [ ] one⏎- [ ] \\⏎  x\\⏎  y⏎- [ ] two',
          original: '- [ ] one⏎- [ ]⏎- [ ] two',
        },
      },
      {
        name: 'in an empty item of a task with its space, the last item, in a quote: ⇧↩ x ⇧↩ y, three lines (#2021)',
        doc: '> - [x] one⏎> - [x] ‸',
        keys: ['Shift-Enter', { type: 'x' }, 'Shift-Enter', { type: 'y' }],
        off: { file: '> - [x] one⏎> - [x] \\⏎>   x\\⏎>   y' },
        on: { newest: '> - [x] one⏎> - [x] \\⏎>   x\\⏎>   y', original: '> - [x] one⏎> - [x] ' },
      },
      {
        // With Track Changes on the box's space is in the author's insertion, which the parse reads as no task: the new item reads the box through it (#2065's second look).
        name: 'in an empty task, its box with no space: ⇧↩ x, then Return y, a new task (#2021)',
        doc: '- [ ] one⏎- [ ]‸⏎- [ ] two',
        keys: ['Shift-Enter', { type: 'x' }, 'Enter', { type: 'y' }],
        off: { file: '- [ ] one⏎- [ ] \\⏎  x⏎- [ ] y⏎- [ ] two' },
        on: {
          newest: '- [ ] one⏎- [ ] \\⏎  x⏎- [ ] y⏎- [ ] two',
          original: '- [ ] one⏎- [ ]⏎- [ ] two',
        },
      },
      {
        name: 'in an empty done task in a quote, its box with no space, the last item: ⇧↩ x, Return y (#2021)',
        doc: '> - [x] one⏎> - [x]‸',
        keys: ['Shift-Enter', { type: 'x' }, 'Enter', { type: 'y' }],
        off: { file: '> - [x] one⏎> - [x] \\⏎>   x⏎> - [ ] y' },
        on: { newest: '> - [x] one⏎> - [x] \\⏎>   x⏎> - [ ] y', original: '> - [x] one⏎> - [x]' },
      },
      {
        // The new lines go at the item's text column, after the marker's own spaces: at the marker's width and one, x was a lazy line and y under it, and with Track Changes on the third ⇧↩ made a new item (#2065's second look).
        name: 'in an empty item with two spaces: ⇧↩ x ⇧↩ y ⇧↩ z, at the text column (#2021)',
        doc: '- one⏎-  ‸⏎- two',
        keys: [
          'Shift-Enter',
          { type: 'x' },
          'Shift-Enter',
          { type: 'y' },
          'Shift-Enter',
          { type: 'z' },
        ],
        off: { file: '- one⏎-  \\⏎   x\\⏎   y\\⏎   z⏎- two' },
        on: { newest: '- one⏎-  \\⏎   x\\⏎   y\\⏎   z⏎- two', original: '- one⏎-  ⏎- two' },
      },
      {
        name: 'in an empty numbered item with two spaces: ⇧↩ x ⇧↩ y ⇧↩ z (#2021)',
        doc: '1. one⏎2.  ‸⏎3. two',
        keys: [
          'Shift-Enter',
          { type: 'x' },
          'Shift-Enter',
          { type: 'y' },
          'Shift-Enter',
          { type: 'z' },
        ],
        off: { file: '1. one⏎2.  \\⏎    x\\⏎    y\\⏎    z⏎3. two' },
        on: {
          newest: '1. one⏎2.  \\⏎    x\\⏎    y\\⏎    z⏎3. two',
          original: '1. one⏎2.  ⏎3. two',
        },
      },
      {
        name: 'in an empty task with two spaces after its box, the last item: ⇧↩ x ⇧↩ y ⇧↩ z (#2021)',
        doc: '- [ ] one⏎- [ ]  ‸',
        keys: [
          'Shift-Enter',
          { type: 'x' },
          'Shift-Enter',
          { type: 'y' },
          'Shift-Enter',
          { type: 'z' },
        ],
        off: { file: '- [ ] one⏎- [ ]  \\⏎  x\\⏎  y\\⏎  z' },
        on: { newest: '- [ ] one⏎- [ ]  \\⏎  x\\⏎  y\\⏎  z', original: '- [ ] one⏎- [ ]  ' },
      },
      // A tab after the marker goes to the next tab stop (CommonMark), so the item's text column
      // after `-\t` is 4, not the marker's width and one: there, with Track Changes on, the third
      // ⇧↩ made a new item (#2119).
      ...(
        [
          ['- one⏎-\t‸⏎- two', '-\t', ' \t', '- one', '- two'],
          ['1. one⏎2.\t‸⏎3. two', '2.\t', '  \t', '1. one', '3. two'],
          ['10. one⏎11.\t‸⏎12. two', '11.\t', '   \t', '10. one', '12. two'],
          ['- [ ] one⏎- [ ]\t‸⏎- [ ] two', '- [ ]\t', '  ', '- [ ] one', '- [ ] two'],
          ['> - one⏎> -\t‸⏎> - two', '> -\t', '>  \t', '> - one', '> - two'],
          ['- one⏎-\t‸', '-\t', ' \t', '- one', ''],
          ['- [ ] one⏎-\t[ ]\t‸⏎- [ ] two', '-\t[ ]\t', ' \t', '- [ ] one', '- [ ] two'],
          ['- [ ] one⏎-\t[ ] ‸⏎- [ ] two', '-\t[ ] ', ' \t', '- [ ] one', '- [ ] two'],
        ] as const
      ).flatMap(([doc, marker, cont, above, below]) =>
        ['⏎', '␍⏎'].map((eol) => {
          const after = below ? `⏎${below}` : '';
          const lines = `${above}⏎${marker}\\⏎${cont}x\\⏎${cont}y\\⏎${cont}z${after}`.replaceAll(
            '⏎',
            eol,
          );
          return {
            name: `in an empty item with a tab after its marker, ${JSON.stringify(doc)}${eol === '⏎' ? '' : ', CRLF'}: ⇧↩ x ⇧↩ y ⇧↩ z (#2119)`,
            doc: doc.replaceAll('⏎', eol.replace('␍', '\r')),
            keys: [
              'Shift-Enter',
              { type: 'x' },
              'Shift-Enter',
              { type: 'y' },
              'Shift-Enter',
              { type: 'z' },
            ] as Step[],
            off: { file: lines },
            on: { newest: lines, original: `${above}⏎${marker}${after}`.replaceAll('⏎', eol) },
          };
        }),
      ),
      // In a nested item, one and two levels down: a tab alone after the marker goes on to the
      // item's text column; spaces and a tab mixed keep the one space, where the tracked layer could
      // not write a line at the tab's column (#2145's review: `- a⏎  1.  \t` was refused).
      ...(
        [
          ['- a⏎  -\t‸', 3, '- a⏎  -\t\\⏎   \tx\\⏎   \ty\\⏎   \tz'],
          ['- a⏎  1.\t‸', 3, '- a⏎  1.\t\\⏎    \tx\\⏎    \ty\\⏎    \tz'],
          ['- a⏎  - b⏎    -\t‸', 3, '- a⏎  - b⏎    -\t\\⏎     \tx\\⏎     \ty\\⏎     \tz'],
          ['- a⏎  - b⏎    1.\t‸', 3, '- a⏎  - b⏎    1.\t\\⏎      \tx\\⏎      \ty\\⏎      \tz'],
          ['- a⏎  1.  \t‸', 2, '- a⏎  1.  \t\\⏎     x\\⏎      \ty'],
          ['- a⏎  1)  \t‸', 2, '- a⏎  1)  \t\\⏎     x\\⏎      \ty'],
          ['- a⏎  -\t ‸', 2, '- a⏎  -\t \\⏎    x\\⏎   \t y'],
          ['- a⏎  1.\t ‸', 2, '- a⏎  1.\t \\⏎     x\\⏎     y'],
          ['- a⏎  - b⏎    -  \t‸', 2, '- a⏎  - b⏎    -  \t\\⏎      x\\⏎       \ty'],
          ['- a⏎  - b⏎    1.  \t‸', 2, '- a⏎  - b⏎    1.  \t\\⏎       x\\⏎       y'],
        ] as const
      ).flatMap(([doc, presses, file]) =>
        ['⏎', '␍⏎'].map((eol) => ({
          name: `in an empty nested item, ${JSON.stringify(doc)}${eol === '⏎' ? '' : ', CRLF'}: ⇧↩ and a letter, ${presses} times (#2119)`,
          doc: doc.replaceAll('⏎', eol.replace('␍', '\r')),
          keys: ['x', 'y', 'z']
            .slice(0, presses)
            .flatMap((type): Step[] => ['Shift-Enter', { type }]),
          off: { file: file.replaceAll('⏎', eol) },
          on: {
            newest: file.replaceAll('⏎', eol),
            original: doc.replace('‸', '').replaceAll('⏎', eol),
          },
        })),
      ),
      {
        // A tab in front of a box with no space after it: the next line keeps the one space, since
        // at the tab's column the second ⇧↩ was Return's new item with Track Changes on (#2119).
        name: 'in an empty task with a tab in front of its box and no space after it: ⇧↩ x ⇧↩ y (#2119)',
        doc: '- [ ] one⏎-\t[ ]‸⏎- [ ] two',
        keys: ['Shift-Enter', { type: 'x' }, 'Shift-Enter', { type: 'y' }],
        off: { file: '- [ ] one⏎-\t[ ] \\⏎  x\\⏎ \ty⏎- [ ] two' },
        on: {
          newest: '- [ ] one⏎-\t[ ] \\⏎  x\\⏎ \ty⏎- [ ] two',
          original: '- [ ] one⏎-\t[ ]⏎- [ ] two',
        },
      },
      // At the start of a callout's first line of text: an empty paragraph under the marker, the
      // caret in it, and the callout stays one; a backslash after `[!NOTE]` ended it (#2018). The
      // marker and the text are one paragraph for Markdown: with Track Changes on, what is typed in
      // the empty paragraph is the author's replacement of that paragraph, which reads alike in
      // every order (the script's invariants), and the file is as it was until something is. All of
      // it deleted again, the replacement stays: accepted, the text is a paragraph of its own under
      // the marker, as Track Changes off leaves it, in the same callout.
      ...(
        [
          ['> ', '>', '[!NOTE]'],
          ['> ', '>', '[!note]'],
          ['> ', '>', '[!TIP]'],
          ['> ', '>', '[!IMPORTANT]'],
          ['> ', '>', '[!WARNING]'],
          ['> ', '>', '[!CAUTION]'],
          ['> ', '>', '[!NOTE] A title'],
          ['>', '>', '[!NOTE]'],
          ['> > ', '> >', '[!WARNING]'],
          ['  > ', '  >', '[!TIP]', '- one⏎⏎'],
          ['>   > ', '>   >', '[!NOTE]', '> - one⏎>⏎'],
        ] as const
      ).flatMap(([lead, blank, marker, before = '']) => {
        const start = `${before}${lead}${marker}⏎${lead}`;
        const doc = `${start}‸apples pears`;
        const original = `${start}apples pears`;
        // Emptied, the text stays a paragraph of its own, a blank line under the marker.
        const parted = `${before}${lead}${marker}⏎${blank}⏎${lead}apples pears`;
        const typed = (x: string) =>
          `${before}${lead}${marker}⏎${blank}⏎${lead}${x}⏎${blank}⏎${lead}apples pears`;
        const eols = ['⏎', '␍⏎'] as const;
        return eols.flatMap((eol) => {
          const crlf = (text: string) => text.replaceAll('⏎', eol);
          const name = (what: string) =>
            `${what} at the start of a callout's first line, ${JSON.stringify(doc)}${eol === '⏎' ? '' : ', CRLF'} (#2018)`;
          const at = { doc: crlf(doc).replaceAll('␍', '\r') };
          return [
            {
              name: name('⇧↩ x'),
              ...at,
              keys: ['Shift-Enter', { type: 'x' }] as Step[],
              off: { file: crlf(typed('x')) },
              on: { newest: crlf(typed('x')), original: crlf(original) },
            },
            {
              name: name('⇧↩, several letters, Backspace back to empty'),
              ...at,
              keys: [
                'Shift-Enter',
                { type: 'xyz' },
                'Backspace',
                'Backspace',
                'Backspace',
              ] as Step[],
              off: { file: crlf(parted) },
              on: { newest: crlf(parted), original: crlf(original) },
            },
          ];
        });
      }),
      // Leaving the empty paragraph without typing in it gives the file back byte for byte, and the
      // caret goes on from there: ↓ then x wrote `> x[!NOTE]` in a replacement of the paragraph.
      ...(
        [
          [['ArrowDown', { type: 'x' }], '> [!NOTE]⏎> apples pearsx'],
          [['ArrowUp'], '> [!NOTE]⏎> apples pears'],
          [['Escape'], '> [!NOTE]⏎> apples pears'],
          [['ArrowDown'], '> [!NOTE]⏎> apples pears'],
        ] as const
      ).flatMap(([keys, file]) =>
        (['⏎', '␍⏎'] as const).map((eol) => ({
          name: `⇧↩ at the start of a callout's first line, then ${keys.map((k) => (typeof k === 'string' ? k : `typing ${k.type}`)).join(', ')}${eol === '⏎' ? '' : ', CRLF'} (#2018)`,
          doc: '> [!NOTE]⏎> ‸apples pears'.replaceAll('⏎', eol.replace('␍', '\r')),
          keys: ['Shift-Enter', ...keys] as Step[],
          off: { file: file.replaceAll('⏎', eol) },
          on: {
            newest: file.replaceAll('⏎', eol),
            original: '> [!NOTE]⏎> apples pears'.replaceAll('⏎', eol),
          },
        })),
      ),
      {
        // Another person's pending change in the marker's paragraph: the replacement would fold it
        // in, so the edit is asked about, to be made without tracking, which keeps their mark.
        name: "⇧↩ x at the start of a callout's first line, another person's insertion in it (#2018)",
        doc: '> [!NOTE]⏎> ‸apples <ins>pears</ins>',
        others: 'bob',
        keys: ['Shift-Enter', { type: 'x' }],
        off: { file: '> [!NOTE]⏎>⏎> x⏎>⏎> apples <ins>pears</ins>' },
        on: {
          file: '> [!NOTE]⏎> apples <ins>pears</ins>',
          refusal: "A line break at the end of this text can't be tracked.",
        },
      },
      {
        // The author's own insertion in it: taken into the replacement, whose old text is without it.
        name: "⇧↩ x at the start of a callout's first line, the author's own insertion in it (#2018)",
        doc: '> [!NOTE]⏎> ‸apples <ins>pears</ins>',
        keys: ['Shift-Enter', { type: 'x' }],
        off: { file: '> [!NOTE]⏎>⏎> x⏎>⏎> apples <ins>pears</ins>' },
        on: { newest: '> [!NOTE]⏎>⏎> x⏎>⏎> apples pears', original: '> [!NOTE]⏎> apples ' },
      },
      // A Quarto callout: Markdown reads its fence and its text as one paragraph, as it reads an
      // alert's marker and its text, and a backslash after the fence would end the div. With Track
      // Changes on, Markdown reads the closing fence in the paragraph too, and the div's replacement
      // ends in a line break of its own for its closer, under the fence: at the end of the file,
      // accepted, the file has one more line break than with Track Changes off.
      ...(
        [
          ['', '⏎', '⏎⏎'],
          ['⏎⏎More.', '⏎⏎More.', '⏎⏎More.'],
          ['', '', '⏎'],
        ] as const
      ).flatMap(([after, off, on]) => {
        const doc = `::: {.callout-note}⏎‸apples pears⏎:::${after || (off ? '⏎' : '')}`;
        const original = doc.replace('‸', '');
        const typed = (x: string) => `::: {.callout-note}⏎⏎${x}⏎⏎apples pears⏎:::`;
        const parted = '::: {.callout-note}⏎⏎apples pears⏎:::';
        return [
          {
            name: `⇧↩ x at the start of a Quarto callout's first line, ${JSON.stringify(doc)} (#2018)`,
            doc,
            dialect: 'pandoc' as const,
            keys: ['Shift-Enter', { type: 'x' }] as Step[],
            off: { file: `${typed('x')}${off}` },
            on: { newest: `${typed('x')}${on}`, original },
          },
          {
            name: `⇧↩, typing, Backspace back to empty at the start of a Quarto callout's first line, ${JSON.stringify(doc)} (#2018)`,
            doc,
            dialect: 'pandoc' as const,
            keys: ['Shift-Enter', { type: 'xy' }, 'Backspace', 'Backspace'] as Step[],
            off: { file: `${parted}${off}` },
            on: { newest: `${parted}${on}`, original },
          },
        ];
      }),
      {
        name: 'typing replaces the no-break space',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', { type: 'X' }],
        off: { file: 'One two.\\⏎X⏎⏎Next.', caret: 'One two.\\⏎X‸⏎⏎Next.' },
        on: { caret: 'One two.<ins><split>\\⏎X‸</ins>⏎⏎Next.' },
      },
      {
        name: 'in a list item, typing replaces the no-break space',
        doc: '- One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', { type: 'X' }],
        off: { file: '- One two.\\⏎  X⏎⏎Next.', caret: '- One two.\\⏎  X‸⏎⏎Next.' },
        on: { caret: '- One two.<ins><split>\\⏎  X‸</ins>⏎⏎Next.' },
      },
      {
        name: 'Return on the empty line takes the Shift-Return back and opens an empty paragraph',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', 'Enter'],
        ...same('One two.⏎⏎‸⏎⏎Next.'),
      },
      {
        name: 'Return on the empty line of a list item: a new empty item',
        doc: '- One two.‸',
        keys: ['Shift-Enter', 'Enter'],
        off: { caret: '- One two.⏎- ‸' },
        on: { caret: '- One two.<split>⏎- ‸' },
      },
      {
        name: 'Backspace over the only character typed on the line: the empty line again',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', { type: 'X' }, 'Backspace'],
        off: { file: 'One two.⏎⏎Next.', caret: 'One two.\\⏎‸·⏎⏎Next.' },
        on: { file: 'One two.⏎⏎Next.', caret: 'One two.<ins><split>\\⏎‸·</ins>⏎⏎Next.' },
      },
      {
        // The tracked layer writes the break inside the closer in front of the caret: the empty
        // line is found by its space, not by where the caret was (walk seed 148).
        name: "at the end of an item that ends in another person's pending deletion",
        doc: '- gamma <ins>a-b <del x beta></ins>‸',
        keys: ['Shift-Enter'],
        off: { caret: '- gamma <ins>a-b <del x beta></ins>\\⏎  ‸·' },
        on: { caret: '- gamma <ins>a-b <del x beta><split>\\⏎  ‸·</ins>' },
      },
      {
        name: 'Undo after the first character brings the empty line back, open',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', { type: 'X' }, 'Mod-z'],
        off: { file: 'One two.⏎⏎Next.', caret: 'One two.\\⏎‸·⏎⏎Next.' },
        on: { file: 'One two.⏎⏎Next.', caret: 'One two.<ins><split>\\⏎‸·</ins>⏎⏎Next.' },
      },
      {
        name: 'the caret moved down off the empty line takes it back',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', 'ArrowDown'],
        ...same('One two.⏎⏎Next.‸'),
      },
      {
        name: 'Backspace right after it takes it back',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', 'Backspace'],
        ...same('One two.‸⏎⏎Next.'),
      },
      {
        name: 'the caret leaving the empty line takes it back',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', 'ArrowUp'],
        ...same('‸One two.⏎⏎Next.'),
      },
      {
        name: 'in the empty line: another line break, the line under it (#2338)',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Shift-Enter', 'Shift-Enter'],
        off: { file: 'One two.⏎⏎Next.', caret: 'One two.\\⏎\\⏎‸·⏎⏎Next.' },
        on: { file: 'One two.⏎⏎Next.', caret: 'One two.<ins><split>\\⏎\\⏎‸·</ins>⏎⏎Next.' },
      },
      {
        name: 'at a soft line break: the backslash in front of the line break there',
        doc: 'One two‸⏎three.',
        keys: ['Shift-Enter'],
        off: { file: 'One two\\⏎three.', caret: 'One two\\⏎‸three.' },
        // The format writes no closer after a typed backslash (rule 11): it replaces the word
        // after it with the backslash in front.
        on: { caret: 'One two<sub ⏎three.>\\⏎‸three.</sub>', newest: 'One two\\⏎three.' },
      },
      // #248: the caret in front of a pending deletion that ends the line is at the soft break's end
      // as well (the caret steps over the deletion): the backslash goes behind its marker, in front
      // of the break, as the change that takes the break and the word after it.
      {
        name: 'at a soft line break, in front of a pending deletion at the end of the line (#248)',
        doc: 'one alph‸<del a>⏎x café',
        keys: ['Shift-Enter'],
        off: { caret: 'one alph<del a>\\⏎‸x café', newest: 'one alph\\⏎x café' },
        on: {
          caret: 'one alph<del a><sub ⏎x>\\⏎‸x</sub> café',
          newest: 'one alph\\⏎x café',
          original: 'one alpha⏎x café',
        },
      },
      {
        name: 'the same behind two deletions, in an item, and in a quote (#248)',
        doc: '- one alph‸<del a><del b>⏎  x café',
        keys: ['Shift-Enter'],
        off: { caret: '- one alph<del a><del b>\\⏎  ‸x café' },
        on: { caret: '- one alph<del a><del b><sub ⏎  x>\\⏎  ‸x</sub> café' },
      },
      {
        name: "the same behind another person's deletion (#248)",
        doc: 'one alph‸<del a>⏎x café',
        keys: ['Shift-Enter'],
        others: 'bo',
        off: { caret: 'one alph<del a>\\⏎‸x café' },
        on: { caret: 'one alph<del a><sub ⏎x>\\⏎‸x</sub> café', newest: 'one alph\\⏎x café' },
      },
      {
        name: 'the same in a quote, then text typed, and taken back (#248)',
        doc: '> one alph‸<del a>⏎> x café',
        keys: ['Shift-Enter', { type: 'y' }, 'Mod-z', 'Mod-z'],
        ...same('> one alph‸<del a>⏎> x café'),
      },
      // #1960: the caret goes to the next line's text, after its `>` and its indent, so that what
      // is typed next goes there, not in front of the quote's syntax.
      {
        name: 'at a soft line break in a quote, then a letter (#1960)',
        doc: '> one‸⏎> two⏎⏎after⏎',
        keys: ['Shift-Enter', { type: 'x' }],
        off: { caret: '> one\\⏎> x‸two⏎⏎after⏎' },
        on: { caret: '> one<sub ⏎> two>\\⏎> x‸two</sub>⏎⏎after', newest: '> one\\⏎> xtwo⏎⏎after⏎' },
      },
      {
        name: 'at a soft line break in a list item, then a letter (#1960)',
        doc: '- one‸⏎  goes on⏎- two⏎',
        keys: ['Shift-Enter', { type: 'x' }],
        off: { caret: '- one\\⏎  x‸goes on⏎- two⏎' },
        on: { newest: '- one\\⏎  xgoes on⏎- two⏎' },
      },
      {
        name: 'at the start of the next line in a quote, in front of its `>`, then a letter (#1960)',
        doc: '> one⏎‸> two⏎',
        keys: ['Shift-Enter', { type: 'x' }],
        off: { caret: '> one\\⏎> x‸two⏎' },
        on: { newest: '> one\\⏎> xtwo⏎' },
      },
      {
        name: 'inside emphasis: a hard break inside it',
        doc: '**bold ‸text**',
        keys: ['Shift-Enter'],
        off: { caret: '**bold \\⏎‸text**' },
        on: { caret: '**bold <split>\\⏎‸text**' },
      },
      {
        name: "inside a link's text: a hard break inside it",
        doc: '[the ‸guide](url)',
        keys: ['Shift-Enter'],
        off: { caret: '[the \\⏎‸guide](url)' },
        on: { caret: '[the <split>\\⏎‸guide](url)' },
      },
      {
        name: 'in a code span: the hard break after the span',
        doc: 'A `co‸de` b',
        keys: ['Shift-Enter'],
        off: { caret: 'A `code`\\⏎‸ b' },
        on: { caret: 'A `code`<split>\\⏎‸ b' },
      },
      {
        name: 'over a selection in a paragraph: replaced by the hard break, one step',
        doc: 'O⟦ne t⟧wo.',
        keys: ['Shift-Enter'],
        off: { caret: 'O\\⏎‸wo.' },
        on: { caret: 'O<del ne t><split>\\⏎‸wo.' },
        skipOff: { 'take-back': SELECTION_TAKE_BACK },
        skipOn: { 'take-back': SELECTION_TAKE_BACK },
      },
      {
        name: 'over a selection across blocks: a join, then the hard break',
        doc: 'One.⏎⏎T⟦wo.⏎⏎Th⟧ree.',
        keys: ['Shift-Enter'],
        off: { caret: 'One.⏎⏎T\\⏎‸ree.' },
        on: { caret: 'One.⏎⏎T<del wo.⏎⏎Th><split>\\⏎‸ree.' },
      },
      {
        name: 'right after it, Backspace takes it back',
        doc: 'One ‸two.',
        keys: ['Shift-Enter', 'Backspace'],
        ...same('One ‸two.'),
      },
      {
        // A line break has nothing to break there, and Markdown can't write one (#2552).
        name: 'in the empty paragraph: what Return does, a line of room',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Enter', 'Shift-Enter'],
        off: { caret: 'One two.⏎⏎&nbsp;⏎⏎‸⏎⏎Next.' },
        on: { caret: 'One two.<ins><split>⏎⏎&nbsp;</ins>⏎⏎‸⏎⏎Next.' },
      },
      {
        name: 'at the end of a heading: what Return does',
        doc: '## Head‸⏎⏎Body.',
        keys: ['Shift-Enter'],
        ...same('## Head⏎⏎‸⏎⏎Body.'),
      },
      {
        name: 'inside a heading: refused',
        doc: '## Head‸ing',
        keys: ['Shift-Enter'],
        off: {
          caret: '## Head‸ing',
          refusal: 'A heading is one line. Press Return to start a new paragraph.',
        },
        on: {
          caret: '## Head‸ing',
          refusal: 'A heading is one line. Press Return to start a new paragraph.',
        },
      },
      {
        name: 'over a selection inside a heading: refused before anything is deleted',
        doc: '## He[ad]ing',
        keys: ['Shift-Enter'],
        off: {
          caret: '## He[ad]ing',
          refusal: 'A heading is one line. Press Return to start a new paragraph.',
        },
        on: {
          caret: '## He[ad]ing',
          refusal: 'A heading is one line. Press Return to start a new paragraph.',
        },
      },
      {
        name: 'in code: a line break, as Return (a substitution of the block with Track Changes on)',
        doc: '```⏎co‸de⏎```',
        keys: ['Shift-Enter'],
        off: { caret: '```⏎co⏎‸de⏎```' },
        on: { caret: '<sub ```⏎code⏎```>⏎⏎```⏎co⏎‸de⏎```⏎</sub>' },
      },
      {
        name: 'in front matter: a line break (refused with Track Changes on, format §3.8)',
        doc: '---⏎title: ‸x⏎---⏎⏎Body.',
        keys: ['Shift-Enter'],
        off: { caret: '---⏎title: ⏎‸x⏎---⏎⏎Body.' },
        on: {
          caret: '---⏎title: ‸x⏎---⏎⏎Body.',
          refusal: "Changes in front matter can't be tracked.",
        },
      },
    ]),
  );
});

// A second line break right next to one is a line holding only a backslash, which reads as a hard
// break in a paragraph's middle (#2338).
const BREAK_BESIDE_THEIRS =
  "This line break would take another person's pending changes in this paragraph into yours. Accept or reject them first, or make the break with Track Changes off.";
describe('Shift-Return next to a hard break: another one (#2338)', () => {
  scriptRows(
    both([
      {
        name: 'at the end of a line that has one',
        doc: 'One\\‸⏎two.',
        keys: ['Shift-Enter'],
        off: { caret: 'One\\⏎\\⏎‸two.' },
        on: { caret: '<sub One\\⏎two.>⏎⏎One\\⏎\\⏎‸two.</sub>' },
      },
      {
        name: 'at the start of the line after one',
        doc: 'One\\⏎‸two.',
        keys: ['Shift-Enter'],
        off: { caret: 'One\\⏎\\⏎‸two.' },
        on: { caret: '<sub One\\⏎two.>⏎⏎One\\⏎\\⏎‸two.</sub>' },
      },
      {
        name: 'in front of its backslash',
        doc: 'One‸\\⏎two.',
        keys: ['Shift-Enter'],
        off: { caret: 'One\\⏎\\⏎‸two.' },
        on: { caret: '<sub One\\⏎two.>⏎⏎One\\⏎\\⏎‸two.</sub>' },
      },
      {
        name: 'in an item, twice in the middle',
        doc: '- One‸ two.⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter'],
        off: { caret: '- One\\⏎   \\⏎   ‸two.⏎- Next' },
        on: { caret: '- <sub One two.>⏎  One\\⏎   \\⏎   ‸two.</sub>⏎- Next' },
      },
      {
        name: 'in an item, three times, then typed',
        doc: '- One‸ two.⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', 'Shift-Enter', { type: 'x' }],
        off: { caret: '- One\\⏎   \\⏎   \\⏎   x‸two.⏎- Next' },
        on: { caret: '- <sub One two.>⏎  One\\⏎   \\⏎   \\⏎   x‸two.</sub>⏎- Next' },
      },
      {
        name: 'in an item, at its end twice, then typed',
        doc: '- One‸⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', { type: 'x' }],
        off: { caret: '- One\\⏎  \\⏎  x‸⏎- Next' },
        on: { caret: '- One<ins><split>\\⏎  \\⏎  x‸</ins>⏎- Next' },
      },
      {
        name: "in a quote's item",
        doc: '> - One‸ two.⏎> - Next',
        keys: ['Shift-Enter', 'Shift-Enter'],
        off: { caret: '> - One\\⏎>    \\⏎>    ‸two.⏎> - Next' },
        on: { caret: '> - <sub One two.>⏎>   One\\⏎>    \\⏎>    ‸two.</sub>⏎> - Next' },
      },
      {
        name: 'in a nested item',
        doc: '- a⏎  - One‸ two.⏎- b',
        keys: ['Shift-Enter', 'Shift-Enter'],
        off: { caret: '- a⏎  - One\\⏎     \\⏎     ‸two.⏎- b' },
        on: { caret: '- a⏎  - <sub One two.>⏎    One\\⏎     \\⏎     ‸two.</sub>⏎- b' },
      },
      {
        name: 'in an item, at its end three times, then typed',
        doc: '- One‸⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', 'Shift-Enter', { type: 'x' }],
        off: { caret: '- One\\⏎  \\⏎  \\⏎  x‸⏎- Next' },
        on: { caret: '- One<ins><split>\\⏎  \\⏎  \\⏎  x‸</ins>⏎- Next' },
      },
      {
        name: 'in an item, at its end twice: the file as it was until a letter is typed',
        doc: '- One‸⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter'],
        off: { file: '- One⏎- Next', caret: '- One\\⏎  \\⏎  ‸·⏎- Next' },
        on: { file: '- One⏎- Next', caret: '- One<ins><split>\\⏎  \\⏎  ‸·</ins>⏎- Next' },
      },
      {
        name: 'in an item, at its end twice, then the caret leaves',
        doc: '- One‸⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', 'ArrowDown'],
        off: { caret: '- One⏎- Next‸' },
        on: { caret: '- One⏎- Next‸' },
      },
      {
        name: 'in an item, at its end twice, then Undo',
        doc: '- One‸⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', { type: 'x' }, 'Mod-z'],
        off: { caret: '- One\\⏎  \\⏎  ‸·⏎- Next' },
        on: { caret: '- One<ins><split>\\⏎  \\⏎  ‸·</ins>⏎- Next' },
      },
      {
        name: "in a quote's item, at its end twice, then typed",
        doc: '> - One‸⏎> - Next',
        keys: ['Shift-Enter', 'Shift-Enter', { type: 'x' }],
        off: { caret: '> - One\\⏎>   \\⏎>   x‸⏎> - Next' },
        on: { caret: '> - One<ins><split>\\⏎>   \\⏎>   x‸</ins>⏎> - Next' },
      },
      {
        name: 'twice, then Backspace twice',
        doc: '- One‸ two.',
        keys: ['Shift-Enter', 'Shift-Enter', 'Backspace', 'Backspace'],
        off: { caret: '- One‸ two.' },
        on: { caret: '- One‸ two.' },
      },
      {
        name: "beside another person's insertion",
        doc: '- One\\⏎  ‸two <ins>bo</ins>.',
        others: 'bo',
        keys: ['Shift-Enter'],
        // With Track Changes on the paragraph's replacement would take Bo's insertion into its old
        // text: the person is asked first (`shift-return-again-ask.test.ts`).
        off: { caret: '- One\\⏎  \\⏎  ‸two <ins>bo</ins>.' },
        on: {
          caret: '- One\\⏎  ‸two <ins>bo</ins>.',
          refusal: BREAK_BESIDE_THEIRS,
        },
      },
    ]),
  );
});

describe('Return after an HTML block', () => {
  scriptRows(
    both([
      {
        name: "at the end of an HTML block's last line: an empty paragraph after it",
        doc: '<div>⏎hi⏎</div>‸⏎⏎After.',
        keys: ['Enter'],
        ...same('<div>⏎hi⏎</div>⏎⏎‸⏎⏎After.'),
      },
    ]),
  );
});

describe('The Option variants', () => {
  scriptRows(
    both([
      {
        name: 'Option-Return is Return',
        doc: 'One ‸two.',
        keys: ['Alt-Enter'],
        off: { caret: 'One ⏎⏎‸two.' },
        on: { caret: 'One <split>⏎⏎‸two.' },
      },
      {
        name: 'Option-Shift-Return is Shift-Return',
        doc: 'One ‸two.',
        keys: ['Alt-Shift-Enter'],
        off: { caret: 'One \\⏎‸two.' },
        on: { caret: 'One <split>\\⏎‸two.' },
      },
    ]),
  );
});

// Return right after the breaks Shift-Return wrote again takes the whole run of them, as it takes
// one break: no backslash is left at a paragraph's end, read as a literal one (#2364's review).
describe('Return after Shift-Return twice: the paragraph break, every break taken (#2338)', () => {
  scriptRows(
    both([
      {
        name: 'in a paragraph',
        doc: 'Prev.⏎⏎One‸ two.⏎⏎Next.',
        keys: ['Shift-Enter', 'Shift-Enter', 'Enter', { type: 'x' }],
        off: { caret: 'Prev.⏎⏎One⏎⏎x‸two.⏎⏎Next.' },
        on: { caret: 'Prev.⏎⏎<sub One two.>⏎⏎One<split>⏎⏎x‸two.</sub>⏎⏎Next.' },
      },
      {
        name: "in an item's middle",
        doc: '- One‸ two.⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', 'Enter', { type: 'x' }],
        off: { caret: '- One⏎- x‸two.⏎- Next' },
        on: { caret: '- <sub One two.>⏎  One<split>⏎- x‸two.</sub>⏎- Next' },
      },
      {
        name: "at an item's end",
        doc: '- One‸⏎- Next',
        keys: ['Shift-Enter', 'Shift-Enter', 'Enter', { type: 'x' }],
        off: { caret: '- One⏎- x‸⏎- Next' },
        on: { caret: '- One<ins><split>⏎- x‸</ins>⏎- Next' },
      },
      {
        name: 'in a quote',
        doc: '> One‸ two.',
        keys: ['Shift-Enter', 'Shift-Enter', 'Enter', { type: 'x' }],
        off: { caret: '> One⏎>⏎> x‸two.' },
        on: { caret: '> <sub One two.>⏎>⏎> One<split>⏎>⏎> x‸two.</sub>' },
      },
      {
        name: 'three times in a paragraph',
        doc: 'One‸ two.',
        keys: ['Shift-Enter', 'Shift-Enter', 'Shift-Enter', 'Enter', { type: 'x' }],
        off: { caret: 'One⏎⏎x‸two.' },
        on: { caret: '<sub One two.>⏎⏎One<split>⏎⏎x‸two.</sub>' },
      },
    ]),
  );
});
