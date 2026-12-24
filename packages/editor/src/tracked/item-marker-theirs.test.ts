// @vitest-environment happy-dom
// A list marker typed at the start of an existing sub-item's text, with Track Changes on and another
// person's pending insertion in the parent item or a sibling (#2410). The fine write can't hold the
// space (a marker would start the line), and the unit around the sub-item, the parent item, holds
// their insertion. The sub-item alone is replaced, their insertion outside it, live and theirs
// (#2439's review); never a replacement whose old text takes their insertion in. A task's box has
// no such write: asked about, and never dropped.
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
    .replace(/(<!--(?:sub|ins) |<!--\/)(?!zbb9)[a-z0-9]{4}/g, '$1ID');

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

  const ASKED =
    "This change can't be tracked without taking in the pending changes and comments next to it. Make the edit without tracking?";
  it('a task’s box: asked, in the words of the pending changes beside it; Cancel keeps the space out', async () => {
    const { editor, asked } = load(`- pw ${BO}\n  - sw\n`, 'cancel');
    await typeKeys(editor, '[ ] x');
    expect(asked).toEqual([ASKED]);
    expect(bodyOf(editor)).toBe(`- pw ${BO}\n  - <!--ins ID-->\n    [ ]x<!--/ID-->sw\n`);
  });

  it('with no mark of another person: written tracked, nothing asked', async () => {
    const { editor, asked } = load('- pw\n  - sw\n', 'cancel');
    await typeKeys(editor, '1. x');
    expect(asked).toEqual([]);
    expect(bodyOf(editor)).toBe('- pw\n  - <!--sub ID sw-->\n    1. xsw<!--/ID-->\n');
  });
});
