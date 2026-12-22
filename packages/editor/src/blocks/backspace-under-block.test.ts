// @vitest-environment happy-dom
// Backspace at the start of an item's text under another block, Track Changes on (#2202): where the
// item's text becomes a heading (its own underline, or `#` marks), the replacement holds the whole
// old item and the whole new block, as at the file's first block, so that the old item can be drawn
// struck above the new one. The fine write started at the end of the block above
// (`Intro.<sub ⏎⏎- Harbor>⏎⏎Harbor</sub> log`). The caret goes to the start of the new text.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

const SETEXT = (block: string) =>
  `${block}⏎⏎<sub - Harbor log⏎  ---⏎>⏎‸Harbor log⏎  ---⏎</sub>⏎After.`;

describe('#2202: Backspace before an item under another block, its text a heading', () => {
  scriptRows([
    ...(['Intro.', '# Log', '> Quoted.', '| a | b |⏎| - | - |⏎| 1 | 2 |'] as const).map(
      (block) => ({
        name: `under ${block}`,
        doc: `${block}⏎⏎- ‸Harbor log⏎  ---⏎⏎After.`,
        keys: ['Backspace' as const],
        tc: true,
        expect: { caret: SETEXT(block) },
      }),
    ),
    {
      name: 'a numbered item',
      doc: 'Intro.⏎⏎1. ‸Harbor log⏎   ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { caret: 'Intro.⏎⏎<sub 1. Harbor log⏎   ---⏎>⏎‸Harbor log⏎   ---⏎</sub>⏎After.' },
    },
    {
      name: 'an item whose text is an ATX heading',
      doc: 'Intro.⏎⏎- ‸# Harbor log⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { caret: 'Intro.⏎⏎<sub - # Harbor log>⏎‸# Harbor log</sub>⏎⏎After.' },
    },
    {
      // A task item whose underline stands under its text: out of the item, the underline is
      // code's indent and no heading's, so the fine write stays, as before. With the underline
      // three spaces in at most, the item is replaced (`backspace-under-block-quote.test.ts`).
      name: 'a task item',
      doc: 'Intro.⏎⏎- [ ] ‸Harbor log⏎      ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { file: 'Intro.<sub ⏎⏎- [ ] Harbor>⏎⏎Harbor</sub> log⏎      ---⏎⏎After.' },
    },
    {
      // The item goes into the paragraph of the item above: a replacement would take the list
      // in, so the fine write stays, as before.
      name: 'under a loose item',
      doc: '- One⏎⏎- ‸Harbor log⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { caret: '- One<sub ⏎⏎- Harbor>⏎⏎  ‸Harbor</sub> log⏎  ---⏎⏎After.' },
    },
    {
      // The first block of the file, as before.
      name: 'the first block of the file',
      doc: '- ‸Harbor log⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { caret: '<sub - Harbor log⏎  ---⏎>⏎‸Harbor log⏎  ---⏎</sub>⏎After.' },
    },
    {
      // A plain item is a change of its kind, as before.
      name: 'a plain item',
      doc: 'Intro.⏎⏎- ‸Harbor log⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { caret: 'Intro.⏎⏎<fmt was=ul>⏎⏎‸Harbor log</fmt>⏎⏎After.' },
    },
    {
      // Another person's insertion in the item: a replacement of the item would fold it into its
      // old text, which no write does. The fine write stays, which reads right in every order.
      name: 'another person’s insertion in the item',
      doc: 'Intro.⏎⏎- ‸Harbor <ins>log</ins>⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: { file: 'Intro.<sub ⏎⏎- Harbor>⏎⏎Harbor</sub> <ins>log</ins>⏎  ---⏎⏎After.' },
    },
    {
      // Under a code fence the fine write is refused (its marker would stand on the closing
      // fence's line): the item is replaced, as at the file's first block.
      name: 'under a code fence',
      doc: '```⏎code⏎```⏎⏎- ‸Harbor log⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: { caret: '```⏎code⏎```⏎⏎<sub - Harbor log⏎  ---⏎>⏎‸Harbor log⏎  ---⏎</sub>⏎After.' },
    },
    {
      // An item whose text reads as no heading under a fence is no part of #2202: the editor asks
      // to make the edit without tracking, as before.
      name: 'a plain item under a code fence, with an item after it',
      doc: '```⏎code⏎```⏎⏎- ‸Harbor log⏎- Next⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: {
        file: '```⏎code⏎```⏎⏎- Harbor log⏎- Next⏎⏎After.',
        refusal: "Changes on a line made only of formatting symbols can't be tracked.",
      },
    },
    {
      // Right under the fence: the replacement the ladder finds holds the fence.
      name: 'an item right under a code fence',
      doc: '```⏎code⏎```⏎- ‸Harbor log⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: {
        file: '<sub ```⏎code⏎```⏎- Harbor log⏎  ---⏎>⏎⏎```⏎code⏎```⏎⏎Harbor log⏎  ---⏎</sub>⏎After.',
      },
    },
    {
      // A task item's text keeps the box's columns, so its underline is no underline: no heading,
      // and the ask stays, as before.
      name: 'a task item under a code fence',
      doc: '```⏎code⏎```⏎⏎- [ ] ‸Harbor log⏎      ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      expect: {
        file: '```⏎code⏎```⏎⏎- [ ] Harbor log⏎      ---⏎⏎After.',
        refusal: "Changes on a line made only of formatting symbols can't be tracked.",
      },
    },
    {
      // Another person's insertion in the item under a fence: the replacement would fold it into
      // its old text, which no write does. The editor asks to make the edit without tracking, which
      // keeps their mark, in words that say so.
      name: 'another person’s insertion in an item under a code fence',
      doc: '```⏎code⏎```⏎⏎- ‸Harbor <ins>log</ins>⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: {
        file: '```⏎code⏎```⏎⏎- Harbor <ins>log</ins>⏎  ---⏎⏎After.',
        refusal:
          "This change can't be tracked without taking in the pending changes and comments next to it.",
      },
    },
    {
      // A later item of a loose list, with another person's insertion in its first item: the item
      // is no list's first, so nothing is replaced and nothing of theirs is folded (the review of
      // #2243): the fine write stays.
      name: 'a later item of a loose list, another person’s insertion in the first',
      doc: 'Intro.⏎⏎- One <ins>new</ins>⏎⏎- ‸Harbor log⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: {
        file: 'Intro.⏎⏎- One <ins>new</ins><sub ⏎⏎- Harbor>⏎⏎  Harbor</sub> log⏎  ---⏎⏎After.',
      },
    },
    {
      // A long list: a replacement would write all of it into its opener, on one key. The fine
      // write stays (`MOST_STRETCH`).
      name: 'the first item of a long list',
      doc: `Intro.⏎⏎- ‸Harbor log⏎  ---⏎${'- An item of the list⏎'.repeat(120)}⏎After.`,
      keys: ['Backspace'],
      tc: true,
      expect: {
        file: `Intro.<sub ⏎⏎- Harbor>⏎⏎Harbor</sub> log⏎  ---⏎${'- An item of the list⏎'.repeat(120)}⏎After.`,
      },
    },
    {
      name: 'Track Changes off',
      doc: 'Intro.⏎⏎- ‸Harbor log⏎  ---⏎⏎After.',
      keys: ['Backspace'],
      tc: false,
      expect: { caret: 'Intro.⏎⏎‸Harbor log⏎  ---⏎⏎After.' },
    },
  ]);
});
