// @vitest-environment happy-dom
// A paste into a table that no tracked write holds is asked about, in its own words, and made without
// tracking on Make Edit (#1601); once answered ("Don't ask again", or Make Edit a moment ago) it is
// made unasked, as typing's is. No tracked write is reachable from a test's document, so the
// tracked writer is made to refuse.
import { forceParsing } from '@codemirror/language';
import { EditError } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../tracked/typing.ts', async (importOriginal) => {
  const typing = await importOriginal<typeof import('../tracked/typing.ts')>();
  return {
    ...typing,
    authoredWrite: () => {
      throw new EditError("This cell can't be written beside another person's change.");
    },
  };
});

import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const DOC = '| a | b |\n| - | - |\n| 11 | 12 |\n| 21 | 22 |\n';

function load(answers: UntrackedAnswer[], skip: () => boolean = () => false) {
  const asked: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: DOC,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking: true,
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answers.shift() ?? 'cancel');
      },
      skip,
    },
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: DOC.indexOf('21') + 1 } });
  return { editor, asked };
}

function paste(editor: Editor, text: string): void {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  editor.view.contentDOM.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
  );
}

describe('a paste into a table that no tracked write holds', () => {
  it('asks in its own words, and writes nothing on Cancel', async () => {
    const { editor, asked } = load(['cancel']);
    paste(editor, 'x\ty');
    await tick();
    expect(asked).toEqual([
      "This paste can't be tracked beside another person's pending change in the table. Make the edit without tracking?",
    ]);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('is made without tracking on Make Edit, and the next one in the run is not asked', async () => {
    const { editor, asked } = load(['make']);
    paste(editor, 'x\ty');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toContain('| x | y |');
    expect(editor.getParsed().marks).toEqual([]);
    paste(editor, 'p\tq');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toContain('| p | q |');
  });

  it("is made unasked after Don't ask again", async () => {
    let skipping = false;
    const { editor, asked } = load(['cancel'], () => skipping);
    paste(editor, 'x\ty');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toBe(DOC);
    skipping = true;
    paste(editor, 'x\ty');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toContain('| x | y |');
  });

  it('is not asked when the host skips the question', async () => {
    const { editor, asked } = load([], () => true);
    paste(editor, 'x\ty');
    await tick();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toContain('| x | y |');
  });
});
