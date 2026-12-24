// @vitest-environment happy-dom
// The first word of a line deleted in front of another person's closer, Track Changes on (#2472):
// the tracked layer can write it only as a replacement that takes their change into its old text,
// and with Track Changes off the rest of the line would start with their closer. So the editor
// asks, in words that name whose change it is and what the edit would do to it, to accept their
// change first: Make Edit accepts it and deletes the word as a tracked deletion of the author's;
// Cancel leaves the file as it was. It was written as the fold, silently.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import {
  createEditor,
  type UntrackedAnswer,
  type UntrackedReason,
  type UntrackedWords,
} from '../index.ts';

const LEDGER = [
  '',
  '',
  '<!-- redlines',
  "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  cy: {name: Cy Diaz}',
  'marks:',
  '  n8fx: {by: cy, at: 2026-10-13T22:30Z}',
  '-->',
  '',
].join('\n');

const ROWS = [
  '- a <!--ins n8fx-->is\n- bee<!--/n8fx--> cat\n- third',
  '- a <!--sub n8fx was-->is\n- bee<!--/n8fx--> cat\n- third',
  'a <!--ins n8fx-->is\n\nbee<!--/n8fx--> cat',
  '> a <!--ins n8fx-->is\n>\n> bee<!--/n8fx--> cat',
];

async function press(body: string, answer: UntrackedAnswer) {
  const asked: [UntrackedReason, UntrackedWords][] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: body + LEDGER,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking: true,
    askUntracked: {
      ask: (reason, words) => {
        asked.push([reason, words]);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const at = body.indexOf('bee');
  editor.view.dispatch({ selection: { anchor: at, head: at + 3 } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  runScopeHandlers(
    editor.view,
    new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    'editor',
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const file = editor.getDoc();
  editor.destroy();
  parent.remove();
  return { asked, file };
}

describe('the first word deleted in front of another person’s closer asks (#2472)', () => {
  for (const body of ROWS) {
    it(`${JSON.stringify(body)}: asks, naming Cy; Make Edit accepts Cy’s change first`, async () => {
      const { asked, file } = await press(body, 'make');
      expect(asked).toEqual([
        [
          'accept-pending',
          {
            title:
              "This edit would take Cy Diaz's pending change into yours. Accept it and make the edit?",
          },
        ],
      ]);
      const marks = parse(file).marks.map((mark) => `${mark.kind} ${mark.entry.by}`);
      expect(marks).toEqual(['del ada']);
      expect(file).not.toContain('<!-\\-');
    });
    it(`${JSON.stringify(body)}: Cancel leaves the file`, async () => {
      const { file } = await press(body, 'cancel');
      expect(file).toBe(body + LEDGER);
    });
  }
});
