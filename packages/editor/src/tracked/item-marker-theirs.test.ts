// @vitest-environment happy-dom
// `1. ` typed at the start of an existing sub-item's text, with Track Changes on and another
// person's pending insertion in the parent item (#2410). The fine write can't hold the space (a
// marker would start the line), and the unit around it, the parent item, holds their insertion:
// asked about before it is made without tracking, never written as a replacement whose old text
// takes their insertion in, and never dropped.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { newestView } from '@redlines/format';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  zbb9: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';

function load(body: string, answer: UntrackedAnswer) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const editor = parsed(
    createEditor(parent, {
      doc: body + (body.includes('\r\n') ? LEDGER.replace(/\n/g, '\r\n') : LEDGER),
      author: { handle: 'ada', name: 'Ada' },
      tracking: true,
      view: 'redlines',
      askUntracked: {
        ask: (reason) => {
          asked.push(reason);
          return Promise.resolve(answer);
        },
        skip: () => false,
      },
    }),
  );
  open.push(editor);
  // The editor holds CRLF as LF.
  editor.view.dispatch({ selection: { anchor: body.replace(/\r\n/g, '\n').indexOf('sw') } });
  return { editor, asked };
}

const typeKeys = async (editor: Editor, keys: string) => {
  for (const key of keys) {
    editor.view.dispatch(editor.view.state.replaceSelection(key), { userEvent: 'input.type' });
    await tick();
  }
};

const BODIES = [
  '- pw <!--ins zbb9-->bo<!--/zbb9-->\n  - sw\n',
  '- pw <!--ins zbb9-->bo<!--/zbb9-->\n  - sw\n- d\n',
];

describe('`1. ` typed at a sub-item’s text start, Bo’s insertion in the parent (#2410)', () => {
  for (const body of BODIES) {
    it(`${JSON.stringify(body)}: asked; Make Edit makes it, Bo’s insertion live`, async () => {
      const { editor, asked } = load(body, 'make');
      await typeKeys(editor, '1. x');
      const file = editor.getDoc().split('\n<!-- redlines')[0]!;
      expect(asked.length).toBeGreaterThan(0);
      expect(file).toContain('pw <!--ins zbb9-->bo<!--/zbb9-->');
      expect(file).not.toContain('<!--sub');
      // The space made without tracking, `x` typed after it tracked: the newest view reads it.
      expect(newestView(editor.getDoc()).text).toMatch(/1\. xsw/);
    });
    it(`${JSON.stringify(body)}: asked; Cancel keeps Bo’s insertion live, no replacement`, async () => {
      const { editor, asked } = load(body, 'cancel');
      await typeKeys(editor, '1. x');
      const file = editor.getDoc().split('\n<!-- redlines')[0]!;
      expect(asked.length).toBeGreaterThan(0);
      expect(file).toContain('pw <!--ins zbb9-->bo<!--/zbb9-->');
      expect(file).not.toContain('<!--sub');
    });
  }
  // A task's box typed there, and the same in a file with CRLF line ends (#2439's differential).
  const MORE: [string, string, string, RegExp][] = [
    ['a task’s box', '- pw <!--ins zbb9-->bo<!--/zbb9-->\n  - sw\n', '[ ] x', /\[ \] xsw/],
    ['CRLF', '- pw <!--ins zbb9-->bo<!--/zbb9-->\r\n  - sw\r\n', '1. x', /1\. xsw/],
  ];
  for (const [what, body, keys, reads] of MORE) {
    it(`${what}: asked; Make Edit makes it, Bo’s insertion live`, async () => {
      const { editor, asked } = load(body, 'make');
      await typeKeys(editor, keys);
      const file = editor.getDoc().split(/\r?\n<!-- redlines/)[0]!;
      expect(asked.length).toBeGreaterThan(0);
      expect(file).toContain('pw <!--ins zbb9-->bo<!--/zbb9-->');
      expect(file).not.toContain('<!--sub');
      expect(newestView(editor.getDoc()).text).toMatch(reads);
    });
    it(`${what}: asked; Cancel keeps Bo’s insertion live, no replacement`, async () => {
      const { editor, asked } = load(body, 'cancel');
      await typeKeys(editor, keys);
      const file = editor.getDoc().split(/\r?\n<!-- redlines/)[0]!;
      expect(asked.length).toBeGreaterThan(0);
      expect(file).toContain('pw <!--ins zbb9-->bo<!--/zbb9-->');
      expect(file).not.toContain('<!--sub');
    });
  }
  it('with no mark of another person: written tracked, nothing asked', async () => {
    const { editor, asked } = load('- pw\n  - sw\n', 'cancel');
    await typeKeys(editor, '1. x');
    expect(asked).toEqual([]);
    expect(newestView(editor.getDoc()).text).toMatch(/1\. xsw/);
  });
});
