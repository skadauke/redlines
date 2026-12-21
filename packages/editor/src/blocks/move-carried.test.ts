// @vitest-environment happy-dom
// Test Drive step 8.3 (#1569): with Track Changes on, Ada drags a table that holds Bo's pending
// change past a section with a picture whose replacement is pending, to the gap above a paragraph.
// The move is tracked with no question: one change of Ada's, whose copy carries Bo's change. Rejecting
// it puts everything back exactly; accepting it leaves Bo's change pending at the new place.
import { forceParsing } from '@codemirror/language';
import { acceptMarks, applyChanges, parse, rejectMarks } from '@redlines/format';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEditor,
  type Editor,
  type Intent,
  intentOf,
  moveRunTo,
  runOfSelection,
  type UntrackedReason,
} from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const ROW = '| Q3 | Quarto | <!--sub j2kt Ada-->Bo<!--/j2kt--> |';
const BODY = [
  '## Roadmap',
  `| Quarter | Theme | Lead |\n| --- | --- | --- |\n| Q1 | Review | Ada |\n${ROW}\n| Q4 | Word | Ada |`,
  'A paragraph under the table.',
  '## Picture',
  '<!--sub xrhv ![A sketch](sketch.png)-->\n\n<img src="sketch.png" alt="A sketch" width="435">\n<!--/xrhv-->',
  '<img src="sketch.png" alt="Resized" width="320">',
  '## Blocks',
  'First block.',
  'Second block.',
  'Third block.',
].join('\n\n');
const DOC = `${BODY}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\n  cy: {name: Cy}\nmarks:\n  j2kt: {by: bo, at: 2026-11-29T09:00Z}\n  xrhv: {by: cy, at: 2026-11-29T09:00Z}\n-->\n`;

function load() {
  const asked: UntrackedReason[] = [];
  const intents: Intent[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: DOC,
    author: { handle: 'ada', name: 'Ada' },
    tracking: true,
    askUntracked: {
      ask: (reason: UntrackedReason) => {
        asked.push(reason);
        return Promise.resolve('cancel');
      },
      skip: () => false,
    },
    extensions: [
      EditorView.updateListener.of((update) => {
        for (const tr of update.transactions) {
          const intent = intentOf(tr);
          if (intent) intents.push(intent);
        }
      }),
    ],
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: DOC.indexOf('| Q1') + 3 } });
  return { editor, asked, intents };
}

const byAda = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.entry.by === 'ada')
    .map((mark) => mark.id);
const bodyOf = (text: string) => text.slice(0, parse(text).ledgerRange?.from ?? text.length);

describe('a table that holds another person’s change, dragged past the Picture section (#1569)', () => {
  it('moves tracked, with no question, the copy carrying Bo’s change', async () => {
    const { editor, asked, intents } = load();
    const run = runOfSelection(editor.view.state)!;
    expect(run.kind).toBe('table');
    const gap = run.gaps.find((g) => g.at === DOC.indexOf('Third block.'))!;
    expect(moveRunTo(editor.view, run, gap)).toBe(true);
    await tick();
    expect(asked).toEqual([]);
    const after = editor.getDoc();
    expect(after).not.toBe(DOC);
    // One change of Ada's, recorded as the move it is.
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ kind: 'move' });
    const groups = new Set(
      parse(after)
        .marks.filter((mark) => mark.entry.by === 'ada')
        .map((mark) => mark.entry.group),
    );
    expect(groups.size).toBe(1);
    // Bo's and Cy's changes are theirs, untouched by the move.
    expect(after).toContain(ROW);
    expect(after).toContain('<!--sub xrhv ![A sketch](sketch.png)-->');
    // The caret is still in the table, at its new place: between the second block and the third.
    const head = editor.view.state.selection.main.head;
    expect(head).toBeGreaterThan(after.indexOf('Second block.'));
    expect(head).toBeLessThan(after.indexOf('Third block.'));
    expect(after.slice(head - 4, head + 10)).toContain('| Q1 | Re');
    // Rejected, everything is back exactly; accepted, Bo's change is pending at the new place.
    expect(bodyOf(applyChanges(after, rejectMarks(after, byAda(after))))).toBe(bodyOf(DOC));
    const accepted = applyChanges(after, acceptMarks(after, byAda(after)));
    expect(accepted).toContain(ROW);
    expect(bodyOf(accepted)).toContain(`Second block.\n\n| Quarter`);
    expect(bodyOf(accepted)).toContain(`| Q4 | Word | Ada |\n\nThird block.`);
  });
});
