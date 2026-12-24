// @vitest-environment happy-dom
// A list marker typed in the item Return opened, beside another person's comment (#2462): the
// list's replacement would take their comment into its old text, where accepting it loses the
// comment, so the key asks first, in words that name whose comment, and Make Edit makes it without
// tracking, which keeps it. Their pending change there is held, which accepting settles: unasked.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer, type UntrackedWords } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER = [
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  'comments:',
  '  bq29:',
  '    by: bo',
  '    at: 2026-11-30T09:00Z',
  '    text: Which one?',
  '-->',
  '',
].join('\n');

function load(doc: string, answers: UntrackedAnswer[]) {
  const asked: UntrackedWords[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking: true,
    view: 'redlines',
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words);
        return Promise.resolve(answers.shift() ?? 'cancel');
      },
      skip: () => false,
    },
  });
  open.push(editor);
  return { editor, asked };
}

const type = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });

const BODY = '- pw <!--cmt bq29-->bo<!--/bq29-->';
const OPENED = `- pw <!--cmt bq29-->bo<!--/bq29--><!--split zbb9-->\n- `;
const DOC = `${OPENED}\n${LEDGER.replace('marks:\n', 'marks:\n  zbb9: {by: ada, at: 2026-11-30T09:01Z}\n')}`;

describe("a list marker typed in the item Return opened, beside Bo's comment (#2462)", () => {
  it("asks first, naming Bo's comment, and never folds it", async () => {
    const { editor, asked } = load(DOC, ['cancel']);
    editor.view.dispatch({ selection: { anchor: OPENED.length } });
    type(editor, '*');
    await tick();
    expect(asked.map((words) => words.title)).toEqual([
      "This change can't be tracked without taking in Bo Chen's comment next to it. Make the edit without tracking?",
    ]);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('on Make Edit, makes the key without tracking: his comment stays his', async () => {
    const { editor } = load(DOC, ['make']);
    editor.view.dispatch({ selection: { anchor: OPENED.length } });
    type(editor, '*');
    await tick();
    const out = editor.getDoc();
    expect(out.startsWith(`${BODY}`)).toBe(true);
    expect(out).toContain('<!--cmt bq29-->bo<!--/bq29-->');
    expect(out).not.toContain('<!-\\-cmt bq29');
    expect(out).toContain('\n- *');
  });

  it("beside Bo's insertion: the list's replacement that holds it, unasked (#2325)", async () => {
    const opened = `- pw <!--ins bq29-->bo<!--/bq29--><!--split zbb9-->\n- `;
    const doc = `${opened}\n${LEDGER.replace(/comments:[^]*?(?=-->)/, '').replace(
      'marks:\n',
      'marks:\n  zbb9: {by: ada, at: 2026-11-30T09:01Z}\n  bq29: {by: bo, at: 2026-11-30T09:00Z}\n',
    )}`;
    const { editor, asked } = load(doc, ['cancel']);
    editor.view.dispatch({ selection: { anchor: opened.length } });
    type(editor, '*');
    await tick();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toContain('<!-\\-ins bq29-\\->bo<!-\\-/bq29-\\->');
  });
});
