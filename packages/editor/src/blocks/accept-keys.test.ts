// @vitest-environment happy-dom
// A block key that another person's pending change is in the way of asks whether to accept it
// ("Making this edit accepts Bo Chen's 1 pending change in this list item. Make the edit?"), and on
// Make Edit accepts it and makes the key on the text it leaves, tracked with Track Changes on, as
// one step (design §3.4, #1601). Where accepting doesn't let the key be made, the refusal stands.
import { forceParsing } from '@codemirror/language';
import { newestView } from '@redlines/format';
import { acceptChoices } from '../tracked/typing.ts';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEditor,
  type Editor,
  type UntrackedAnswer,
  type UntrackedReason,
  type UntrackedWords,
} from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

/** A ledger in which Bo Chen made the mark `k3x9`. */
const BO = [
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-10-13T22:30Z}',
  '-->',
  '',
].join('\n');

/** An editor on `body` (and Bo's ledger) whose caret is at `‸`, with a sheet that answers. */
function load(
  body: string,
  answers: UntrackedAnswer[],
  tracking: boolean,
  ask = true,
  ledger = BO,
) {
  const asked: { reason: UntrackedReason; title: string }[] = [];
  const notices: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const doc = body.replace('‸', '') + ledger;
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
    view: 'redlines',
    onNotice: (message) => notices.push(message),
    ...(ask
      ? {
          askUntracked: {
            ask: (reason: UntrackedReason, words: UntrackedWords) => {
              asked.push({ reason, title: words.title });
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip: () => false,
          },
        }
      : {}),
  });
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: body.indexOf('‸') } });
  return { editor, asked, notices, doc };
}

/** Presses a key through the editor's keymaps, as a keyboard would. */
function press(editor: Editor, key: string, shift = false): void {
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  runScopeHandlers(editor.view, event, 'editor');
}

/** The text of a file before its ledger. */
const body = (doc: string) =>
  doc.includes('<!-- redlines') ? doc.slice(0, doc.indexOf('\n\n<!-- redlines') + 1) : doc;

describe("a block key that another person's pending change is in the way of (#1601)", () => {
  for (const [name, text, key, tracking, title, made] of [
    [
      'Tab in an empty item that Bo’s line break made, Track Changes on',
      '- one\n  - a<!--split k3x9-->\n- ‸',
      'Tab',
      true,
      "Making this edit accepts Bo Chen's 1 pending change next to this list item. Make the edit?",
      /^- one\n {2}- a\n {2}- \n$/,
    ],
    [
      'Delete before an item whose only text is Bo’s deletion, Track Changes off',
      '- one‸\n- <!--del k3x9 x-->\n- two',
      'Delete',
      false,
      "Making this edit accepts Bo Chen's 1 pending change next to this list item. Make the edit?",
      /^- one\n- two\n$/,
    ],
    [
      'Delete in a paragraph before a numbered item that holds Bo’s insertion, Track Changes off',
      'Para.‸\n\n3. <!--ins k3x9-->one<!--/k3x9-->\n4. two',
      'Delete',
      false,
      "Making this edit accepts Bo Chen's 1 pending change next to this paragraph. Make the edit?",
      /^Para\.one\n/,
    ],
  ] as const) {
    it(`${name}: asks, and on Make Edit accepts it and makes the key, one step`, async () => {
      const { editor, asked, notices, doc } = load(text, ['make'], tracking);
      press(editor, key);
      // Held: nothing is decided while the sheet is up.
      expect(editor.getDoc()).toBe(doc);
      await tick();
      expect(asked).toEqual([{ reason: 'accept-pending', title }]);
      expect(notices).toEqual([]);
      expect(editor.getParsed().marks.some((mark) => mark.id === 'k3x9')).toBe(false);
      expect(body(editor.getDoc())).toMatch(made);
      editor.undo();
      expect(editor.getDoc()).toBe(doc);
    });

    it(`${name}: leaves the file as it was on Cancel`, async () => {
      const { editor, asked, doc } = load(text, ['cancel'], tracking);
      press(editor, key);
      await tick();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(doc);
    });

    it(`${name}: refuses as before where there is no sheet`, async () => {
      const { editor, notices, doc } = load(text, [], tracking, false);
      press(editor, key);
      await tick();
      expect(notices).toHaveLength(1);
      expect(editor.getDoc()).toBe(doc);
    });
  }

  it('keeps the refusal where accepting doesn’t let the key be made: an item emptied under text', async () => {
    // With Bo's line break accepted, the empty sub-item would still read as the text's underline.
    const { editor, asked, notices, doc } = load('- one<!--split k3x9-->\n  - x‸', ['make'], false);
    press(editor, 'Backspace');
    await tick();
    expect(asked).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(editor.getDoc()).toBe(doc);
  });
});

/** A ledger in which Bo Chen made the mark `k3x9` and Cy Dee the mark `c7dd`. */
const BO_CY = BO.replace(
  '  bo: {name: Bo Chen}\n',
  '  bo: {name: Bo Chen}\n  cy: {name: Cy Dee}\n',
).replace('-->', '  c7dd: {by: cy, at: 2026-10-13T22:30Z}\n-->');

// Only what is in the key's way is accepted: Cy's insertion in the caret's own item stays pending
// (re-review of #1733 and #1742).
describe('the smallest set of changes, for a key (#1601)', () => {
  it('accepts only Bo’s deletion next to the item, and leaves Cy’s change in it pending', async () => {
    const text = '- one <!--ins c7dd-->more<!--/c7dd--> words‸\n- <!--del k3x9 x-->\n- two';
    const { editor, asked, doc } = load(text, ['make'], false, true, BO_CY);
    press(editor, 'Delete');
    await tick();
    expect(asked).toEqual([
      {
        reason: 'accept-pending',
        title:
          "Making this edit accepts Bo Chen's 1 pending change next to this list item. Make the edit?",
      },
    ]);
    expect(editor.getParsed().marks.map((mark) => mark.id)).toEqual(['c7dd']);
    expect(editor.getDoc().split('<!-- redlines')[0]).toBe(
      '- one <!--ins c7dd-->more<!--/c7dd--> words\n- two\n',
    );
    editor.undo();
    expect(editor.getDoc()).toBe(doc);
  });

  it('offers the changes smallest first: the unit’s own, the next one alone, then both', () => {
    // The ladder a key's question goes down until the key can be made (`planOrAsk`): it widens
    // to the unit's own with the change next to it only where neither alone lets the key be made.
    const text = '- one <!--ins c7dd-->more<!--/c7dd--> words‸\n- <!--del k3x9 x-->\n- two';
    const { editor } = load(text, [], false, true, BO_CY);
    expect(acceptChoices(editor.view.state).map((choice) => choice.words.title)).toEqual([
      "Making this edit accepts Cy Dee's 1 pending change in this list item. Make the edit?",
      "Making this edit accepts Bo Chen's 1 pending change next to this list item. Make the edit?",
      "Making this edit accepts Cy Dee's and Bo Chen's 2 pending changes next to this list item. Make the edit?",
    ]);
  });
});

// Backspace at a file's first item, where Bo's pending split stands in its way: asked to accept it
// in every list, as in a numbered one, and on Make Edit the split is accepted and the item is out
// of its list, tracked, as one step (#1862, the last case of #291).
describe("Backspace at a file's first item, with another person's split in the way (#1862)", () => {
  for (const text of [
    '1. ‸one<!--split k3x9-->\n2. two',
    '- ‸one<!--split k3x9-->\n- two',
    '- ‸one\n- two<!--split k3x9-->\n- three',
    '- ‸one<!--split k3x9-->\n\n  two',
    '- ‸one<!--split k3x9-->\n\n  two\n- three',
    '1. ‸one<!--split k3x9-->\n\n   two\n2. three',
    // An underline under the next item, whose line Bo's split ends: the list's replacement can't
    // be written beside it (the format keeps the marker), so the split is asked about first (the
    // review of #1951, its first finding).
    '- ‸one\n- two<!--split k3x9-->\n===',
  ]) {
    const name = JSON.stringify(text);
    it(`${name}: asks, and on Make Edit accepts it and takes the item out, one step`, async () => {
      const { editor, asked, notices, doc } = load(text, ['make'], true);
      press(editor, 'Backspace');
      expect(editor.getDoc()).toBe(doc);
      await tick();
      expect(asked.map((a) => a.reason)).toEqual(['accept-pending']);
      expect(asked[0]?.title).toMatch(/^Making this edit accepts Bo Chen's 1 pending change/);
      // No refusal: a note that the edit was written widened, at most.
      expect(notices.filter((notice) => !notice.startsWith('Tracked as'))).toEqual([]);
      expect(editor.getParsed().marks.some((mark) => mark.id === 'k3x9')).toBe(false);
      // Tracked: the item's marker is a pending deletion of Ada's.
      expect(editor.getParsed().marks.length).toBeGreaterThan(0);
      expect(editor.getParsed().marks.every((mark) => mark.entry.by === 'ada')).toBe(true);
      expect(newestView(editor.getDoc()).text.startsWith('one')).toBe(true);
      editor.undo();
      expect(editor.getDoc()).toBe(doc);
    });

    it(`${name}: leaves the file as it was on Cancel`, async () => {
      const { editor, asked, doc } = load(text, ['cancel'], true);
      press(editor, 'Backspace');
      await tick();
      expect(asked.map((a) => a.reason)).toEqual(['accept-pending']);
      expect(editor.getDoc()).toBe(doc);
    });
  }
});
