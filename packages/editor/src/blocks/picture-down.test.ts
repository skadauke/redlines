// @vitest-environment happy-dom
// ↓ from the last line of a picture block opens the paragraph below it (#514), for an image written
// as a tag as for `![…](…)` (#633). With Track Changes on, what is typed there is written as the
// block below it needs (the rows at the end of this file).
import { accept, applyChanges, parse, reject } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { notation, runScript, scriptRows } from './script.ts';

const down = (doc: string) =>
  runScript({ name: doc, doc, keys: ['ArrowDown'], tc: false, expect: {} }).caret;

describe('↓ at the end of a picture block', () => {
  it('opens a paragraph under a Markdown image (the baseline)', () => {
    expect(down('![a](a.png)‸')).not.toBe('![a](a.png)‸');
  });
  for (const doc of [
    '<img src="a.png" width="100">‸',
    '<img src="a.png" width="100" align="left">‸',
    'Text.⏎⏎<img src="a.png" width="100">‸',
  ]) {
    it(`does the same under ${doc}`, () => {
      expect(down(doc)).not.toBe(doc);
    });
  }
  // Below a list whose last item ends in the picture; the caret never goes back (#1848).
  for (const [doc, caret] of [
    ['- item⏎⏎  ![a](a.png)‸⏎', '- item⏎⏎  ![a](a.png)⏎⏎‸⏎'],
    ['- ![a](a.png)‸⏎', '- ![a](a.png)⏎⏎‸⏎'],
  ] as const) {
    it(`opens the paragraph below the list from ${doc}`, () => {
      expect(down(doc)).toBe(caret);
    });
  }
});

/** The body of a file, without its ledger. */
const bodyOf = (file: string) => file.split('\n<!-- redlines')[0]!;

/** Every order of deciding every mark of `file`, one at a time: what each set of decisions gives. */
function everyOrder(file: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const walk = (text: string, decided: string[]) => {
    const key = [...decided].sort().join(' ') || '(none)';
    out.set(key, (out.get(key) ?? new Set()).add(notation(bodyOf(text))));
    for (const { id } of parse(text).marks) {
      for (const [how, decide] of [
        ['a', accept],
        ['r', reject],
      ] as const) {
        walk(applyChanges(text, decide(text, id)), [...decided, `${how}${id}`]);
      }
    }
  };
  walk(file, []);
  return out;
}

// Typed below the last block of the document with Track Changes on (#514): below a quote, an alert
// or an HTML block whose tag is a block tag (`<div>`, `<details>`), the Return's break goes in the
// insertion as the author's split at the end of its last line, as below any paragraph (#1834).
// Below a table, an image alone, a tag alone that is no block tag (`<img>`, `<br>`) or a rule it
// doesn't: the split on a table's last row, rejected with the insertion accepted, would put the text
// after the row's last pipe, a cell that every reader drops; a marker on an image's line keeps it
// from being a figure (format §3.3); and after such a tag it makes the tag's HTML block a paragraph
// while it is pending. There the insertion's opener stands alone on the line right under the block,
// and its closer alone on the line after the text (#1847): the block's lines are as they were, and
// rejecting it gives the file back byte for byte.
describe('↓ then a letter at the end of the document, Track Changes on (#514, #1834)', () => {
  const ROWS: { name: string; doc: string; file: string; decided: Record<string, string> }[] = [
    {
      name: 'a table',
      doc: 'Intro⏎⏎| A | B |⏎| - | - |⏎| 1 | 2‸ |⏎',
      file: 'Intro⏎⏎| A | B |⏎| - | - |⏎| 1 | 2 |⏎<ins>⏎⏎x⏎</ins>',
      decided: {
        azbb9: 'Intro⏎⏎| A | B |⏎| - | - |⏎| 1 | 2 |⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎| A | B |⏎| - | - |⏎| 1 | 2 |⏎',
      },
    },
    {
      name: 'an image',
      doc: 'Intro⏎⏎![a picture](picture.png)‸⏎',
      file: 'Intro⏎⏎![a picture](picture.png)⏎<ins>⏎⏎x⏎</ins>',
      decided: {
        azbb9: 'Intro⏎⏎![a picture](picture.png)⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎![a picture](picture.png)⏎',
      },
    },
    {
      name: 'an image as a tag',
      doc: 'Intro⏎⏎<img src="a.png" width="100">‸',
      file: 'Intro⏎⏎<img src="a.png" width="100">⏎⏎<ins>⏎⏎x</ins>',
      decided: {
        azbb9: 'Intro⏎⏎<img src="a.png" width="100">⏎⏎x',
        rzbb9: 'Intro⏎⏎<img src="a.png" width="100">⏎⏎',
      },
    },
    // The picture is the last line of a list item: the text goes in a paragraph below the list, as
    // the view draws it, never at the document's start or under the picture's line, where it would
    // go on the picture's paragraph (#1848).
    {
      name: 'an image in a list item',
      doc: '- item⏎⏎  ![a picture](picture.png)‸⏎',
      file: '- item⏎⏎  ![a picture](picture.png)⏎⏎<ins>⏎⏎x</ins>',
      decided: {
        azbb9: '- item⏎⏎  ![a picture](picture.png)⏎⏎x⏎',
        rzbb9: '- item⏎⏎  ![a picture](picture.png)⏎⏎⏎',
      },
    },
    {
      name: "an image on a list item's own line",
      doc: 'Intro⏎⏎- ![a picture](picture.png)‸⏎',
      file: 'Intro⏎⏎- ![a picture](picture.png)⏎⏎<ins>⏎⏎x</ins>',
      decided: {
        azbb9: 'Intro⏎⏎- ![a picture](picture.png)⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎- ![a picture](picture.png)⏎⏎⏎',
      },
    },
    {
      name: 'an image as a tag in a list item',
      doc: '- item⏎⏎  <img src="a.png" width="100">‸⏎',
      file: '- item⏎⏎  <img src="a.png" width="100">⏎<ins>⏎⏎x⏎</ins>',
      decided: {
        azbb9: '- item⏎⏎  <img src="a.png" width="100">⏎⏎x⏎',
        rzbb9: '- item⏎⏎  <img src="a.png" width="100">⏎',
      },
    },
    {
      name: 'a one-column table',
      doc: 'Intro⏎⏎| A |⏎| - |⏎| 1‸ |⏎',
      file: 'Intro⏎⏎| A |⏎| - |⏎| 1 |⏎<ins>⏎⏎x⏎</ins>',
      decided: {
        azbb9: 'Intro⏎⏎| A |⏎| - |⏎| 1 |⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎| A |⏎| - |⏎| 1 |⏎',
      },
    },
    {
      name: 'a rule',
      doc: 'Intro⏎⏎---‸⏎',
      file: 'Intro⏎⏎---⏎<ins>⏎⏎x⏎</ins>',
      decided: {
        azbb9: 'Intro⏎⏎---⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎---⏎',
      },
    },
    {
      name: 'a line break tag',
      doc: 'Intro⏎⏎<br>‸⏎',
      file: 'Intro⏎⏎<br>⏎<ins>⏎⏎x⏎</ins>',
      decided: {
        azbb9: 'Intro⏎⏎<br>⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎<br>⏎',
      },
    },
    {
      name: 'a div closed on its last line',
      doc: 'Intro⏎⏎<div>⏎hi⏎</div>‸⏎',
      file: 'Intro⏎⏎<div>⏎hi⏎</div><ins><split>⏎⏎x</ins>',
      decided: {
        'azbb9 azcb9': 'Intro⏎⏎<div>⏎hi⏎</div>⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎<div>⏎hi⏎</div>⏎',
      },
    },
    {
      name: 'a details tag alone',
      doc: 'Intro⏎⏎<details>‸⏎',
      file: 'Intro⏎⏎<details><ins><split>⏎⏎x</ins>',
      decided: {
        'azbb9 azcb9': 'Intro⏎⏎<details>⏎⏎x⏎',
        rzbb9: 'Intro⏎⏎<details>⏎',
      },
    },
    {
      name: 'a quote',
      doc: 'Intro⏎⏎> quoted words‸⏎',
      file: 'Intro⏎⏎> quoted words<ins><split>⏎⏎x</ins>',
      decided: {
        'azbb9 azcb9': 'Intro⏎⏎> quoted words⏎⏎x⏎',
        // The split rejected joins the text to the quote's, as any paragraph's split does.
        'azbb9 rzcb9': 'Intro⏎⏎> quoted wordsx⏎',
        'azcb9 rzbb9': 'Intro⏎⏎> quoted words⏎',
        'rzbb9 rzcb9': 'Intro⏎⏎> quoted words⏎',
        rzbb9: 'Intro⏎⏎> quoted words⏎',
      },
    },
    {
      name: 'a quote without a final line break',
      doc: 'Intro⏎⏎> quoted words‸',
      file: 'Intro⏎⏎> quoted words<ins><split>⏎⏎x</ins>',
      decided: {
        'azbb9 azcb9': 'Intro⏎⏎> quoted words⏎⏎x',
        'azbb9 rzcb9': 'Intro⏎⏎> quoted wordsx',
        'rzbb9 rzcb9': 'Intro⏎⏎> quoted words',
        rzbb9: 'Intro⏎⏎> quoted words',
      },
    },
    {
      name: 'an alert',
      doc: 'Intro⏎⏎> [!NOTE]⏎> the note‸⏎',
      file: 'Intro⏎⏎> [!NOTE]⏎> the note<ins><split>⏎⏎x</ins>',
      decided: {
        'azbb9 azcb9': 'Intro⏎⏎> [!NOTE]⏎> the note⏎⏎x⏎',
        'azbb9 rzcb9': 'Intro⏎⏎> [!NOTE]⏎> the notex⏎',
        'rzbb9 rzcb9': 'Intro⏎⏎> [!NOTE]⏎> the note⏎',
        rzbb9: 'Intro⏎⏎> [!NOTE]⏎> the note⏎',
      },
    },
    {
      name: 'an HTML block',
      doc: 'Intro⏎⏎<div>⏎hi⏎</div>‸',
      file: 'Intro⏎⏎<div>⏎hi⏎</div><ins><split>⏎⏎x</ins>',
      decided: {
        'azbb9 azcb9': 'Intro⏎⏎<div>⏎hi⏎</div>⏎⏎x',
        'azbb9 rzcb9': 'Intro⏎⏎<div>⏎hi⏎</div>x',
        'rzbb9 rzcb9': 'Intro⏎⏎<div>⏎hi⏎</div>',
        rzbb9: 'Intro⏎⏎<div>⏎hi⏎</div>',
      },
    },
  ];

  // The file, and the invariants of a script (every order of decisions reads alike, the file reads
  // as its newest view by micromark, no more markers start a line).
  scriptRows(
    ROWS.map(({ name, doc, file }) => ({
      name,
      doc,
      keys: ['ArrowDown', { type: 'x' }],
      tc: true,
      expect: { file },
    })),
  );

  // Every order of decisions, exactly: each set of decisions gives one text, whatever the order.
  for (const { name, doc, decided } of ROWS) {
    it(`${name}: every order of decisions`, () => {
      const { file } = runScript({
        name,
        doc,
        keys: ['ArrowDown', { type: 'x' }],
        tc: true,
        expect: {},
      });
      const orders = everyOrder(file);
      for (const [key, texts] of orders) expect([...texts], key).toHaveLength(1);
      for (const [key, text] of Object.entries(decided)) {
        expect([...(orders.get(key) ?? [])], key).toEqual([text]);
      }
    });
  }
});

// The same below an image in the middle of the document, Return then a letter: the insertion opens
// on a line of its own, and the image's line is as it was.
describe('Return then a letter after an image, Track Changes on', () => {
  scriptRows([
    {
      name: 'a Markdown image',
      doc: 'Intro⏎⏎![a](a.png)‸⏎⏎Next.',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { file: 'Intro⏎⏎![a](a.png)⏎⏎<ins>⏎⏎x</ins>⏎⏎Next.' },
    },
    // Outside a pandoc file the braces are text after the image, as every reader shows them, and
    // the view draws them so (in a pandoc file they are its size: picture-line.test.ts).
    {
      name: 'an image with braces after it, outside a pandoc file, is a paragraph',
      doc: 'Intro⏎⏎![a](a.png){width=50%}‸⏎⏎Next.',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { file: 'Intro⏎⏎![a](a.png){width=50%}<ins><split>⏎⏎x</ins>⏎⏎Next.' },
    },
    {
      name: 'an image with words after it is a paragraph, which the split ends',
      doc: 'Intro⏎⏎![a](a.png) and words‸⏎⏎Next.',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { file: 'Intro⏎⏎![a](a.png) and words<ins><split>⏎⏎x</ins>⏎⏎Next.' },
    },
  ]);
});

// The line ↓ leaves holds pictures and nothing to type in, last in the document, in every kind of
// item and container (#1848). What ↓ then a letter writes is the same for all: the picture's lines as
// they were, then the paragraph below the list and the quote, its opener on a line of its own.
// Backspace then takes back exactly what the letter wrote, and ↑ goes back to the picture's line.
describe('↓ from a line of pictures alone, last in the document, in any container (#1848)', () => {
  const PICTURES: [string, string][] = [
    ['a bullet’s own line', '- ![p](p.png)'],
    ['a bullet, under its text', '- item⏎⏎  ![p](p.png)'],
    ['a numbered item', '1. ![p](p.png)'],
    ['an open task', '- [ ] ![p](p.png)'],
    ['a done task', '- [x] ![p](p.png)'],
    ['a task, under its text', '- [ ] item⏎⏎  ![p](p.png)'],
    ['a nested item', '- a⏎  - ![p](p.png)'],
    ['a quote in an item', '- > ![p](p.png)'],
    ['an item in a quote', '> - ![p](p.png)'],
    ['a quote', '> ![p](p.png)'],
    ['a tag in an item', '- <img src="p.png" width="100">'],
    ['a linked picture in an item', '- [![p](p.png)](https://example.com)'],
    ['two pictures in an item', '- ![a](a.png) ![b](b.png)'],
    ['an item under a paragraph', 'Intro⏎⏎- [ ] ![p](p.png)'],
    // An alert's paragraph starts on the line of its type, which the view draws as its head.
    ['an alert', '> [!NOTE]⏎> ![p](p.png)'],
    ['an alert with a title', '> [!NOTE] A title⏎> ![p](p.png)'],
    ['an item in an alert', '> [!TIP]⏎> - ![p](p.png)'],
    // A Quarto callout's closing fence is hidden, and a letter typed after it would no longer
    // close the callout: the picture is the callout's last line, the caret after it.
    ['a Quarto callout', '::: {.callout-note}⏎![p](p.png)‸⏎:::'],
    ['a Quarto callout, blank lines in it', '::: {.callout-note}⏎⏎![p](p.png)‸⏎⏎:::'],
    ['a Quarto callout with a title', '::: {.callout-tip}⏎## A title⏎⏎![p](p.png)‸⏎:::'],
  ];
  // With and without the file's last line break; the caret after the pictures.
  const DOCS = PICTURES.flatMap(([name, marked]) => {
    const at = marked.includes('‸') ? marked : `${marked}‸`;
    const lines = at.replace('‸', '');
    const dialect = lines.startsWith(':::') ? ('pandoc' as const) : ('gfm' as const);
    return [
      { name, lines, dialect, doc: `${at}⏎` },
      { name: `${name}, no last line break`, lines, dialect, doc: at },
    ];
  });

  scriptRows(
    DOCS.map(({ name, lines, doc, dialect }) => ({
      name: `${name}: ↓ then a letter, Track Changes on`,
      doc,
      dialect,
      keys: ['ArrowDown', { type: 'x' }],
      tc: true,
      expect: { file: `${lines}⏎⏎<ins>⏎⏎x</ins>` },
    })),
  );
  scriptRows(
    DOCS.map(({ name, lines, doc, dialect }) => ({
      name: `${name}: ↓ then a letter, Track Changes off`,
      doc,
      dialect,
      keys: ['ArrowDown', { type: 'x' }],
      tc: false,
      expect: { file: `${lines}⏎⏎x${doc.endsWith('⏎') ? '⏎' : ''}` },
    })),
  );

  /** The file a script leaves, with the ledger, byte for byte. */
  const fileAfter = (
    doc: string,
    keys: Parameters<typeof runScript>[0]['keys'],
    tc: boolean,
    dialect: 'gfm' | 'pandoc',
  ) => runScript({ name: doc, doc, keys, tc, dialect, expect: {} }).file;

  for (const { name, doc, dialect } of DOCS) {
    for (const tc of [true, false]) {
      it(`${name}: Backspace takes back exactly the letter, Track Changes ${tc ? 'on' : 'off'}`, () => {
        // ↓ alone writes nothing to the file: the paragraph it opens is the editor's until typed in.
        expect(fileAfter(doc, ['ArrowDown', { type: 'x' }, 'Backspace'], tc, dialect)).toBe(
          fileAfter(doc, ['ArrowDown'], tc, dialect),
        );
        expect(fileAfter(doc, ['ArrowDown', { type: 'x' }, 'Backspace'], tc, dialect)).toBe(
          fileAfter(doc, [], tc, dialect),
        );
      });
    }
    it(`${name}: ↑ from the letter goes back to the end of the pictures`, () => {
      const { caret } = runScript({
        name,
        doc,
        keys: ['ArrowDown', { type: 'x' }, 'ArrowUp'],
        tc: false,
        dialect,
        expect: {},
      });
      const end = doc.endsWith('⏎') ? '⏎' : '';
      expect(caret).toBe(`${doc.replace(/⏎$/, '')}⏎⏎x${end}`);
    });
  }
});
