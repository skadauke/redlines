// @vitest-environment happy-dom
// A reference-style picture (`![a picture][pic]`, `[pic]: picture.png` below it) with Track Changes
// on (#1849): text typed under its definition opens on a line of its own, as under a rule, and
// never stands on the definition's line, where micromark would read the definition as text and the
// picture as its words. Each row is held to the invariants of a script, `render` among them: the
// file reads as its newest view by micromark.
import { scriptRows } from './script.ts';
import type { Step } from './script.ts';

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

// Deleting a reference-style picture deletes the picture, and never its definition, which other
// pictures may use (the review of #2011): with Backspace or Delete, Track Changes on and off.
scriptRows(
  (
    [
      [
        'the picture alone on its line',
        '⟦![a picture][pic]⟧⏎⏎[pic]: picture.png⏎',
        '<del ![a picture][pic]⏎⏎>⏎⏎‸[pic]: picture.png',
        '‸⏎⏎[pic]: picture.png⏎',
      ],
      [
        'the picture among words',
        'Intro ⟦![a picture][pic]⟧ more⏎⏎[pic]: picture.png⏎',
        'Intro <del ![a picture][pic]>‸ more⏎⏎[pic]: picture.png',
        'Intro ‸ more⏎⏎[pic]: picture.png⏎',
      ],
      [
        'one of two pictures of one definition',
        '⟦![a][pic]⟧ and ![b][pic]⏎⏎[pic]: picture.png⏎',
        '<del ![a][pic]>⏎⏎‸ and ![b][pic]⏎⏎[pic]: picture.png',
        '‸ and ![b][pic]⏎⏎[pic]: picture.png⏎',
      ],
    ] as const
  ).flatMap(([name, doc, tracked, plain]) =>
    (['Backspace', 'Delete'] as const).flatMap((key) => [
      {
        name: `${key} on ${name}, Track Changes on`,
        doc,
        keys: [key],
        tc: true,
        expect: { caret: tracked },
      },
      {
        name: `${key} on ${name}, Track Changes off`,
        doc,
        keys: [key],
        tc: false,
        expect: { caret: plain },
      },
    ]),
  ),
);

// An edit on a definition's own lines (#1997): with Track Changes on, the definition's unit is
// replaced, so that no marker stands on its lines and the pictures and links that use its label
// keep their address in every order of decisions; with it off, the edit is made as it is.
const ON_DEFINITION: [string, string, Step[], string, string][] = [
  [
    'Backspace at the end of the address, a paragraph after',
    '![a][pic]⏎⏎[pic]: picture.png‸⏎⏎x',
    ['Backspace'],
    '![a][pic]⏎⏎<sub [pic]: picture.png⏎>⏎⏎[pic]: picture.pn⏎</sub>⏎x',
    '![a][pic]⏎⏎[pic]: picture.pn⏎⏎x',
  ],
  [
    'Backspace at the end of the address, at the end of the file',
    '![a][pic]⏎⏎[pic]: picture.png‸',
    ['Backspace'],
    '![a][pic]⏎⏎<sub [pic]: picture.png>⏎⏎[pic]: picture.pn⏎</sub>',
    '![a][pic]⏎⏎[pic]: picture.pn',
  ],
  [
    'Return and a letter under an address on its own line',
    '![a][pic]⏎⏎[pic]:⏎  picture.png⏎‸',
    ['Enter', { type: 'x' }],
    '![a][pic]⏎⏎[pic]:⏎  picture.png⏎⏎<ins>⏎⏎x</ins>',
    '![a][pic]⏎⏎[pic]:⏎  picture.png⏎⏎x',
  ],
  [
    'Return at the end of an address on its own line, and a letter',
    '![a][pic]⏎⏎[pic]:⏎  picture.png‸',
    ['Enter', { type: 'x' }],
    '![a][pic]⏎⏎[pic]:⏎  picture.png⏎  <ins>⏎⏎  x</ins>',
    '![a][pic]⏎⏎[pic]:⏎  picture.png⏎  x',
  ],
  [
    'a letter in the address',
    '![a][pic]⏎⏎[pic]: pict‸ure.png⏎',
    [{ type: 'X' }],
    '![a][pic]⏎⏎<sub [pic]: picture.png>⏎⏎[pic]: pictXure.png⏎</sub>',
    '![a][pic]⏎⏎[pic]: pictXure.png⏎',
  ],
  [
    'a letter in the label',
    '![a][pic]⏎⏎[pi‸c]: picture.png⏎',
    [{ type: 'X' }],
    '![a][pic]⏎⏎<sub [pic]: picture.png>⏎⏎[piXc]: picture.png⏎</sub>',
    '![a][pic]⏎⏎[piXc]: picture.png⏎',
  ],
  [
    'Backspace in the label',
    '![a][pic]⏎⏎[pic‸]: picture.png⏎',
    ['Backspace'],
    '![a][pic]⏎⏎<sub [pic]: picture.png>⏎⏎[pi]: picture.png⏎</sub>',
    '![a][pic]⏎⏎[pi]: picture.png⏎',
  ],
  [
    'a letter in the title',
    '![a][pic]⏎⏎[pic]: picture.png "t‸"⏎',
    [{ type: 'X' }],
    '![a][pic]⏎⏎<sub [pic]: picture.png "t">⏎⏎[pic]: picture.png "tX"⏎</sub>',
    '![a][pic]⏎⏎[pic]: picture.png "tX"⏎',
  ],
  [
    'a letter in an address in angle brackets',
    '![a][pic]⏎⏎[pic]: <pict‸ure.png>⏎',
    [{ type: 'X' }],
    '![a][pic]⏎⏎<sub [pic]: <picture.png>>⏎⏎[pic]: <pictXure.png>⏎</sub>',
    '![a][pic]⏎⏎[pic]: <pictXure.png>⏎',
  ],
  [
    'a letter in a quote',
    '![a][pic]⏎⏎> [pic]: pict‸ure.png⏎',
    [{ type: 'X' }],
    '![a][pic]⏎⏎<sub > [pic]: picture.png>⏎⏎> [pic]: pictXure.png⏎</sub>',
    '![a][pic]⏎⏎> [pic]: pictXure.png⏎',
  ],
  [
    'Backspace in a quote',
    '![a][pic]⏎⏎> [pic]: picture.png‸⏎',
    ['Backspace'],
    '![a][pic]⏎⏎<sub > [pic]: picture.png>⏎⏎> [pic]: picture.pn⏎</sub>',
    '![a][pic]⏎⏎> [pic]: picture.pn⏎',
  ],
  [
    'a letter in a list item',
    '![a][pic]⏎⏎- [pic]: pict‸ure.png⏎',
    [{ type: 'X' }],
    '![a][pic]⏎⏎<sub - [pic]: picture.png>⏎- [pic]: pictXure.png⏎</sub>',
    '![a][pic]⏎⏎- [pic]: pictXure.png⏎',
  ],
  [
    'Backspace in a list item',
    '![a][pic]⏎⏎- [pic]: picture.png‸⏎',
    ['Backspace'],
    '![a][pic]⏎⏎<sub - [pic]: picture.png>⏎- [pic]: picture.pn⏎</sub>',
    '![a][pic]⏎⏎- [pic]: picture.pn⏎',
  ],
];
scriptRows(
  ON_DEFINITION.flatMap(([name, doc, keys, tracked, plain]) => [
    { name: `${name}, Track Changes on (#1997)`, doc, keys, tc: true, expect: { file: tracked } },
    { name: `${name}, Track Changes off (#1997)`, doc, keys, tc: false, expect: { file: plain } },
  ]),
);

// Bo's change in the unit: in the new text of their replacement of the definition, Ada's is a
// replacement inside it; where no unit holds the edit without taking their change in, Ada is asked
// (to make it untracked, or with Track Changes off to decide theirs first), and nothing is written.
const NO_FINE_FORM = "Track Changes can't record this edit exactly.";
const ACCEPT_FIRST =
  "This edit can't be made with Track Changes off without accepting the pending changes next to it, which would make the file read otherwise than it does now. Accept or reject them first, or turn on Track Changes.";
scriptRows([
  {
    name: "in Bo's replacement of the definition, Track Changes on (#1997)",
    doc: '![a][pic]⏎⏎<sub [pic]: old.png>⏎⏎[pic]: pict‸ure.png⏎</sub>⏎',
    others: 'bo',
    keys: [{ type: 'X' }],
    tc: true,
    expect: {
      file: '![a][pic]⏎⏎<sub [pic]: old.png>⏎⏎<sub [pic]: picture.png>⏎⏎[pic]: pictXure.png⏎</sub>⏎</sub>',
    },
  },
  {
    name: "in Bo's replacement of the definition, Track Changes off (#1997)",
    doc: '![a][pic]⏎⏎<sub [pic]: old.png>⏎⏎[pic]: pict‸ure.png⏎</sub>⏎',
    others: 'bo',
    keys: [{ type: 'X' }],
    tc: false,
    expect: { refusal: ACCEPT_FIRST },
  },
  {
    name: "in Bo's insertion of the definition, Track Changes on (#1997)",
    doc: '![a][pic]⏎⏎<ins>⏎⏎[pic]: pict‸ure.png⏎</ins>⏎',
    others: 'bo',
    keys: [{ type: 'X' }],
    tc: true,
    expect: { file: '![a][pic]⏎⏎<ins>⏎⏎[pic]: picture.png⏎</ins>', refusal: NO_FINE_FORM },
  },
  {
    name: "in Bo's insertion of the definition, Track Changes off (#1997)",
    doc: '![a][pic]⏎⏎<ins>⏎⏎[pic]: pict‸ure.png⏎</ins>⏎',
    others: 'bo',
    keys: [{ type: 'X' }],
    tc: false,
    expect: { file: '![a][pic]⏎⏎<ins>⏎⏎[pic]: picture.png⏎</ins>', refusal: ACCEPT_FIRST },
  },
  {
    name: "Bo's insertion in the text under the definition, Track Changes on (#1997)",
    doc: '![a][pic]⏎⏎[pic]: pict‸ure.png⏎Text <ins>x</ins>⏎',
    others: 'bo',
    keys: [{ type: 'X' }],
    tc: true,
    expect: { file: '![a][pic]⏎⏎[pic]: picture.png⏎Text <ins>x</ins>', refusal: NO_FINE_FORM },
  },
  {
    name: "Bo's insertion in the text under the definition, Track Changes off (#1997)",
    doc: '![a][pic]⏎⏎[pic]: pict‸ure.png⏎Text <ins>x</ins>⏎',
    others: 'bo',
    keys: [{ type: 'X' }],
    tc: false,
    expect: { file: '![a][pic]⏎⏎[pic]: pictXure.png⏎Text <ins>x</ins>' },
  },
]);
