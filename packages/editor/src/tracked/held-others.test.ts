// @vitest-environment happy-dom
import { encodePayload, parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer, type UntrackedWords } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { heldByOthers, heldLine, heldQuestion } from './held-others.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER = (marks: Record<string, string>) =>
  [
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    '  cy: {name: Cy Park}',
    '  claude-ada: {name: Claude, agent: true, for: ada}',
    'marks:',
    ...Object.entries(marks).map(([id, by]) => `  ${id}: {by: ${by}, at: 2026-10-13T22:30Z}`),
    '-->',
    '',
  ].join('\n');

/**
 * Claude made the paragraph after Bo's break a heading: the replacement holds Bo's insertion and
 * break in its old text (format §3.12), as the writer widens it (#2325).
 */
const OLD =
  'The lantern keeper trims the wicks each night<!--ins t2nq--> before the ships come in.<!--split pgxz-->\n\nCotton wicks<!--/t2nq--> burn cleaner than rope.';
const NEW =
  'The lantern keeper trims the wicks each night before the ships come in.\n\n## Cotton wicks burn cleaner than rope.';
const body = () =>
  `# Harbor office\n\n<!--sub k3x9 ${encodePayload(OLD)}-->\n\n${NEW}<!--/k3x9-->\n\nThe log is kept in the drawer.\n\n`;
const DOC = (by = 'claude-ada', held = 'bo') =>
  body() + LEDGER({ k3x9: by, t2nq: held, pgxz: held });

function load(doc: string, answers: UntrackedAnswer[], asking = true) {
  const asked: { reason: string; words: UntrackedWords }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      view: 'redlines',
      ...(asking
        ? {
            askUntracked: {
              ask: (reason, words) => {
                asked.push({ reason, words });
                return Promise.resolve(answers.shift() ?? 'cancel');
              },
              skip: () => true,
            },
          }
        : {}),
    }),
  );
  open.push(editor);
  return { editor, asked };
}

describe('the words for the changes a replacement holds (#2325)', () => {
  it('count them by person, leaving out the replacement’s author and the reader', () => {
    const file = parse(DOC());
    const mark = file.marks.find((one) => one.id === 'k3x9')!;
    const held = heldByOthers(file, [mark], 'ada');
    expect(held).toEqual([{ handle: 'bo', name: 'Bo Chen', count: 2 }]);
    expect(heldLine(held)).toBe('Also holds 2 pending changes by Bo Chen');
    expect(heldQuestion(file, [mark], held, 'ada')).toBe(
      "Claude's change also holds 2 pending changes by Bo Chen. Accepting it keeps Bo's words, whatever is decided on Bo's changes. Accept Claude's change?",
    );
    // The reader's own changes, or the author's, are theirs to settle.
    for (const [by, held] of [
      ['claude-ada', 'ada'],
      ['bo', 'bo'],
    ] as const) {
      const other = parse(DOC(by, held));
      expect(heldByOthers(other, [other.marks.find((one) => one.id === 'k3x9')!], 'ada')).toEqual(
        [],
      );
    }
    // Changes decided in the same step are left out.
    expect(heldByOthers(file, [mark], 'ada', new Set(['t2nq', 'pgxz']))).toEqual([]);
  });

  it('count a change held by a mark of another author than the one decided beside it', () => {
    // Claude's replacement holds Bo's changes, and Bo's paragraph is decided with it: Bo's held
    // changes are still settled by Claude's.
    const doc = `${body()}Bo's line<!--ins b2xq--> here<!--/b2xq-->.\n\n${LEDGER({ k3x9: 'claude-ada', t2nq: 'bo', pgxz: 'bo', b2xq: 'bo' })}`;
    const file = parse(doc);
    const marks = file.marks.filter((one) => one.id === 'k3x9' || one.id === 'b2xq');
    expect(marks).toHaveLength(2);
    const held = heldByOthers(file, marks, 'ada', new Set(['k3x9', 'b2xq']));
    expect(held).toEqual([{ handle: 'bo', name: 'Bo Chen', count: 2 }]);
    expect(heldQuestion(file, marks, held, 'ada')).toBe(
      "These changes also hold 2 pending changes by Bo Chen. Accepting them keeps Bo's words, whatever is decided on Bo's changes. Accept the changes?",
    );
  });

  it('name each person, and say "their" for more than one', () => {
    const doc = body() + LEDGER({ k3x9: 'bo', t2nq: 'cy', pgxz: 'claude-ada' });
    const file = parse(doc);
    const mark = file.marks.find((one) => one.id === 'k3x9')!;
    const held = heldByOthers(file, [mark], 'ada');
    expect(heldLine(held)).toBe('Also holds 1 pending change by Cy Park and 1 by Claude');
    expect(heldQuestion(file, [mark], held, 'ada')).toBe(
      "Bo Chen's change also holds 1 pending change by Cy Park and 1 by Claude. Accepting it keeps their words, whatever is decided on their changes. Accept Bo Chen's change?",
    );
    const titled = parse(DOC().replace('Bo Chen', 'Dr. Bo Chen'));
    const its = titled.marks.find((one) => one.id === 'k3x9')!;
    expect(heldQuestion(titled, [its], heldByOthers(titled, [its], 'ada'), 'ada')).toContain(
      "keeps Bo's words, whatever is decided on Bo's changes.",
    );
    const mine = parse(body() + LEDGER({ k3x9: 'ada', t2nq: 'bo', pgxz: 'bo' }));
    const own = mine.marks.find((one) => one.id === 'k3x9')!;
    expect(heldQuestion(mine, [own], heldByOthers(mine, [own], 'ada'), 'ada')).toBe(
      "Your change also holds 2 pending changes by Bo Chen. Accepting it keeps Bo's words, whatever is decided on Bo's changes. Accept your change?",
    );
  });
});

describe('accepting a replacement that holds another person’s pending changes asks first (#2325)', () => {
  it('asks, with Accept, and accepts nothing on Cancel', async () => {
    const { editor, asked } = load(DOC(), ['cancel']);
    editor.accept('k3x9');
    expect(editor.getDoc()).toBe(DOC());
    await tick();
    expect(asked).toEqual([
      {
        reason: 'accept-pending',
        words: {
          title:
            "Claude's change also holds 2 pending changes by Bo Chen. Accepting it keeps Bo's words, whatever is decided on Bo's changes. Accept Claude's change?",
          confirm: 'Accept',
        },
      },
    ]);
    expect(editor.getDoc()).toBe(DOC());
  });

  it('accepts on Accept, in one step that Undo takes back', async () => {
    const { editor, asked } = load(DOC(), ['make']);
    editor.accept('k3x9');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toContain(NEW);
    expect(editor.getParsed().marks).toEqual([]);
    editor.undo();
    expect(editor.getDoc()).toBe(DOC());
  });

  it('asks once for several changes, and is asked again the next time', async () => {
    const { editor, asked } = load(DOC(), ['cancel', 'cancel']);
    editor.decideSeen('accept', ['k3x9'], editor.seenOf(['k3x9']), { bulk: true });
    await tick();
    editor.accept(['k3x9']);
    await tick();
    expect(asked).toHaveLength(2);
    expect(editor.getDoc()).toBe(DOC());
  });

  it('never asks to reject, or to accept a replacement that holds none of another’s', async () => {
    const rejecting = load(DOC(), []);
    rejecting.editor.reject('k3x9');
    await tick();
    expect(rejecting.asked).toEqual([]);
    expect(rejecting.editor.getDoc()).toContain('night<!--ins t2nq--> before');
    const own = load(DOC('claude-ada', 'ada'), []);
    own.editor.accept('k3x9');
    await tick();
    expect(own.asked).toEqual([]);
    expect(own.editor.getParsed().marks).toEqual([]);
  });

  it('asks at Accept All Changes and Stop Tracking with a selection, and not with a caret', async () => {
    const { editor, asked } = load(DOC(), ['cancel', 'make']);
    const at = editor.view.state.doc.toString().indexOf('Cotton wicks burn');
    editor.view.dispatch({ selection: { anchor: at, head: at + 7 } });
    // It says it asked, and its `done` runs only once the changes are accepted: never on Cancel.
    const done: string[] = [];
    expect(editor.acceptAllAndStopTracking(() => done.push(editor.getDoc()))).toBe('asked');
    await tick();
    expect(asked.map((one) => one.words.title)).toEqual([
      "Claude's change also holds 2 pending changes by Bo Chen. Accepting it keeps Bo's words, whatever is decided on Bo's changes. Accept Claude's change?",
    ]);
    expect(editor.getDoc()).toBe(DOC());
    expect(done).toEqual([]);
    expect(editor.acceptAllAndStopTracking(() => done.push(editor.getDoc()))).toBe('asked');
    expect(done).toEqual([]);
    await tick();
    expect(asked).toHaveLength(2);
    expect(editor.getParsed().marks).toEqual([]);
    // On Accept, with the file as accepted.
    expect(done).toEqual([editor.getDoc()]);
    editor.undo();
    expect(editor.getDoc()).toBe(DOC());
    // With a caret it accepts every change, theirs too, as its name says, and is done at once.
    const caret = load(DOC(), []);
    let now = false;
    expect(caret.editor.acceptAllAndStopTracking(() => (now = true))).toBe('done');
    expect(now).toBe(true);
    expect(caret.asked).toEqual([]);
    expect(caret.editor.getParsed().marks).toEqual([]);
  });

  it('in Plain, neither asks nor accepts at Accept All Changes and Stop Tracking (#2356)', async () => {
    const { editor, asked } = load(DOC(), ['make']);
    editor.setViewMode('raw');
    const at = editor.view.state.doc.toString().indexOf('Cotton wicks burn');
    editor.view.dispatch({ selection: { anchor: at, head: at + 7 } });
    expect(editor.getUiState().canAcceptAll).toBe(false);
    const done: string[] = [];
    expect(editor.acceptAllAndStopTracking(() => done.push(editor.getDoc()))).toBe(false);
    await tick();
    expect(asked).toEqual([]);
    expect(done).toEqual([]);
    expect(editor.getDoc()).toBe(DOC());
  });

  it('accepts nothing when the question is answered after the view went to Plain (#2356)', async () => {
    const { editor, asked } = load(DOC(), ['make']);
    const at = editor.view.state.doc.toString().indexOf('Cotton wicks burn');
    editor.view.dispatch({ selection: { anchor: at, head: at + 7 } });
    const done: string[] = [];
    expect(editor.acceptAllAndStopTracking(() => done.push(editor.getDoc()))).toBe('asked');
    editor.setViewMode('raw');
    await tick();
    expect(asked).toHaveLength(1);
    expect(done).toEqual([]);
    expect(editor.getDoc()).toBe(DOC());
  });

  it('accepts at once where there is no host to ask', () => {
    const { editor } = load(DOC(), [], false);
    editor.accept('k3x9');
    expect(editor.getParsed().marks).toEqual([]);
  });
});
