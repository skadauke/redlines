// The table of ← to the start of a block's text (#1898, option B; #1579 was its first bug, met in
// build 23's Test Drive): from one character into the text, ← and a letter typed. The letter goes
// at the start of the text, after the block's syntax (`## `, `- `, `1. `, `- [ ] `, `> `), which
// shows where the caret went.

import type { Row } from './rows.ts';

export const ARROW_LEFT: Row[] = [
  { kind: 'paragraph', container: 'top', place: 'start', file: 'First.⏎⏎xapples pears⏎⏎Last.⏎' },
  {
    kind: 'paragraph',
    container: 'item',
    place: 'start',
    file: '- outer⏎  First.⏎⏎  xapples pears⏎⏎  Last.⏎- after⏎',
  },
  {
    kind: 'paragraph',
    container: 'quote',
    place: 'start',
    file: '> First.⏎>⏎> xapples pears⏎>⏎> Last.⏎',
  },
  { kind: 'heading', container: 'top', place: 'start', file: 'First.⏎⏎## xapples pears⏎⏎Last.⏎' },
  {
    kind: 'heading',
    container: 'item',
    place: 'start',
    file: '- outer⏎  First.⏎⏎  ## xapples pears⏎⏎  Last.⏎- after⏎',
  },
  {
    kind: 'heading',
    container: 'quote',
    place: 'start',
    file: '> First.⏎>⏎> ## xapples pears⏎>⏎> Last.⏎',
  },
  { kind: 'bullet', container: 'top', place: 'start', file: '- first⏎- xapples pears⏎- last⏎' },
  {
    kind: 'bullet',
    container: 'item',
    place: 'start',
    file: '- outer⏎  - first⏎  - xapples pears⏎  - last⏎- after⏎',
  },
  {
    kind: 'bullet',
    container: 'quote',
    place: 'start',
    file: '> - first⏎> - xapples pears⏎> - last⏎',
  },
  {
    kind: 'numbered',
    container: 'top',
    place: 'start',
    file: '1. first⏎2. xapples pears⏎3. last⏎',
  },
  {
    kind: 'numbered',
    container: 'item',
    place: 'start',
    file: '- outer⏎  1. first⏎  2. xapples pears⏎  3. last⏎- after⏎',
  },
  {
    kind: 'numbered',
    container: 'quote',
    place: 'start',
    file: '> 1. first⏎> 2. xapples pears⏎> 3. last⏎',
  },
  {
    kind: 'task',
    container: 'top',
    place: 'start',
    file: '- [ ] first⏎- [ ] xapples pears⏎- [ ] last⏎',
  },
  {
    kind: 'task',
    container: 'item',
    place: 'start',
    file: '- outer⏎  - [ ] first⏎  - [ ] xapples pears⏎  - [ ] last⏎- after⏎',
  },
  {
    kind: 'task',
    container: 'quote',
    place: 'start',
    file: '> - [ ] first⏎> - [ ] xapples pears⏎> - [ ] last⏎',
  },
  { odd: 'the start of the document', file: 'xapples pears⏎⏎Last.⏎' },
  { odd: 'a document of one line', file: 'xapples pears' },
  { odd: 'the end of the document', file: 'First.⏎⏎xapples pears' },
  { odd: 'the first line of a callout', file: '> [!NOTE]⏎> xapples pears⏎' },
  {
    odd: 'the first line of a code block',
    file: '```⏎xapples pears⏎```⏎',
    known: { on: { issue: 2019, file: '```⏎xapples pears⏎```⏎⏎' } },
  },
  { odd: 'a table cell', file: '| a | b |⏎| - | - |⏎| xapples pears | c |⏎' },
  { odd: 'an item after a picture', file: '- ![a](p.png)⏎- xapples pears⏎' },
  { odd: 'the text after a hidden closer of your own', file: 'Some <ins>new </ins>xapples pears⏎' },
  {
    odd: 'the text after a hidden closer of another person',
    file: 'Some <ins>new </ins>xapples pears⏎',
  },
];
