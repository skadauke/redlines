// @vitest-environment happy-dom
// Quote levels with Tab and Shift-Tab, Indent and Outdent (#2388): in a quote's own block, Tab puts
// it one level deeper, inside the innermost quote, and Shift-Tab takes the innermost level off (at
// the first level, the quote). In a list Tab is the list's, but for a selection from the first item
// of a list a quote holds, which goes one level deeper as a whole. Six levels at most.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { createEditor, type Editor, undo } from '@redlines/editor';
import { accept, applyChanges, newestView, parse, reject } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Array<() => void> = [];

afterEach(() => {
  for (const remove of mounted.splice(0)) remove();
  document.body.replaceChildren();
});

const LEDGER = [
  '<!-- redlines',
  "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo}',
  'marks:',
  '  m2bd: {by: bo, at: 2026-10-13T22:40Z}',
  '-->',
  '',
].join('\n');

function mount(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, tracking });
  const remove = createFormatting(editor, { author, notice: () => {} });
  mounted.push(() => {
    remove();
    editor.destroy();
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

/** The caret after the first letter of `text`, or the selection from `text` to the end of `last`. */
function put(editor: Editor, text: string, last?: string): void {
  const doc = editor.getDoc();
  const from = doc.indexOf(text);
  if (from < 0) throw new Error(`no ${text}`);
  const head = last === undefined ? from + 1 : doc.indexOf(last, from) + last.length;
  editor.view.dispatch({ selection: { anchor: last === undefined ? from + 1 : from, head } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
}

const press = (editor: Editor, key: string, shiftKey = false) =>
  runScopeHandlers(
    editor.view,
    new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
    'editor',
  );

/** The text the reader sees: the newest view, without the ledger. */
const shows = (editor: Editor) => newestView(editor.getDoc()).text.split('<!-- redlines')[0]!;

/** Every pending change of the file decided one way, and the text it then reads as. */
function decided(editor: Editor, how: typeof accept): string {
  let text = editor.getDoc();
  for (let mark = parse(text).marks.find((m) => m.kind !== 'cmt'); mark;) {
    text = applyChanges(text, how(text, mark.id));
    mark = parse(text).marks.find((m) => m.kind !== 'cmt');
  }
  return newestView(text).text.split('<!-- redlines')[0]!;
}

/** A row: what is asked, the document, where the caret or selection is, the key, and the text. */
type Row = [name: string, doc: string, at: [string, string?], shift: boolean, wanted: string];

const ROWS: Row[] = [
  [
    "a quote's paragraph, Tab: one level deeper",
    '> The keeper wrote:\n>\n> Cotton wicks.\n',
    ['Cotton'],
    false,
    '> The keeper wrote:\n>\n> > Cotton wicks.\n',
  ],
  [
    'the second level, Shift-Tab: back to the first',
    '> The keeper wrote:\n>\n> > Cotton wicks.\n',
    ['Cotton'],
    true,
    '> The keeper wrote:\n>\n> Cotton wicks.\n',
  ],
  [
    'the first level, Shift-Tab: the quote taken off',
    'Intro.\n\n> Cotton wicks.\n',
    ['Cotton'],
    true,
    'Intro.\n\nCotton wicks.\n',
  ],
  [
    'a quote in a list item, Tab: the quote deeper, never the item',
    '- first\n- > Cotton wicks.\n',
    ['Cotton'],
    false,
    '- first\n- > > Cotton wicks.\n',
  ],
  [
    'an item whose text starts a deeper quote, Tab: that quote',
    '> Needs:\n>\n> - wicks\n>   > Cotton, forty.\n',
    ['Cotton'],
    false,
    '> Needs:\n>\n> - wicks\n>   > > Cotton, forty.\n',
  ],
  [
    "a selection across a quote's paragraph and its list, Tab: both deeper",
    '> Needs:\n>\n> - wicks\n> - oil\n',
    ['Needs', 'oil'],
    false,
    '> > Needs:\n> >\n> > - wicks\n> > - oil\n',
  ],
  [
    'a selection of a whole list in a quote, Tab: the list deeper',
    '> Needs:\n>\n> - wicks\n> - oil\n',
    ['wicks', 'oil'],
    false,
    '> Needs:\n>\n> > - wicks\n> > - oil\n',
  ],
];

describe('Tab and Shift-Tab in a quote (#2388)', () => {
  for (const tracking of [false, true]) {
    const how = tracking ? 'Track Changes on' : 'Track Changes off';
    it.each(ROWS)(`${how}: %s`, (_name, doc, [text, last], shift, wanted) => {
      const editor = mount(doc, tracking);
      put(editor, text, last);
      expect(press(editor, 'Tab', shift)).toBe(true);
      expect(shows(editor).trimEnd()).toBe(wanted.trimEnd());
      if (tracking) {
        // Rejected, the text is as it was; accepted, as Track Changes off writes it.
        expect(decided(editor, reject).trimEnd()).toBe(doc.trimEnd());
      }
      // One step to undo.
      if (!tracking) {
        undo(editor.view);
        expect(editor.getDoc()).toBe(doc);
      }
    });
  }

  it('in a list item of a quote, Tab moves the item, as in any list', () => {
    for (const tracking of [false, true]) {
      const editor = mount('> Needs:\n>\n> - wicks\n> - oil\n', tracking);
      put(editor, 'oil');
      expect(press(editor, 'Tab')).toBe(true);
      expect(shows(editor).trimEnd()).toBe('> Needs:\n>\n> - wicks\n>   - oil');
    }
  });

  it('six levels: Tab does nothing, and Indent says why', () => {
    const doc = '> > > > > > Six deep.\n';
    const editor = mount(doc, false);
    put(editor, 'Six');
    expect(press(editor, 'Tab')).toBe(true);
    expect(editor.getDoc()).toBe(doc);
    const indent = editor.commands.list().find(({ id }) => id === 'block.indent');
    expect(indent?.disabledReason?.(editor.view.state)).toBe('A quote holds six levels at most.');
    // Five take a sixth.
    const five = mount('> > > > > Five deep.\n', false);
    put(five, 'Five');
    expect(press(five, 'Tab')).toBe(true);
    expect(five.getDoc()).toBe('> > > > > > Five deep.\n');
  });

  it('Indent and Outdent do in a quote what Tab and Shift-Tab do', () => {
    const editor = mount('> One.\n>\n> Two.\n', false);
    put(editor, 'Two');
    expect(editor.commands.run('block.indent')).toBe(true);
    expect(editor.getDoc()).toBe('> One.\n>\n> > Two.\n');
    put(editor, 'Two');
    expect(editor.commands.run('block.outdent')).toBe(true);
    expect(editor.getDoc()).toBe('> One.\n>\n> Two.\n');
  });

  it('Quote names the level from the second on', () => {
    const editor = mount('> One.\n>\n> > Two.\n', false);
    const quote = editor.commands.list().find(({ id }) => id === 'block.quote')!;
    const title = () =>
      typeof quote.title === 'function' ? quote.title(editor.view.state) : quote.title;
    put(editor, 'One');
    expect(title()).toBe('Quote');
    put(editor, 'Two');
    expect(title()).toBe('Quote (Level 2)');
  });

  it("beside another person's change in the quote: theirs, decidable on its own after", () => {
    // Bo's insertion is in another block of the same quote: the write is the quote's, as Quote off's
    // is today, with Bo's insertion in its old text; rejecting Ada's change gives it back as his.
    const doc = `> One <!--ins m2bd-->new <!--/m2bd-->word.\n>\n> Two.\n\n${LEDGER}`;
    const editor = mount(doc, true);
    put(editor, 'Two');
    expect(press(editor, 'Tab')).toBe(true);
    expect(shows(editor).trimEnd()).toBe('> One new word.\n>\n> > Two.');
    const ada = editor.getParsed().marks.find((mark) => mark.id !== 'm2bd')!;
    const back = editor.getDoc();
    expect(applyChanges(back, reject(back, ada.id))).toBe(doc);
  });

  it("another person's change outside the quote stays outside", () => {
    const doc = `Intro <!--ins m2bd-->new <!--/m2bd-->word.\n\n> One.\n>\n> Two.\n\n${LEDGER}`;
    const editor = mount(doc, true);
    put(editor, 'Two');
    expect(press(editor, 'Tab')).toBe(true);
    expect(editor.getDoc()).toContain('Intro <!--ins m2bd-->new <!--/m2bd-->word.');
    expect(shows(editor).trimEnd()).toBe('Intro new word.\n\n> One.\n>\n> > Two.');
  });
});
