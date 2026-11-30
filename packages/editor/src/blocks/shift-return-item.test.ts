// @vitest-environment happy-dom
// ⇧↩ in a list item, at the start, in the middle and at the end of its text, with Track Changes off
// and on (#1568, build 23's Test Drive, step 15.1). At the start it did what Return does: an empty
// item in front of the item, and under a line of text a blank line and the Return's split on that
// line (the change bar beside "Fruit for the week:"). A line break at the start of an item's text
// is the item's own, as Word makes it: the bullet on a line of its own and the text under it
// (`- \⏎  apples`, micromark 4.0.2: `<li><br />apples</li>`). With Track Changes on the item's
// text is replaced (format §3.12), which reads alike in every order of decisions. Every script is
// held to the suite's invariants: the file reads as its newest view, every order agrees, one Undo.
import { describe } from 'vitest';
import { type Script, scriptRows } from './script.ts';

const fruit = (caret: string) =>
  `## Fruit⏎⏎Fruit for the week:⏎- ${caret}⏎- cherries⏎`.replace('|', '‸');

/** A script with Track Changes off and on: the file, and the newest view with the original. */
const both = (name: string, doc: string, newest: string): Script[] => {
  const start = doc.replace('‸', '');
  return [
    {
      name: `${name}, Track Changes off`,
      doc,
      keys: ['Shift-Enter'],
      tc: false,
      expect: { file: newest },
    },
    {
      name: `${name}, Track Changes on`,
      doc,
      keys: ['Shift-Enter'],
      tc: true,
      expect: { newest, original: start },
    },
  ];
};

describe('⇧↩ in a list item', () => {
  scriptRows([
    ...both(
      'at the start of the text, under a line of text (the Test Drive)',
      fruit('|apples and pears'),
      '## Fruit⏎⏎Fruit for the week:⏎- \\⏎  apples and pears⏎- cherries⏎',
    ),
    ...both(
      'at the start of the text, a list on its own',
      '- ‸apples and pears⏎- cherries⏎',
      '- \\⏎  apples and pears⏎- cherries⏎',
    ),
    ...both('at the start of a nested item', '- a⏎  - ‸apples⏎- c⏎', '- a⏎  - \\⏎    apples⏎- c⏎'),
    ...both(
      'at the start of a numbered item in a quote',
      '> 1. ‸apples⏎> 2. c⏎',
      '> 1. \\⏎>    apples⏎> 2. c⏎',
    ),
    ...both(
      'in the middle of the text',
      fruit('apples |and pears'),
      '## Fruit⏎⏎Fruit for the week:⏎- apples \\⏎  and pears⏎- cherries⏎',
    ),
    {
      name: 'at the start of the text, then a word, Track Changes on',
      doc: fruit('|apples and pears'),
      keys: ['Shift-Enter', { type: 'x' }],
      tc: true,
      expect: {
        newest: '## Fruit⏎⏎Fruit for the week:⏎- \\⏎  xapples and pears⏎- cherries⏎',
        original: fruit('apples and pears').replace('‸', ''),
      },
    },
    // At the end of the text the empty line is open, held out of the file until it has text.
    {
      name: 'at the end of the text, Track Changes off',
      doc: fruit('apples and pears|'),
      keys: ['Shift-Enter', { type: 'x' }],
      tc: false,
      expect: { file: '## Fruit⏎⏎Fruit for the week:⏎- apples and pears\\⏎  x⏎- cherries⏎' },
    },
    {
      name: 'at the end of the text, Track Changes on',
      doc: fruit('apples and pears|'),
      keys: ['Shift-Enter', { type: 'x' }],
      tc: true,
      expect: {
        newest: '## Fruit⏎⏎Fruit for the week:⏎- apples and pears\\⏎  x⏎- cherries⏎',
        original: fruit('apples and pears').replace('‸', ''),
      },
    },
  ]);
});
