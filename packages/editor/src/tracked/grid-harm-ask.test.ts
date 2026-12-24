// @vitest-environment happy-dom
// Beside a grid table, an edit that no tracked write holds, where the edit made without tracking
// keeps another person's pending changes but does something to their work (the review of #2396):
// the question names them and says what it does, Make Edit writes it, and Cancel leaves the file as
// it was. Where it would part their change in two, they are asked to accept it first.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer, type UntrackedWords } from '../index.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const TABLE =
  '+---------+---------+\n| Fruit   | Notes   |\n+=========+=========+\n| Apples  | - red   |\n|         | - green |\n+---------+---------+\n| Pears   | soft    |\n+---------+---------+';
const ledger = (id: string) =>
  `<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  ${id}: {by: bo, at: 2026-10-31T09:00Z}\n-->\n`;

const HIGHLIGHT = `Far above one.\n\nFar above two.\n\n<!--hl q2tt-->\n\nBefore<!--/q2tt-->.\n\n${TABLE}\n\nAfter.\n\n${ledger('q2tt')}`;
const REPLACED = `- Item.\n\n  ${TABLE.replaceAll('\n', '\n  ')}\n\n  <!--sub n9ss More-->\n\n  Most<!--/n9ss--> words.\n\nAfter.\n\n${ledger('n9ss')}`;
const FENCE = `Before.\n\n<!--ins qbrb-->\n\n\`\`\`\ncode\n\`\`\`\n\n${TABLE}\n<!--/qbrb-->\nAfter.\n\n${ledger('qbrb')}`;

function load(doc: string, answers: UntrackedAnswer[]) {
  const asked: { reason: string; words: UntrackedWords | undefined }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada' },
      tracking: true,
      dialect: 'pandoc',
      view: 'redlines',
      askUntracked: {
        ask: (reason, words) => {
          asked.push({ reason, words });
          return Promise.resolve(answers.shift() ?? 'cancel');
        },
        skip: () => false,
      },
    }),
  );
  open.push(editor);
  return { editor, asked };
}

const body = (doc: string) => doc.split('\n\n<!-- redlines')[0];

function edit(editor: Editor, from: number, to: number, insert: string) {
  editor.view.dispatch({
    changes: { from, to, insert },
    userEvent: insert ? 'input.type' : 'delete.selection',
  });
}

const ASKED = [
  {
    name: 'a deletion across Bo’s highlight',
    doc: HIGHLIGHT,
    // From "Far above two." to the end of "Before", the highlight's opener and text with it.
    from: HIGHLIGHT.indexOf('Far above two.'),
    to: HIGHLIGHT.indexOf('<!--/q2tt-->'),
    words: "Making it without tracking also removes Bo Chen's highlight.",
    made: `Far above one.\n\n.\n\n${TABLE}\n\nAfter.`,
  },
  {
    name: 'a deletion of the new text of Bo’s replacement',
    doc: REPLACED,
    from: REPLACED.indexOf('e-->\n\n  Most'),
    to: REPLACED.indexOf('Most') + 4,
    words: "Making it without tracking also changes the text of Bo Chen's pending replacement.",
    made: `- Item.\n\n  ${TABLE.replaceAll('\n', '\n  ')}\n\n  <!--del n9ss More-->\n\n   words.\n\nAfter.`,
  },
];

describe('beside a grid table, the question names what the untracked write does (#2396)', () => {
  for (const c of ASKED) {
    it(`${c.name}: named, and Make Edit writes it`, async () => {
      const { editor, asked } = load(c.doc, ['make']);
      edit(editor, c.from, c.to, '');
      await tick();
      expect(asked).toHaveLength(1);
      expect(asked[0]!.reason).toBe('untrackable');
      expect(asked[0]!.words?.title).toBe(
        `A change in or beside a grid table can't be tracked here. ${c.words} Make the edit without tracking?`,
      );
      expect(body(editor.getDoc())!.trimEnd()).toBe(c.made);
    });

    it(`${c.name}: Cancel leaves the file as it was`, async () => {
      const { editor, asked } = load(c.doc, ['cancel']);
      edit(editor, c.from, c.to, '');
      await tick();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(c.doc);
    });
  }

  it('where the untracked write would part Bo’s insertion in two, it is never offered (#2467)', async () => {
    const { editor, asked } = load(FENCE, ['make']);
    const from = FENCE.indexOf('```') + 2;
    edit(editor, from, FENCE.indexOf('\n\n+---') + 2, 'z');
    await tick();
    expect(asked.map((a) => a.reason)).not.toContain('untrackable');
    expect(editor.getDoc()).toBe(FENCE);
  });
});
