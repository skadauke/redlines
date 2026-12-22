// @vitest-environment happy-dom
// Quote on a list's item beside your own pending words (#2186): not a replacement of the list that
// takes them in, which rejecting Quote alone would lose. Asked; Make Edit quotes the item without
// tracking and keeps your words pending; Cancel changes nothing.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '@redlines/editor';
import { applyChanges, newestView, parse, trackedEdit } from '@redlines/format';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function typed(base: string, after: string): string {
  const at = base.indexOf(after) + after.length;
  const ids = ['k3x9'];
  return applyChanges(
    base,
    trackedEdit(
      base,
      { from: at, to: at, insert: ' more' },
      {
        author,
        time: '2026-10-31T09:00Z',
        random: (n) =>
          new Uint8Array([...(ids.shift() ?? 'zzzz')].map((c) => c.charCodeAt(0))).slice(0, n),
      },
    ),
  );
}

async function run(doc: string, answer: UntrackedAnswer, command = 'block.quote', at = 'beta') {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: (m) => notices.push(m) });
  open.push({ editor, remove });
  // The editor's text has its line breaks as \n.
  editor.view.dispatch({ selection: { anchor: editor.view.state.doc.toString().indexOf(at) + 1 } });
  const reason = editor.getUiState().disabledReasons[command];
  editor.commands.run(command);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { after: editor.getDoc(), asked, notices, reason };
}

describe('Quote beside your own pending words in a list (#2186)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [first, second, third] of [
      ['1. ', '2. ', '3. '],
      ['- ', '- ', '- '],
    ] as const)
      for (const where of ['beta', 'gamma']) {
        const base = `${first}alpha${eol}${second}beta${eol}${third}gamma${eol}`;
        const label = `${first.trim()} ${where} ${JSON.stringify(eol)}`;
        it(`asks, and Make Edit quotes it untracked, your words still pending: ${label}`, async () => {
          const doc = typed(base, where);
          const made = await run(doc, 'make');
          expect(made.asked).toHaveLength(1);
          expect(made.asked[0]).toMatch(/Make the edit without tracking\?$/);
          expect(made.notices).toEqual([]);
          expect(parse(made.after).marks.map((mark) => mark.id)).toEqual(
            parse(doc).marks.map((mark) => mark.id),
          );
          expect(newestView(made.after).text).toMatch(/^> /m);
          expect(newestView(made.after).text).toContain(`${where} more`);
        });
        it(`changes nothing on Cancel: ${label}`, async () => {
          const doc = typed(base, where);
          const made = await run(doc, 'cancel');
          expect(made.asked).toHaveLength(1);
          expect(made.after).toBe(doc);
        });
      }
});

// The review of #2170 counted 60 rows where a list's own command on its own item, with your
// pending words in the list, did nothing and said nothing: those were the format's own operation
// (a bulleted item made bulleted is no change). The editor's command takes the item out of its list
// there, and is never silent: it asks, says why, makes it, or is greyed with the reason (#2186).
describe("a list's own command on its own item beside your pending words (#2186)", () => {
  for (const eol of ['\n', '\r\n'])
    for (const shape of ['tight', 'loose', 'under a paragraph', 'nested', 'quoted'])
      for (const [marker, command] of [
        ['- ', 'block.ul'],
        ['1. ', 'block.ol'],
        ['- [ ] ', 'block.task'],
      ] as const)
        it(`${command}, ${shape} ${JSON.stringify(eol)}`, async () => {
          const gap = shape === 'loose' ? eol + eol : eol;
          const q = shape === 'quoted' ? '> ' : '';
          const lead = shape === 'nested' ? '  ' : '';
          let base =
            ['alpha', 'beta', 'gamma'].map((w) => `${q}${lead}${marker}${w}`).join(gap) + eol;
          if (shape === 'nested') base = `- top${eol}${base}`;
          if (shape === 'under a paragraph') base = `Intro${eol}${eol}${base}`;
          for (const caret of ['alpha', 'beta', 'gamma'])
            for (const where of ['alpha', 'beta', 'gamma']) {
              const doc = typed(base, where);
              const made = await run(doc, 'cancel', command, caret);
              const label = `${caret}, words in ${where}`;
              // Asked, told, written, or greyed in the menu with the reason.
              const said = made.asked.length + made.notices.length;
              expect(said > 0 || made.after !== doc || !!made.reason, label).toBe(true);
            }
        });
});
