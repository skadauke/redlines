// @vitest-environment happy-dom
// Return at the end of the line before a comment whose range starts with the line break (#1570):
// the new item goes in front of the comment's opener, outside the comment, with Track Changes on
// and off, and text typed in it stays outside too. Typing and Return at the comment's other end, and
// typing at its start, are as they were. Each script is held to the suite's invariants.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

const LEDGER =
  '⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  c3c3:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->⏎';
const doc = (body: string) => `${body}${LEDGER}`;

describe('Return and typing at the ends of a comment over list items (#1570)', () => {
  scriptRows([
    {
      name: 'Return before a comment that starts with the line break, Track Changes off',
      doc: doc('- one‸<!--cmt c3c3-->⏎- two<!--/c3c3-->'),
      keys: ['Enter', { type: 'x' }],
      tc: false,
      expect: { caret: '- one⏎- x‸<!--cmt c3c3-->⏎- two<!--/c3c3-->' },
    },
    {
      name: 'Return before a comment that starts with the line break, Track Changes on',
      doc: doc('- one‸<!--cmt c3c3-->⏎- two<!--/c3c3-->'),
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: {
        caret: '- one<ins><split>⏎- x‸</ins><!--cmt c3c3-->⏎- two<!--/c3c3-->',
        newest: '- one⏎- x⏎- two⏎',
      },
    },
    {
      name: 'the same in a numbered list, Track Changes on',
      doc: doc('1. one‸<!--cmt c3c3-->⏎2. two<!--/c3c3-->'),
      keys: ['Enter'],
      tc: true,
      expect: { caret: '1. one<split>⏎2. ‸<!--cmt c3c3-->⏎2. two<!--/c3c3-->' },
    },
    // Return again in the item that holds only the opener, in a loose list: an empty item above, as
    // in a tight list, and what is typed goes into the item, in front of the opener. It went in
    // front of the next item's bullet (Track Changes off) or was dropped (on).
    {
      name: 'Return twice before a comment in a loose list, then typing, Track Changes off',
      doc: doc('- one‸<!--cmt c3c3-->⏎⏎- two<!--/c3c3-->'),
      keys: ['Enter', 'Enter', { type: 'x' }],
      tc: false,
      expect: { caret: '- one⏎⏎- ⏎⏎- x‸<!--cmt c3c3-->⏎⏎- two<!--/c3c3-->' },
    },
    {
      name: 'Return twice before a comment in a loose list, then typing, Track Changes on',
      doc: doc('- one‸<!--cmt c3c3-->⏎⏎- two<!--/c3c3-->'),
      keys: ['Enter', 'Enter', { type: 'x' }],
      tc: true,
      expect: {
        caret: '- one<split>⏎⏎- <ins><split>⏎⏎- x‸</ins><!--cmt c3c3-->⏎⏎- two<!--/c3c3-->',
        newest: '- one⏎⏎- ⏎⏎- x⏎⏎- two⏎',
      },
    },
    // The same in a loose task list, where the item's text after its box is a paragraph, not an
    // HTML block.
    ...[false, true].flatMap((tc) =>
      ['[ ]', '[x]'].map((box) => ({
        name: `Return twice before a comment in a loose task list ${box}, then typing, Track Changes ${tc ? 'on' : 'off'}`,
        doc: doc(`- ${box} one‸<!--cmt c3c3-->⏎⏎- ${box} two<!--/c3c3-->`),
        keys: ['Enter' as const, 'Enter' as const, { type: 'x' }],
        tc,
        expect: {
          caret: tc
            ? `- ${box} one<split>⏎⏎- [ ] <ins><split>⏎⏎- [ ] x‸</ins><!--cmt c3c3-->⏎⏎- ${box} two<!--/c3c3-->`
            : `- ${box} one⏎⏎- [ ] ⏎⏎- [ ] x‸<!--cmt c3c3-->⏎⏎- ${box} two<!--/c3c3-->`,
        },
      })),
    ),
    {
      name: 'Return twice before a comment in a tight list, then typing, Track Changes on',
      doc: doc('- one‸<!--cmt c3c3-->⏎- two<!--/c3c3-->'),
      keys: ['Enter', 'Enter', { type: 'x' }],
      tc: true,
      expect: { caret: '- one<split>⏎- <ins><split>⏎- x‸</ins><!--cmt c3c3-->⏎- two<!--/c3c3-->' },
    },
    {
      name: 'Return at the end of a comment: after its closer, Track Changes on',
      doc: doc('- one <!--cmt c3c3-->two‸<!--/c3c3-->'),
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { newest: '- one two⏎- x⏎' },
    },
    {
      name: 'typing at a comment’s start stays outside it, Track Changes off',
      doc: doc('- one ‸<!--cmt c3c3-->two<!--/c3c3-->'),
      keys: [{ type: 'x' }],
      tc: false,
      expect: { file: '- one x<!--cmt c3c3-->two<!--/c3c3-->' },
    },
    {
      name: 'typing at a comment’s end extends it, Track Changes off',
      doc: doc('- one <!--cmt c3c3-->two‸<!--/c3c3-->'),
      keys: [{ type: 'x' }],
      tc: false,
      expect: { file: '- one <!--cmt c3c3-->twox<!--/c3c3-->' },
    },
  ]);
});

// Items nested under the line the opener ends (the Test Drive's shape): the new item stays outside
// the comment, and the opener goes to the first nested item, alone after its marker, its text on
// the next line. Before, the new item and what was typed in it were in the comment.
const NESTED = '- OpenClaw‸<!--cmt c3c3-->⏎  - Connection worked!⏎  - Third item<!--/c3c3-->';
const MOVED = '⏎  - <!--cmt c3c3-->⏎    Connection worked!⏎  - Third item<!--/c3c3-->';
describe('Return before a comment over nested items (#1570)', () => {
  scriptRows([
    {
      name: 'Return, then typing, Track Changes off',
      doc: doc(NESTED),
      keys: ['Enter', { type: 'Added' }],
      tc: false,
      expect: { caret: `- OpenClaw⏎- Added‸${MOVED}` },
    },
    {
      name: 'Return, then typing, Track Changes on',
      doc: doc(NESTED),
      keys: ['Enter', { type: 'Added' }],
      tc: true,
      expect: {
        caret: `- OpenClaw<ins><split>⏎- Added‸</ins>${MOVED}`,
        newest: '- OpenClaw⏎- Added⏎  - Connection worked!⏎  - Third item⏎',
      },
    },
    {
      name: 'Return twice, Track Changes on',
      doc: doc(NESTED),
      keys: ['Enter', 'Enter'],
      tc: true,
      expect: {},
    },
    {
      name: 'in a loose list, Track Changes on',
      doc: doc('- OpenClaw‸<!--cmt c3c3-->⏎⏎  - Connection worked!<!--/c3c3-->'),
      keys: ['Enter', { type: 'Added' }],
      tc: true,
      expect: {
        caret:
          '- OpenClaw<ins><split>⏎- Added‸</ins>⏎⏎  - <!--cmt c3c3-->⏎    Connection worked!<!--/c3c3-->',
      },
    },
    {
      name: 'under a task item, Track Changes off',
      doc: doc('- [ ] OpenClaw‸<!--cmt c3c3-->⏎  - Connection worked!<!--/c3c3-->'),
      keys: ['Enter', { type: 'Added' }],
      tc: false,
      expect: {
        caret: '- [ ] OpenClaw⏎- [ ] Added‸⏎  - <!--cmt c3c3-->⏎    Connection worked!<!--/c3c3-->',
      },
    },
    // Nested task items keep their boxes in front of the moved opener (the review of #1783).
    ...[false, true].flatMap((tc) =>
      ['[ ]', '[x]'].map((box) => ({
        name: `over nested task items ${box}, Track Changes ${tc ? 'on' : 'off'}`,
        doc: doc(`- a‸<!--cmt c3c3-->⏎  - ${box} b⏎  - [ ] c<!--/c3c3-->`),
        keys: ['Enter' as const, { type: 'x' }],
        tc,
        expect: {
          caret: `- a${tc ? '<ins><split>' : ''}⏎- x‸${tc ? '</ins>' : ''}⏎  - ${box} <!--cmt c3c3-->⏎    b⏎  - [ ] c<!--/c3c3-->`,
        },
      })),
    ),
    {
      name: 'over task items two levels in, Track Changes on',
      doc: doc('- a⏎  - b‸<!--cmt c3c3-->⏎    - [ ] c<!--/c3c3-->'),
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: {
        caret: '- a⏎  - b<ins><split>⏎  - x‸</ins>⏎    - [ ] <!--cmt c3c3-->⏎      c<!--/c3c3-->',
      },
    },
    {
      // An empty item already there is no Return's: typing at the end of the line above leaves the
      // opener where it is.
      name: 'typing above an empty item that was there, Track Changes on',
      doc: doc('- a‸<!--cmt c3c3-->⏎- ⏎  - b<!--/c3c3-->'),
      keys: [{ type: 'x' }],
      tc: true,
      expect: { caret: '- a<ins>x‸</ins><!--cmt c3c3-->⏎- ⏎  - b<!--/c3c3-->' },
    },
  ]);
});
