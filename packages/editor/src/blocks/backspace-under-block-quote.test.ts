// @vitest-environment happy-dom
// Backspace at the start of an item's text under another block, Track Changes on (#2202), in a
// quote and for a task item: where the item's text becomes a heading, the replacement holds whole
// blocks, the old ones and the new, so that the old can be drawn struck above the new. In a quote
// that is the quote; for a task item, the item, its box with it. The fine write started at the end
// of the block above (`> Intro.<sub ⏎>⏎> - Harbor>⏎>⏎> Harbor</sub> log`). Where another person's
// mark is in what the replacement would take in, the fine write stays, and nothing of theirs is
// folded. The rows are written out raw: a payload with `>` in it has no shorthand.
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript } from './script.ts';

/** The body of a file, with the ids of its marks as `id`. */
const body = (file: string) =>
  file
    .split(/\r?\n<!-- redlines/)[0]!
    .replace(/\s+$/, '')
    .replace(/(<!--(?:sub|ins|del|split|fmt|\/)\s?)[a-z0-9]{4}/g, '$1id');

interface Row {
  name: string;
  doc: string;
  /** The body after the key, raw, ids as `id`. */
  file: string;
  others?: string;
}

const QUOTE_WRITE =
  '<!--sub id > Intro.\\n>\\n> - Harbor log\\n>   -\\-\\-\\n-->\n\n> Intro.\n>\n> Harbor log\n>   ---\n<!--/id-->\nAfter.';

const ROWS: Row[] = [
  {
    name: 'an item in a quote',
    doc: '> Intro.⏎>⏎> - ‸Harbor log⏎>   ---⏎⏎After.',
    file: QUOTE_WRITE,
  },
  {
    name: 'an item in a quote, CRLF',
    doc: '> Intro.\r\n>\r\n> - ‸Harbor log\r\n>   ---\r\n\r\nAfter.',
    file: QUOTE_WRITE.replaceAll('\n', '\r\n'),
  },
  {
    name: 'an item in a quote whose text is an ATX heading',
    doc: '> Intro.⏎>⏎> - ‸# Harbor log⏎⏎After.',
    file: '<!--sub id > Intro.\\n>\\n> - # Harbor log-->\n\n> Intro.\n>\n> # Harbor log<!--/id-->\n\nAfter.',
  },
  {
    name: 'a numbered item in a quote',
    doc: '> Intro.⏎>⏎> 1. ‸Harbor log⏎>    ---⏎⏎After.',
    file: '<!--sub id > Intro.\\n>\\n> 1. Harbor log\\n>    -\\-\\-\\n-->\n\n> Intro.\n>\n> Harbor log\n>    ---\n<!--/id-->\nAfter.',
  },
  {
    name: 'an item in a quote in a quote',
    doc: '> > Intro.⏎> >⏎> > - ‸Harbor log⏎> >   ---⏎⏎After.',
    file: '<!--sub id > > Intro.\\n> >\\n> > - Harbor log\\n> >   -\\-\\-\\n-->\n\n> > Intro.\n> >\n> > Harbor log\n> >   ---\n<!--/id-->\nAfter.',
  },
  {
    // The quote's first block, at the file's first line: the key was refused ("Taking this item out
    // of its list can't be tracked.").
    name: 'an item at the start of a quote at the file’s start',
    doc: '> - ‸Harbor log⏎>   ---⏎⏎After.',
    file: '<!--sub id > - Harbor log\\n>   -\\-\\-\\n-->\n\n> Harbor log\n>   ---\n<!--/id-->\nAfter.',
  },
  {
    name: 'a task item',
    doc: 'Intro.⏎⏎- [ ] ‸Harbor log⏎  ---⏎⏎After.',
    file: 'Intro.\n\n<!--sub id - [ ] Harbor log\\n  -\\-\\-\\n-->\nHarbor log\n  ---\n<!--/id-->\nAfter.',
  },
  {
    name: 'a done task item',
    doc: 'Intro.⏎⏎- [x] ‸Harbor log⏎  ---⏎⏎After.',
    file: 'Intro.\n\n<!--sub id - [x] Harbor log\\n  -\\-\\-\\n-->\nHarbor log\n  ---\n<!--/id-->\nAfter.',
  },
  {
    name: 'a task item in a quote',
    doc: '> Intro.⏎>⏎> - [ ] ‸Harbor log⏎>   ---⏎⏎After.',
    file: '<!--sub id > Intro.\\n>\\n> - [ ] Harbor log\\n>   -\\-\\-\\n-->\n\n> Intro.\n>\n> Harbor log\n>   ---\n<!--/id-->\nAfter.',
  },
  {
    // Under the box's column the underline is code's indent once the box is out: no heading, and
    // the fine write stays, as before.
    name: 'a task item whose underline stands under its text',
    doc: 'Intro.⏎⏎- [ ] ‸Harbor log⏎      ---⏎⏎After.',
    file: 'Intro.<!--sub id \\n\\n- [ ] Harbor-->\n\nHarbor<!--/id--> log\n      ---\n\nAfter.',
  },
  {
    // An underline with no quote marker is a lazy line of the item's paragraph, and no heading's.
    name: 'an item in a quote with a lazy underline',
    doc: '> Intro.⏎>⏎> - ‸Harbor log⏎  ---⏎⏎After.',
    file: '> Intro.<!--sub id \\n>\\n> - Harbor log--><!--split id-->\n>\n> Harbor log\n<!--/id-->\n  ---\n\nAfter.',
  },
  {
    // Another person's insertion in the item: a replacement would fold it. The fine write stays.
    name: 'another person’s insertion in an item in a quote',
    doc: '> Intro.⏎>⏎> - ‸Harbor <ins>log</ins>⏎>   ---⏎⏎After.',
    others: 'bo',
    file: '> Intro.<!--sub id \\n>\\n> - Harbor-->\n>\n> Harbor<!--/id--> <!--ins id-->log<!--/id-->\n>   ---\n\nAfter.',
  },
  {
    name: 'another person’s insertion in a task item',
    doc: 'Intro.⏎⏎- [ ] ‸Harbor <ins>log</ins>⏎  ---⏎⏎After.',
    others: 'bo',
    file: 'Intro.<!--sub id \\n\\n- [ ] Harbor-->\n\nHarbor<!--/id--> <!--ins id-->log<!--/id-->\n  ---\n\nAfter.',
  },
];

describe('#2202: Backspace before an item in a quote, or a task item, its text a heading', () => {
  for (const row of ROWS) {
    it(row.name, () => {
      const result = runScript({
        name: row.name,
        doc: row.doc,
        keys: ['Backspace'],
        tc: true,
        ...(row.others ? { others: row.others } : {}),
        expect: {},
      });
      checkInvariants(result);
      expect(result.refusals).toEqual([]);
      expect(body(result.file)).toBe(row.file);
      // The caret is at the start of the new text.
      expect(result.caret).toMatch(/‸(?:# )?Harbor/);
    });
  }
});

describe('#2202: the item at the start of a quote at the file’s start, another person’s mark in it', () => {
  // The replacement of the quote would take their mark into its old text: the key asks, as before,
  // and the file is as it was until the answer.
  for (const [name, doc] of [
    ['an insertion', '> - ‸<ins>Big </ins>Harbor log⏎>   ---⏎⏎After.'],
    ['a deletion', '> - ‸Harbor<del  old> log⏎>   ---⏎⏎After.'],
  ] as const) {
    it(name, () => {
      const result = runScript({
        name,
        doc,
        keys: ['Backspace'],
        tc: true,
        others: 'bo',
        expect: {},
      });
      expect(result.refusals).toEqual(["Taking this item out of its list can't be tracked."]);
      expect(result.file).toBe(result.start);
    });
  }
});
