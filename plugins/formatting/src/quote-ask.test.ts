// @vitest-environment happy-dom
// Quote over more blocks than one tracked change can hold (#1882, format §2.6 "Quote levels"): no
// refusal; the person is asked, and Make Edit makes it without tracking.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '@redlines/editor';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
// Headings, which no change of kind keeps: ten plain paragraphs are ten changes of kind.
const DOC = `${Array.from({ length: 10 }, (_, n) => `## P${n}.`).join('\n\n')}\n`;
const QUOTED = `${Array.from({ length: 10 }, (_, n) => `> ## P${n}.`).join('\n>\n')}\n`;
const TITLE = "This quote can't be tracked here. Make the edit without tracking?";

const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(tracking: boolean, answers: UntrackedAnswer[], ask = true) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const refused: string[] = [];
  const editor = createEditor(parent, {
    doc: DOC,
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
  editor.view.dispatch({ selection: { anchor: 0, head: DOC.length - 1 } });
  return { editor, asked, refused };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Quote over more blocks than a tracked change holds', () => {
  it('is written with Track Changes off', () => {
    const { editor, asked, refused } = mount(false, []);
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(asked).toEqual([]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toBe(QUOTED);
  });

  it('asks with Track Changes on, and makes it without tracking on Make Edit', async () => {
    const { editor, asked, refused } = mount(true, ['make']);
    expect(editor.commands.run('block.quote')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toBe(QUOTED);
  });

  it('leaves the text as it was on Cancel', async () => {
    const { editor, asked } = mount(true, ['cancel']);
    expect(editor.commands.run('block.quote')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('says why where there is no host to ask', () => {
    const { editor, refused } = mount(true, [], false);
    expect(editor.commands.run('block.quote')).toBe(false);
    expect(refused).toEqual([expect.stringMatching(/quote fewer blocks/)]);
    expect(editor.getDoc()).toBe(DOC);
  });
});
