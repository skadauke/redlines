// @vitest-environment happy-dom
// White space at the start of a heading's text (format §3.2, #1608). Markdown shows none of it, and
// a tracked change's marker in front of it would make it text of the heading: the first word of
// `## gamma 42` selected and deleted left `## <del gamma> 42`, which a reader of the file reads as
// ` 42` where the newest view reads `42`. With Track Changes on, the deletion takes the space, and
// a space typed there writes nothing; with it off, no marker is written, and the keys type as ever.

import { scriptRows } from './script.ts';

scriptRows([
  {
    name: 'the first word of a heading, selected and deleted, goes with its space',
    doc: '## [gamma] 42',
    keys: ['Backspace'],
    tc: true,
    expect: { file: '## <del gamma >42', newest: '## 42', original: '## gamma 42' },
  },
  {
    name: 'the same with Delete, under a paragraph and in a quote',
    doc: 'Above.⏎⏎> ### [gamma] beta 42',
    keys: ['Delete'],
    tc: true,
    expect: { file: 'Above.⏎⏎> ### <del gamma >beta 42', newest: 'Above.⏎⏎> ### beta 42' },
  },
  {
    name: 'a word typed over the first word keeps the space after it',
    doc: '## [gamma] 42',
    keys: [{ type: 'x' }],
    tc: true,
    expect: { file: '## <sub gamma>x</sub> 42', newest: '## x 42' },
  },
  {
    name: 'a space typed at the start of the text writes nothing, and the word after it is typed',
    doc: '## ‸gamma 42',
    keys: [{ type: ' ' }, { type: 'x' }],
    tc: true,
    expect: { file: '## <ins>x</ins>gamma 42', caret: '## <ins>x‸</ins>gamma 42' },
  },
  {
    name: 'with Track Changes off the keys type as ever',
    doc: '## [gamma] 42',
    keys: ['Backspace', { type: ' ' }],
    tc: false,
    expect: { file: '##   42' },
  },
]);
