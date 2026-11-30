// @vitest-environment happy-dom
// Walk seeds of the Stage 2 walks that were ⌥↑ and ⌥↓ block moves (#1052), each as a hand row.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

const LEDGER =
  '⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  k6hg:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->⏎';

const TWO =
  '⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  k6hg:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎  k6hj:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      No⏎-->⏎';

describe('walk seed 134: ⌥↓ then ⌥↑ over an item that holds a comment', () => {
  const doc = `1. ‸alpha <!--cmt k6hg-->delta<!--/k6hg--> x⏎2. beta${LEDGER}`;
  scriptRows([
    {
      name: 'a comment inside the item (the reduction), Track Changes off',
      doc,
      keys: ['Alt-ArrowDown', 'Alt-ArrowUp'],
      tc: false,
      expect: {},
    },
    {
      name: 'a comment in the item the run passes: that item moves, ⌥↓',
      doc: `1. ‸alpha x⏎2. beta <!--cmt k6hg-->delta<!--/k6hg--> y${LEDGER}`,
      keys: ['Alt-ArrowDown'],
      tc: false,
      expect: {
        file: '2. beta <!--cmt k6hg-->delta<!--/k6hg--> y⏎1. alpha x',
      },
    },
    {
      name: 'a comment in each of the two items',
      doc: `1. ‸alpha <!--cmt k6hg-->x<!--/k6hg-->⏎2. beta <!--cmt k6hj-->delta<!--/k6hj--> y${TWO}`,
      keys: ['Alt-ArrowDown', 'Alt-ArrowUp'],
      tc: false,
      expect: {},
    },
  ]);
});

describe('walk seed 150: ⌥↑ on the first row of a table, with a deletion in it', () => {
  const table = '| a | b |⏎| - | - |⏎| plan | code‸ |';
  scriptRows([
    {
      name: 'Backspace in the cell, then the row moves up above the header row, Track Changes on',
      doc: `One.⏎⏎${table}⏎⏎* alpha`,
      keys: ['Backspace', 'Alt-ArrowUp'],
      tc: true,
      expect: {},
    },
    {
      name: 'Tab to the next cell, Backspace over its whole text, ⌥↑ (the seed)',
      doc: `One.⏎⏎| a | b |⏎| - | - |⏎| ‸plan | code |⏎⏎* alpha`,
      keys: ['Tab', 'Backspace', 'Alt-ArrowUp'],
      tc: true,
      expect: {},
    },
    {
      name: 'the same with no key before it',
      doc: `One.⏎⏎${table}⏎⏎* alpha`,
      keys: ['Alt-ArrowUp'],
      tc: true,
      expect: {},
    },
    {
      name: 'the row moves down, with a deletion in it',
      doc: `One.⏎⏎| a | b |⏎| - | - |⏎| plan | code‸ |⏎| x | y |⏎⏎* alpha`,
      keys: ['Backspace', 'Alt-ArrowDown'],
      tc: true,
      expect: {},
    },
  ]);
});

describe('walk seed 159: ⌥↓, Return, then Tab on an item with a sublist', () => {
  // The item the move wrote is the copy of a move, which is no insertion of the mover's to edit
  // (format §3.14, #1463): Return's split in it is a change of her own, so the move is carried, and
  // Tab, which no fine form writes there, is widened to the items it changes. Its old text is plain,
  // the move's own marks taken in as the mover rejects them; where the move's deletion stands outside
  // those items (the seed's three lists), the replacement takes it in too, with the lists between
  // (#1517), so that it is one card. Before, the deletion was left as a lone mark beside it, and the
  // move was two cards from then on. Every order reads alike. Before that, Tab edited the copy's text as
  // the mover's own insertion (#1202, which was a refusal), and rejecting the move took the Tab away
  // with it. The caret stays where it was typed, in the item's text (`caretKeptInLine`,
  // #1441). The task list and the plain list below, whose Tab the fine form writes, are as they
  // were.
  scriptRows([
    {
      name: 'the seed’s lists, cut to the items around it',
      doc: '1. delta plan⏎+ ‸alpha review⏎  - plan ship⏎⏎+ text alpha⏎  1) beta review⏎⏎  1) review plan⏎',
      keys: ['Alt-ArrowDown', 'Enter', 'Tab'],
      tc: true,
      expect: {
        caret:
          '<sub 1. delta plan⏎+ alpha review⏎  - plan ship⏎⏎+ text alpha⏎  1) beta review⏎⏎  1) review plan>⏎1. delta plan⏎⏎+ text alpha⏎  1) beta review⏎⏎  1) review plan⏎⏎+ ⏎⏎  + ‸alpha review⏎    - plan ship⏎</sub>',
      },
    },
    {
      name: 'cut to two items',
      doc: '+ ‸alpha review⏎  - plan ship⏎⏎+ text alpha⏎',
      keys: ['Alt-ArrowDown', 'Enter', 'Tab'],
      tc: true,
      expect: {
        caret:
          '+ <sub alpha review⏎  - plan ship⏎⏎+ text alpha>⏎  text alpha⏎⏎+ ⏎⏎  + ‸alpha review⏎    - plan ship</sub>',
      },
    },
    {
      name: 'a task list, the item moved down, Return, Tab',
      doc: '+ [ ] ‸alpha review⏎  - plan ship⏎⏎+ [ ] text alpha⏎',
      keys: ['Alt-ArrowDown', 'Enter', 'Tab'],
      tc: true,
      expect: {
        // The box keeps the empty item a task item whose line the format reads alike with the blank
        // line, so the Tab is written as it is (the regex of `closeBlankAbove` takes a box too).
        caret:
          '+ [ ] <del alpha review⏎  - plan ship⏎⏎+ [ ] >⏎  text alpha<ins><split>⏎⏎+ [ ] <split>⏎⏎  + [ ] ‸alpha review<split>⏎    - plan ship</ins>',
      },
    },
    {
      name: 'a plain list, the item moved down, Return, Tab',
      doc: '- ‸a⏎- b⏎',
      keys: ['Alt-ArrowDown', 'Enter', 'Tab'],
      tc: true,
      expect: {},
    },
  ]);
});
