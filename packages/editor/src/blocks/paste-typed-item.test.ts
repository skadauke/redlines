// @vitest-environment happy-dom
import { describe, it } from 'vitest';
import { checkInvariants, runScript } from './script.ts';
import type { Step } from './script.ts';

// Lines pasted as plain text into a bullet typed just before, with Track Changes on (#1964): the
// bullet is the author's own insertion, and the lines go into it, as hers, never refused and with
// no other text replaced around them.
const rows: { name: string; doc: string; keys: Step[]; paste: string; caret: string }[] = [
  {
    name: "an item's second paragraph, below a paragraph",
    doc: 'text‸⏎',
    keys: ['Enter', { type: '-' }, { type: ' ' }],
    paste: 'pqa\n\n  pqb',
    caret: 'text<ins><split>⏎⏎- pqa⏎⏎  pqb‸</ins>',
  },
  {
    name: "a line indented as the item's text, below a paragraph",
    doc: 'text‸⏎',
    keys: ['Enter', { type: '-' }, { type: ' ' }],
    paste: 'pqa\n  pqb',
    caret: 'text<ins><split>⏎⏎- pqa⏎  pqb‸</ins>',
  },
  {
    name: 'three paragraphs, between two paragraphs',
    doc: 'text‸⏎⏎more⏎',
    keys: ['Enter', { type: '- ' }],
    paste: 'pqa\n\n  pqb\n\n  pqc',
    // Between two paragraphs the bullet is an insertion of its own, its opener alone on its line:
    // its splits depend on no other, and stay.
    caret: 'text⏎⏎<ins>⏎⏎- pqa<split>⏎⏎  pqb<split>⏎⏎  pqc‸</ins>⏎⏎more',
  },
  {
    name: 'a bullet typed in a new item of a list: a nested item',
    doc: '- one‸⏎',
    keys: ['Enter', { type: '-' }, { type: ' ' }],
    paste: 'pqa\n\n  pqb',
    caret: '- one<ins><split>⏎- - pqa⏎⏎  pqb‸</ins>',
  },
  {
    name: 'at the end of a bullet typed with text',
    doc: 'text‸⏎⏎more⏎',
    keys: ['Enter', { type: '- ab' }],
    paste: 'pqa\n  pqb',
    caret: 'text<ins><split>⏎⏎- abpqa⏎  pqb‸</ins>⏎⏎more',
  },
  {
    name: 'in the middle of a bullet typed with text',
    doc: 'text‸⏎⏎more⏎',
    keys: ['Enter', { type: '- ab' }, 'ArrowLeft'],
    paste: 'pqa\n\n  pqb',
    caret: 'text<ins><split>⏎⏎- apqa⏎⏎  pqb‸b</ins>⏎⏎more',
  },
  // A paste whose last line is a rule or a setext underline: with its breaks as text, the
  // insertion's closer would stand behind that line, which then is text. The paragraph above is
  // replaced, as before. A line of the paste that isn't indented takes the item's indent, as the
  // same lines pasted as Markdown do (#2191): `---` under `  pqb` is then that line's underline.
  ...(
    [
      ['pqa\n  pqb\n---', '<sub text>⏎⏎text⏎⏎- pqa⏎  pqb⏎  ---‸⏎</sub>⏎⏎more'],
      ['pqa\n  pqb\n  ---', '<sub text>⏎⏎text⏎⏎- pqa⏎  pqb⏎  ---‸⏎</sub>⏎⏎more'],
      ['pqa\n  pqb\n  ===', '<sub text>⏎⏎text⏎⏎- pqa⏎  pqb⏎  ===‸⏎</sub>⏎⏎more'],
      ['pqa\n\n  pqb\n  ---', '<sub text>⏎⏎text⏎⏎- pqa⏎⏎  pqb⏎  ---‸⏎</sub>⏎⏎more'],
      ['pqa\r\n  pqb\r\n---', '<sub text>⏎⏎text⏎⏎- pqa⏎  pqb⏎  ---‸⏎</sub>⏎⏎more'],
    ] as const
  ).map(([paste, caret]) => ({
    name: `a paste that ends in a rule or an underline: ${JSON.stringify(paste)}`,
    doc: 'text‸⏎⏎more⏎',
    keys: ['Enter', { type: '-' }, { type: ' ' }] as Step[],
    paste,
    caret,
  })),
];

describe('lines pasted into a bullet typed just before, Track Changes on (#1964)', () => {
  for (const row of rows) {
    it(row.name, () => {
      checkInvariants(
        runScript({
          name: row.name,
          doc: row.doc,
          keys: [...row.keys, { paste: row.paste, plain: true }],
          tc: true,
          expect: { caret: row.caret },
        }),
      );
    });
  }
});
