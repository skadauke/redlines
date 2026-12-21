// @vitest-environment happy-dom
// A callout typed in a list item with Track Changes on (#1234): written as one insertion with no
// marker on a fence line (after a blank line, the closer in the item; otherwise the closer outside
// the list), and only where no form holds it, asked about before it is made without tracking.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

function load(doc: string, at: number, answer: UntrackedAnswer) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const editor = createEditor(parent, {
    doc,
    dialect: 'pandoc',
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
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: at } });
  return { editor, asked };
}

const type = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });

const fenceMarkers = (file: string) =>
  file
    .split('<!-- redlines')[0]!
    .split('\n')
    .filter((line) => /^[ \t>]*:{3,}/.test(line) && line.includes('<!--'));

describe('a callout typed in a list item, Track Changes on', () => {
  const DIV = '::: {.callout-tip}\n  A.\n  :::';

  it('first in an empty item: written tracked, the closer outside the list, no sheet', async () => {
    const { editor, asked } = load('- \n\nAfter.\n', 2, 'cancel');
    type(editor, DIV);
    await tick();
    expect(asked).toEqual([]);
    const file = editor.getDoc();
    expect(fenceMarkers(file)).toEqual([]);
    expect(file.split('<!-- redlines')[0]).toMatch(
      /^- <!--ins [a-z0-9]{4}-->\n {2}::: \{\.callout-tip\}\n {2}A\.\n {2}:::\n<!--\/[a-z0-9]{4}-->\n\nAfter\.\n/,
    );
  });

  it('after a blank line in the item: one insertion, no sheet, no split', async () => {
    const { editor, asked } = load('- one\n\nAfter.\n', 5, 'cancel');
    type(editor, `\n\n  ${DIV}`);
    await tick();
    expect(asked).toEqual([]);
    const file = editor.getDoc();
    expect(fenceMarkers(file)).toEqual([]);
    expect(file).toContain('<!--ins');
    expect(file).not.toContain('<!--split');
  });

  // A line of the div that leaves the item, with a blank line after the item: the unit is written
  // tracked, its closer on a line before the blank line that stays (#1518), and it reads alike in
  // every order. It was asked about as untrackable.
  const LAZY = '\n  ::: {.callout-tip}\nA.\n  :::';

  it('a div with a line that leaves the item: written tracked, with no sheet', async () => {
    const { editor, asked } = load('- one\n\nAfter.\n', 5, 'cancel');
    type(editor, LAZY);
    await tick();
    expect(asked).toEqual([]);
    const file = editor.getDoc();
    expect(file).toContain('::: {.callout-tip}');
    expect(file).toContain('<!--sub');
    expect(file).toContain('\n<!--/');
    expect(file).toContain('\n\nAfter.\n');
    expect(fenceMarkers(file)).toEqual([]);
  });
});

// Text typed at the start of a callout's body in a list item (#1994): no form at the grain of the
// key reads alike, so the div is replaced, its closer alone under the closing fence in the item.
// It was asked about as untrackable ("Changes on a ::: line can't be tracked.").
describe("text typed at the start of a callout's body in a list item, Track Changes on", () => {
  for (const [label, doc] of [
    ['an item', '- An item\n\n  ::: {.callout-note}\n  Its body here.\n  :::\n\nAfter.\n'],
    [
      'a numbered item',
      '1. An item\n\n   ::: {.callout-note}\n   Its body here.\n   :::\n\nAfter.\n',
    ],
    [
      'a nested item',
      '- A\n\n  - B\n\n    ::: {.callout-note}\n    Its body here.\n    :::\n\nAfter.\n',
    ],
    [
      'a quote in an item',
      '- A\n\n  > ::: {.callout-note}\n  > Its body here.\n  > :::\n\nAfter.\n',
    ],
  ] as const) {
    it(`${label}: written tracked, with no sheet`, async () => {
      const { editor, asked } = load(doc, doc.indexOf('Its body'), 'cancel');
      type(editor, 'New ');
      await tick();
      expect(asked).toEqual([]);
      const file = editor.getDoc();
      expect(file).toContain('<!--sub');
      expect(file).toContain('New Its body here.');
      expect(fenceMarkers(file)).toEqual([]);
    });
  }
});
