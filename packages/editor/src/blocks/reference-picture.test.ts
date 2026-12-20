// @vitest-environment happy-dom
// A reference-style picture (`![a picture][pic]`, `[pic]: picture.png` below it) with Track Changes
// on (#1849): text typed under its definition opens on a line of its own, as under a rule, and
// never stands on the definition's line, where micromark would read the definition as text and the
// picture as its words. Each row is held to the invariants of a script, `render` among them: the
// file reads as its newest view by micromark.
import { scriptRows } from './script.ts';

scriptRows([
  {
    name: '↓ from the picture, then a letter (the review of #1846)',
    doc: 'Intro⏎⏎![a picture][pic]‸⏎⏎[pic]: picture.png⏎',
    keys: ['ArrowDown', { type: 'x' }],
    tc: true,
    expect: { file: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png⏎<ins>⏎⏎x</ins>' },
  },
  {
    name: 'a letter at the end of the file, under the definition',
    doc: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png⏎‸',
    keys: [{ type: 'x' }],
    tc: true,
    expect: { file: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png⏎<ins>⏎⏎x</ins>' },
  },
  {
    name: "Return at the end of the definition's line, then a letter",
    doc: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png‸⏎',
    keys: ['Enter', { type: 'x' }],
    tc: true,
    expect: { file: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png⏎<ins>⏎⏎x</ins>' },
  },
  {
    name: 'under a definition with a title',
    doc: '![a picture][pic]⏎⏎[pic]: picture.png "A title"⏎‸',
    keys: [{ type: 'x' }],
    tc: true,
    expect: { file: '![a picture][pic]⏎⏎[pic]: picture.png "A title"⏎<ins>⏎⏎x</ins>' },
  },
  {
    name: 'under two definitions',
    doc: '![a picture][pic]⏎⏎[pic]: picture.png⏎[l]: https://example.com⏎‸',
    keys: [{ type: 'x' }],
    tc: true,
    expect: {
      file: '![a picture][pic]⏎⏎[pic]: picture.png⏎[l]: https://example.com⏎<ins>⏎⏎x</ins>',
    },
  },
  {
    name: 'in a quote',
    doc: '> ![a picture][pic]⏎>⏎> [pic]: picture.png⏎> ‸',
    keys: [{ type: 'x' }],
    tc: true,
    expect: { file: '> ![a picture][pic]⏎>⏎> [pic]: picture.png⏎> <ins>⏎>⏎> x</ins>' },
  },
  {
    name: 'in front of the text under the definition',
    doc: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png⏎‸more',
    keys: [{ type: 'x' }],
    tc: true,
    expect: { file: 'Intro⏎⏎![a picture][pic]⏎⏎[pic]: picture.png⏎<ins>⏎⏎x</ins>more' },
  },
]);
