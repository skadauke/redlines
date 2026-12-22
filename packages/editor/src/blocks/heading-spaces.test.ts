// @vitest-environment happy-dom
// White space at the start of a heading's text (format §3.2, #1608). Markdown shows none of it, and
// a tracked change's marker in front of it would make it text of the heading: the first word of
// `## gamma 42` selected and deleted left `## <del gamma> 42`, which a reader of the file reads as
// ` 42` where the newest view reads `42`. With Track Changes on, the deletion takes the space, a
// word typed in its place gets it back, and a space typed there writes nothing; a deletion right in
// front of a closing run of `#`s leaves the space the run needs. With Track Changes off, no marker
// is written, and the keys type as ever.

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
    // A word typed in place of the deleted one gets the space back (review of #1982): the caret
    // comes before it, so that the word goes on.
    name: 'a word typed after the deleted first word is followed by its space',
    doc: '## [gamma] 42',
    keys: ['Backspace', { type: 'd' }, { type: 'e' }],
    tc: true,
    expect: {
      file: '## <del gamma ><ins>de </ins>42',
      caret: '## <del gamma ><ins>de‸ </ins>42',
      newest: '## de 42',
      original: '## gamma 42',
    },
  },
  {
    name: "the same after another person's deletion of the first word",
    doc: '## <del gamma >‸42',
    others: 'bo',
    keys: [{ type: 'd' }, { type: 'e' }],
    tc: true,
    expect: { newest: '## de 42', original: '## gamma 42' },
  },
  {
    // A heading's closing run is closed only after white space: the deletion leaves it there.
    name: 'the only word of a heading with a closing run, deleted, leaves the space before the run',
    doc: '## [gamma] ##',
    keys: ['Backspace'],
    tc: true,
    expect: { file: '## <del gamma> ##', newest: '##  ##', original: '## gamma ##' },
  },
  {
    name: 'the same in a quote and an item, after more than one space, and with Delete',
    doc: '> - # [gamma]  ##',
    keys: ['Delete'],
    tc: true,
    expect: { file: '> - # <del gamma>  ##', original: '> - # gamma  ##' },
  },
  {
    // The editor's keys take the run with the heading's last text; the file reads as its views.
    name: 'the last word deleted with the space after it reads as written',
    doc: '## gamma [42 ]##',
    keys: ['Backspace'],
    tc: true,
    expect: { original: '## gamma 42 ##' },
  },
  {
    // A word typed after deleting a heading's last word in a quote, in front of its closing run, is
    // a replacement of the heading with its quote, as outside the quote (#2010).
    name: 'a word typed after the deleted last word of a heading in a quote replaces it',
    doc: '> ## alpha [gamma] ##',
    keys: ['Backspace', { type: 'x' }],
    tc: true,
    expect: {
      file: '<sub > ## alpha gamma ##>⏎⏎> ## alpha x ##⏎</sub>',
      newest: '> ## alpha x ##⏎',
      original: '> ## alpha gamma ##',
    },
  },
  {
    name: 'the same for its only word, and in a quote in an item',
    doc: '- > # [gamma] #',
    keys: ['Backspace', { type: 'x' }],
    tc: true,
    expect: { newest: '- > # x #⏎', original: '- > # gamma #' },
  },
  {
    name: 'with Track Changes off the keys type as ever',
    doc: '## [gamma] 42',
    keys: ['Backspace', { type: ' ' }],
    tc: false,
    expect: { file: '##   42' },
  },
]);
