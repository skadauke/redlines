// @vitest-environment happy-dom
// #2252 in the editor: a block command over another person's pending change, with Track Changes
// on, keeps their change a change of its own. Two changes show where one did: Ada's change of kind
// and Bo's change, each with its own card. Accepting Ada's change asks nothing, since it holds none
// of Bo's (#2398's question stays where the write takes his change in), Bo's change stays pending,
// and Undo gives the file back.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, undo } from '@redlines/editor';
import { parse } from '@redlines/format';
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

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-12-21T09:00Z}',
  '-->',
  '',
].join('\n');

function mount(body: string) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const doc = `${body}\n\n${LEDGER}`;
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve('cancel');
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: () => {} });
  open.push({ editor, remove });
  return { editor, asked, doc };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a block command over Bo’s change in the editor (#2252)', () => {
  for (const [command, body, at] of [
    ['block.h2', 'Above.\n\na1 one <!--ins k3x9-->Z<!--/k3x9--> three.\n\nBelow.', 'a1'],
    ['block.ul', 'Above.\n\na1 one <!--ins k3x9-->Z<!--/k3x9--> three.\n\nBelow.', 'a1'],
    ['block.h2', 'Above.\n\n- a1 one.\n- b1 <!--ins k3x9-->Z<!--/k3x9--> two.\n\nBelow.', 'a1'],
  ] as const) {
    it(`${command} on ${JSON.stringify(body.split('\n\n')[1])}: two changes, Accept asks nothing, Undo`, async () => {
      const { editor, asked, doc } = mount(body);
      editor.view.dispatch({ selection: { anchor: doc.indexOf(at) + 1 } });
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      const written = parse(editor.getDoc());
      const ada = written.marks.filter((mark) => mark.entry.by === 'ada');
      expect(ada).toHaveLength(1);
      expect(written.marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
      // Ada's change holds none of Bo's: Accept asks nothing, and his change stays pending.
      editor.accept(ada[0]!.id);
      await settle();
      expect(asked).toEqual([]);
      const accepted = parse(editor.getDoc());
      expect(accepted.marks.map((mark) => mark.id)).toEqual(['k3x9']);
      // Undo, then Undo again: the file as it was.
      expect(undo(editor.view)).toBe(true);
      expect(undo(editor.view)).toBe(true);
      expect(editor.getDoc()).toBe(doc);
    });
  }

  it('where the write takes Bo’s change in (his opener at the paragraph’s start, Bullets, #2563), Accept asks first', async () => {
    const { editor, asked, doc } = mount(
      'Above.\n\n<!--ins k3x9-->Z<!--/k3x9-->a1 one three.\n\nBelow.',
    );
    editor.view.dispatch({ selection: { anchor: doc.indexOf('a1') + 1 } });
    expect(editor.commands.run('block.ul')).toBe(true);
    await settle();
    const written = parse(editor.getDoc());
    const ada = written.marks.filter((mark) => mark.entry.by === 'ada');
    expect(ada.map((mark) => mark.kind)).toEqual(['sub']);
    editor.accept(ada[0]!.id);
    await settle();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Bo Chen');
  });
});
