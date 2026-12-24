// @vitest-environment happy-dom
// An inline format whose only tracked write would take another person's pending change into a
// replacement's old text (#2488): never written so. Where the change made without tracking keeps
// theirs pending, the editor asks to make it so; where that would break theirs too (the selection
// reaches into their insertion, Bold off on their own pending bold), it asks whether to accept
// theirs first. Cancel leaves the bytes; with Track Changes off nothing new is asked.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '@redlines/editor';
import { parse } from '@redlines/format';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  b2b2: {by: bo, at: 2026-11-30T09:00Z}\n-->\n';

const open: { editor: Editor; remove: () => void }[] = [];
afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** The editor on `marked` (the selection between ‹ and ›), answering the questions with `answers`. */
function mount(marked: string, tracking: boolean, answers: UntrackedAnswer[]) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const refused: string[] = [];
  const doc = marked.replace('‹', '').replace('›', '') + LEDGER;
  const editor = createEditor(parent, {
    doc,
    author,
    tracking,
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.detail ? `${words.title} | ${words.detail}` : words.title);
        return Promise.resolve(answers.shift() ?? 'cancel');
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: (m) => refused.push(m) });
  open.push({ editor, remove });
  editor.view.dispatch({
    selection: { anchor: marked.indexOf('‹'), head: marked.indexOf('›') - 1 },
  });
  return { editor, asked, refused, doc };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('an inline format that only a replacement holding their change could track (#2488)', () => {
  it('asks to make it without tracking, which keeps his change pending; Cancel leaves the bytes', async () => {
    const marked = 'a ‹and›<!--ins b2b2-->\\<!--/b2b2--> y.';
    const cancel = mount(marked, true, ['cancel']);
    expect(cancel.editor.commands.run('format.bold')).toBe(true);
    await settle();
    // It names whose change it is, and what happens to it.
    expect(cancel.asked).toEqual([
      "This change can't be tracked apart from Bo Chen's pending change next to it. Make the edit without tracking? | Bo Chen's change stays as it is. Without tracking, the edit leaves no change to accept or reject.",
    ]);
    expect(cancel.editor.getDoc()).toBe(cancel.doc);
    const make = mount(marked, true, ['make']);
    expect(make.editor.commands.run('format.bold')).toBe(true);
    await settle();
    const after = make.editor.getDoc();
    expect(after).not.toContain('<!--sub ');
    expect(after).toContain('**and**');
    expect(parse(after).marks.map((m) => m.id)).toEqual(['b2b2']);
  });

  it('asks to accept his insertion first where the selection reaches into it', async () => {
    const marked = 'Alpha bra<!--ins b2b2-->vo ‹ch<!--/b2b2-->arlie› delta echo.';
    const cancel = mount(marked, true, ['cancel']);
    expect(cancel.editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(cancel.asked).toEqual([
      "Making this edit accepts Bo Chen's 1 pending change in this paragraph. Make the text bold?",
    ]);
    expect(cancel.editor.getDoc()).toBe(cancel.doc);
    const make = mount(marked, true, ['make']);
    expect(make.editor.commands.run('format.bold')).toBe(true);
    await settle();
    const after = make.editor.getDoc();
    // His insertion accepted, then the Bold tracked on the text it left: no replacement holds his.
    expect(after).not.toContain('b2b2');
    expect(after).not.toContain('<!--sub ');
    expect(after).toMatch(/<!--fmt [a-z0-9]{4} \+bold-->\*\*charlie\*\*/);
  });

  it('asks nothing new with Track Changes off', async () => {
    const { editor, asked } = mount('a ‹and›<!--ins b2b2-->\\<!--/b2b2--> y.', false, []);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toContain('**and**');
  });
});

describe('Code over part of his highlight (#2493)', () => {
  for (const tracking of [true, false]) {
    it(`grows his highlight to the code and says so, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const hl = mount('Alpha bravo ‹ch<!--hl b2b2-->arlie›<!--/b2b2--> delta echo.', tracking, []);
      expect(hl.editor.commands.run('format.code')).toBe(true);
      const after = hl.editor.getDoc();
      expect(after).toContain('<!--hl b2b2-->');
      expect(after.replace(/<!--[^]*?-->/g, '')).toContain('Alpha bravo `charlie` delta echo.');
      expect(hl.refused).toEqual(["Bo Chen's highlight now covers all of the code."]);
      expect(hl.asked).toEqual([]);
    });
  }
});
