// @vitest-environment happy-dom
// Task List with Track Changes on, on an item whose text a line under it makes a heading (an empty
// nested item, `---` or `===`, #2027): the box can't be tracked in front of the change's own
// opener, whose carrier would stand in the heading. What a person sees: where the list's
// replacement reads alike (of both lists, where the new task joins the list under it), it is
// written and no words show; where the list holds another person's change, which the replacement
// would take in, the editor asks to make it without tracking, in words true for it, never of a
// pending change that isn't there.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '@redlines/editor';
import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { readHtmlExactly } from '../../../packages/format/src/micromark-read.ts';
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

async function task(doc: string, at: number, answer: 'make' | 'cancel' = 'make') {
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
  editor.view.dispatch({ selection: { anchor: at } });
  expect(editor.commands.run('block.task')).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { after: editor.getDoc(), asked, notices };
}

const reads = (text: string) => readHtmlExactly(text) === readHtmlExactly(newestView(text).text);

describe('Task List over a heading in an item, with Track Changes on (#2027)', () => {
  for (const doc of ['- a\n  - \n  - c\n- d\n', '- a\n  ---\n- d\n', '- a\n  ===\n- d\n']) {
    for (const at of [0, 1, 3]) {
      it(`replaces the list with no words: ${JSON.stringify(doc)} at ${at}`, async () => {
        const { after, asked, notices } = await task(doc, at);
        expect(asked).toEqual([]);
        expect(notices).toEqual([]);
        expect(after).toMatch(/^<!--sub [a-z0-9]{4} /);
        for (const state of [
          after,
          ...[acceptAll, rejectAll].map((d) => applyChanges(after, d(after))),
        ]) {
          expect(reads(state), state).toBe(true);
        }
        // Rejected, the list is as it was.
        expect(readHtmlExactly(applyChanges(after, rejectAll(after)))).toBe(readHtmlExactly(doc));
      });
    }
  }

  it('replaces both lists where the new task joins the bullets under it, with no words', async () => {
    const doc = '1. a\n   - \n- d\n';
    for (const at of [0, 1, 4]) {
      const { after, asked, notices } = await task(doc, at);
      expect(asked).toEqual([]);
      expect(notices).toEqual([]);
      expect(after.replace(/[a-z0-9]{4}(?=-->| )/g, 'ID')).toMatch(
        /^<!--sub ID 1\. a\\n {3}- \\n- d-->\n- \[ \] a\n {3}- \n- d<!--\/ID-->/,
      );
      for (const state of [
        after,
        ...[acceptAll, rejectAll].map((d) => applyChanges(after, d(after))),
      ]) {
        expect(reads(state), state).toBe(true);
      }
    }
  });

  it("asks to make it without tracking, in words of the heading, where the list holds another person's change", async () => {
    const doc =
      '- a\n  - \n  - c\n- d<!--ins k3x9-->Z<!--/k3x9-->\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-10-31T09:00Z}\n-->\n';
    for (const at of [0, 1, 3]) {
      const { after, asked, notices } = await task(doc, at);
      expect(asked).toEqual([
        "A box in front of this item's heading can't be tracked. Make the edit without tracking?",
      ]);
      expect(notices).toEqual([]);
      // Made without tracking, Bo's insertion stays his own.
      expect(after.startsWith('- [ ] a\n  - \n  - c\n- d<!--ins k3x9-->Z<!--/k3x9-->')).toBe(true);
      expect(reads(after)).toBe(true);
    }
    const { after } = await task(doc, 0, 'cancel');
    expect(after).toBe(doc);
  });
});
