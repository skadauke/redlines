// The table of ⇧↩ (#1898, option B; #1568 was its first bug, met in build 23's Test Drive): what
// the file is after ⇧↩ and a letter typed, at the start, the middle and the end of each kind of
// block's text and in an empty one, at the top level, in a list item and in a quote. The letter
// shows where the caret went. With Track Changes on, the newest view is that file and the original
// view the file before (`boundaries.test.ts`). An empty paragraph that ⇧↩ opened and the caret left
// is no part of the file, so ⇧↩ at the start of a text block leaves only the letter.
//
// Two rows are a matter of taste, written as today until it is decided (#2021): in an empty bullet
// or numbered item ⇧↩ takes the item out of its list as Return does, and in an empty task it is a
// line break in the item.

import type { Row } from './rows.ts';

const HEADING = 'A heading is one line. Press Return to start a new paragraph.';

export const SHIFT_RETURN: Row[] = [
  { kind: 'paragraph', container: 'top', place: 'start', file: 'First.⏎⏎xapples pears⏎⏎Last.⏎' },
  {
    kind: 'paragraph',
    container: 'top',
    place: 'middle',
    file: 'First.⏎⏎apples \\⏎xpears⏎⏎Last.⏎',
  },
  { kind: 'paragraph', container: 'top', place: 'end', file: 'First.⏎⏎apples pears\\⏎x⏎⏎Last.⏎' },
  {
    kind: 'paragraph',
    container: 'item',
    place: 'start',
    file: '- outer⏎  First.⏎⏎  xapples pears⏎⏎  Last.⏎- after⏎',
    known: { on: { issue: 2003, file: '- outer⏎  First.⏎⏎  ⏎⏎  xapples pears⏎⏎  Last.⏎- after⏎' } },
  },
  {
    kind: 'paragraph',
    container: 'item',
    place: 'middle',
    file: '- outer⏎  First.⏎⏎  apples \\⏎  xpears⏎⏎  Last.⏎- after⏎',
  },
  {
    kind: 'paragraph',
    container: 'item',
    place: 'end',
    file: '- outer⏎  First.⏎⏎  apples pears\\⏎  x⏎⏎  Last.⏎- after⏎',
  },
  {
    kind: 'paragraph',
    container: 'quote',
    place: 'start',
    file: '> First.⏎>⏎> xapples pears⏎>⏎> Last.⏎',
    known: { on: { issue: 2003, file: '> First.⏎>⏎> ⏎>⏎> xapples pears⏎>⏎> Last.⏎' } },
  },
  {
    kind: 'paragraph',
    container: 'quote',
    place: 'middle',
    file: '> First.⏎>⏎> apples \\⏎> xpears⏎>⏎> Last.⏎',
  },
  {
    kind: 'paragraph',
    container: 'quote',
    place: 'end',
    file: '> First.⏎>⏎> apples pears\\⏎> x⏎>⏎> Last.⏎',
  },
  { kind: 'heading', container: 'top', place: 'start', file: 'First.⏎⏎## xapples pears⏎⏎Last.⏎' },
  {
    kind: 'heading',
    container: 'top',
    place: 'middle',
    file: 'First.⏎⏎## apples xpears⏎⏎Last.⏎',
    refusal: HEADING,
  },
  { kind: 'heading', container: 'top', place: 'end', file: 'First.⏎⏎## apples pears⏎⏎x⏎⏎Last.⏎' },
  {
    kind: 'heading',
    container: 'item',
    place: 'start',
    file: '- outer⏎  First.⏎⏎  ## xapples pears⏎⏎  Last.⏎- after⏎',
    known: {
      on: { issue: 2003, file: '- outer⏎  First.⏎⏎  ## ⏎⏎  xapples pears⏎⏎  Last.⏎- after⏎' },
    },
  },
  {
    kind: 'heading',
    container: 'item',
    place: 'middle',
    file: '- outer⏎  First.⏎⏎  ## apples xpears⏎⏎  Last.⏎- after⏎',
    refusal: HEADING,
  },
  {
    kind: 'heading',
    container: 'item',
    place: 'end',
    file: '- outer⏎  First.⏎⏎  ## apples pears⏎⏎  x⏎⏎  Last.⏎- after⏎',
  },
  {
    kind: 'heading',
    container: 'quote',
    place: 'start',
    file: '> First.⏎>⏎> ## xapples pears⏎>⏎> Last.⏎',
    known: { on: { issue: 2003, file: '> First.⏎>⏎> ## ⏎>⏎> xapples pears⏎>⏎> Last.⏎' } },
  },
  {
    kind: 'heading',
    container: 'quote',
    place: 'middle',
    file: '> First.⏎>⏎> ## apples xpears⏎>⏎> Last.⏎',
    refusal: HEADING,
  },
  {
    kind: 'heading',
    container: 'quote',
    place: 'end',
    file: '> First.⏎>⏎> ## apples pears⏎>⏎> x⏎>⏎> Last.⏎',
  },
  {
    kind: 'bullet',
    container: 'top',
    place: 'start',
    file: '- first⏎- \\⏎  xapples pears⏎- last⏎',
  },
  {
    kind: 'bullet',
    container: 'top',
    place: 'middle',
    file: '- first⏎- apples \\⏎  xpears⏎- last⏎',
  },
  { kind: 'bullet', container: 'top', place: 'end', file: '- first⏎- apples pears\\⏎  x⏎- last⏎' },
  {
    kind: 'bullet',
    container: 'top',
    place: 'empty',
    file: '- first⏎⏎x⏎⏎- last⏎',
    known: { on: { issue: 2004, file: '- first⏎x⏎⏎- last⏎' } },
  },
  {
    kind: 'bullet',
    container: 'item',
    place: 'start',
    file: '- outer⏎  - first⏎  - \\⏎    xapples pears⏎  - last⏎- after⏎',
  },
  {
    kind: 'bullet',
    container: 'item',
    place: 'middle',
    file: '- outer⏎  - first⏎  - apples \\⏎    xpears⏎  - last⏎- after⏎',
  },
  {
    kind: 'bullet',
    container: 'item',
    place: 'end',
    file: '- outer⏎  - first⏎  - apples pears\\⏎    x⏎  - last⏎- after⏎',
  },
  {
    kind: 'bullet',
    container: 'item',
    place: 'empty',
    file: '- outer⏎  - first⏎- x⏎  - last⏎- after⏎',
  },
  {
    kind: 'bullet',
    container: 'quote',
    place: 'start',
    file: '> - first⏎> - \\⏎>   xapples pears⏎> - last⏎',
  },
  {
    kind: 'bullet',
    container: 'quote',
    place: 'middle',
    file: '> - first⏎> - apples \\⏎>   xpears⏎> - last⏎',
  },
  {
    kind: 'bullet',
    container: 'quote',
    place: 'end',
    file: '> - first⏎> - apples pears\\⏎>   x⏎> - last⏎',
  },
  {
    kind: 'bullet',
    container: 'quote',
    place: 'empty',
    file: '> - first⏎>⏎> x⏎>⏎> - last⏎',
    known: { on: { issue: 2004, file: '> - first⏎>⏎>x⏎> - last⏎' } },
  },
  {
    kind: 'numbered',
    container: 'top',
    place: 'start',
    file: '1. first⏎2. \\⏎   xapples pears⏎3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'top',
    place: 'middle',
    file: '1. first⏎2. apples \\⏎   xpears⏎3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'top',
    place: 'end',
    file: '1. first⏎2. apples pears\\⏎   x⏎3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'top',
    place: 'empty',
    file: '1. first⏎⏎x⏎⏎3. last⏎',
    known: { on: { issue: 2004, file: '1. first⏎⏎⏎x⏎3. last⏎' } },
  },
  {
    kind: 'numbered',
    container: 'item',
    place: 'start',
    file: '- outer⏎  1. first⏎  2. \\⏎     xapples pears⏎  3. last⏎- after⏎',
  },
  {
    kind: 'numbered',
    container: 'item',
    place: 'middle',
    file: '- outer⏎  1. first⏎  2. apples \\⏎     xpears⏎  3. last⏎- after⏎',
  },
  {
    kind: 'numbered',
    container: 'item',
    place: 'end',
    file: '- outer⏎  1. first⏎  2. apples pears\\⏎     x⏎  3. last⏎- after⏎',
  },
  {
    kind: 'numbered',
    container: 'item',
    place: 'empty',
    file: '- outer⏎  1. first⏎- x⏎⏎  3. last⏎- after⏎',
    known: {
      on: {
        issue: 2004,
        file: '- outer⏎  1. first⏎- ⏎  3. last⏎- after⏎',
        refusal: "These changes can't be tracked together.",
      },
    },
  },
  {
    kind: 'numbered',
    container: 'quote',
    place: 'start',
    file: '> 1. first⏎> 2. \\⏎>    xapples pears⏎> 3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'quote',
    place: 'middle',
    file: '> 1. first⏎> 2. apples \\⏎>    xpears⏎> 3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'quote',
    place: 'end',
    file: '> 1. first⏎> 2. apples pears\\⏎>    x⏎> 3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'quote',
    place: 'empty',
    file: '> 1. first⏎>⏎> x⏎>⏎> 3. last⏎',
    known: { on: { issue: 2004, file: '> 1. first⏎>⏎>x⏎> 3. last⏎' } },
  },
  {
    kind: 'task',
    container: 'top',
    place: 'start',
    file: '- [ ] first⏎- [ ] \\⏎  xapples pears⏎- [ ] last⏎',
  },
  {
    kind: 'task',
    container: 'top',
    place: 'middle',
    file: '- [ ] first⏎- [ ] apples \\⏎  xpears⏎- [ ] last⏎',
  },
  {
    kind: 'task',
    container: 'top',
    place: 'end',
    file: '- [ ] first⏎- [ ] apples pears\\⏎  x⏎- [ ] last⏎',
  },
  { kind: 'task', container: 'top', place: 'empty', file: '- [ ] first⏎- [ ]\\⏎  x⏎- [ ] last⏎' },
  {
    kind: 'task',
    container: 'item',
    place: 'start',
    file: '- outer⏎  - [ ] first⏎  - [ ] \\⏎    xapples pears⏎  - [ ] last⏎- after⏎',
  },
  {
    kind: 'task',
    container: 'item',
    place: 'middle',
    file: '- outer⏎  - [ ] first⏎  - [ ] apples \\⏎    xpears⏎  - [ ] last⏎- after⏎',
  },
  {
    kind: 'task',
    container: 'item',
    place: 'end',
    file: '- outer⏎  - [ ] first⏎  - [ ] apples pears\\⏎    x⏎  - [ ] last⏎- after⏎',
  },
  {
    kind: 'task',
    container: 'item',
    place: 'empty',
    file: '- outer⏎  - [ ] first⏎  - [ ]\\⏎    x⏎  - [ ] last⏎- after⏎',
  },
  {
    kind: 'task',
    container: 'quote',
    place: 'start',
    file: '> - [ ] first⏎> - [ ] \\⏎>   xapples pears⏎> - [ ] last⏎',
  },
  {
    kind: 'task',
    container: 'quote',
    place: 'middle',
    file: '> - [ ] first⏎> - [ ] apples \\⏎>   xpears⏎> - [ ] last⏎',
  },
  {
    kind: 'task',
    container: 'quote',
    place: 'end',
    file: '> - [ ] first⏎> - [ ] apples pears\\⏎>   x⏎> - [ ] last⏎',
  },
  {
    kind: 'task',
    container: 'quote',
    place: 'empty',
    file: '> - [ ] first⏎> - [ ]\\⏎>   x⏎> - [ ] last⏎',
  },
  { odd: 'the start of the document', file: 'xapples pears⏎⏎Last.⏎' },
  { odd: 'a document of one line', file: 'xapples pears' },
  { odd: 'the end of the document', file: 'First.⏎⏎xapples pears' },
  {
    odd: 'the first line of a callout',
    file: '> [!NOTE]⏎> xapples pears⏎',
    known: {
      // The letter goes after the `> ` since #1960; the backslash that ends the alert stays.
      off: { issue: 2018, file: '> [!NOTE]\\⏎> xapples pears⏎' },
      on: { issue: 2018, file: '> [!NOTE]\\⏎> xapples pears⏎' },
    },
  },
  {
    odd: 'the first line of a code block',
    file: '```⏎⏎xapples pears⏎```⏎',
    known: { on: { issue: 2019, file: '```⏎⏎xapples pears⏎```⏎⏎' } },
  },
  { odd: 'a table cell', file: '| a | b |⏎| - | - |⏎| <br>xapples pears | c |⏎' },
  { odd: 'an item after a picture', file: '- ![a](p.png)⏎- \\⏎  xapples pears⏎' },
  {
    odd: 'the text after a hidden closer of your own',
    file: 'Some <ins>new </ins>\\⏎xapples pears⏎',
  },
  {
    odd: 'the text after a hidden closer of another person',
    file: 'Some <ins>new </ins>\\⏎xapples pears⏎',
  },
];
