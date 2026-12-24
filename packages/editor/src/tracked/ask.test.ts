// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { undoSayingWhy } from '../history/guard.ts';
import {
  createEditor,
  type Editor,
  setViewModeEffect,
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
const FRONT = '---\ntitle: Notes\n---\n';
const DOC = `${FRONT}\nFirst words.\n`;
const END = DOC.length - 1;

/** An editor whose sheet is a function: what it was asked, and its answers. */
function load(doc: string, view: 'redlines' | 'raw', answers: UntrackedAnswer[], skip = false) {
  const asked: UntrackedReason[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    tracking: true,
    view,
    askUntracked: {
      ask: (reason) => {
        asked.push(reason);
        return Promise.resolve(answers.shift() ?? 'cancel');
      },
      skip: () => skip,
    },
  });
  open.push(editor);
  return { editor, asked };
}

const type = (editor: Editor, text: string, event = 'input.type') =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: event });
const caret = (editor: Editor, at: number) => editor.view.dispatch({ selection: { anchor: at } });
const composing = (editor: Editor) =>
  (editor.view as unknown as { inputState: { composing: number } }).inputState;

describe('the alert for an edit that no mark can hold', () => {
  it('holds a key in front matter, and makes it untracked on Make Edit', async () => {
    const { editor, asked } = load(DOC, 'redlines', ['make']);
    caret(editor, '---\ntitle: Notes'.length);
    type(editor, 'X');
    // Held: the document is as it was while the sheet is up.
    expect(editor.getDoc()).toBe(DOC);
    await tick();
    expect(asked).toEqual(['front-matter']);
    expect(editor.getDoc()).toBe(DOC.replace('Notes', 'NotesX'));
    expect(editor.getParsed().marks).toEqual([]);
  });

  it('drops it on Cancel', async () => {
    const { editor, asked } = load(DOC, 'redlines', ['cancel']);
    caret(editor, '---\ntitle: Notes'.length);
    type(editor, 'X');
    await tick();
    expect(asked).toEqual(['front-matter']);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('asks once for a word typed in Raw, and again after a pause', async () => {
    const { editor, asked } = load(DOC, 'raw', ['make', 'cancel']);
    caret(editor, END);
    type(editor, 'a');
    await tick();
    type(editor, 'b');
    type(editor, 'c');
    expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.abc'));
    expect(asked).toEqual(['raw']);
    // Past the run, the next edit asks again.
    const now = Date.now();
    const real = Date.now;
    Date.now = () => now + 6000;
    try {
      type(editor, 'd');
      await tick();
    } finally {
      Date.now = real;
    }
    expect(asked).toEqual(['raw', 'raw']);
    expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.abc'));
  });

  it('holds a paste in Raw like a key', async () => {
    const { editor, asked } = load(DOC, 'raw', ['make']);
    caret(editor, END);
    type(editor, 'pasted', 'input.paste');
    expect(editor.getDoc()).toBe(DOC);
    await tick();
    expect(asked).toEqual(['raw']);
    expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.pasted'));
  });

  it("makes the edit at once when 'Don't ask again' is set", () => {
    const { editor, asked } = load(DOC, 'raw', [], true);
    caret(editor, END);
    type(editor, 'a');
    expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.a'));
    expect(asked).toEqual([]);
  });

  it('drops a held edit when the document changed under the sheet', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    let answer: (a: UntrackedAnswer) => void = () => {};
    const editor = createEditor(parent, {
      doc: DOC,
      author: { handle: 'ada', name: 'Ada' },
      tracking: true,
      view: 'raw',
      askUntracked: {
        ask: () => new Promise<UntrackedAnswer>((resolve) => (answer = resolve)),
        skip: () => false,
      },
    });
    open.push(editor);
    caret(editor, END);
    type(editor, 'a');
    await tick();
    editor.setTracking(false);
    type(editor, 'z');
    answer('make');
    await tick();
    expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.z'));
  });

  it('takes no step back in Raw while edits are tracked, with a host that asks', () => {
    const { editor, asked } = load(DOC, 'redlines', []);
    caret(editor, END);
    type(editor, 'a');
    editor.view.dispatch({ effects: setViewModeEffect.of('raw') });
    expect(undoSayingWhy(editor.view)).toBe(true);
    expect(editor.getDoc()).toContain('a');
    expect(asked).toEqual([]);
  });

  describe('an input method', () => {
    const compose = (editor: Editor, at: number, text: string) =>
      editor.view.dispatch({
        changes: { from: at, insert: text },
        selection: { anchor: at + text.length },
        userEvent: 'input.type.compose.start',
      });
    const finish = async (editor: Editor) => {
      composing(editor).composing = -1;
      editor.view.contentDOM.dispatchEvent(new Event('compositionend', { bubbles: true }));
      await tick();
    };

    it('in Raw: composes as it is, and asks when it ends', async () => {
      const { editor, asked } = load(DOC, 'raw', ['make']);
      composing(editor).composing = 1;
      compose(editor, END, 'ö');
      expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.ö'));
      expect(asked).toEqual([]);
      await finish(editor);
      expect(asked).toEqual(['raw']);
      expect(editor.getDoc()).toBe(DOC.replace('words.', 'words.ö'));
    });

    it('in front matter: takes it back on Cancel', async () => {
      const { editor, asked } = load(DOC, 'redlines', ['cancel']);
      composing(editor).composing = 1;
      compose(editor, '---\ntitle: Notes'.length, 'ö');
      await finish(editor);
      expect(asked).toEqual(['front-matter']);
      expect(editor.getDoc()).toBe(DOC);
    });

    it('where no mark holds it: asks in the words of the refusal when it ends', async () => {
      const { editor, asked } = loadWords(LIST, ['make']);
      composing(editor).composing = 1;
      compose(editor, 0, 'ö');
      await finish(editor);
      expect(asked).toEqual([{ reason: 'untrackable', title: BULLET, detail: DETAIL }]);
      expect(editor.getDoc()).toBe(`ö${LIST}`);
      expect(editor.getParsed().marks).toEqual([]);
    });
  });
});

// Any other tracked edit that no mark and no unit holds (format §3.13, #1601): the sheet says what
// can't be tracked, in the words of the refusal, and asks whether to make the edit without tracking.
const LIST = '- one\n- two\n';
// A key in front of the first bullet of a list with another person's change in the item's line:
// no unit takes their change in, and the key stays refused, as beside any other person's change
// (#291's ruling). (Without it the list's replacement holds the key, #1754.)
const HELD =
  '- one<!--ins bcd2-->z<!--/bcd2-->\n- two\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  bcd2: {by: bo, at: 2026-11-29T09:02Z}\n-->\n';
const BULLET =
  "Changes in front of a line's bullet, quote mark or heading # can't be tracked. Make the edit without tracking?";
const DETAIL = 'Without tracking, the edit leaves no change to accept or reject.';
const RULE = 'Para.\n\n---\n\nMore.\n';
// Columns whose last holds a callout: no replacement holds an edit of a column's fence, which is
// where the Test Drive met the refusal 15 times (#1601).
const COLUMNS =
  '::: {.columns}\n::: {.column width="30%"}\nLeft words.\n:::\n::: {.column width="30%"}\nMiddle words.\n:::\n::: {.column}\n::: {.callout-note}\n## In a column\n\nA callout.\n:::\n:::\n:::\n';

/** An editor whose sheet is a function: what it was asked, in its words, and its answers. */
function loadWords(
  doc: string,
  answers: UntrackedAnswer[],
  options: { skip?: boolean; dialect?: 'pandoc'; ask?: false } = {},
) {
  const asked: { reason: UntrackedReason; title: string; detail?: string }[] = [];
  const notices: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    tracking: true,
    view: 'redlines',
    ...(options.dialect ? { dialect: options.dialect } : {}),
    onNotice: (message) => notices.push(message),
    ...(options.ask === false
      ? {}
      : {
          askUntracked: {
            ask: (reason: UntrackedReason, words: UntrackedWords) => {
              asked.push({ reason, ...words });
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip: () => options.skip === true,
          },
        }),
  });
  open.push(editor);
  return { editor, asked, notices };
}

describe('the question for an edit that no mark and no unit holds', () => {
  it('holds a key in front of a bullet, says why, and makes it without a mark on Make Edit', async () => {
    const { editor, asked, notices } = loadWords(HELD, ['make']);
    caret(editor, 0);
    type(editor, 'x');
    // Held: the document is as it was while the sheet is up.
    expect(editor.getDoc()).toBe(HELD);
    await tick();
    expect(asked).toEqual([{ reason: 'untrackable', title: BULLET, detail: DETAIL }]);
    expect(editor.getDoc()).toBe(`x${HELD}`);
    // No mark of Ada's: only Bo's insertion, as it was.
    expect(editor.getParsed().marks.map((mark) => mark.id)).toEqual(['bcd2']);
    expect(notices).toEqual([]);
  });

  it('drops it on Cancel', async () => {
    const { editor, asked, notices } = loadWords(HELD, ['cancel']);
    caret(editor, 0);
    type(editor, 'x');
    await tick();
    expect(asked.map((a) => a.reason)).toEqual(['untrackable']);
    expect(editor.getDoc()).toBe(HELD);
    expect(notices).toEqual([]);
  });

  it("asks about a ::: line that no unit holds, Stephan's case", async () => {
    const { editor, asked } = loadWords(COLUMNS, ['make'], { dialect: 'pandoc' });
    caret(editor, COLUMNS.indexOf('width="3') + 'width="3'.length);
    type(editor, '5');
    await tick();
    expect(asked).toEqual([
      {
        reason: 'untrackable',
        title: "Changes on a ::: line can't be tracked. Make the edit without tracking?",
        detail: DETAIL,
      },
    ]);
    expect(editor.getDoc()).toBe(COLUMNS.replace('width="30%"', 'width="350%"'));
  });

  it('asks once for a word typed on one line, and again for another reason', async () => {
    const doc = `${COLUMNS}\n${RULE}`;
    const { editor, asked } = loadWords(doc, ['make', 'cancel'], { dialect: 'pandoc' });
    const at = doc.indexOf('width="3') + 'width="3'.length;
    caret(editor, at);
    type(editor, '5');
    await tick();
    // The next key of the word is made at once: the same run, the same reason.
    type(editor, '5');
    const typed = doc.replace('width="30%"', 'width="3550%"');
    expect(editor.getDoc()).toBe(typed);
    // A line of syntax alone can't be tracked for another reason: that is asked about again.
    caret(editor, editor.getDoc().indexOf('---') + 1);
    type(editor, 'c');
    await tick();
    expect(asked.map((a) => a.title)).toEqual([
      "Changes on a ::: line can't be tracked. Make the edit without tracking?",
      "Changes on a line made only of formatting symbols can't be tracked. Make the edit without tracking?",
    ]);
    expect(editor.getDoc()).toBe(typed);
  });

  it('asks again after a pause', async () => {
    const { editor, asked } = loadWords(COLUMNS, ['make', 'cancel'], { dialect: 'pandoc' });
    caret(editor, COLUMNS.indexOf('width="3') + 'width="3'.length);
    type(editor, '5');
    await tick();
    const now = Date.now();
    const real = Date.now;
    Date.now = () => now + 6000;
    try {
      type(editor, '5');
      await tick();
    } finally {
      Date.now = real;
    }
    expect(asked.map((a) => a.reason)).toEqual(['untrackable', 'untrackable']);
    expect(editor.getDoc()).toBe(COLUMNS.replace('width="30%"', 'width="350%"'));
  });

  it("keeps the refusal where the edit can't be made without tracking either", async () => {
    // A backtick that would make code of Bo's insertion, in a cell of a table: no mark holds it and
    // no unit (in a paragraph, the paragraph is replaced, at the end of the file too since #1306),
    // and made without tracking it would hide his change in code, which no edit does. Nobody is
    // asked a question whose yes would be refused.
    const doc =
      '| a | d |\n| - | - |\n| x` <!--ins k3x9-->b<!--/k3x9--> c | e |\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-11-29T09:02Z}\n-->\n';
    const { editor, asked, notices } = loadWords(doc, ['make']);
    caret(editor, doc.indexOf(' c') + 2);
    type(editor, '`');
    await tick();
    expect(asked).toEqual([]);
    expect(notices).toEqual(["A change inside code or an HTML comment can't be tracked here."]);
    expect(editor.getDoc()).toBe(doc);
  });

  it("makes it at once when 'Don't ask again' is set", () => {
    const { editor, asked } = loadWords(HELD, [], { skip: true });
    caret(editor, 0);
    type(editor, 'x');
    expect(editor.getDoc()).toBe(`x${HELD}`);
    expect(asked).toEqual([]);
  });

  it('keeps the refusal of what no write sets right: Redlines markup pasted in', async () => {
    const { editor, asked, notices } = loadWords('Some text.\n', ['make']);
    caret(editor, 4);
    type(editor, '<!--ins k3x9-->x<!--/k3x9-->', 'input.paste');
    await tick();
    expect(asked).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(editor.getDoc()).toBe('Some text.\n');
  });

  it('refuses in the same words where the edit has no host to ask', async () => {
    const { editor, notices } = loadWords(HELD, [], { ask: false });
    caret(editor, 0);
    type(editor, 'x');
    await tick();
    expect(notices).toEqual([
      "Changes in front of a line's bullet, quote mark or heading # can't be tracked.",
    ]);
    expect(editor.getDoc()).toBe(HELD);
  });
});

// Another person's pending change in the edit's way is for the person to accept: they are asked
// whether to accept it and make the edit, which is then tracked (#1601, step 2), and never asked
// whether to make it without tracking.
/** Make Edit's bytes for each place of Bo's change, the split's id written `ID`: his insertion
 * accepted, and Ada's break tracked (#2291, the review of #2484). */
const EXPECTED: Record<string, string> = {
  'the paragraph under the item': '- a\n\n  - b t<!--split ID-->\n\nwo\n\n    c d e\n',
  'the second paragraph under it': '- a\n\n  - b t<!--split ID-->\n\nwo\n\n    c\n\n    x d e\n',
  'the third paragraph under it':
    '- a\n\n  - b t<!--split ID-->\n\nwo\n\n    c\n\n    x\n\n    y d e\n',
  'the item’s second sub-item': '- a\n\n  - b t<!--split ID-->\n\nwo\n\n    - d\n\n    - f d e\n',
  'a line break alone before the item’s text': '- a\n\n  - <!--split ID-->\nb two\n\n    c d e\n',
};

const BO = (ids: string[]) =>
  `\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n${ids.map((id) => `  ${id}: {by: bo, at: 2026-11-29T09:02Z}\n`).join('')}-->\n`;

/** Presses a key through the editor's keymaps, as a keyboard would. */
function press(editor: Editor, key: string): void {
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  runScopeHandlers(editor.view, event, 'editor');
}

describe("another person's pending change in the edit's way", () => {
  it("asks whether to accept Bo's line break that a deletion takes in, and tracks it after", async () => {
    const doc = `- one<!--split k3x9-->\n  - x${BO(['k3x9'])}`;
    const { editor, asked, notices } = loadWords(doc, ['make']);
    caret(editor, doc.indexOf('- x') + 3);
    press(editor, 'Backspace');
    // Held: nothing is decided while the sheet is up.
    expect(editor.getDoc()).toBe(doc);
    await tick();
    expect(asked).toEqual([
      {
        reason: 'accept-pending',
        title: "This edit would take in Bo's pending line break. Accept it and make the edit?",
      },
    ]);
    expect(notices).toEqual([]);
    // Bo's line break is accepted, and the deletion is Ada's tracked change.
    const marks = editor.getParsed().marks;
    expect(marks.map((mark) => mark.id)).not.toContain('k3x9');
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((mark) => mark.entry.by === 'ada')).toBe(true);
    expect(editor.getDoc()).toMatch(/^- one<!--del [a-z2-9]{4} \\n {2}- x-->\n/);
    // One step: Undo gives back the file as it was.
    editor.undo();
    expect(editor.getDoc()).toBe(doc);
  });

  it("leaves Bo's line break and the text as they were on Cancel", async () => {
    const doc = `- one<!--split k3x9-->\n  - x${BO(['k3x9'])}`;
    const { editor, asked } = loadWords(doc, ['cancel']);
    caret(editor, doc.indexOf('- x') + 3);
    press(editor, 'Backspace');
    await tick();
    expect(asked.map((a) => a.reason)).toEqual(['accept-pending']);
    expect(editor.getDoc()).toBe(doc);
  });

  it('keeps the refusal where there is no host to ask', async () => {
    const doc = `- one<!--split k3x9-->\n  - x${BO(['k3x9'])}`;
    const { editor, notices } = loadWords(doc, [], { ask: false });
    caret(editor, doc.indexOf('- x') + 3);
    press(editor, 'Backspace');
    await tick();
    expect(notices).toEqual([
      'This edit takes in a line break that someone else inserted. Accept or reject that line break first.',
    ]);
    expect(editor.getDoc()).toBe(doc);
  });

  it("asks when a composition over a backtick would hide Bo's change in code, and tracks it", async () => {
    // A composition is tracked as it ends, in a fine form only: an accent typed over the first
    // backtick would make code of the text up to the next one, Bo's insertion with it.
    const doc = `Use \`foo\` and <!--ins k3x9-->more<!--/k3x9--> here \`bar\` end.${BO(['k3x9'])}`;
    const { editor, asked } = loadWords(doc, ['make']);
    const tick1 = doc.indexOf('`foo`');
    composing(editor).composing = 1;
    editor.view.dispatch({
      changes: { from: tick1, to: tick1 + 1, insert: 'ö' },
      selection: { anchor: tick1 + 1 },
      userEvent: 'input.type.compose.start',
    });

    composing(editor).composing = -1;
    editor.view.contentDOM.dispatchEvent(new Event('compositionend', { bubbles: true }));
    await tick();
    expect(asked).toEqual([
      {
        reason: 'accept-pending',
        title: "This edit would hide Bo's pending change inside code. Accept it and make the edit?",
      },
    ]);
    // Bo's insertion is accepted, and the composed text is Ada's tracked change.
    const marks = editor.getParsed().marks;
    expect(marks.map((mark) => mark.id)).not.toContain('k3x9');
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((mark) => mark.entry.by === 'ada')).toBe(true);
    expect(editor.getDoc()).not.toContain('<!--ins k3x9-->');
  });

  // Text after the break, at the first column, ends the list: the item's indented paragraphs are
  // code in the newest view, and Bo's insertion in them would be text there. No tracked write keeps
  // it his, so the question names whose change and where, and Make Edit accepts it first (#2291;
  // further down, the review of #2484: the format names the marks, which no rung of the ladder
  // reached).
  const UNDER: [string, string, string][] = [
    [
      'the paragraph under the item',
      '- a\n\n  - b two\n\n    c <!--ins k3x9-->d<!--/k3x9--> e',
      '\n\n',
    ],
    [
      'the second paragraph under it',
      '- a\n\n  - b two\n\n    c\n\n    x <!--ins k3x9-->d<!--/k3x9--> e',
      '\n\n',
    ],
    [
      'the third paragraph under it',
      '- a\n\n  - b two\n\n    c\n\n    x\n\n    y <!--ins k3x9-->d<!--/k3x9--> e',
      '\n\n',
    ],
    [
      'the item’s second sub-item',
      '- a\n\n  - b two\n\n    - d\n\n    - f <!--ins k3x9-->d<!--/k3x9--> e',
      '\n\n',
    ],
    [
      'a line break alone before the item’s text',
      '- a\n\n  - b two\n\n    c <!--ins k3x9-->d<!--/k3x9--> e',
      '\n',
    ],
  ];
  for (const [where, body, insert] of UNDER) {
    const doc = `${body}${BO(['k3x9'])}`;
    const at = doc.indexOf('b two') + (insert === '\n' ? 0 : 3);
    const paste = (editor: Editor) =>
      editor.view.dispatch({
        changes: { from: at, to: at, insert },
        selection: { anchor: at + insert.length },
        userEvent: 'input.paste',
      });
    it(`asks when a break pasted in a nested item would make code of Bo's change in ${where}`, async () => {
      const { editor, asked } = loadWords(doc, ['make']);
      paste(editor);
      await tick();
      expect(asked).toEqual([
        {
          reason: 'accept-pending',
          title:
            "This edit would hide Bo's pending change inside code. Accept it and make the edit?",
        },
      ]);
      // His insertion accepted, and the break Ada's own, tracked.
      const out = editor.getDoc();
      expect(
        out.split('\n<!-- redlines')[0]!.replace(/<!--split [a-z0-9]{4}-->/, '<!--split ID-->'),
      ).toBe(EXPECTED[where]);
      expect(editor.getParsed().marks.every((mark) => mark.entry.by === 'ada')).toBe(true);
    });
    it(`on Cancel, changes nothing: Bo's change in ${where}`, async () => {
      const { editor, asked } = loadWords(doc, ['cancel']);
      paste(editor);
      await tick();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(doc);
    });
  }

  // Where the unit that holds them is written as a replacement, which keeps Bo's changes in its old
  // text (format §3.12), nothing is refused or asked.
  it("writes an edit that changes Bo's line break with other text as a replacement, unasked", async () => {
    const doc = `one<!--split k3x9-->\ntwo${BO(['k3x9'])}`;
    const { editor, asked } = loadWords(doc, ['make']);
    editor.view.dispatch({
      selection: { anchor: doc.indexOf('ne'), head: doc.indexOf('wo') },
    });
    type(editor, 'X');
    await tick();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toContain('<!--sub ');
    expect(editor.getParsed().marks.map((mark) => mark.kind)).toContain('sub');
  });

  it("writes an edit that would hide Bo's change in code as a replacement, unasked", async () => {
    const doc = `Use \`foo\` and <!--ins k3x9-->more<!--/k3x9--> here \`bar\` end.${BO(['k3x9'])}`;
    const { editor, asked } = loadWords(doc, ['make']);
    const tick1 = doc.indexOf('`foo`');
    editor.view.dispatch({
      changes: { from: tick1, to: tick1 + 1 },
      userEvent: 'delete.backward',
    });
    await tick();
    expect(asked).toEqual([]);
    expect(editor.getDoc()).toContain('<!--sub ');
    expect(editor.getParsed().marks.map((mark) => mark.kind)).toContain('sub');
  });
});
