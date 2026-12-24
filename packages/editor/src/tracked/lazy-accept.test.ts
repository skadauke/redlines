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

// Each line `2. cd` is a lazy line of the paragraph above it, which only the paragraph's
// replacement holds, and every replacement of it would take Bo's change into Ada's (#2445).
const ROWS = [
  ['1.   pa ra\n    ‸2. cd <!--ins k3x9-->bo<!--/k3x9--> ef\n', { k3x9: 'bo' }],
  ['1.   pa <!--sub q7mt old-->new<!--/q7mt--> ra\n    ‸2. cd ef\n', { q7mt: 'bo' }],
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

describe('#2445: where only Bo’s comment is in the way, it asks to make the edit without tracking', () => {
  it('keeps his comment as it is', async () => {
    const shape = 'pa <!--cmt c8d2-->ra\n‸2. cd<!--/c8d2--> ef\n';
    const doc = `${shape.replace('‸', '')}\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  c8d2:\n    by: bo\n    at: 2026-12-22T09:30Z\n    text: |-\n      A note.\n-->\n`;
    const { editor, asked } = load(doc, ['make']);
    editor.view.dispatch({ selection: { anchor: shape.indexOf('‸') } });
    editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
    await tick();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).not.toBe('accept-pending');
    expect(body(editor.getDoc())).toBe('pa <!--cmt c8d2-->ra\nx2. cd<!--/c8d2--> ef\n');
  });
});

describe('#2445: where the edit can’t be tracked after Bo’s change is accepted either', () => {
  it('asks to make it without tracking, which keeps his change', async () => {
    // A letter that makes a heading's line a lazy line of the paragraph above: refused at the base
    // without his change too.
    const doc = file('pa ra\n# cd <!--ins k3x9-->bo<!--/k3x9--> ef\n', { k3x9: 'bo' });
    const { editor, asked } = load(doc, ['make']);
    editor.view.dispatch({ selection: { anchor: 'pa ra\n'.length } });
    editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
    await tick();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).not.toBe('accept-pending');
    expect(body(editor.getDoc())).toBe('pa ra\nx# cd <!--ins k3x9-->bo<!--/k3x9--> ef\n');
  });
});
