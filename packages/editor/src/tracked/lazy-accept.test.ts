// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer, type UntrackedWords } from '../index.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const file = (body: string, marks: Record<string, string>) =>
  `${body}\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n${Object.entries(
    marks,
  )
    .map(([id, by]) => `  ${id}: {by: ${by}, at: 2026-12-22T09:30Z}`)
    .join('\n')}\n-->\n`;

const body = (text: string) => text.split('\n<!-- redlines')[0]!;

function load(doc: string, answers: UntrackedAnswer[]) {
  const asked: { reason: string; words: UntrackedWords | undefined }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada' },
      tracking: true,
      view: 'markup',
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

// Each line `1. cd` is a lazy line of the paragraph above it, which only the paragraph's
// replacement holds, and every replacement of it would take Bo's change into Ada's (#2445).
const ROWS = [
  ['1.   pa ra\n    ‸1. cd <!--ins k3x9-->bo<!--/k3x9--> ef\n', { k3x9: 'bo' }],
  ['1.   pa <!--sub q7mt old-->new<!--/q7mt--> ra\n    ‸1. cd ef\n', { q7mt: 'bo' }],
  ['pa <!--sub q7mt old-->new<!--/q7mt--> ra\n‸2. cd ef\n', { q7mt: 'bo' }],
] as const;

describe('#2445: a key on a lazy line that would take Bo’s change in asks to accept it', () => {
  for (const [shape, marks] of ROWS) {
    it(JSON.stringify(shape), async () => {
      for (const answer of ['make', 'cancel'] as const) {
        const doc = file(shape.replace('‸', ''), marks);
        const at = shape.indexOf('‸');
        const { editor, asked } = load(doc, [answer]);
        editor.view.dispatch({ selection: { anchor: at } });
        editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
        await tick();
        expect(asked.map((a) => a.words?.title)).toEqual([
          "This edit would take Bo Chen's pending change into yours. Accept it and make the edit?",
        ]);
        if (answer === 'cancel') {
          expect(editor.getDoc()).toBe(doc);
        } else {
          // Bo's change is accepted, and Ada's key is tracked: no mark of his is left.
          expect(editor.getDoc()).not.toContain('k3x9');
          expect(editor.getDoc()).not.toContain('q7mt');
          expect(body(editor.getDoc())).toContain('x');
        }
        editor.destroy();
      }
    });
  }
});
