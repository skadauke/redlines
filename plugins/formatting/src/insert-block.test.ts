// @vitest-environment happy-dom
// Where an inserted block goes, and Callout and Code Block with a selection (#555); Quote, which
// puts the blocks of the selection in a quote or takes one off them (#1882).
import { forceParsing } from '@codemirror/language';
import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { createEditor, type Editor, undo } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: { editor: Editor; remove: () => void }[] = [];

function mount(doc: string, tracking = false) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const notices: string[] = [];
  const editor = createEditor(parent, { doc, author, tracking, onNotice: (m) => notices.push(m) });
  mounted.push({
    editor,
    remove: createFormatting(editor, { author, notice: (message) => notices.push(message) }),
  });
  return { editor, notices };
}
afterEach(() => {
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function select(editor: Editor, anchor: number, head = anchor): void {
  editor.view.dispatch({ selection: { anchor, head } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
}
/** What a reader sees: the text with its changes read. */
const seen = (editor: Editor) => newestView(editor.getDoc()).text;
const at = (editor: Editor, text: string, plus = 0) => editor.getDoc().indexOf(text) + plus;

const DOC = 'First paragraph.\n\nSecond paragraph.\n\nThird.\n';

describe.each([false, true])('where an inserted block goes (tracking %s)', (tracking) => {
  const TABLE = /\| {2}\| {2}\|/;

  it('takes the place of an empty paragraph', () => {
    const { editor } = mount('One.\n\n\n\nTwo.\n', tracking);
    select(editor, 6);
    expect(editor.commands.run('block.alert')).toBe(true);
    expect(seen(editor)).toMatch(/^One\.\n\n> \[!NOTE\]\n> Text\n+Two\.\n$/);
  });

  it('goes above a block when the caret is at its very start', () => {
    const { editor } = mount(DOC, tracking);
    select(editor, at(editor, 'Second'));
    expect(editor.commands.run('block.table')).toBe(true);
    const text = seen(editor);
    expect(text.indexOf('|  |  |')).toBeLessThan(text.indexOf('Second paragraph.'));
    expect(text.indexOf('|  |  |')).toBeGreaterThan(text.indexOf('First paragraph.'));
    expect(text).toMatch(TABLE);
  });

  it('goes above a heading when the caret is in front of its text', () => {
    const { editor, notices } = mount('Intro.\n\n# Title\n\nBody.\n', tracking);
    select(editor, at(editor, 'Title'));
    expect(editor.commands.run('block.alert'), notices.join('|')).toBe(true);
    const text = seen(editor);
    expect(text.indexOf('[!NOTE]')).toBeGreaterThan(text.indexOf('Intro.'));
    expect(text.indexOf('[!NOTE]')).toBeLessThan(text.indexOf('# Title'));
    expect(notices).toEqual([]);
  });

  it('goes above the first block of the document, where the format can write it', () => {
    const { editor, notices } = mount('# Title\n\nBody.\n', tracking);
    select(editor, 2);
    expect(editor.commands.run('block.alert')).toBe(true);
    const text = seen(editor);
    // With Track Changes on, an insertion can't end with line breaks in front of a heading: the
    // callout then goes below it, with no refusal.
    if (tracking) expect(text.indexOf('[!NOTE]')).toBeGreaterThan(text.indexOf('# Title'));
    else expect(text.indexOf('[!NOTE]')).toBeLessThan(text.indexOf('# Title'));
    expect(notices).toEqual([]);
  });

  it('goes below the block anywhere else, so that no sentence is split', () => {
    const { editor } = mount(DOC, tracking);
    select(editor, at(editor, 'Second paragraph.', 10));
    expect(editor.commands.run('block.alert')).toBe(true);
    const text = seen(editor);
    expect(text).toContain('First paragraph.');
    expect(text).toContain('Second paragraph.');
    expect(text.indexOf('> Text')).toBeGreaterThan(text.indexOf('Second paragraph.'));
    expect(text.indexOf('> Text')).toBeLessThan(text.indexOf('Third.'));
  });

  it('puts a code block below a paragraph the caret is in, and undoes in one step', () => {
    const { editor } = mount(DOC, tracking);
    select(editor, at(editor, 'Second', 3));
    expect(editor.commands.run('block.code')).toBe(true);
    expect(seen(editor)).toMatch(/Second paragraph\.\n\n```\n\n```/);
    undo(editor.view);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('leaves the text the caret was in as it was', () => {
    const { editor } = mount(DOC, tracking);
    select(editor, at(editor, 'Second paragraph.', 10));
    editor.commands.run('block.alert');
    expect(seen(editor)).toContain('Second paragraph.');
  });
});

describe.each([false, true])('with text selected (tracking %s)', (tracking) => {
  const TWO = 'Intro.\n\nOne sentence.\n\nAnother one.\n\nEnd.\n';
  const range = (editor: Editor) =>
    [at(editor, 'One sentence', 4), at(editor, 'Another', 5)] as const;

  it('puts the selected blocks in a quote', () => {
    const { editor, notices } = mount(TWO, tracking);
    select(editor, ...range(editor));
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(notices).toEqual([]);
    // With Track Changes on, plain paragraphs are a change of kind each, and a quote each: nothing
    // on their text moves (format §2.6).
    expect(seen(editor)).toMatch(
      tracking
        ? /Intro\.\n\n> One sentence\.\n\n> Another one\.\n+End\.\n$/
        : /Intro\.\n\n> One sentence\.\n>\n> Another one\.\n+End\.\n$/,
    );
  });

  it('wraps the selected blocks in a callout', () => {
    const { editor, notices } = mount(TWO, tracking);
    select(editor, ...range(editor));
    expect(editor.commands.run('block.alert')).toBe(true);
    expect(notices).toEqual([]);
    expect(seen(editor)).toMatch(
      /Intro\.\n\n> \[!NOTE\]\n> One sentence\.\n>\n> Another one\.\n+End\.\n$/,
    );
  });

  it('wraps the selected blocks in a code block, which takes their text', () => {
    const { editor, notices } = mount(TWO, tracking);
    select(editor, ...range(editor));
    expect(editor.commands.run('block.code')).toBe(true);
    expect(notices).toEqual([]);
    expect(seen(editor)).toMatch(/Intro\.\n\n```\nOne sentence\.\n\nAnother one\.\n```\n+End\.\n$/);
  });

  it('undoes a wrap in one step', () => {
    const { editor } = mount(TWO, tracking);
    select(editor, ...range(editor));
    editor.commands.run('block.quote');
    undo(editor.view);
    expect(editor.getDoc()).toBe(TWO);
  });

  it('puts a table in the quote with the blocks selected with it (#1882)', () => {
    const doc = 'Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.\n';
    const { editor, notices } = mount(doc, tracking);
    select(editor, at(editor, 'Intro', 2), at(editor, '| 1', 4));
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(notices).toEqual([]);
    expect(seen(editor)).toMatch(
      /^> Intro\.\n>\n> \| a \| b \|\n> \| - \| - \|\n> \| 1 \| 2 \|\n+End\.\n$/,
    );
  });

  it('inserts an alert below, with no refusal, where the selection holds a table', () => {
    const doc = 'Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.\n';
    const { editor, notices } = mount(doc, tracking);
    select(editor, at(editor, 'Intro', 2), at(editor, '| 1', 4));
    expect(editor.commands.run('block.alert')).toBe(true);
    // Said, not refused: the block went below.
    expect(notices).toEqual([expect.stringMatching(/put below it/)]);
    const text = seen(editor);
    expect(text).toContain('| a | b |');
    expect(text.indexOf('> Text')).toBeGreaterThan(text.indexOf('| 1 | 2 |'));
  });

  it('inserts below, with no refusal, where the selection holds an image', () => {
    const doc = 'Intro.\n\n![An image](a.png)\n\nEnd.\n';
    const { editor, notices } = mount(doc, tracking);
    select(editor, at(editor, 'Intro', 2), at(editor, 'End', 1));
    expect(editor.commands.run('block.alert')).toBe(true);
    expect(notices).toEqual([expect.stringMatching(/put below it/)]);
    expect(seen(editor)).toContain('![An image](a.png)');
    expect(seen(editor)).toContain('[!NOTE]');
  });
});

// One command (#1882): Paragraph › Quote, the toolbar's Quote and the search's line.
describe.each([false, true])('Quote, the one command (tracking %s)', (tracking) => {
  const on = (editor: Editor) =>
    editor.commands
      .list()
      .find((c) => c.id === 'block.quote')
      ?.isActive?.(editor.view.state);

  it('is the only command that makes a quote', () => {
    const { editor } = mount('One two.\n', tracking);
    const ids = editor.commands.list().map((c) => c.id);
    expect(ids.filter((id) => /quote/.test(id))).toEqual(['block.quote']);
  });

  it('puts the block at the caret in a quote, and is checked there', () => {
    const { editor, notices } = mount('One two.\n\nNext.\n', tracking);
    select(editor, 2);
    expect(on(editor)).toBe(false);
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(notices).toEqual([]);
    expect(seen(editor)).toMatch(/^> One two\.\n\nNext\.\n+$/);
    select(editor, at(editor, 'One', 2));
    expect(on(editor)).toBe(true);
  });

  it('takes the quote off again, at its first place and its last too', () => {
    for (const place of [0, 3, 10]) {
      const { editor } = mount('> One two.\n\nNext.\n', tracking);
      select(editor, place);
      expect(on(editor), `${place}`).toBe(true);
      expect(editor.commands.run('block.quote'), `${place}`).toBe(true);
      expect(seen(editor), `${place}`).toMatch(/^One two\.\n\nNext\.\n+$/);
    }
  });

  it('keeps a heading a heading and a list a list', () => {
    const { editor } = mount('# Head\n\n- one\n- two\n\nEnd.\n', tracking);
    select(editor, 3);
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(seen(editor)).toMatch(/^> # Head\n\n- one\n- two\n\nEnd\.\n+$/);
    select(editor, at(editor, 'two', 1));
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(seen(editor)).toMatch(/^> # Head\n\n- one\n\n> - two\n\nEnd\.\n+$/);
  });

  it('takes one level off a quote in a quote, and a block out of a quote of several', () => {
    const nested = mount('> > inner\n>\n> outer\n', tracking);
    select(nested.editor, at(nested.editor, 'inner', 2));
    expect(nested.editor.commands.run('block.quote')).toBe(true);
    expect(seen(nested.editor)).toMatch(/^> inner\n>\n> outer\n+$/);
    const several = mount('> one\n>\n> two\n>\n> three\n', tracking);
    select(several.editor, at(several.editor, 'two', 1));
    expect(several.editor.getUiState().disabledReasons['block.quote']).toBeUndefined();
    expect(several.editor.commands.run('block.quote')).toBe(true);
    expect(seen(several.editor)).toMatch(/^> one\n\ntwo\n\n> three\n+$/);
  });

  it('a selection that reaches out of a quote is not in one: its blocks go in a quote', () => {
    const { editor } = mount('> one\n\ntwo\n', tracking);
    select(editor, 3, at(editor, 'two', 2));
    expect(on(editor)).toBe(false);
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(seen(editor)).toMatch(/^> > one\n>\n> two\n+$/);
  });

  it('is one step to undo', () => {
    const doc = '- one\n- two\n- three\n';
    const { editor } = mount(doc, tracking);
    select(editor, at(editor, 'two', 1));
    expect(editor.commands.run('block.quote')).toBe(true);
    undo(editor.view);
    expect(editor.getDoc()).toBe(doc);
  });
});

describe('Quote with Track Changes on', () => {
  it('is one change, which rejecting takes back and accepting keeps', () => {
    const doc = 'Intro.\n\n- one\n- two\n\nEnd.\n';
    const { editor } = mount(doc, true);
    select(editor, at(editor, 'one', 1), at(editor, 'two', 2));
    expect(editor.commands.run('block.quote')).toBe(true);
    const written = editor.getDoc();
    expect(editor.getParsed().marks).toHaveLength(1);
    expect(newestView(applyChanges(written, rejectAll(written))).text).toBe(doc);
    expect(newestView(applyChanges(written, acceptAll(written))).text).toMatch(
      /^Intro\.\n\n> - one\n> - two\n+End\.\n+$/,
    );
  });
});

describe('Quote in a table cell', () => {
  // A table is one of the blocks a quote takes (format §2.6): with the caret in a cell, Quote puts
  // the table in a quote, and takes it off again (review of #1958: it was grayed there).
  const doc = 'Intro.\n\n| a | b |\n| --- | --- |\n| c | d |\n\nEnd.\n';
  for (const tracking of [false, true]) {
    it(`puts the table in a quote, and takes it out again (tracking ${tracking})`, () => {
      const { editor, notices } = mount(doc, tracking);
      select(editor, at(editor, '| c', 2));
      expect(editor.getUiState().disabledReasons['block.quote']).toBe(undefined);
      expect(editor.commands.run('block.quote')).toBe(true);
      expect(notices).toEqual([]);
      // (Tracked, the closer alone under the table takes a line of its own.)
      expect(seen(editor).replace(/\n{3,}/g, '\n\n')).toBe(
        'Intro.\n\n> | a | b |\n> | --- | --- |\n> | c | d |\n\nEnd.\n',
      );
      if (tracking) {
        const written = editor.getDoc();
        expect(newestView(applyChanges(written, rejectAll(written))).text).toBe(doc);
      } else {
        select(editor, at(editor, '| c', 2));
        expect(editor.commands.run('block.quote')).toBe(true);
        expect(editor.getDoc()).toBe(doc);
      }
    });
  }
});

describe('Quote on an empty line', () => {
  // The blank lines between two paragraphs, at each of them: a quote to type in, and its text
  // selected with Track Changes on, where a bare `> ` can't be a tracked insertion (review of
  // #1958: Quote did nothing at the line right under the paragraph).
  for (const caret of [5, 6, 7]) {
    it(`at ${caret}, Track Changes on`, () => {
      const doc = 'One.\n\n\n\nTwo.\n';
      const { editor, notices } = mount(doc, true);
      select(editor, caret);
      expect(editor.commands.run('block.quote')).toBe(true);
      expect(seen(editor)).toMatch(/^One\.\n\n> Text\n\n+Two\.\n$/);
      const { from, to } = editor.view.state.selection.main;
      expect(editor.getDoc().slice(from, to)).toBe('Text');
      expect(notices).toEqual([]);
      const written = editor.getDoc();
      // Back as it was, but for blank lines in a row, which show nowhere.
      const blanks = (text: string) => text.replace(/\n{3,}/g, '\n\n');
      expect(blanks(newestView(applyChanges(written, rejectAll(written))).text)).toBe(blanks(doc));
    });
  }

  it('Track Changes off: the quote mark, as typing it writes', () => {
    const { editor } = mount('One.\n\n\n\nTwo.\n');
    select(editor, 6);
    expect(editor.commands.run('block.quote')).toBe(true);
    expect(editor.getDoc()).toMatch(/^One\.\n\n> \n*Two\.\n$/);
  });
});

describe('a wrap with Track Changes on reads the same in every order of decisions', () => {
  const DOC = 'Intro.\n\n# Head\n\n- one\n- two\n\nEnd.\n';
  it.each(['block.quote', 'block.alert'])('%s over a heading and a list', (id) => {
    const { editor, notices } = mount(DOC, true);
    select(editor, at(editor, 'Head', 1), at(editor, 'two', 2));
    expect(editor.commands.run(id)).toBe(true);
    expect(notices).toEqual([]);
    const doc = editor.getDoc();
    expect(editor.getParsed().marks.length).toBeGreaterThan(0);
    // Accepting every change gives the wrapped blocks; rejecting every one, the document as it was.
    const accepted = applyChanges(doc, acceptAll(doc));
    const rejected = applyChanges(doc, rejectAll(doc));
    const head = id === 'block.alert' ? '> [!NOTE]\n' : '';
    expect(newestView(accepted).text).toContain(`${head}> # Head\n>\n> - one\n> - two`);
    expect(newestView(rejected).text).toBe(DOC);
  });
});

// A selection in list items wraps the items it touches, not the whole list (#754): the list is split
// around the block, and the other items stay as they were.
describe.each([false, true])('with the selection in list items (tracking %s)', (tracking) => {
  const LIST = 'Intro.\n\n- one\n- two\n  - sub\n- three\n- four\n\nEnd.\n';
  const quoted = (body: string) =>
    body
      .split('\n')
      .map((l) => (l ? `> ${l}` : '>'))
      .join('\n');
  const WRAP: Record<string, (body: string) => string> = {
    'block.quote': quoted,
    'block.alert': (body) => `> [!NOTE]\n${quoted(body)}`,
    'block.code': (body) => `\`\`\`\n${body}\n\`\`\``,
  };
  // Untracked, the items touched are wrapped and the list is split around them. Tracked, the
  // replacement of items inside a list can't be written yet, so the whole list is replaced, as it
  // was (a code block in a list stays as refused as it was: that waits for the widened replacement).
  // (The format keeps the first item's marker in front of what replaces it, so tracked text reads
  // "- > - one"; that is how a tracked replacement of a list starts today.)
  // Quote parts the list with a blank line on each side of the quote, tracked or not (#1882): the
  // blocks stay what they are, and its replacement holds the items it touches.
  const expected = (id: string, items: string, before: string, after: string) =>
    id === 'block.quote'
      ? `Intro.\n\n${before}\n${WRAP[id]?.(items)}\n\n${after}\n\nEnd.\n`
      : `Intro.\n\n${before}${WRAP[id]?.(items)}\n${after}\n\nEnd.\n`;

  it.each(Object.keys(WRAP))('%s wraps one item with its sublist', (id) => {
    const { editor, notices } = mount(LIST, tracking);
    select(editor, at(editor, 'two', 0), at(editor, 'two', 3));
    const ran = editor.commands.run(id);
    if (tracking && id === 'block.code') {
      expect(ran).toBe(false);
      expect(editor.getDoc()).toBe(LIST);
      return;
    }
    expect(ran, notices.join('|')).toBe(true);
    expect(notices).toEqual([]);
    if (tracking && id !== 'block.quote') {
      expect(seen(editor)).toContain('> - two\n>   - sub\n> - three\n> - four');
    } else expect(seen(editor)).toBe(expected(id, '- two\n  - sub', '- one\n', '- three\n- four'));
    const doc = editor.getDoc();
    if (tracking) expect(newestView(applyChanges(doc, rejectAll(doc))).text).toBe(LIST);
    expect(newestView(applyChanges(doc, acceptAll(doc))).text).toBe(seen(editor));
  });

  it.each(Object.keys(WRAP))('%s wraps several items, a sublist item selected', (id) => {
    const { editor, notices } = mount(LIST, tracking);
    select(editor, at(editor, 'sub', 1), at(editor, 'three', 2));
    const ran = editor.commands.run(id);
    if (tracking && id === 'block.code') {
      expect(ran).toBe(false);
      return;
    }
    expect(ran, notices.join('|')).toBe(true);
    expect(notices).toEqual([]);
    if (tracking && id !== 'block.quote') {
      expect(seen(editor)).toContain('> - two\n>   - sub\n> - three\n> - four');
    } else {
      expect(seen(editor)).toBe(expected(id, '- two\n  - sub\n- three', '- one\n', '- four'));
    }
    const doc = editor.getDoc();
    if (tracking) expect(newestView(applyChanges(doc, rejectAll(doc))).text).toBe(LIST);
  });

  it('undoes in one step', () => {
    const { editor } = mount(LIST, tracking);
    select(editor, at(editor, 'three', 0), at(editor, 'three', 3));
    editor.commands.run('block.quote');
    undo(editor.view);
    expect(editor.getDoc()).toBe(LIST);
  });
});
