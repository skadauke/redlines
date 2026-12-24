// @vitest-environment happy-dom
// A list marker typed at the start of a new sub-item's text, of the other kind than the item's
// own: the sublist is to be of that kind, and the item's marker turns into it (#2339), Track
// Changes off and on. At the left edge `1. ` in an item is still the numbered list in the item
// (#512).
import { describe } from 'vitest';
import { type Script, scriptRows, type Step } from './script.ts';

// A ledger of Bo's comment `cq29`, and of his mark `hq29`, in the scripts' notation (the shortened
// markers have no comment or highlight of their own).
const BO_COMMENT =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada}⏎  bo: {name: Bo}⏎comments:⏎  cq29:⏎    by: bo⏎    at: 2026-11-30T09:00Z⏎    text: |-⏎      Why?⏎-->⏎';
const BO_MARK =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada}⏎  bo: {name: Bo}⏎marks:⏎  hq29: {by: bo, at: 2026-11-30T09:00Z}⏎-->⏎';

const t = (s: string): Step[] => [...s].map((c) => ({ type: c }));

interface Row {
  name: string;
  doc: string;
  keys: Step[];
  others?: string;
  off: Script['expect'];
  on: Script['expect'];
}

const both = (rows: Row[]): Script[] =>
  rows.flatMap((row) =>
    (['off', 'on'] as const).map((mode) => ({
      name: `${row.name}, Track Changes ${mode}`,
      doc: row.doc,
      keys: row.keys,
      tc: mode === 'on',
      expect: row[mode],
      ...(row.others ? { others: row.others } : {}),
    })),
  );

describe('a marker typed in a new sub-item turns its marker (#2339)', () => {
  scriptRows(
    both([
      {
        name: '1. in a bullet sub-item',
        doc: '- a‸',
        keys: ['Enter', 'Tab', ...t('1. x')],
        off: { caret: '- a⏎  1. x‸' },
        on: { caret: '- a<ins><split>⏎  1. x‸</ins>' },
      },
      {
        name: '1) in a bullet sub-item',
        doc: '- a‸',
        keys: ['Enter', 'Tab', ...t('1) x')],
        off: { caret: '- a⏎  1) x‸' },
        on: { caret: '- a<ins><split>⏎  1) x‸</ins>' },
      },
      {
        name: '- in a numbered sub-item',
        doc: '1. a‸',
        keys: ['Enter', 'Tab', ...t('- x')],
        off: { caret: '1. a⏎   - x‸' },
        on: { caret: '1. a<ins><split>⏎   - x‸</ins>' },
      },
      {
        name: '* in a numbered sub-item',
        doc: '1. a‸',
        keys: ['Enter', 'Tab', ...t('* x')],
        off: { caret: '1. a⏎   * x‸' },
        on: { caret: '1. a<ins><split>⏎   * x‸</ins>' },
      },
      {
        name: 'after a bullet sibling: a numbered list from there',
        doc: '- a⏎  - b‸',
        keys: ['Enter', ...t('1. x')],
        off: { caret: '- a⏎  - b⏎  1. x‸' },
        on: { caret: '- a⏎  - b<ins><split>⏎  1. x‸</ins>' },
      },
      {
        name: 'three levels down',
        doc: '- a⏎  - b‸',
        keys: ['Enter', 'Tab', ...t('1. x')],
        off: { caret: '- a⏎  - b⏎    1. x‸' },
        on: { caret: '- a⏎  - b<ins><split>⏎    1. x‸</ins>' },
      },
      {
        name: 'in a quote',
        doc: '> - a‸',
        keys: ['Enter', 'Tab', ...t('1. x')],
        off: { caret: '> - a⏎>   1. x‸' },
        on: { caret: '> - a<ins><split>⏎>   1. x‸</ins>' },
      },
      {
        name: 'and then more typed',
        doc: '- a‸',
        keys: ['Enter', 'Tab', ...t('1. xy'), 'Enter', ...t('z')],
        off: { caret: '- a⏎  1. xy⏎  2. z‸' },
        on: { caret: '- a<ins><split>⏎  1. xy</ins><ins><split>⏎  2. z‸</ins>' },
      },
      {
        name: 'then Undo',
        doc: '- a‸',
        keys: ['Enter', 'Tab', ...t('1. x'), 'Mod-z'],
        off: { caret: '- a⏎  - ‸' },
        on: { caret: '- a<split>⏎  - ‸' },
      },
      {
        name: 'the same kind: no turn',
        doc: '- a‸',
        keys: ['Enter', 'Tab', ...t('- x')],
        off: { caret: '- a⏎  - - x‸' },
        on: { caret: '- a<ins><split>⏎  - - x‸</ins>' },
      },
      {
        name: 'a task box: no turn',
        doc: '- a‸',
        keys: ['Enter', 'Tab', ...t('[ ] x')],
        off: { caret: '- a⏎  - [ ] x‸' },
        on: { caret: '- a<ins><split>⏎  - [ ] x‸</ins>' },
      },
      {
        name: 'at the left edge: the list in the item, as before (#512)',
        doc: '- a‸',
        keys: ['Enter', ...t('1. x')],
        off: { caret: '- a⏎- 1. x‸' },
        on: { caret: '- a<ins><split>⏎- 1. x‸</ins>' },
      },
      {
        name: "beside another person's change in the item above",
        doc: '- a <ins>bo</ins>‸',
        others: 'bo',
        keys: ['Enter', 'Tab', ...t('1. x')],
        off: { caret: '- a <ins>bo</ins>⏎  1. x‸' },
        on: { caret: '- a <ins>bo</ins><ins><split>⏎  1. x‸</ins>' },
      },
      // The review of #2378: the turn is the marker's change only, beside Bo's marks below and over a
      // blank line (F0); a number other than 1 can't start a list in a paragraph, and stays a list in
      // the item (F3).
      {
        name: "Bo's insertion in the sibling below",
        doc: '- pw‸⏎  - sw <ins>bo</ins>',
        others: 'bo',
        keys: ['Enter', 'Tab', ...t('1. x')],
        off: { caret: '- pw⏎  1. x‸⏎  - sw <ins>bo</ins>' },
        on: { caret: '- pw<ins><split>⏎  1. x‸</ins>⏎  - sw <ins>bo</ins>' },
      },
      {
        name: "Bo's insertion in the child of the item before",
        doc: '- pw⏎  - sw‸⏎    - kw <ins>bo</ins>',
        others: 'bo',
        keys: ['Enter', ...t('1. x')],
        off: { caret: '- pw⏎  - sw⏎  1. x‸⏎    - kw <ins>bo</ins>' },
        on: { caret: '- pw⏎  - sw<ins><split>⏎  1. x‸</ins>⏎    - kw <ins>bo</ins>' },
      },
      {
        name: "a loose list, Bo's insertion in the parent",
        doc: '- pw <ins>bo</ins>⏎⏎  - sw‸',
        others: 'bo',
        keys: ['Enter', ...t('1. x')],
        off: { caret: '- pw <ins>bo</ins>⏎⏎  - sw⏎  1. x‸' },
        on: { caret: '- pw <ins>bo</ins>⏎⏎  - sw<ins><split>⏎  1. x‸</ins>' },
      },
      {
        name: '3. : a list in the item, as before',
        doc: '- pw‸',
        keys: ['Enter', 'Tab', ...t('3. x')],
        off: { caret: '- pw⏎  - 3. x‸' },
        on: { caret: '- pw<ins><split>⏎  - 3. x‸</ins>' },
      },
      {
        name: '10. : a list in the item, as before',
        doc: '- pw‸',
        keys: ['Enter', 'Tab', ...t('10. x')],
        off: { caret: '- pw⏎  - 10. x‸' },
        on: { caret: '- pw<ins><split>⏎  - 10. x‸</ins>' },
      },
    ]),
  );
});

describe('a list type changes its own level only (#2339)', () => {
  scriptRows(
    both([
      {
        name: 'a nested bulleted level made numbered: both its items, not the list above',
        doc: '- a⏎  - b‸⏎  - c⏎- d',
        keys: [{ command: 'block.ol' }],
        off: { caret: '- a⏎  1. b‸⏎  1. c⏎- d' },
        on: { caret: '- a⏎  1. <fmt was=ul>⏎     b‸</fmt>⏎  1. <fmt was=ul>⏎     c</fmt>⏎- d' },
      },
      {
        name: 'and not the sublist below it',
        doc: '- a⏎  - b‸⏎  - c⏎    - e⏎- d',
        keys: [{ command: 'block.ol' }],
        off: { caret: '- a⏎  1. b‸⏎  1. c⏎     - e⏎- d' },
        on: {
          caret:
            '- a⏎  1. <fmt was=ul>⏎     b‸</fmt>⏎  1. <fmt was=ul was=column=2>⏎     c⏎     - e</fmt>⏎- d',
        },
      },
      {
        name: 'a nested level made tasks',
        doc: '- a⏎  - b‸⏎  - c⏎- d',
        keys: [{ command: 'block.task' }],
        off: { caret: '- a⏎  - [ ] b‸⏎  - [ ] c⏎- d' },
        on: { caret: '- a⏎  - [ ] <fmt was=ul>⏎    b‸</fmt>⏎  - [ ] <fmt was=ul>⏎    c</fmt>⏎- d' },
      },
      {
        name: "where the format can't write the level, the item alone, as before (#2370)",
        doc: '- a‸⏎  - b⏎- d',
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. a‸⏎   - b⏎- d' },
        on: { caret: '1. <fmt was=ul was=column=2>⏎   a‸⏎   - b</fmt>⏎- d' },
      },
      // The review of #2378: a task level changes whole (F5); Bo's marks outside the level, or a
      // comment of his in it, don't shrink it (F4).
      {
        name: 'a task level made numbered',
        doc: '- [ ] c‸w⏎- [ ] sw⏎- [ ] e',
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c‸w⏎1. sw⏎1. e' },
        on: {
          caret:
            '1. <fmt was=task>⏎   c‸w</fmt>⏎1. <fmt was=task>⏎   sw</fmt>⏎1. <fmt was=task>⏎   e</fmt>',
        },
      },
      {
        name: "Bo's comment on the parent",
        doc: `- <!--cmt cq29-->pw<!--/cq29-->⏎  - c‸w⏎  - sw⏎- d${BO_COMMENT}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '- <!--cmt cq29-->pw<!--/cq29-->⏎  1. c‸w⏎  1. sw⏎- d' },
        on: {
          caret: '- <!--cmt cq29-->pw<!--/cq29-->⏎  1. <fmt was=ul>⏎     c‸w</fmt>⏎  - sw⏎- d',
          refusal:
            "Some items of this list keep their type beside Bo's comment: change them with Track Changes off.",
        },
      },
      {
        name: "Bo's insertion in the sublist of a sibling",
        doc: '- pw⏎  - c‸w⏎  - sw⏎    - kw <ins>bo</ins>⏎- d',
        others: 'bo',
        keys: [{ command: 'block.ol' }],
        off: {
          caret: '- pw⏎  1. c‸w⏎  1. sw⏎     - kw <ins>bo</ins>⏎- d',
        },
        // Bo's insertion stays a change of its own inside the sibling's change of kind (#2252):
        // the list is numbered as Track Changes off numbers it, with nothing left out.
        on: {
          caret:
            '- pw⏎  1. <fmt was=ul>⏎     c‸w</fmt>⏎  1. <fmt was=ul was=column=2>⏎     sw⏎     - kw <ins>bo</ins></fmt>⏎- d',
        },
      },
      {
        name: "Bo's comment on a sibling",
        doc: `- pw⏎  - c‸w⏎  - <!--cmt cq29-->sw<!--/cq29-->⏎  - tw⏎- d${BO_COMMENT}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '- pw⏎  1. c‸w⏎  1. <!--cmt cq29-->⏎     sw<!--/cq29-->⏎  1. tw⏎- d' },
        on: {
          caret: '- pw⏎  - c‸w⏎  - <!--cmt cq29-->sw<!--/cq29-->⏎  - tw⏎- d',
          refusal:
            "This change can't be tracked without taking in the pending changes and comments next to it.",
        },
      },
      {
        name: "a top-level list, Bo's comment on another item (#2409)",
        doc: `- c‸w⏎- <!--cmt cq29-->sw<!--/cq29-->⏎- e${BO_COMMENT}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c‸w⏎1. <!--cmt cq29-->⏎   sw<!--/cq29-->⏎1. e' },
        on: {
          caret: '- c‸w⏎- <!--cmt cq29-->sw<!--/cq29-->⏎- e',
          refusal:
            "This change can't be tracked without taking in the pending changes and comments next to it.",
        },
      },
      {
        name: "a top-level list, Bo's comment on the caret's item (#2409)",
        doc: `- <!--cmt cq29-->c‸w<!--/cq29-->⏎- sw⏎- e${BO_COMMENT}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. <!--cmt cq29-->⏎   c‸w<!--/cq29-->⏎1. sw⏎1. e' },
        on: {
          caret: '- <!--cmt cq29-->c‸w<!--/cq29-->⏎- sw⏎- e',
          refusal:
            "This change can't be tracked without taking in the pending changes and comments next to it.",
        },
      },
      {
        name: "a top-level list, Bo's comment inside another item's text: the whole level, his comment live (#2409)",
        doc: `- c‸w⏎- s<!--cmt cq29-->w<!--/cq29-->⏎- e${BO_COMMENT}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c‸w⏎1. s<!--cmt cq29-->w<!--/cq29-->⏎1. e' },
        on: {
          caret:
            '1. <fmt was=ul>⏎   c‸w</fmt>⏎1. <fmt was=ul>⏎   s<!--cmt cq29-->w<!--/cq29--></fmt>⏎1. <fmt was=ul>⏎   e</fmt>',
        },
      },
      {
        name: "a top-level list, Bo's comment inside the caret's item's text: the whole level, his comment live (#2409)",
        doc: `- c<!--cmt cq29-->‸w<!--/cq29-->⏎- sw⏎- e${BO_COMMENT}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c<!--cmt cq29-->‸w<!--/cq29-->⏎1. sw⏎1. e' },
        on: {
          caret:
            '1. <fmt was=ul>⏎   c<!--cmt cq29-->‸w<!--/cq29--></fmt>⏎1. <fmt was=ul>⏎   sw</fmt>⏎1. <fmt was=ul>⏎   e</fmt>',
        },
      },
      {
        name: "a top-level list, Bo's highlight inside another item's text: the whole level, his mark live (#2409)",
        doc: `- c‸w⏎- s<!--hl hq29-->w<!--/hq29-->⏎- e${BO_MARK}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c‸w⏎1. s<!--hl hq29-->w<!--/hq29-->⏎1. e' },
        on: {
          caret:
            '1. <fmt was=ul>⏎   c‸w</fmt>⏎1. <fmt was=ul>⏎   s<!--hl hq29-->w<!--/hq29--></fmt>⏎1. <fmt was=ul>⏎   e</fmt>',
        },
      },
      {
        name: "a top-level list, Bo's highlight on another item (#2409)",
        doc: `- c‸w⏎- <!--hl hq29-->sw<!--/hq29-->⏎- e${BO_MARK}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c‸w⏎1. <!--hl hq29-->⏎   sw<!--/hq29-->⏎1. e' },
        on: {
          caret: '- c‸w⏎- <!--hl hq29-->sw<!--/hq29-->⏎- e',
          refusal:
            "This change can't be tracked without taking in the pending changes and comments next to it.",
        },
      },
      {
        name: "a top-level list, Bo's replacement on another item (#2409)",
        doc: `- c‸w⏎- <!--sub hq29 old-->sw<!--/hq29-->⏎- e${BO_MARK}`,
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. c‸w⏎1. <sub old>⏎   sw</sub>⏎1. e' },
        on: {
          caret: '- c‸w⏎- <sub old>sw</sub>⏎- e',
          refusal:
            "This change can't be tracked without taking in the pending changes and comments next to it.",
        },
      },
      {
        name: "Bo's insertion in a sibling",
        doc: '- pw⏎  - c‸w⏎  - sw <ins>bo</ins>⏎  - tw⏎- d',
        others: 'bo',
        keys: [{ command: 'block.ol' }],
        off: { caret: '- pw⏎  1. c‸w⏎  1. sw <ins>bo</ins>⏎  1. tw⏎- d' },
        on: {
          caret:
            '- pw⏎  1. <fmt was=ul>⏎     c‸w</fmt>⏎  - sw <ins>bo</ins>⏎  1. <fmt was=ul>⏎     tw</fmt>⏎- d',
          refusal:
            "Some items of this list keep their type beside another person's pending change: accept or reject it, then change them.",
        },
      },
      {
        // More than six items: written as one replacement of the level, as a selection over them
        // is; item by item the format checks up to six (#2378's second review).
        name: 'a level of eight items',
        doc: '- l‸a⏎- lb⏎- lc⏎- ld⏎- le⏎- lf⏎- lg⏎- lh',
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. l‸a⏎1. lb⏎1. lc⏎1. ld⏎1. le⏎1. lf⏎1. lg⏎1. lh' },
        on: {
          caret:
            '<sub - la⏎- lb⏎- lc⏎- ld⏎- le⏎- lf⏎- lg⏎- lh>⏎1. l‸a⏎1. lb⏎1. lc⏎1. ld⏎1. le⏎1. lf⏎1. lg⏎1. lh</sub>',
        },
      },
      {
        // Past six items, beside another person's mark: the level's write would be a replacement
        // of its runs, which would take theirs in, and item by item the format checks no more than
        // six; so only the caret's item changes, and the person is told why (#2378's second review).
        name: "a level of eight items, Bo's insertion in one",
        doc: '- l‸a⏎- lb⏎- lc⏎- ld⏎- le <ins>bo</ins>⏎- lf⏎- lg⏎- lh',
        others: 'bo',
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. l‸a⏎1. lb⏎1. lc⏎1. ld⏎1. le <ins>bo</ins>⏎1. lf⏎1. lg⏎1. lh' },
        on: {
          caret: '1. <fmt was=ul>⏎   l‸a</fmt>⏎- lb⏎- lc⏎- ld⏎- le <ins>bo</ins>⏎- lf⏎- lg⏎- lh',
          refusal:
            "Some items of this list keep their type beside another person's pending change: accept or reject it, then change them.",
        },
      },
      {
        // No mark of anyone else's (#2378's second review): the caret's item changes alone, as at
        // the Epic (#2370), and nothing is said of another person's change.
        name: 'a bulleted sublist of a numbered item, no one else’s mark',
        doc: '1. pw⏎   - c‸w⏎   - sw⏎2. e',
        keys: [{ command: 'block.ol' }],
        off: { caret: '1. pw⏎   1. c‸w⏎   - sw⏎2. e' },
        on: { caret: '1. pw⏎   1. <fmt was=ul>⏎      c‸w</fmt>⏎   - sw⏎2. e' },
      },
    ]),
  );
});
