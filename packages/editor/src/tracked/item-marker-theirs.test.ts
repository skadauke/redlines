// @vitest-environment happy-dom
// A list marker typed at the start of an existing sub-item's text, with Track Changes on and another
// person's pending insertion in the parent item or a sibling (#2410). The fine write can't hold the
// space (a marker would start the line), and the unit around the sub-item, the parent item, holds
// their insertion. The sub-item alone is replaced, their insertion outside it, live and theirs
// (#2439's review); never a replacement whose old text takes their insertion in. A task's box is
// the item's own change of type, as the Task command writes it (`fmt was=ul`), their insertion
// outside it. Where neither reads right, the edit is asked about, naming whose change, and never
// dropped.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  zbb9: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';
const BO = '<!--ins zbb9-->bo<!--/zbb9-->';

function load(body: string, answer: UntrackedAnswer) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const crlf = body.includes('\r\n');
  const editor = parsed(
    createEditor(parent, {
      doc: body + (crlf ? LEDGER.replace(/\n/g, '\r\n') : LEDGER),
      author: { handle: 'ada', name: 'Ada' },
      tracking: true,
      view: 'redlines',
      askUntracked: {
        ask: (_reason, words) => {
          asked.push(words.title);
          return Promise.resolve(answer);
        },
        skip: () => false,
      },
    }),
  );
  open.push(editor);
  // The editor holds CRLF as LF.
  editor.view.dispatch({ selection: { anchor: body.replace(/\r\n/g, '\n').lastIndexOf('sw') } });
  return { editor, asked };
}

const typeKeys = async (editor: Editor, keys: string) => {
  for (const key of keys) {
    editor.view.dispatch(editor.view.state.replaceSelection(key), { userEvent: 'input.type' });
    await tick();
  }
};

/** The file's body, its ids made `ID`. */
const bodyOf = (editor: Editor) =>
  editor
    .getDoc()
    .split(/\r?\n<!-- redlines/)[0]!
    .replace(/(<!--(?:sub|ins|fmt) |<!--\/)(?!zbb9)[a-z0-9]{4}/g, '$1ID');

// [what, the body, the keys, the body after]
const WRITTEN: [string, string, string, string][] = [
  [
    '`1. `, Bo’s insertion in the parent',
    `- pw ${BO}\n  - sw\n`,
    '1. x',
    `- pw ${BO}\n  - <!--sub ID sw-->\n    1. xsw<!--/ID-->\n`,
  ],
  [
    'the same with an item after it',
    `- pw ${BO}\n  - sw\n- d\n`,
    '1. x',
    `- pw ${BO}\n  - <!--sub ID sw-->\n    1. xsw<!--/ID-->\n- d\n`,
  ],
  [
    '`- `',
    `- pw ${BO}\n  - sw\n`,
    '- x',
    `- pw ${BO}\n  - <!--sub ID sw-->\n    - xsw<!--/ID-->\n`,
  ],
  [
    'Bo’s insertion in a sibling',
    `- pw\n  - xw ${BO}\n  - sw\n`,
    '1. x',
    `- pw\n  - xw ${BO}\n  - <!--sub ID sw-->\n    1. xsw<!--/ID-->\n`,
  ],
  [
    'in a quote',
    `> - pw ${BO}\n>   - sw\n`,
    '1. x',
    `> - pw ${BO}\n>   - <!--sub ID sw-->\n>     1. xsw<!--/ID-->\n`,
  ],
  [
    'CRLF',
    `- pw ${BO}\r\n  - sw\r\n`,
    '1. x',
    `- pw ${BO}\r\n  - <!--sub ID sw-->\r\n    1. xsw<!--/ID-->\r\n`,
  ],
];

describe('a list marker typed at a sub-item’s text start, Bo’s insertion beside it (#2410)', () => {
  for (const [what, body, keys, after] of WRITTEN) {
    it(`${what}: the sub-item alone replaced, Bo’s insertion outside it, nothing asked`, async () => {
      const { editor, asked } = load(body, 'cancel');
      await typeKeys(editor, keys);
      expect(asked).toEqual([]);
      expect(bodyOf(editor)).toBe(after);
    });
  }

  // [what, the body, the keys, the body after]
  const BOXES: [string, string, string, string][] = [
    [
      '`[ ] `, Bo’s insertion in the parent',
      `- pw ${BO}\n  - sw\n`,
      '[ ] ',
      `- pw ${BO}\n  - [ ] <!--fmt ID was=ul-->\n    sw<!--/ID-->\n`,
    ],
    [
      '`[ ] x`, the letter after the box',
      `- pw ${BO}\n  - sw\n`,
      '[ ] x',
      `- pw ${BO}\n  - [ ] <!--ins ID-->\n    x<!--/ID--><!--fmt ID was=ul-->sw<!--/ID-->\n`,
    ],
    [
      '`[x] x`, a checked box',
      `- pw ${BO}\n  - sw\n`,
      '[x] x',
      `- pw ${BO}\n  - [x] <!--ins ID-->\n    x<!--/ID--><!--fmt ID was=ul-->sw<!--/ID-->\n`,
    ],
    [
      '`[X] `, Bo’s insertion in a sibling',
      `- pw\n  - xw ${BO}\n  - sw\n`,
      '[X] ',
      `- pw\n  - xw ${BO}\n  - [X] <!--fmt ID was=ul-->\n    sw<!--/ID-->\n`,
    ],
    [
      '`[ ] `, CRLF',
      `- pw ${BO}\r\n  - sw\r\n`,
      '[ ] ',
      `- pw ${BO}\r\n  - [ ] <!--fmt ID was=ul-->\r\n    sw<!--/ID-->\r\n`,
    ],
    // A numbered sub-item keeps its number, and its lines its width (#2470).
    [
      '`[ ] `, a numbered sub-item',
      `- pw ${BO}\n  1. sw\n`,
      '[ ] ',
      `- pw ${BO}\n  1. [ ] <!--fmt ID was=ol-->\n     sw<!--/ID-->\n`,
    ],
    [
      '`[ ] x`, a numbered sub-item',
      `- pw ${BO}\n  1. sw\n`,
      '[ ] x',
      `- pw ${BO}\n  1. [ ] <!--ins ID-->\n     x<!--/ID--><!--fmt ID was=ol-->sw<!--/ID-->\n`,
    ],
    [
      '`[x] `, a numbered sub-item with `)`, CRLF',
      `- pw ${BO}\r\n  1) sw\r\n`,
      '[x] ',
      `- pw ${BO}\r\n  1) [x] <!--fmt ID was=ol=1)\\x20-->\r\n     sw<!--/ID-->\r\n`,
    ],
  ];
  for (const [what, body, keys, after] of BOXES) {
    it(`a task’s box, ${what}: the item’s change of type, Bo’s insertion outside it, nothing asked`, async () => {
      const { editor, asked } = load(body, 'cancel');
      await typeKeys(editor, keys);
      expect(asked).toEqual([]);
      expect(bodyOf(editor)).toBe(after);
      // The file reads a box, as its newest view does: the box and a space after the marker, no
      // marker of a change between (#2470).
      expect(bodyOf(editor)).toMatch(/^[ \t>]*(?:[-*+]|\d{1,9}[.)]) \[[ xX]\] /m);
    });
  }

  const ASKED =
    "This change can't be tracked apart from Bo's pending change next to it. Made without tracking, it stays pending, as it is. Make the edit without tracking?";
  // [what, the body, the keys, the body after Cancel]
  const ASKS: [string, string, string, string][] = [
    [
      'a task’s box in a quote (no line of a quote can start a task’s item there)',
      `> - pw ${BO}\n>   - sw\n`,
      '[ ] x',
      `> - pw ${BO}\n>   - <!--ins ID-->\n>     [ ]x<!--/ID-->sw\n`,
    ],
    [
      '`2. `, a list that would start at 2 (micromark reads the file and the newest view apart)',
      `- pw ${BO}\n  - sw\n`,
      '2. ',
      `- pw ${BO}\n  - <!--ins ID-->\n    2.<!--/ID-->sw\n`,
    ],
  ];
  for (const [what, body, keys, after] of ASKS) {
    it(`${what}: asked, naming Bo; Cancel keeps the space out`, async () => {
      const { editor, asked } = load(body, 'cancel');
      await typeKeys(editor, keys);
      expect(asked).toEqual([ASKED]);
      expect(bodyOf(editor)).toBe(after);
    });
  }

  // Make Edit on the box in a quote (#2470): the box the person typed, all in their own pending
  // insertion, and the space are the item's text, Bo's insertion live and his. A box in a mark is no
  // box to any reader, and the space after its closer would follow `<`.
  // [what, the body, the keys, the body after Make Edit]
  const MADE: [string, string, string, string][] = [
    ['`[ ] `', `> - pw ${BO}\n>   - sw\n`, '[ ] ', `> - pw ${BO}\n>   - [ ] sw\n`],
    [
      '`[ ] x`, the letter after the box tracked',
      `> - pw ${BO}\n>   - sw\n`,
      '[ ] x',
      `> - pw ${BO}\n>   - [ ] <!--ins ID-->\n>     x<!--/ID-->sw\n`,
    ],
    ['`[x] `', `> - pw ${BO}\n>   - sw\n`, '[x] ', `> - pw ${BO}\n>   - [x] sw\n`],
    ['`[ ] `, CRLF', `> - pw ${BO}\r\n>   - sw\r\n`, '[ ] ', `> - pw ${BO}\r\n>   - [ ] sw\r\n`],
  ];
  for (const [what, body, keys, after] of MADE) {
    it(`a task’s box in a quote, ${what}: asked, and Make Edit writes a box that reads as one`, async () => {
      const { editor, asked } = load(body, 'make');
      await typeKeys(editor, keys);
      expect(asked).toEqual([ASKED]);
      expect(bodyOf(editor)).toBe(after);
      expect(bodyOf(editor)).toMatch(/^> {3}- \[[ xX]\] /m);
      expect(editor.getDoc()).toContain('zbb9: {by: bo');
    });
  }

  it('with no mark of another person: written tracked, nothing asked', async () => {
    const { editor, asked } = load('- pw\n  - sw\n', 'cancel');
    await typeKeys(editor, '1. x');
    expect(asked).toEqual([]);
    expect(bodyOf(editor)).toBe('- pw\n  - <!--sub ID sw-->\n    1. xsw<!--/ID-->\n');
  });
});
