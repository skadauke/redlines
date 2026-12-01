// @vitest-environment happy-dom
// Formatting beside another person's pending change, which Track Changes can't hold: asked about,
// and made without tracking on Make Edit (#1601, format §2.6 "Track Changes off").
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '@redlines/editor';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-11-30T09:00Z}\n-->\n';
/** A quote holding Bo's pending insertion, beside which no unit holds Ada's tracked bold. */
const DOC = `> ~~lemon~~ *delt<!--ins k3x9-->qq<!--/k3x9-->a* _charm_${LEDGER}`;
const TITLE = "Formatting beside pending changes can't be tracked. Make the edit without tracking?";

const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(doc: string, tracking: boolean, answers: UntrackedAnswer[], ask = true) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const refused: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking,
    ...(ask
      ? {
          askUntracked: {
            ask: (_reason, words) => {
              asked.push(words.title);
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip: () => false,
          },
        }
      : {}),
  });
  const remove = createFormatting(editor, { author, notice: (m) => refused.push(m) });
  open.push({ editor, remove });
  const at = doc.indexOf('charm');
  editor.view.dispatch({ selection: { anchor: at, head: at + 5 } });
  return { editor, asked, refused };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("formatting beside another person's change", () => {
  it('bolds with Track Changes off, and leaves the change pending', () => {
    const { editor, asked, refused } = mount(DOC, false, []);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(asked).toEqual([]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toContain(
      '> ~~lemon~~ *delt<!--ins k3x9-->qq<!--/k3x9-->a* **_charm_**',
    );
  });

  it('asks with Track Changes on, and makes it without tracking on Make Edit', async () => {
    const { editor, asked, refused } = mount(DOC, true, ['make']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toContain(
      '> ~~lemon~~ *delt<!--ins k3x9-->qq<!--/k3x9-->a* **_charm_**',
    );
    expect(editor.getDoc()).not.toContain('<!--fmt');
  });

  it('leaves the text as it was on Cancel', async () => {
    const { editor, asked } = mount(DOC, true, ['cancel']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('says the refusal where there is no host to ask', () => {
    const { editor, refused } = mount(DOC, true, [], false);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(refused).toEqual(['Accept or reject the changes in this paragraph first.']);
    expect(editor.getDoc()).toBe(DOC);
  });
});
