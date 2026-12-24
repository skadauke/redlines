// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor, IN_PLAIN, type MarkupView, undo } from '@redlines/editor';
import { accept, applyChanges, newestView, originalView, reject } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFormatting, plugin } from './index.ts';

interface Mounted {
  editor: Editor;
  notices: string[];
  refused: string[];
  remove: () => void;
}

const mounted: Mounted[] = [];
const author = { handle: 'ada', name: 'Ada Lovelace' };

function mount(
  doc: string,
  options: { tracking?: boolean; markupView?: MarkupView } = {},
): Mounted {
  const parent = document.createElement('div');
  document.body.append(parent);
  const refused: string[] = [];
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: options.tracking ?? false,
    markupView: options.markupView,
    onNotice: (message) => refused.push(message),
  });
  const result = {
    editor,
    notices,
    refused,
    remove: createFormatting(editor, { author, notice: (message) => notices.push(message) }),
  };
  mounted.push(result);
  return result;
}

afterEach(() => {
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** Puts the selection at `anchor` to `head` and parses the document. */
function select(editor: Editor, anchor: number, head = anchor): void {
  editor.view.dispatch({ selection: { anchor, head } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
}

const visible = (editor: Editor) => newestView(editor.getDoc()).text;

describe('in Plain (#2356)', () => {
  const IDS = plugin.manifest.contributes!.commands!.map(({ id }) => id);

  for (const tracking of [false, true]) {
    it(`grays every format and block command, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const { editor } = mount('One two three.\n\n- an item\n', { tracking });
      editor.setViewMode('raw');
      select(editor, 4, 7);
      const ours = editor.commands.list().filter(({ id }) => IDS.includes(id));
      expect(ours.map(({ id }) => id).sort()).toEqual([...IDS].sort());
      // The registry grays them, for one reason (#2356): the commands themselves don't ask.
      const reasons = editor.getUiState().disabledReasons;
      for (const command of ours) {
        expect([command.id, reasons[command.id]]).toEqual([command.id, IN_PLAIN]);
      }
    });
  }

  it('writes nothing for a key, and says why', () => {
    const doc = 'One two three.\n';
    const { editor, refused } = mount(doc);
    editor.setViewMode('raw');
    select(editor, 4, 7);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(editor.commands.run('block.h2')).toBe(false);
    expect(editor.getDoc()).toBe(doc);
    expect(refused).toEqual([IN_PLAIN, IN_PLAIN]);
  });

  it('runs again in Clean', () => {
    const { editor } = mount('One two three.\n');
    editor.setViewMode('raw');
    editor.setViewMode('clean');
    select(editor, 4, 7);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(editor.getDoc()).toBe('One **two** three.\n');
  });
});

describe('inline formats', () => {
  it('bolds the word under the caret with no selection', () => {
    const { editor } = mount('One two three.\n');
    select(editor, 5);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(editor.getDoc()).toBe('One **two** three.\n');
  });

  it('writes a fmt mark with tracking on and plain ** with it off', () => {
    const on = mount('One two three.\n', { tracking: true });
    select(on.editor, 4, 7);
    on.editor.commands.run('format.bold');
    expect(on.editor.getDoc()).toMatch(/<!--fmt \w+ \+bold-->\*\*two\*\*<!--\/\w+-->/);
    expect(on.editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['fmt']);
    expect(on.editor.getParsed().ledger.marks).toBeDefined();

    const off = mount('One two three.\n');
    select(off.editor, 4, 7);
    off.editor.commands.run('format.bold');
    expect(off.editor.getDoc()).toBe('One **two** three.\n');
    expect(off.editor.getParsed().marks).toEqual([]);
  });

  it('undoes in one step', () => {
    const { editor } = mount('One two three.\n', { tracking: true });
    select(editor, 4, 7);
    editor.commands.run('format.italic');
    undo(editor.view);
    expect(editor.getDoc()).toBe('One two three.\n');
  });

  it('shows a check mark while the caret is inside bold', () => {
    const { editor } = mount('One **two** three.\n');
    select(editor, 7);
    expect(editor.getUiState().activeCommands).toContain('format.bold');
    expect(editor.getUiState().activeCommands).not.toContain('format.italic');
    select(editor, 1);
    expect(editor.getUiState().activeCommands).not.toContain('format.bold');
  });

  it('turns the same command off inside bold', () => {
    const { editor } = mount('One **two** three.\n');
    select(editor, 7);
    editor.commands.run('format.bold');
    expect(editor.getDoc()).toBe('One two three.\n');
  });

  it.each(['simple', 'redlines'] as const)(
    'a tracked format change made in Clean shows the markup view, %s',
    (markupView) => {
      const { editor } = mount('One two three.\n', { tracking: true, markupView });
      editor.setViewMode('clean');
      select(editor, 5, 8);
      expect(editor.commands.run('format.bold')).toBe(true);
      expect(editor.getUiState().view).toBe(markupView);
    },
  );

  it('a tracked format change made in Simple stays in Simple', () => {
    const { editor } = mount('One two three.\n', { tracking: true });
    editor.setViewMode('simple');
    select(editor, 5, 8);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(editor.getUiState().view).toBe('simple');
  });

  it('turns it off as a tracked change with tracking on', () => {
    const { editor } = mount('One **two** three.\n', { tracking: true });
    select(editor, 7);
    editor.commands.run('format.bold');
    expect(editor.getDoc()).toMatch(/<!--fmt \w+ -bold-->two<!--\/\w+-->/);
  });

  it('is refused with a one-line notice inside code', () => {
    const { editor, refused } = mount('```\nsome code\n```\n', { tracking: true });
    select(editor, 8);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(refused).toEqual(["Formatting doesn't apply inside code. Select text outside it."]);
    expect(editor.getUiState().disabledReasons['format.bold']).toBe(refused[0]);
    expect(editor.getDoc()).toBe('```\nsome code\n```\n');
  });

  it('does nothing with no word under the caret and no selection', () => {
    const { editor, notices } = mount('One  two.\n');
    select(editor, 4);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(editor.getDoc()).toBe('One  two.\n');
    expect(notices).toEqual([]);
  });

  it('clears the formats of a selection', () => {
    const { editor } = mount('One **two** three.\n');
    select(editor, 6, 9);
    editor.commands.run('format.clear');
    expect(editor.getDoc()).toBe('One two three.\n');
  });

  it('writes code and strikethrough', () => {
    const { editor } = mount('One two three.\n');
    select(editor, 4, 7);
    editor.commands.run('format.code');
    expect(editor.getDoc()).toBe('One `two` three.\n');
    select(editor, 10, 15);
    editor.commands.run('format.strike');
    expect(editor.getDoc()).toBe('One `two` ~~three~~.\n');
  });
});

// A block type the format refuses for what holds the block is grayed with the format's words, not
// refused after the click (#1601); where the format makes it, it is not grayed.
describe('block types grayed for their container (#1601)', () => {
  const INSIDE =
    "A block inside a list or a quote can't change type. Change the list item or the quote it is in.";
  const PARAGRAPHS = "A quote of more than one paragraph can't change type.";
  const cases: [string, string, string, string | undefined][] = [
    ['> one\n>\n> two\n', 'one', 'block.h1', PARAGRAPHS],
    ['> one\n>\n> two\n', 'two', 'block.ul', PARAGRAPHS],
    ['> # Title\n', 'Title', 'block.h2', INSIDE],
    ['- a\n\n  para\n', 'para', 'block.ol', INSIDE],
    ['- a\n\n  para\n', 'para', 'block.ul', INSIDE],
    // Made by the format: not grayed.
    ['> quoted text\n', 'quoted', 'block.h1', undefined],
    ['> quoted text\n', 'quoted', 'block.ul', undefined],
    ['- a\n  - b\n', 'b', 'block.ol', undefined],
    ['- one\n- two\n', 'two', 'block.ol', undefined],
    // Quote is never grayed for what holds a block: it takes the item out of its quote (#1882).
    ['> - a\n> - b\n', 'a', 'block.quote', undefined],
  ];
  for (const tracking of [false, true]) {
    it.each(cases)(`%j at %s, %s (tracking ${tracking})`, (doc, at, id, reason) => {
      const { editor, refused, notices } = mount(doc, { tracking });
      select(editor, doc.indexOf(at) + 1);
      expect(editor.getUiState().disabledReasons[id]).toBe(reason);
      const ran = editor.commands.run(id);
      if (reason) {
        expect(ran).toBe(false);
        expect(refused).toEqual([reason]);
        expect(editor.getDoc()).toBe(doc);
      } else {
        expect(ran).toBe(true);
        expect(notices).toEqual([]);
      }
    });
  }

  // A selection is judged by what the format does with it: items selected together are a list
  // that changes kind; Body and the edges of a line are grayed where the format refuses them.
  const ranged: [string, number, number, string, string | undefined][] = [
    ['- one\n- two\n', 0, 12, 'block.ol', undefined],
    ['- one\n- two\n', 0, 5, 'block.ol', undefined],
    ['- one\n- two\n', 6, 11, 'block.task', undefined],
    ['Intro.\n\n- First.\n- Second.\n\nOutro.\n', 8, 16, 'block.ol', undefined],
    ['Intro.\n\n- First.\n- Second.\n\nOutro.\n', 8, 16, 'block.task', undefined],
    ['- a\n  more\n', 0, 3, 'block.ol', undefined],
    ['> one\n>\n> two\n', 3, 3, 'block.body', PARAGRAPHS],
    ['> one\n>\n> two\n', 0, 14, 'block.body', PARAGRAPHS],
    ['> - a\n> - b\n', 4, 4, 'block.body', INSIDE],
    ['> one\n>\n> two\n', 0, 0, 'block.h1', PARAGRAPHS],
    ['> one\n>\n> two\n', 8, 8, 'block.h1', PARAGRAPHS],
    ['- a\n\n  para\n', 5, 11, 'block.ol', INSIDE],
    ['- a\n\n  para\n', 6, 6, 'block.ul', INSIDE],
  ];
  for (const tracking of [false, true]) {
    it.each(ranged)(`%j %i..%i, %s (tracking ${tracking})`, (doc, anchor, head, id, reason) => {
      const { editor, refused } = mount(doc, { tracking });
      select(editor, anchor, head);
      expect(editor.getUiState().disabledReasons[id]).toBe(reason);
      const ran = editor.commands.run(id);
      if (reason) {
        expect(ran).toBe(false);
        expect(refused).toEqual([reason]);
      } else expect(ran).toBe(true);
    });
  }

  it('never grays a block type the format makes, at any caret or selection (a sweep)', () => {
    // Each command run past its gray (its own `run`) on every place: what is grayed is refused.
    const docs = ['- one\n- two\n', '> one\n>\n> two\n', '> - a\n> - b\n', '- a\n\n  para\n'];
    const ids = ['block.body', 'block.h1', 'block.quote', 'block.ul', 'block.ol', 'block.task'];
    for (const doc of docs) {
      for (const id of ids) {
        const { editor } = mount(doc);
        const command = editor.commands.list().find((one) => one.id === id)!;
        for (let anchor = 0; anchor <= doc.length; anchor += 2) {
          for (let head = anchor; head <= doc.length; head += 3) {
            if (editor.getDoc() !== doc) editor.setDoc(doc);
            select(editor, anchor, head);
            const reason = editor.getUiState().disabledReasons[id];
            if (reason === undefined || !/can't change type/.test(reason)) continue;
            expect(command.run(editor), `${JSON.stringify(doc)} ${anchor}..${head} ${id}`).toBe(
              false,
            );
          }
        }
      }
    }
  }, 60_000);

  it('grays exactly where the click is refused for what holds the block (a sweep)', () => {
    // Both ways: a grayed command would be refused or do nothing, and one that isn't grayed is
    // never refused in the words of what holds its block. The documents are the review's of #1752:
    // fenced code in an item, nested items, a heading in an item, an item with a quote or a heading
    // under it.
    const CONTAINER = /can't change type/;
    const docs = [
      '- a\n\n  ```\n  code\n  ```\n',
      '- a\n  - b\n    - c\n- d\n',
      '1. a\n   1. b\n2. c\n',
      '- a\n\n  # h\n',
      '- a\n\n> q\n',
      '- a\n\n# h\n',
      '> one\n>\n> two\n',
      '- a\n\n  para\n',
    ];
    // (Quote changes no block's type, and is never grayed for what holds one, #1882.)
    const ids = ['block.body', 'block.h1', 'block.ul', 'block.ol', 'block.task'];
    const wrong: string[] = [];
    for (const tracking of [false, true]) {
      for (const doc of docs) {
        for (const id of ids) {
          const { editor, notices } = mount(doc, { tracking });
          const command = editor.commands.list().find((one) => one.id === id)!;
          for (let anchor = 0; anchor <= doc.length; anchor++) {
            for (let head = anchor; head <= doc.length; head += 2) {
              if (editor.getDoc() !== doc) editor.setDoc(doc);
              select(editor, anchor, head);
              const reason = editor.getUiState().disabledReasons[id];
              notices.length = 0;
              const ran = command.run(editor);
              const changed = editor.getDoc() !== doc;
              const label = `${JSON.stringify(doc)} ${anchor}..${head} ${id} tracking ${tracking}`;
              if (reason !== undefined && CONTAINER.test(reason) && ran && changed) {
                wrong.push(`grayed, made: ${label}`);
              }
              if (reason === undefined && notices.some((said) => CONTAINER.test(said))) {
                wrong.push(`not grayed, refused: ${label}`);
              }
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 180_000);

  it('never throws for a selection in blank lines, an empty document or at the very end', () => {
    // The review of #1769: a selection from a leading blank line gave the format a range outside
    // the text it was asked about, and the menus' state threw.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const tracking of [false, true]) {
        for (const doc of ['\n- a\n', '\n\n> q\n\n', '', '- a\n\n\n', '- a\n- b']) {
          const { editor } = mount(doc, { tracking });
          for (let anchor = 0; anchor <= doc.length; anchor++) {
            for (let head = anchor; head <= doc.length; head++) {
              select(editor, anchor, head);
              const label = `${JSON.stringify(doc)} ${anchor}..${head} tracking ${tracking}`;
              expect(() => editor.getUiState(), label).not.toThrow();
              expect(() => editor.commands.run('block.ol'), label).not.toThrow();
              if (editor.getDoc() !== doc) editor.setDoc(doc);
            }
          }
        }
      }
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  }, 60_000);

  it('is not grayed in a list whose items hold a tracked change of type', () => {
    const { editor } = mount('Intro.\n\n- First.\n- Second.\n', { tracking: true });
    select(editor, 'Intro.\n\n- F'.length, 'Intro.\n\n- First.\n- Sec'.length);
    expect(editor.commands.run('block.ol')).toBe(true);
    select(editor, editor.getDoc().indexOf('First.'), editor.getDoc().indexOf('Second.') + 2);
    expect(editor.getUiState().disabledReasons['block.task']).toBeUndefined();
  });
});

describe('blocks', () => {
  it('makes the caret block a heading, and back to body', () => {
    const { editor } = mount('Title\n\nBody text.\n');
    select(editor, 2);
    editor.commands.run('block.h2');
    expect(editor.getDoc()).toBe('## Title\n\nBody text.\n');
    expect(editor.getUiState().activeCommands).toContain('block.h2');
    editor.commands.run('block.h2');
    expect(editor.getDoc()).toBe('Title\n\nBody text.\n');
  });

  it('makes a list item, tracked, and shows it checked', () => {
    const { editor } = mount('Item\n', { tracking: true });
    select(editor, 1);
    editor.commands.run('block.ul');
    expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['fmt']);
    expect(visible(editor)).toContain('- Item');
    expect(editor.getUiState().activeCommands).toContain('block.ul');
    expect(editor.getUiState().activeCommands).not.toContain('block.task');
  });

  it('indents a list item', () => {
    const { editor } = mount('- One\n- Two\n');
    select(editor, 8);
    editor.commands.run('block.indent');
    expect(editor.getDoc()).toBe('- One\n  - Two\n');
    editor.commands.run('block.outdent');
    expect(editor.getDoc()).toBe('- One\n- Two\n');
  });

  it('indents and outdents through the block layer, as Tab does', () => {
    // A numbered item is numbered from 1 in its new sublist; the first item is refused in the
    // format's words, and a top-level item can't be outdented, which does nothing.
    const { editor, refused } = mount('1. One\n2. Two\n3. Three\n');
    select(editor, editor.getDoc().indexOf('Three'));
    expect(editor.commands.run('block.indent')).toBe(true);
    expect(editor.getDoc()).toBe('1. One\n2. Two\n   1. Three\n');
    select(editor, 4);
    // The first item has nothing to go under: Indent is disabled, and says why.
    expect(editor.getUiState().disabledReasons['block.indent']).toBe(
      'The first item has no item above it to go under.',
    );
    editor.commands.run('block.indent');
    expect(refused).toEqual(['The first item has no item above it to go under.']);
    refused.length = 0;
    // A top-level item is under no item to come out of.
    editor.commands.run('block.outdent');
    expect(editor.getDoc()).toBe('1. One\n2. Two\n   1. Three\n');
    expect(refused).toEqual([
      "This item isn't under another item. Backspace at its start takes the bullet away.",
    ]);
  });

  it('inserts a table and a rule as tracked insertions with tracking on', () => {
    const { editor } = mount('One.\n\nTwo.\n', { tracking: true });
    select(editor, 2);
    expect(editor.commands.run('block.rule')).toBe(true);
    // A rule can't go in a table, now that the pending table is one: the table goes after "Two."
    select(editor, editor.getDoc().indexOf('Two.') + 4);
    expect(editor.commands.run('block.table')).toBe(true);
    const kinds = editor.getParsed().marks.map((mark) => mark.kind);
    expect(kinds.length).toBeGreaterThan(0);
    // The line breaks that part the block from its neighbors are insertions too.
    expect(kinds).toContain('ins');
    expect(kinds.every((kind) => kind === 'ins' || kind === 'split')).toBe(true);
    expect(visible(editor)).toContain('| --- |');
    expect(visible(editor)).toContain('\n---');
    expect(visible(editor).indexOf('Two.')).toBeGreaterThan(visible(editor).indexOf('---'));
  });

  // Every kind of block that a command inserts is drawn as that block with Track Changes on, as it
  // is with it off, not shown as Markdown (P0-a): the table was shown raw, its lines ending with the
  // markers of the line breaks it inserts.
  it.each([
    ['block.table', '.rl-trow', 2],
    ['block.rule', '.rl-hr', 1],
    ['block.code', '.rl-codeblock', 3],
    ['block.quote', '.rl-quote', 1],
    ['block.alert', '.rl-callout', 2],
  ])('draws %s as a block with tracking on and off', (command, selector, lines) => {
    for (const tracking of [false, true]) {
      for (const view of ['redlines', 'clean'] as const) {
        const { editor } = mount('One.\n\nTwo.\n', { tracking });
        editor.setViewMode(view);
        select(editor, 2);
        expect(editor.commands.run(command)).toBe(true);
        forceParsing(editor.view, editor.view.state.doc.length, 5000);
        const drawn = editor.view.contentDOM.querySelectorAll(selector);
        expect(drawn.length, `${command}, tracking ${tracking}, ${view}`).toBeGreaterThanOrEqual(
          lines,
        );
      }
    }
  });

  it('draws a table inserted with tracking on, types in it, and decides it', () => {
    const { editor } = mount('One.\n\nTwo.\n', { tracking: true });
    select(editor, 2);
    editor.commands.run('block.table');
    const rows = () => editor.view.contentDOM.querySelectorAll('.cm-line.rl-trow');
    expect(rows()).toHaveLength(2);
    expect([...rows()].some((row) => row.textContent?.includes('<!--'))).toBe(false);
    // The first header cell is empty with the caret in it: typing names the column, in the pending insertion.
    editor.view.dispatch(editor.view.state.replaceSelection('Name'), { userEvent: 'input.type' });
    expect(rows()).toHaveLength(2);
    expect(visible(editor)).toContain('| Name |  |');
    // Accepting everything leaves the table plain, rejecting everything takes it away.
    const doc = editor.getDoc();
    expect(newestView(doc).text).toMatch(
      /^One\.\n\n\| Name \| {2}\|\n\| --- \| --- \|\n\| {2}\| {2}\|\n\nTwo\./,
    );
    expect(originalView(doc).text.trim()).toBe('One.\n\nTwo.');
    // Undo takes the typing and the table back.
    for (let i = 0; i < 6; i++) undo(editor.view);
    expect(editor.getDoc()).toBe('One.\n\nTwo.\n');
    expect(rows()).toHaveLength(0);
  });

  it('inserts a table plainly with tracking off', () => {
    const { editor } = mount('One.\n');
    select(editor, 2);
    editor.commands.run('block.table');
    expect(editor.getParsed().marks).toEqual([]);
    expect(editor.getDoc()).toMatch(/^One\.\n\n\|.*\|\n\| --- /);
  });

  it('wraps a selection in a code block with tracking off', () => {
    const { editor, refused } = mount('Intro.\n\nlet x = 1;\nlet y = 2;\n');
    select(editor, 8, 28);
    expect(editor.commands.run('block.code')).toBe(true);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toBe('Intro.\n\n```\nlet x = 1;\nlet y = 2;\n```\n');
    select(editor, 14);
    expect(editor.getUiState().activeCommands).toContain('block.code');
    undo(editor.view);
    expect(editor.getDoc()).toBe('Intro.\n\nlet x = 1;\nlet y = 2;\n');
  });

  it('puts an empty code block below the paragraph under the caret, and on an empty line (#555)', () => {
    const { editor } = mount('Intro.\n\nrun `a`\nnow\n\n');
    select(editor, 12);
    editor.commands.run('block.code');
    expect(editor.getDoc()).toBe('Intro.\n\nrun `a`\nnow\n\n```\n\n```\n\n');
    select(editor, editor.getDoc().length);
    editor.commands.run('block.code');
    expect(editor.getDoc().endsWith('```\n\n```')).toBe(true);
  });

  it('fences selected lines as a tracked substitution with tracking on', () => {
    const { editor, notices, refused } = mount('Intro.\n\nlet x = 1;\nlet y = 2;\n\nEnd.\n', {
      tracking: true,
    });
    select(editor, 8, 29);
    expect(editor.commands.run('block.code')).toBe(true);
    expect(notices).toEqual([]);
    expect(refused).toEqual([]);
    const doc = editor.getDoc();
    // The opener on the line before the fence, the closer on the line after it (format §3.3).
    expect(doc).toMatch(
      /^Intro\.\n\n<!--sub ([a-z0-9]{4}) let x = 1;\\nlet y = 2;-->\n\n```\nlet x = 1;\nlet y = 2;\n```\n<!--\/\1-->\n\nEnd\.\n/,
    );
    const [mark] = editor.getParsed().marks;
    expect(mark?.kind).toBe('sub');
    expect(visible(editor)).toMatch(/^Intro\.\n\n```\nlet x = 1;\nlet y = 2;\n```\n\n\nEnd\.\n/);
    select(editor, doc.indexOf('```\nlet') + 6);
    expect(editor.getUiState().activeCommands).toContain('block.code');
    // Accepting keeps the block, with the line break the closer stood after; rejecting brings
    // the paragraph back as it was.
    expect(applyChanges(doc, accept(doc, mark!.id))).toBe(
      'Intro.\n\n```\nlet x = 1;\nlet y = 2;\n```\n\n\nEnd.\n',
    );
    expect(applyChanges(doc, reject(doc, mark!.id))).toBe(
      'Intro.\n\nlet x = 1;\nlet y = 2;\n\nEnd.\n',
    );
  });

  it("says why a code block can't be made", () => {
    // Tracked, a heading keeps its `#`s in front of the change, and a fence after them is none.
    const heading = mount('Intro.\n\n# Head\n\nEnd.\n', { tracking: true });
    select(heading.editor, 10, 14);
    expect(heading.editor.commands.run('block.code')).toBe(false);
    expect(heading.notices).toEqual([
      "A heading can't become a code block while Track Changes is on. Make it body text first.",
    ]);
    expect(heading.refused).toEqual([]);
    expect(heading.editor.getDoc()).toBe('Intro.\n\n# Head\n\nEnd.\n');

    const code = mount('```\nlet x;\n```\n');
    select(code.editor, 6);
    expect(code.editor.commands.run('block.code')).toBe(false);
    expect(code.refused).toEqual(['This is already a code block.']);
    // The command is grayed with that reason as its hint, so the click is never made (#1601).
    expect(code.editor.getUiState().disabledReasons['block.code']).toBe(
      'This is already a code block.',
    );

    // Grayed, with its reason as the hint, where it would wrap text in a quote or a list (#1601).
    const quoted = mount('> quoted text\n');
    select(quoted.editor, 2, 8);
    const inQuote =
      "A code block can't be made inside a list or a quote yet. Put the caret outside the list or quote to add one.";
    expect(quoted.editor.getUiState().disabledReasons['block.code']).toBe(inQuote);
    expect(quoted.editor.commands.run('block.code')).toBe(false);
    expect(quoted.refused).toEqual([inQuote]);
    expect(quoted.editor.getDoc()).toBe('> quoted text\n');
    // A caret in a quote inserts one below it: not grayed.
    select(quoted.editor, 4);
    expect(quoted.editor.getUiState().disabledReasons['block.code']).toBeUndefined();
  });
});

describe('blocks on an empty line (#167)', () => {
  const caretAt = (editor: Editor) => editor.view.state.selection.main.head;

  it.each([false, true])(
    'keeps a blank line on each side of a table, with the caret in its first cell (tracking %s)',
    (tracking) => {
      const { editor, notices, refused } = mount('One.\n\nTwo.\n', { tracking });
      select(editor, 5);
      expect(editor.commands.run('block.table')).toBe(true);
      expect(visible(editor)).toBe('One.\n\n|  |  |\n| --- | --- |\n|  |  |\n\nTwo.\n');
      expect(notices).toEqual([]);
      expect(refused).toEqual([]);
      // The header cells are empty, and the caret is in the first, so that typing names the column.
      const { from, to } = editor.view.state.selection.main;
      expect(from).toBe(to);
      expect(editor.view.state.sliceDoc(from - 2, from + 3)).toBe('|  | ');
      expect(caretAt(editor)).toBe(to);
    },
  );

  it.each([false, true])('keeps a blank line around a rule (tracking %s)', (tracking) => {
    const { editor, refused } = mount('One.\n\nTwo.\n', { tracking });
    select(editor, 5);
    expect(editor.commands.run('block.rule')).toBe(true);
    expect(visible(editor)).toBe('One.\n\n---\n\nTwo.\n');
    expect(refused).toEqual([]);
  });

  it.each([false, true])(
    'writes a rule under a paragraph with a blank line above it (tracking %s)',
    (tracking) => {
      // The line after Return at the end of a paragraph.
      const { editor, refused } = mount('One.\n', { tracking });
      select(editor, 5);
      expect(editor.commands.run('block.rule')).toBe(true);
      expect(refused).toEqual([]);
      expect(visible(editor)).toBe('One.\n\n---');
      expect(editor.getParsed().marks.every((mark) => mark.kind !== 'fmt')).toBe(true);
    },
  );

  it.each([false, true])('puts a code block on the line, caret on its empty line (%s)', (t) => {
    const { editor, refused, notices } = mount('One.\n\nTwo.\n', { tracking: t });
    select(editor, 5);
    expect(editor.commands.run('block.code')).toBe(true);
    // A tracked code block leaves its closer a line of its own, which shows as a blank one.
    expect(visible(editor)).toMatch(/^One\.\n\n```\n\n```\n\n{1,2}Two\.\n$/);
    expect(refused).toEqual([]);
    expect(notices).toEqual([]);
    expect(editor.view.state.sliceDoc(caretAt(editor) - 4, caretAt(editor))).toBe('```\n');
    expect(editor.view.state.sliceDoc(caretAt(editor), caretAt(editor) + 4)).toMatch(
      /^\n```|^<!--/,
    );
  });

  it.each([false, true])('takes a table right after a code block (tracking %s)', (tracking) => {
    const { editor, notices, refused } = mount('One.\n\n```\n\n```\n\nTwo.\n', { tracking });
    select(editor, editor.getDoc().indexOf('\n\nTwo.') + 1);
    expect(editor.commands.run('block.table')).toBe(true);
    expect(notices).toEqual([]);
    expect(refused).toEqual([]);
    expect(visible(editor)).toContain('```\n\n|  |  |\n| --- |');
    expect(visible(editor)).toContain('|  |  |\n\nTwo.');
  });

  it('adds no blank line where one is already there, at the end of a document', () => {
    const { editor } = mount('One.\n\n');
    select(editor, 6);
    editor.commands.run('block.rule');
    expect(editor.getDoc()).toBe('One.\n\n---');
  });

  it('keeps the marker of an empty item or quote line outside the fence', () => {
    const item = mount('- Write\n- [ ] ');
    select(item.editor, item.editor.getDoc().length);
    expect(item.editor.commands.run('block.code')).toBe(true);
    expect(item.editor.getDoc()).toBe('- Write\n- [ ] \n  ```\n  \n  ```');
    const quote = mount('> Quoted.\n> ');
    select(quote.editor, quote.editor.getDoc().length);
    expect(quote.editor.commands.run('block.code')).toBe(true);
    expect(quote.editor.getDoc()).toBe('> Quoted.\n> ```\n> \n> ```');
  });

  it('keeps the marker of an empty quote line outside the fence with Track Changes on too', () => {
    const { editor, refused, notices } = mount('> Quoted.\n> ', { tracking: true });
    select(editor, editor.getDoc().length);
    editor.commands.run('block.code');
    expect(refused.concat(notices)).toEqual([]);
    expect(visible(editor)).toMatch(/^> Quoted\.\n> ```\n> \n> ```\n/);
  });

  it('says what is in the way of an empty item, not that its Markdown is odd', () => {
    const { editor, notices, refused } = mount('- Write\n- \n', { tracking: true });
    select(editor, 10);
    expect(editor.commands.run('block.h2')).toBe(false);
    expect(notices.concat(refused)).toEqual([
      "Write the item first. An item with no text can't change type.",
    ]);
  });

  it('writes the box of an empty item, tracked, as the list’s replacement (C3)', () => {
    const { editor, notices, refused } = mount('- Write\n- \n- Read\n', { tracking: true });
    select(editor, 10);
    expect(editor.getUiState().disabledReasons['block.task']).toBeUndefined();
    expect(editor.commands.run('block.task')).toBe(true);
    expect(visible(editor)).toBe('- Write\n- [ ] \n- Read\n');
    // What is said is the replacement's notice, no refusal.
    expect(notices.concat(refused).join(' ')).toMatch(/^Tracked as a replacement/);
  });

  it('numbers an empty item, its marker being all there is to change (#1601)', () => {
    const off = mount('- Write\n- \n');
    select(off.editor, 10);
    expect(off.editor.commands.run('block.ol')).toBe(true);
    expect(off.editor.getDoc()).toBe('- Write\n1. \n');
    // Tracked, the marker has no text to hold the change: the list is replaced.
    const on = mount('- Write\n- \n', { tracking: true });
    select(on.editor, 10);
    expect(on.editor.commands.run('block.ol')).toBe(true);
    expect(on.notices.concat(on.refused)).toEqual([
      'Tracked as a replacement of the whole list, so that the file and the document read alike.',
    ]);
    expect(visible(on.editor)).toMatch(/^- Write\n1. \n/);
    expect(on.editor.getDoc()).toMatch(/^<!--sub [a-z0-9]{4} - Write\\n- -->/);
  });
});

describe('Body on an item of a tight list (#2082)', () => {
  const doc =
    '# Notes\n\n- Gulls nest on the roof\n- Tide tables for March\n- Rope in the shed\n\nAfter.\n';
  const caret = doc.indexOf('Tide') + 4;

  it('takes the item out of its list with Track Changes off, each half of the list tight', () => {
    const { editor, notices, refused } = mount(doc);
    select(editor, caret);
    expect(editor.commands.run('block.body')).toBe(true);
    expect(notices.concat(refused)).toEqual([]);
    expect(editor.getDoc()).toBe(
      '# Notes\n\n- Gulls nest on the roof\n\nTide tables for March\n\n- Rope in the shed\n\nAfter.\n',
    );
  });

  it('tracks it as a replacement of the list with Track Changes on, and says so', () => {
    const { editor, notices, refused } = mount(doc, { tracking: true });
    select(editor, caret);
    expect(editor.commands.run('block.body')).toBe(true);
    expect(notices.concat(refused)).toEqual([
      'Tracked as a replacement of the whole list, so that the file and the document read alike.',
    ]);
    expect(visible(editor)).toMatch(
      /^# Notes\n\n- Gulls nest on the roof\n\nTide tables for March\n\n- Rope in the shed\n\nAfter\./,
    );
    expect(editor.getDoc()).toMatch(/<!--sub [a-z0-9]{4} - Gulls nest on the roof\\n- Tide/);
    // The caret stays in the text it was in, now the paragraph's, not at the replacement's start.
    const { head } = editor.view.state.selection.main;
    expect(editor.getDoc().slice(head - 4, head + 7)).toBe('Tide tables');
    expect(editor.getDoc().slice(head - 6, head - 4)).toBe('\n\n');
  });

  it('keeps the refusal, tracked, where the list holds your own pending insertion', () => {
    // The replacement would fold it in, and rejecting Body alone would lose " mine" (#2135's review).
    const mine =
      '- alpha\n- beta<!--ins p9q8--> mine<!--/p9q8-->\n- gamma\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  p9q8: {by: ada, at: 2026-11-30T09:00Z}\n-->\n';
    const { editor, notices } = mount(mine, { tracking: true });
    select(editor, mine.indexOf('beta') + 2);
    editor.commands.run('block.body');
    expect(editor.getDoc()).toBe(mine);
    expect(notices).not.toContain(
      'Tracked as a replacement of the whole list, so that the file and the document read alike.',
    );
  });

  it('does the same at the first and the last item', () => {
    for (const [word, expected] of [
      [
        'Gulls',
        '# Notes\n\nGulls nest on the roof\n\n- Tide tables for March\n- Rope in the shed\n\nAfter.\n',
      ],
      [
        'Rope',
        '# Notes\n\n- Gulls nest on the roof\n- Tide tables for March\n\nRope in the shed\n\nAfter.\n',
      ],
    ] as const) {
      const off = mount(doc);
      select(off.editor, doc.indexOf(word) + 2);
      expect(off.editor.commands.run('block.body'), word).toBe(true);
      expect(off.editor.getDoc(), word).toBe(expected);
      const on = mount(doc, { tracking: true });
      select(on.editor, doc.indexOf(word) + 2);
      expect(on.editor.commands.run('block.body'), word).toBe(true);
      expect(on.notices.concat(on.refused), word).toEqual([
        'Tracked as a replacement of the whole list, so that the file and the document read alike.',
      ]);
      expect(visible(on.editor), word).toMatch(
        new RegExp(`^${expected.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
      );
    }
  });
});

describe('an item with no text, in a selection that reaches one with text (#1601)', () => {
  const reasonOf = (editor: Editor, id: string) => editor.getUiState().disabledReasons[id];

  it.each([
    [2, 4],
    [2, 7],
  ])('does not gray Numbered List and Checkboxes at %i..%i, which make the list', (from, to) => {
    const doc = '- \n- b\n';
    for (const id of ['block.ol', 'block.task']) {
      const { editor } = mount(doc);
      select(editor, from, to);
      expect(reasonOf(editor, id), id).toBeUndefined();
      expect(editor.commands.run(id), id).toBe(true);
      expect(editor.getDoc(), id).not.toBe(doc);
    }
  });

  it('still grays Heading on the item with no text alone', () => {
    const { editor } = mount('- \n- b\n');
    select(editor, 1, 2);
    // Quote puts the item, empty or not, in a quote (#1882): it isn't grayed here; nor is
    // Checkboxes, which writes the box (C3 of #1899's sweep).
    expect(reasonOf(editor, 'block.task')).toBeUndefined();
    for (const id of ['block.h2']) {
      expect(reasonOf(editor, id), id).toBe(
        "Write the item first. An item with no text can't change type.",
      );
    }
  });

  it('does not gray Numbered List on the item with no text alone, which numbers it', () => {
    const { editor } = mount('- \n- b\n');
    select(editor, 1, 2);
    expect(reasonOf(editor, 'block.ol')).toBeUndefined();
    expect(editor.commands.run('block.ol')).toBe(true);
    expect(editor.getDoc()).toBe('1. \n- b\n');
  });
});

describe('a block right under a heading, a thematic break or a closing fence (format rule 2)', () => {
  it.each([false, true])('changes its kind (tracking %s)', (tracking) => {
    for (const [doc, at, id, after] of [
      ['## Head\nText.\n', 10, 'block.h3', '## Head\n### Text.\n'],
      // (Off, a quote keeps a blank line above it, which pandoc starts one after; tracked, the mark
      // of its change of kind is the base's, which writes none under a thematic break.)
      [
        'Intro.\n\n---\nText.\n',
        14,
        'block.quote',
        tracking ? 'Intro.\n\n---\n> Text.\n' : 'Intro.\n\n---\n\n> Text.\n',
      ],
      ['```\ncode\n```\nText.\n', 18, 'block.ul', '```\ncode\n```\n- Text.\n'],
    ] as const) {
      const { editor, notices, refused } = mount(doc, { tracking });
      select(editor, at);
      expect(editor.commands.run(id), doc).toBe(true);
      expect(notices.concat(refused), doc).toEqual([]);
      expect(visible(editor).replace(/\n+$/, ''), doc).toBe(after.replace(/\n+$/, ''));
    }
  });
});

describe('the Paragraph menu on an empty paragraph (#170)', () => {
  const caretAt = (editor: Editor) => editor.view.state.selection.main.head;
  const SYNTAX = [
    ['block.h1', '# '],
    ['block.h2', '## '],
    ['block.h3', '### '],
    ['block.h4', '#### '],
    ['block.h5', '##### '],
    ['block.h6', '###### '],
    ['block.quote', '> '],
    ['block.ul', '- '],
    ['block.ol', '1. '],
    ['block.task', '- [ ] '],
  ] as const;

  it.each([false, true])(
    'writes the block syntax, the caret after it (tracking %s)',
    (tracking) => {
      for (const [id, syntax] of SYNTAX) {
        const { editor, refused, notices } = mount('One.\n\n\n\nTwo.\n', { tracking });
        select(editor, 6);
        expect(editor.commands.run(id), id).toBe(true);
        expect(refused.concat(notices), id).toEqual([]);
        if (tracking && id === 'block.quote') {
          // A tracked insertion can't end in a bare `> `: the quote has its text, selected
          // (`insert-block.test.ts`, at every empty line).
          expect(visible(editor), id).toBe('One.\n\n> Text\n\nTwo.\n');
          continue;
        }
        expect(visible(editor), id).toBe(`One.\n\n${syntax}\n\nTwo.\n`);
        expect(
          editor.view.state.sliceDoc(caretAt(editor) - syntax.length, caretAt(editor)),
          id,
        ).toBe(syntax);
      }
    },
  );

  it.each([false, true])('keeps a blank line between the syntax and the text above (%s)', (t) => {
    const { editor, refused } = mount('One.\n', { tracking: t });
    select(editor, 5);
    expect(editor.commands.run('block.h2')).toBe(true);
    expect(visible(editor)).toBe('One.\n\n## ');
    expect(refused).toEqual([]);
  });

  it.each([false, true])('does nothing for Body (tracking %s)', (tracking) => {
    const { editor, refused, notices } = mount('One.\n\n\n\nTwo.\n', { tracking });
    select(editor, 6);
    const before = editor.getDoc();
    expect(editor.commands.run('block.body')).toBe(true);
    expect(editor.getDoc()).toBe(before);
    expect(refused.concat(notices)).toEqual([]);
  });

  it.each([false, true])('writes a closed code block, the caret inside (tracking %s)', (t) => {
    const { editor, refused } = mount('One.\n\n\n\nTwo.\n', { tracking: t });
    select(editor, 6);
    expect(editor.commands.run('block.code')).toBe(true);
    expect(refused).toEqual([]);
    expect(visible(editor)).toMatch(/^One\.\n\n```\n\n```\n\n{1,2}Two\.\n$/);
    expect(editor.view.state.sliceDoc(caretAt(editor) - 4, caretAt(editor))).toBe('```\n');
  });

  it.each([false, true])('writes a rule, and the table with the caret in its cell (%s)', (t) => {
    const rule = mount('One.\n\n\n\nTwo.\n', { tracking: t });
    select(rule.editor, 6);
    expect(rule.editor.commands.run('block.rule')).toBe(true);
    expect(visible(rule.editor)).toMatch(/^One\.\n\n---\n\n{1,2}Two\.\n$/);
    expect(rule.refused).toEqual([]);
    const table = mount('One.\n\n\n\nTwo.\n', { tracking: t });
    select(table.editor, 6);
    expect(table.editor.commands.run('block.table')).toBe(true);
    expect(visible(table.editor)).toContain('|  |  |\n| --- | --- |\n|  |  |');
    const { from, to } = table.editor.view.state.selection.main;
    expect(from).toBe(to);
  });

  it('changes the type of a block that has text, as before', () => {
    const { editor } = mount('One.\n\nSome text.\n');
    select(editor, 8);
    expect(editor.commands.run('block.h2')).toBe(true);
    expect(editor.getDoc()).toBe('One.\n\n## Some text.\n');
  });

  it('takes the empty quote it wrote away only when the person does', () => {
    const { editor } = mount('One.\n\n\n\nTwo.\n');
    select(editor, 6);
    editor.commands.run('block.quote');
    // The caret leaves: an empty quote is a block that stays, an empty paragraph goes.
    select(editor, 0);
    expect(editor.getDoc()).toContain('> ');
  });
});

describe('links', () => {
  it('opens a popover; Return applies, Esc cancels, and focus returns to the editor', () => {
    const { editor } = mount('One two three.\n');
    // happy-dom reports a selection change in the middle of an update when the view has the focus.
    const focus = vi.spyOn(editor.view, 'focus').mockImplementation(() => {});
    select(editor, 4, 7);
    expect(editor.commands.run('format.link')).toBe(true);
    const field = document.querySelector<HTMLInputElement>('.rl-link-popover input')!;
    expect(field).not.toBeNull();
    field.value = 'https://example.com';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.getDoc()).toBe('One [two](https://example.com) three.\n');
    expect(document.querySelector('.rl-link-popover')).toBeNull();
    expect(focus).toHaveBeenCalledTimes(1);

    select(editor, 11, 14);
    editor.commands.run('format.link');
    const again = document.querySelector<HTMLInputElement>('.rl-link-popover input')!;
    again.value = 'https://other.example';
    again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(focus).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.rl-link-popover')).toBeNull();
    expect(editor.getDoc()).toBe('One [two](https://example.com) three.\n');
  });

  it('shows the address of a link the caret is in, and an empty one removes it', () => {
    const { editor } = mount('One [two](https://example.com) three.\n');
    vi.spyOn(editor.view, 'focus').mockImplementation(() => {});
    select(editor, 6);
    expect(editor.getUiState().activeCommands).toContain('format.link');
    editor.commands.run('format.link');
    const field = document.querySelector<HTMLInputElement>('.rl-link-popover input')!;
    expect(field.value).toBe('https://example.com');
    field.value = '';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.getDoc()).toBe('One two three.\n');
  });
});

describe('link popover, keeping the address', () => {
  function opened() {
    const made = mount('One two three.\n');
    vi.spyOn(made.editor.view, 'focus').mockImplementation(() => {});
    select(made.editor, 4, 7);
    made.editor.commands.run('format.link');
    const field = document.querySelector<HTMLInputElement>('.rl-link-popover input')!;
    field.value = 'https://example.com';
    return { ...made, field };
  }

  it('stays open when the focus leaves it, and closes on a click outside', () => {
    const { field } = opened();
    const form = document.querySelector('.rl-link-popover')!;
    expect(form.getAttribute('tabindex')).toBe('-1');
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    window.dispatchEvent(new Event('blur'));
    expect(document.querySelector('.rl-link-popover')).not.toBeNull();
    expect(field.value).toBe('https://example.com');
    form.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.rl-link-popover')).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.rl-link-popover')).toBeNull();
  });

  it('does not apply on Return that ends a composition', () => {
    const { editor, field } = opened();
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }),
    );
    expect(document.querySelector('.rl-link-popover')).not.toBeNull();
    expect(editor.getDoc()).toBe('One two three.\n');
  });

  it('is closed by the function that takes the commands out', () => {
    const { remove } = opened();
    remove();
    expect(document.querySelector('.rl-link-popover')).toBeNull();
  });
});

describe('what formatting says when it does nothing', () => {
  it('formats the text of a change whose marker is all the selection holds (#1601)', () => {
    // Ada's own insertion, as the ledger says.
    const doc =
      'One <!--ins k3x9-->two<!--/k3x9--> three.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  k3x9: {by: ada, at: 2026-11-30T09:00Z}\n-->\n';
    const { editor, refused } = mount(doc, { tracking: true });
    select(editor, 6, 14);
    expect(editor.getUiState().disabledReasons['format.bold']).toBeUndefined();
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toContain('**two**');
    // The closer's marker takes the same text.
    const again = mount(doc, { tracking: true });
    select(again.editor, doc.indexOf('<!--/k3x9') + 3, doc.indexOf('<!--/k3x9') + 6);
    expect(again.editor.commands.run('format.italic')).toBe(true);
    expect(again.editor.getDoc()).toContain('*two*');
  });

  it('toggles the format of a change whose marker is all the selection holds (#1813 review)', () => {
    // Ada's own insertion of bold text: Bold on its marker takes the bold off, as Bold on the text
    // does, with Track Changes on and off.
    const ledger =
      '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  k3x9: {by: ada, at: 2026-11-30T09:00Z}\n-->\n';
    const doc = `One <!--ins k3x9-->**two**<!--/k3x9--> three.${ledger}`;
    for (const tracking of [true, false]) {
      const { editor, refused } = mount(doc, { tracking });
      select(editor, 6, 14);
      expect(editor.commands.run('format.bold'), String(tracking)).toBe(true);
      expect(refused, String(tracking)).toEqual([]);
      expect(editor.getDoc(), String(tracking)).toContain('<!--ins k3x9-->two<!--/k3x9-->');
    }
    // And on text that is not bold yet, it puts it on.
    const plain = `One <!--ins k3x9-->*two*<!--/k3x9--> three.${ledger}`;
    const { editor } = mount(plain, { tracking: true });
    select(editor, 6, 14);
    expect(editor.commands.run('format.italic')).toBe(true);
    expect(editor.getDoc()).toContain('<!--ins k3x9-->two<!--/k3x9-->');
  });

  it('says so for a selection of only the marker of a deletion, which holds no text', () => {
    const doc = 'One <!--del k3x9 two--> three.\n';
    const { editor, refused } = mount(doc, { tracking: true });
    select(editor, 6, 14);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(refused).toHaveLength(1);
    expect(editor.getDoc()).toBe(doc);
  });

  it('takes a list item out of its list to be a heading (#1601); a quote holds it as it is', () => {
    const heading = mount('- One\n- Two\n');
    select(heading.editor, 3);
    expect(heading.editor.getUiState().disabledReasons['block.h2']).toBeUndefined();
    expect(heading.editor.commands.run('block.h2')).toBe(true);
    expect(heading.editor.getDoc()).toBe('## One\n- Two\n');
    const quote = mount('Intro.\n\n- One\n- Two\n');
    select(quote.editor, 11);
    expect(quote.editor.commands.run('block.quote')).toBe(true);
    expect(quote.editor.getDoc()).toBe('Intro.\n\n> - One\n\n- Two\n');
    const under = mount('- One\n- Two\n- Three\n');
    select(under.editor, 9);
    expect(under.editor.commands.run('block.h3')).toBe(true);
    expect(under.editor.getDoc()).toBe('- One\n### Two\n- Three\n');
    // Tracked, the list is replaced where a unit holds the change: one change, which rejecting
    // takes back.
    const tracked = mount('- One\n- Two\n', { tracking: true });
    select(tracked.editor, 3);
    expect(tracked.editor.commands.run('block.h2')).toBe(true);
    expect(tracked.editor.getDoc()).toContain('<!--sub ');
    // Where the format can't write it, the old words say how to do it by hand.
    const { editor, refused, notices } = mount('- One\n  - sub\n- Two\n');
    select(editor, 3);
    expect(editor.commands.run('block.h2')).toBe(false);
    expect([...refused, ...notices]).toEqual([
      "A list item can't be made into a heading. Take it out of the list first (Shift-Tab, or Backspace at the start of the item).",
    ]);
  });
});

describe('registration', () => {
  it('registers every command of the table, once, and takes them out again', () => {
    const { editor, remove } = mount('x\n');
    const keys = Object.fromEntries(editor.commands.list().map((c) => [c.id, c.shortcut]));
    expect(keys).toEqual({
      'format.bold': 'Mod-b',
      'format.italic': 'Mod-i',
      'format.code': 'Ctrl-`',
      'format.strike': 'Ctrl-Shift-`',
      'format.sub': 'Mod-Alt-,',
      'format.sup': 'Mod-Alt-.',
      'format.link': 'Mod-k',
      'format.clear': 'Mod-\\',
      'block.body': 'Mod-Shift-n',
      'block.h1': 'Mod-1',
      'block.h2': 'Mod-2',
      'block.h3': 'Mod-3',
      'block.h4': 'Mod-4',
      'block.h5': 'Mod-5',
      'block.h6': 'Mod-6',
      'block.quote': 'Mod-Alt-q',
      'block.ul': 'Mod-Alt-u',
      'block.ol': 'Mod-Alt-o',
      'block.task': 'Mod-Alt-x',
      'block.check': 'Mod-Shift-u',
      'block.code': 'Mod-Alt-c',
      'block.table': 'Mod-Alt-t',
      'block.alert': undefined,
      'block.rule': undefined,
      'block.indent': 'Mod-]',
      'block.outdent': 'Mod-[',
    });
    remove();
    expect(editor.commands.list()).toEqual([]);
  });

  it("binds no command to Mod-0, which is the window zoom's Actual Size", () => {
    const { editor, remove } = mount('x\n');
    expect(editor.commands.list().map((c) => c.shortcut)).not.toContain('Mod-0');
    remove();
  });

  it('is a plugin that lists the same commands in its manifest', () => {
    const { editor } = mount('x\n');
    const ids = editor.commands.list().map((command) => command.id);
    expect(plugin.manifest.contributes?.commands?.map((command) => command.id)).toEqual(ids);
  });
});

describe('commands in a table', () => {
  const T = 'Intro.\n\n| a | b |\n| - | - |\n| one | two |\n\nAfter.\n';
  const BLOCKS = [
    'block.body',
    'block.h1',
    'block.h2',
    'block.h3',
    'block.h4',
    'block.h5',
    'block.h6',
    'block.quote',
    'block.ul',
    'block.ol',
    'block.task',
    'block.code',
    'block.table',
    'block.rule',
    'block.indent',
    'block.outdent',
  ];

  it('has no block command enabled with the caret in a cell, and all of them outside', () => {
    const { editor } = mount(T);
    select(editor, T.indexOf('one') + 1);
    const inside = editor.getUiState().enabledCommands;
    // But Quote, which takes the table into a quote (`insert-block.test.ts`).
    for (const id of BLOCKS.filter((each) => each !== 'block.quote')) {
      expect(inside, id).not.toContain(id);
    }
    expect(inside).toContain('block.quote');
    // The Format menu works on a cell's text.
    expect(inside).toContain('format.bold');
    select(editor, 3);
    const outside = editor.getUiState().enabledCommands;
    // Indent and Outdent are for a list item: outside one, in a paragraph, they are disabled too.
    for (const id of BLOCKS.filter((id) => !/indent|outdent/.test(id))) {
      expect(outside, id).toContain(id);
    }
    expect(editor.getUiState().disabledReasons['block.indent']).toBe(
      'Only a list item can be indented or outdented.',
    );
  });

  it('does nothing when a block command is run in a cell', () => {
    const { editor } = mount(T);
    select(editor, T.indexOf('one') + 1);
    expect(editor.commands.run('block.h1')).toBe(false);
    expect(editor.getDoc()).toBe(T);
  });

  it('writes nothing when a grayed block command is run past its gray in a cell (#1601)', () => {
    for (const tracking of [false, true]) {
      for (const id of BLOCKS.filter((each) => each !== 'block.table' && each !== 'block.quote')) {
        const { editor, notices } = mount(T, { tracking });
        select(editor, T.indexOf('one') + 1);
        const command = editor.commands.list().find((each) => each.id === id)!;
        expect(command.run(editor), `${id} ${tracking}`).toBe(false);
        expect(editor.getDoc(), `${id} ${tracking}`).toBe(T);
        expect(notices.at(-1), id).toMatch(/^A table cell holds inline text/);
      }
    }
    // Insert Alert is another command with the same place.
    const { editor } = mount(T);
    select(editor, T.indexOf('one') + 1);
    expect(
      editor.commands
        .list()
        .find((each) => each.id === 'block.alert')!
        .run(editor),
    ).toBe(false);
    expect(editor.getDoc()).toBe(T);
  });

  it('bolds the text of a cell', () => {
    const { editor } = mount(T);
    select(editor, T.indexOf('one'), T.indexOf('one') + 3);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(editor.getDoc()).toContain('| **one** | two |');
  });

  it('leaves the caret in the first, empty header cell after Insert Table', () => {
    const { editor } = mount('One.\n\nTwo.\n');
    select(editor, 2);
    expect(editor.commands.run('block.table')).toBe(true);
    const { from, to } = editor.view.state.selection.main;
    expect(from).toBe(to);
    expect(editor.view.state.sliceDoc(from - 2, from + 3)).toBe('|  | ');
  });
});

describe('a selection that reaches out of verbatim text is still formatted (review of R6a)', () => {
  it('keeps Bold enabled for ⌘A in a document that starts with front matter or code', () => {
    for (const doc of ['---\ntitle: x\n---\n\nBody text.\n', '```\ncode\n```\n\nBody text.\n']) {
      const { editor } = mount(doc);
      select(editor, 0, doc.length);
      expect(editor.getUiState().disabledReasons['format.bold'], doc).toBeUndefined();
    }
  });

  it('keeps Bold enabled for a selection that starts inside a code span and ends after it', () => {
    const doc = 'Say `code here` now.\n';
    const { editor } = mount(doc);
    select(editor, doc.indexOf('here'), doc.indexOf('now') + 3);
    expect(editor.getUiState().disabledReasons['format.bold']).toBeUndefined();
  });

  it('keeps Indent enabled for a triple-clicked last list item', () => {
    const doc = '- aa\n- bb\n- cc\n';
    const { editor } = mount(doc);
    select(editor, doc.indexOf('- cc'), doc.length);
    expect(editor.getUiState().disabledReasons['block.indent']).toBeUndefined();
  });
});

describe('a refusal said through `refuse`, where the host keeps its refusals (#1561)', () => {
  /** The plugin on an editor, with the host's ways to say something; `keeps` false is a host with no `refuse`. */
  function mountHost(doc: string, { tracking = false, keeps = true } = {}) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const notices: string[] = [];
    const refusals: string[] = [];
    const editor = createEditor(parent, { doc, author, tracking });
    const remove = createFormatting(editor, {
      author,
      notice: (message) => notices.push(message),
      ...(keeps ? { refuse: (message: string) => refusals.push(message) } : {}),
    });
    mounted.push({ editor, notices, refused: [], remove });
    return { editor, notices, refusals };
  }

  const HEADING = 'Intro.\n\n# Head\n\nEnd.\n';
  const NO_HEADING_CODE =
    "A heading can't become a code block while Track Changes is on. Make it body text first.";

  it('is where a command that did nothing says why, and `notice` is not told', () => {
    const { editor, notices, refusals } = mountHost(HEADING, { tracking: true });
    select(editor, 10, 14);
    expect(editor.commands.run('block.code')).toBe(false);
    expect(refusals).toEqual([NO_HEADING_CODE]);
    expect(notices).toEqual([]);
    expect(editor.getDoc()).toBe(HEADING);
  });

  it('says it through `notice` where the host has no `refuse`, as it always did', () => {
    const { editor, notices, refusals } = mountHost(HEADING, { tracking: true, keeps: false });
    select(editor, 10, 14);
    expect(editor.commands.run('block.code')).toBe(false);
    expect(notices).toEqual([NO_HEADING_CODE]);
    expect(refusals).toEqual([]);
  });

  it('is not where a command says what it did instead, which refuses nothing', () => {
    const doc = 'Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.\n';
    const { editor, notices, refusals } = mountHost(doc, { tracking: true });
    select(editor, 2, doc.indexOf('| 1') + 4);
    // An alert over a table goes below it: said, not refused.
    expect(editor.commands.run('block.alert')).toBe(true);
    expect(notices).toEqual([expect.stringMatching(/put below it/)]);
    expect(refusals).toEqual([]);
  });

  it('counts for whether a command said something: tags that are no pair are said once', () => {
    const doc = 'Plain <sub>a *b</sub> c* here.\n';
    const { editor, refusals, notices } = mountHost(doc);
    select(editor, doc.indexOf('a *b') + 1);
    expect(editor.commands.run('format.sub')).toBe(false);
    expect(refusals).toEqual([expect.stringMatching(/tags/)]);
    expect(notices).toEqual([]);
  });
});
