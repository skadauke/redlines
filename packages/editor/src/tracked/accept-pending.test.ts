// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer, type UntrackedWords } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

// Bo's insertion has no entry in the ledger, so text can't be typed in it with Track Changes off
// (who made it isn't recorded, so it can't be split): the refusal that §3.4 turns into a question.
const DOC = 'First <!--ins k3x9-->new words<!--/k3x9--> here.\n\nSecond paragraph.\n';
const AT = 'First <!--ins k3x9-->new'.length;

function load(doc: string, answers: UntrackedAnswer[], asking = true, skip = false) {
  const asked: { reason: string; words: UntrackedWords | undefined }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    tracking: false,
    view: 'redlines',
    ...(asking
      ? {
          askUntracked: {
            ask: (reason, words) => {
              asked.push({ reason, words });
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip: () => skip,
          },
        }
      : {}),
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  return { editor, asked };
}

const type = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });

describe('the untracked path accepts pending changes after an alert (design §3.4)', () => {
  it('holds the edit, names the changes, and on Make Edit accepts them and types', async () => {
    const { editor, asked } = load(DOC, ['make']);
    editor.view.dispatch({ selection: { anchor: AT } });
    type(editor, 'X');
    // Held: nothing is decided while the sheet is up.
    expect(editor.getDoc()).toBe(DOC);
    await tick();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).toBe('accept-pending');
    expect(asked[0]!.words?.title).toBe(
      'This edit would accept a pending change whose author is unknown in this paragraph. Make the edit?',
    );
    expect(editor.getDoc()).toContain('First newX words here.');
    expect(editor.getParsed().marks).toEqual([]);
    // One step: Undo gives back the file as it was.
    editor.undo();
    expect(editor.getDoc()).toBe(DOC);
  });

  it('leaves everything as it was on Cancel', async () => {
    const { editor, asked } = load(DOC, ['cancel']);
    editor.view.dispatch({ selection: { anchor: AT } });
    type(editor, 'X');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('is asked every time: Don’t ask again doesn’t cover it', async () => {
    const { editor, asked } = load(DOC, ['cancel'], true, true);
    editor.view.dispatch({ selection: { anchor: AT } });
    type(editor, 'X');
    await tick();
    // The document's "Don't ask again" (for the alert) and a run of answers don't cover it.
    expect(asked.map((a) => a.reason)).toEqual(['accept-pending']);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('refuses as before where there is no sheet', async () => {
    const { editor } = load(DOC, [], false);
    editor.view.dispatch({ selection: { anchor: AT } });
    type(editor, 'X');
    await tick();
    expect(editor.getDoc()).toBe(DOC);
  });
});

// Bo's pending bold, `**1**` after a `1`: taking one `*` out would leave `*1**` between the marks,
// which a reader of the file reads other than the newest view (#265). The format throws, and the
// editor asks (design §3.4).
const BOLD = [
  'See 1<!--fmt k3x9 +bold-->**1**<!--/k3x9--> here.',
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
const STAR = BOLD.indexOf('**1') + 1;

const deleteStar = (editor: Editor) =>
  editor.view.dispatch({
    changes: { from: STAR, to: STAR + 1, insert: '' },
    userEvent: 'delete.backward',
  });

describe("a delimiter of another person's pending bold, with Track Changes off (#265)", () => {
  it('asks with Bo’s name and count, and on Make Edit accepts the bold and makes the edit', async () => {
    const { editor, asked } = load(BOLD, ['make']);
    deleteStar(editor);
    expect(editor.getDoc()).toBe(BOLD);
    await tick();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).toBe('accept-pending');
    expect(asked[0]!.words?.title).toBe(
      "Making this edit accepts Bo Chen's 1 pending change in this paragraph. Make the edit?",
    );
    expect(editor.getDoc()).toContain('See 1*1** here.');
    expect(editor.getParsed().marks).toEqual([]);
    editor.undo();
    expect(editor.getDoc()).toBe(BOLD);
  });

  it('leaves the text as it was on Cancel', async () => {
    const { editor, asked } = load(BOLD, ['cancel']);
    deleteStar(editor);
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toBe(BOLD);
  });
});

describe('a delimiter typed beside a comment only is written, with no question (#265)', () => {
  it('types the `*` where there is no change to accept', async () => {
    const doc = [
      'xx<!--cmt c8d2-->x<!--/c8d2--> end.',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      'comments:',
      '  c8d2:',
      '    by: ada',
      '    at: 2026-10-13T22:40Z',
      '    text: |-',
      '      A note.',
      '-->',
      '',
    ].join('\n');
    const { editor, asked } = load(doc, ['cancel']);
    editor.view.dispatch({ selection: { anchor: 2 } });
    type(editor, '*');
    await tick();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toContain('xx*<!--cmt c8d2-->');
  });
});

/** A file of `body` with Ada, Bo Chen and Cy Dee as its people, `marks` by id and author, and `comments`. */
function file(body: string, marks: Record<string, string>, comments: string[] = []): string {
  return [
    body,
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    '  cy: {name: Cy Dee}',
    ...(Object.keys(marks).length ? ['marks:'] : []),
    ...Object.entries(marks).map(([id, by]) => `  ${id}: {by: ${by}, at: 2026-10-13T22:30Z}`),
    ...(comments.length ? ['comments:', ...comments] : []),
    '-->',
    '',
  ].join('\n');
}

/** The body of a file: the text before its ledger. */
const body = (doc: string) => doc.slice(0, doc.indexOf('\n\n<!-- redlines'));

/** Makes `change` as the person does, with its range selected first. */
function edit(editor: Editor, change: { from: number; to: number; insert: string }, event: string) {
  editor.view.dispatch({ selection: { anchor: change.from, head: change.to } });
  editor.view.dispatch({ changes: change, userEvent: event });
}

// The changes that an edit can't be made beside are not always in its own paragraph: another
// person's line break ends the paragraph before it, or a blank line between two is the break's own
// (#1601, step 2). The question offers to accept them too, and says they are next to it.
describe('the changes next to the unit, with Track Changes off (#1601)', () => {
  it("asks to accept Bo's line break before a heading typed at the paragraph's start (#107)", async () => {
    const doc = file('alpha <!--split s3vb-->\n\nbeta', { s3vb: 'bo' });
    const { editor, asked } = load(doc, ['make']);
    edit(editor, { from: doc.indexOf('beta'), to: doc.indexOf('beta'), insert: '## x' }, 'input');
    await tick();
    expect(asked).toEqual([
      {
        reason: 'accept-pending',
        words: {
          title:
            "Making this edit accepts Bo Chen's 1 pending change next to this paragraph. Make the edit?",
        },
      },
    ]);
    expect(body(editor.getDoc())).toBe('alpha \n\n## xbeta');
    expect(editor.getParsed().marks).toEqual([]);
    editor.undo();
    expect(editor.getDoc()).toBe(doc);
  });

  it("asks to accept Bo's paragraph break for text typed on its blank line (#111)", async () => {
    const doc = file('one <!--split s3vb-->\n\ntwo', { s3vb: 'bo' });
    const { editor, asked } = load(doc, ['make']);
    const blank = doc.indexOf('-->\n') + 4;
    edit(editor, { from: blank, to: blank, insert: 'new' }, 'input.type');
    await tick();
    expect(asked.map((a) => a.words?.title)).toEqual([
      "Making this edit accepts Bo Chen's 1 pending change here. Make the edit?",
    ]);
    expect(body(editor.getDoc())).toBe('one \nnew\ntwo');
    expect(editor.getParsed().marks).toEqual([]);
  });

  it('asks to accept Bo’s line break when the blank line before Ada’s goes (#101)', async () => {
    const doc = file('one <!--split s3vb-->\n\n<!--split w8nn-->\ntwo', {
      s3vb: 'bo',
      w8nn: 'ada',
    });
    const { editor, asked } = load(doc, ['make']);
    const blank = doc.indexOf('\n\n') + 1;
    edit(editor, { from: blank, to: blank + 1, insert: '' }, 'delete.backward');
    await tick();
    expect(asked.map((a) => a.words?.title)).toEqual([
      "Making this edit accepts Bo Chen's 1 pending change in this paragraph. Make the edit?",
    ]);
    // Ada's own line break stays hers, after Bo's, accepted.
    expect(body(editor.getDoc())).toBe('one \n<!--split w8nn-->\ntwo');
  });

  it("accepts only Bo's line break, and leaves Cy's change in the edit's own paragraph pending", async () => {
    // Cy's insertion is in the paragraph the heading is typed in, but not in the edit's way.
    const doc = file('alpha <!--split s3vb-->\n\nbeta <!--ins c7dd-->BOGUS<!--/c7dd--> end', {
      s3vb: 'bo',
      c7dd: 'cy',
    });
    const { editor, asked } = load(doc, ['make']);
    edit(editor, { from: doc.indexOf('beta'), to: doc.indexOf('beta'), insert: '## x' }, 'input');
    await tick();
    expect(asked.map((a) => a.words?.title)).toEqual([
      "Making this edit accepts Bo Chen's 1 pending change next to this paragraph. Make the edit?",
    ]);
    expect(body(editor.getDoc())).toBe('alpha \n\n## xbeta <!--ins c7dd-->BOGUS<!--/c7dd--> end');
    expect(editor.getParsed().marks.map((mark) => mark.id)).toEqual(['c7dd']);
  });

  it("accepts only Bo's line break, and leaves Cy's change in that paragraph pending", async () => {
    // Only the change at the paragraph's edge is in the edit's way: the smallest set is accepted.
    const doc = file('alpha <!--ins c7dd-->BOGUS<!--/c7dd--> end <!--split s3vb-->\n\nbeta', {
      c7dd: 'cy',
      s3vb: 'bo',
    });
    const { editor, asked } = load(doc, ['make']);
    edit(editor, { from: doc.indexOf('beta'), to: doc.indexOf('beta'), insert: '## x' }, 'input');
    await tick();
    expect(asked.map((a) => a.words?.title)).toEqual([
      "Making this edit accepts Bo Chen's 1 pending change next to this paragraph. Make the edit?",
    ]);
    expect(body(editor.getDoc())).toBe('alpha <!--ins c7dd-->BOGUS<!--/c7dd--> end \n\n## xbeta');
    expect(editor.getParsed().marks.map((mark) => mark.id)).toEqual(['c7dd']);
  });

  it('leaves it all as it was on Cancel', async () => {
    const doc = file('alpha <!--split s3vb-->\n\nbeta', { s3vb: 'bo' });
    const { editor, asked } = load(doc, ['cancel']);
    edit(editor, { from: doc.indexOf('beta'), to: doc.indexOf('beta'), insert: '## x' }, 'input');
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toBe(doc);
  });
});

describe('what an edit would do to the changes it is refused for, in the question (#1601)', () => {
  it('says that a backtick would hide Bo’s change inside code', async () => {
    const doc = file('one <!--ins k3x9-->x<!--/k3x9--> two` three', { k3x9: 'bo' });
    const { editor, asked } = load(doc, ['make']);
    edit(editor, { from: 0, to: 0, insert: '`' }, 'input.type');
    await tick();
    expect(asked.map((a) => a.words?.title)).toEqual([
      "This edit would hide Bo Chen's pending change inside code. Accept it and make the edit?",
    ]);
    expect(body(editor.getDoc())).toBe('`one x two` three');
  });

  it('keeps the refusal beside a comment, which has nothing to accept', async () => {
    const comment = [
      '  k3x9:',
      '    by: bo',
      '    at: 2026-10-13T22:40Z',
      '    text: |-',
      '      A note.',
    ];
    const doc = file('abc<!--cmt k3x9-->x<!--/k3x9--> def', {}, comment);
    const { editor, asked } = load(doc, ['make']);
    const at = doc.indexOf('<!--');
    edit(editor, { from: at, to: at, insert: '\\' }, 'input.type');
    await tick();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toBe(doc);
  });
});
