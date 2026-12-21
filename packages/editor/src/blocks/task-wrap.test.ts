// @vitest-environment happy-dom
// Return in a task whose text goes on a second line (#1963): the task's text is all its lines, as a
// bullet item's is, so Return at the end of the first line parts the text at the caret, and the new
// item takes what follows it. The parse gives a task's text as a `Task` node, which the block
// structure didn't read as the item's paragraph: the task was an empty item on its first line, the
// new item went between its two lines and took the second, and its second line was in no block, so
// a paste of items there went in as text. Each row is held to every invariant of a script, and
// Backspace after the Return gives the file back byte for byte.
import { describe, expect, it } from 'vitest';
import { runScript, scriptRows, type Script } from './script.ts';

/** Each document, the caret where Return is pressed, and the text after it, Track Changes off and on. */
const ROWS: [name: string, doc: string, plain: string, tracked: string][] = [
  [
    'an open task',
    '- [ ] one‸⏎  more of one⏎',
    '- [ ] one⏎- [ ] ‸more of one⏎',
    '- [ ] one<del ⏎  ><split>⏎- [ ] ‸more of one',
  ],
  [
    'a done task (the new one is open)',
    '- [x] one‸⏎  more of one⏎',
    '- [x] one⏎- [ ] ‸more of one⏎',
    '- [x] one<del ⏎  ><split>⏎- [ ] ‸more of one',
  ],
  [
    'a * task, no final line break',
    '* [ ] one‸⏎  more of one',
    '* [ ] one⏎* [ ] ‸more of one',
    '* [ ] one<del ⏎  ><split>⏎* [ ] ‸more of one',
  ],
  [
    'a numbered task',
    '1. [ ] one‸⏎   more of one⏎',
    '1. [ ] one⏎2. [ ] ‸more of one⏎',
    '1. [ ] one<del ⏎   ><split>⏎2. [ ] ‸more of one',
  ],
  [
    'a task in a quote',
    '> - [ ] one‸⏎>   more of one⏎',
    '> - [ ] one⏎> - [ ] ‸more of one⏎',
    '> - [ ] one<del ⏎>   ><split>⏎> - [ ] ‸more of one',
  ],
  [
    'a nested task',
    '- a⏎  - [ ] one‸⏎    more of one⏎',
    '- a⏎  - [ ] one⏎  - [ ] ‸more of one⏎',
    '- a⏎  - [ ] one<del ⏎    ><split>⏎  - [ ] ‸more of one',
  ],
  [
    'a task whose second line is lazy',
    '- [ ] one‸⏎more of one⏎',
    '- [ ] one⏎- [ ] ‸more of one⏎',
    '- [ ] one<sub ⏎more>⏎- [ ] ‸more</sub> of one',
  ],
  [
    'a task with an item under it',
    '- [ ] one‸⏎  more of one⏎- [ ] two⏎',
    '- [ ] one⏎- [ ] ‸more of one⏎- [ ] two⏎',
    '- [ ] one<del ⏎  ><split>⏎- [ ] ‸more of one⏎- [ ] two',
  ],
  [
    'the end of the second line',
    '- [ ] one⏎  more of one‸⏎',
    '- [ ] one⏎  more of one⏎- [ ] ‸⏎',
    '- [ ] one⏎  more of one<split>⏎- [ ] ‸',
  ],
];

describe('Return in a task whose text wraps (#1963)', () => {
  scriptRows(
    ROWS.flatMap(([name, doc, plain, tracked]): Script[] => [
      {
        name: `${name}, Track Changes off`,
        doc,
        keys: ['Enter'],
        tc: false,
        expect: { caret: plain },
      },
      {
        name: `${name}, Track Changes on`,
        doc,
        keys: ['Enter'],
        tc: true,
        expect: { caret: tracked },
      },
    ]),
  );

  for (const [name, doc] of ROWS) {
    for (const tc of [false, true]) {
      it(`${name}: Backspace after Return gives the file back, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const file = (keys: Script['keys']) => runScript({ name, doc, keys, tc, expect: {} }).file;
        expect(file(['Enter', 'Backspace'])).toBe(file([]));
      });
    }
  }
});

// A paste of items on the second line of a task that wraps: items, as on its first line and in a
// bullet item that wraps (the review of #1876), never text with its first marker in the task's text.
// Pasted into a list of tasks, an item without a box is a task not done (#1936).
scriptRows([
  {
    name: 'items pasted on the second line of a task, Track Changes off',
    doc: '- [ ] on⏎  m‸o⏎',
    keys: [{ paste: '- pqa\n- pqb' }],
    tc: false,
    expect: { caret: '- [ ] on⏎  m⏎- [ ] pqa⏎- [ ] pqb‸⏎- [ ] o⏎' },
  },
  {
    name: 'items pasted on the second line of a task, Track Changes on',
    doc: '- [ ] on⏎  m‸o⏎',
    keys: [{ paste: '- pqa\n- pqb' }],
    tc: true,
    expect: { caret: '- [ ] on⏎  m<ins><split>⏎- [ ] pqa<split>⏎- [ ] pqb</ins><split>⏎- [ ] ‸o' },
  },
  {
    name: 'the same paste in a bullet item that wraps, Track Changes off',
    doc: '- on⏎  m‸o⏎',
    keys: [{ paste: '- pqa\n- pqb' }],
    tc: false,
    expect: { caret: '- on⏎  m⏎- pqa⏎- pqb‸⏎- o⏎' },
  },
]);
