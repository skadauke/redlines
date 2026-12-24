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

describe('a list in a quote: Tab is the list’s, Indent takes the whole list (#2423)', () => {
  // In a list item in a quote, Tab and Shift-Tab are the list's keys, as outside a quote: the item
  // moves a list level and the quote's level stays. The quote's level changes from a block that is
  // no list item, or from Indent and Outdent with the whole list selected.
  const DOC = '> Needs:\n>\n> - wicks\n> - oil\n>   - lamp\n';
  const cases: [
    string,
    string,
    string | undefined,
    'Tab' | 'Shift-Tab' | 'block.indent' | 'block.outdent',
    string,
  ][] = [
    [
      'the caret in an item: one list level deeper',
      'oil',
      undefined,
      'Tab',
      '> Needs:\n>\n> - wicks\n>   - oil\n>     - lamp\n',
    ],
    [
      'the caret in a nested item, Shift-Tab: one list level out',
      'lamp',
      undefined,
      'Shift-Tab',
      '> Needs:\n>\n> - wicks\n> - oil\n> - lamp\n',
    ],
    [
      'a selection across items, from the first: the list’s, which has no item above',
      'wicks',
      'lamp',
      'Tab',
      DOC,
    ],
    [
      'the caret in a paragraph of the quote: the paragraph deeper',
      'Needs',
      undefined,
      'Tab',
      '> > Needs:\n>\n> - wicks\n> - oil\n>   - lamp\n',
    ],
    [
      'the whole list selected, Indent: the list a quote level deeper',
      'wicks',
      'lamp',
      'block.indent',
      '> Needs:\n>\n> > - wicks\n> > - oil\n> >   - lamp\n',
    ],
    [
      'the whole list selected, Outdent: the list out of the quote',
      'wicks',
      'lamp',
      'block.outdent',
      '> Needs:\n\n- wicks\n- oil\n  - lamp\n',
    ],
  ];
  it.each(cases)('%s', (_name, text, last, key, wanted) => {
    for (const tracking of [false, true]) {
      const editor = mount(DOC, tracking);
      put(editor, text, last);
      if (last !== undefined) {
        // From the first item's marker to the end of the list.
        const doc = editor.getDoc();
        const from = doc.indexOf(text) - 2;
        editor.view.dispatch({
          selection: { anchor: from, head: doc.indexOf(last) + last.length },
        });
      }
      if (key.startsWith('block.')) editor.commands.run(key);
      else press(editor, 'Tab', key === 'Shift-Tab');
      expect(shows(editor), tracking ? 'on' : 'off').toBe(wanted);
      if (tracking) expect(decided(editor, reject).trimEnd()).toBe(DOC.trimEnd());
    }
  });

  // The same, with a paragraph of the quote after the list: the list's node goes on over the
  // quote's blank `>` line, and the whole list ends at its last line with text (#2423's round 2).
  const AFTER = '>\n> Closing words.\n';
  it.each(cases.filter(([, , last]) => last !== undefined))(
    '%s, a paragraph of the quote after the list',
    (_name, text, last, key, wanted) => {
      for (const tracking of [false, true]) {
        const editor = mount(DOC + AFTER, tracking);
        const doc = editor.getDoc();
        editor.view.dispatch({
          selection: { anchor: doc.indexOf(text) - 2, head: doc.indexOf(last!) + last!.length },
        });
        if (key.startsWith('block.')) editor.commands.run(key);
        else press(editor, 'Tab', key === 'Shift-Tab');
        const tail = key === 'block.outdent' ? '\n> Closing words.\n' : AFTER;
        expect(shows(editor), tracking ? 'on' : 'off').toBe(
          wanted === DOC ? DOC + AFTER : wanted + tail,
        );
        if (tracking) expect(decided(editor, reject).trimEnd()).toBe((DOC + AFTER).trimEnd());
      }
    },
  );
});

describe('Tab in a quote, the review of #2423', () => {
  /** An editor that records what it says and what it asks. */
  function told(doc: string, tracking: boolean) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const said: string[] = [];
    const asked: string[] = [];
    const editor = createEditor(parent, {
      doc,
      author,
      tracking,
      askUntracked: {
        ask: (_reason: unknown, words: { title: string }) => {
          asked.push(words.title);
          return Promise.resolve('cancel');
        },
        skip: () => false,
      },
    });
    const remove = createFormatting(editor, { author, notice: (message) => said.push(message) });
    mounted.push(() => {
      remove();
      editor.destroy();
    });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    return { editor, said, asked };
  }

  it('in Plain, Tab is the text’s: no quote level changes (#2356)', () => {
    const doc = '> One.\n>\n> Two.\n';
    const { editor, said } = told(doc, false);
    editor.setViewMode('raw');
    put(editor, 'Two');
    press(editor, 'Tab');
    press(editor, 'Tab', true);
    expect(editor.getDoc()).not.toContain('> > Two.');
    expect(said).toEqual([]);
  });

  it('six levels: Tab says why it does nothing (I3)', () => {
    const { editor, said } = told('> > > > > > Six deep.\n', false);
    put(editor, 'Six');
    expect(press(editor, 'Tab')).toBe(true);
    expect(said).toEqual(['A quote holds six levels at most.']);
  });

  it('with Track Changes off, a selection writes what the caret writes, and never asks (I2)', () => {
    const doc = `> Cotton <!--ins m2bd-->wicks\n> burn<!--/m2bd--> slow today.\n\n${LEDGER}`;
    const caret = told(doc, false);
    put(caret.editor, 'slow');
    press(caret.editor, 'Tab');
    const selection = told(doc, false);
    put(selection.editor, 'Cotton', 'today');
    press(selection.editor, 'Tab');
    expect(selection.asked).toEqual([]);
    expect(selection.editor.getDoc()).toBe(caret.editor.getDoc());
    expect(caret.editor.getDoc()).toContain(
      '> > Cotton <!--ins m2bd-->wicks\n> > burn<!--/m2bd--> slow',
    );
  });

  it('a selection from a paragraph into fenced code in a quote: written, never asked (I2)', () => {
    const doc = `> Cotton <!--ins m2bd-->wicks<!--/m2bd-->.\n>\n> \`\`\`\n> code line\n> \`\`\`\n\n${LEDGER}`;
    for (const tracking of [false, true]) {
      const { editor, asked } = told(doc, tracking);
      put(editor, 'wicks', 'line');
      press(editor, 'Tab');
      expect(asked, tracking ? 'on' : 'off').toEqual([]);
      // Tracked, the replacement after the fence closes on a line of its own (§3.3): a bare line of
      // the quote at its end, which reads as nothing.
      expect(shows(editor).trimEnd()).toBe(
        `> > Cotton wicks.\n> >\n> > \`\`\`\n> > code line\n> > \`\`\`${tracking ? '\n> >' : ''}`,
      );
      expect(editor.getDoc()).toContain('<!--ins m2bd-->wicks<!--/m2bd-->');
      if (tracking) {
        // Ada's change rejected, Bo's insertion is as it was.
        let back = editor.getDoc();
        for (const mark of editor.getParsed().marks) {
          if (mark.id === 'm2bd' || mark.kind === 'split') continue;
          back = applyChanges(back, reject(back, mark.id));
        }
        expect(back).toBe(doc);
      }
    }
  });

  it('a selection from a quote into what follows: not the quote’s, as before (I4)', () => {
    const doc = '> Cotton wicks\n> burn slow today.\n>\n> Oil lamps glow.\n\nAfter text here.\n';
    const { editor } = told(doc, false);
    put(editor, 'glow', 'After');
    press(editor, 'Tab');
    const indent = editor.commands.list().find(({ id }) => id === 'block.indent');
    expect(indent?.disabledReason?.(editor.view.state)).toBeDefined();
    expect(editor.getDoc()).toBe(doc);
  });

  it('an HTML block in a quote keeps Tab as its own (I5)', () => {
    const doc = '> <div>\n> inner html\n> </div>\n';
    const { editor } = told(doc, false);
    put(editor, 'inner');
    press(editor, 'Tab');
    expect(editor.getDoc()).not.toContain('> > <div>');
  });

  it('an alert: its text deeper under its type line; on the type line, Tab says why not (M1)', () => {
    const doc = '> [!NOTE]\n> Cotton wicks\n';
    const body = told(doc, false);
    put(body.editor, 'Cotton');
    expect(press(body.editor, 'Tab')).toBe(true);
    expect(body.editor.getDoc()).toBe('> [!NOTE]\n>\n> > Cotton wicks\n');
    const type = told(doc, false);
    put(type.editor, 'NOTE');
    expect(press(type.editor, 'Tab')).toBe(true);
    expect(type.editor.getDoc()).toBe(doc);
    expect(type.said).toEqual([
      "An alert's type line stays at its level: put the caret in the alert's text to quote it deeper.",
    ]);
  });

  it('a table cell in a quote: Tab is not the quote’s, as before (M2)', () => {
    const doc = '> | a | b |\n> | - | - |\n> | c | d |\n';
    const { editor } = told(doc, false);
    put(editor, 'c |');
    press(editor, 'Tab');
    expect(editor.getDoc()).not.toContain('> >');
  });

  it("asks with the name of whose change it can't keep apart (I1, C2)", async () => {
    const doc = `> - a <!--ins m2bd-->b<!--/m2bd-->\n>\n> Closing words.\n\n${LEDGER}`;
    const { editor, asked } = told(doc, true);
    put(editor, 'Closing');
    press(editor, 'Tab');
    await new Promise((done) => setTimeout(done, 0));
    expect(asked).toEqual([
      "Bo's pending insertion in this quote can't be kept apart from a tracked change of its level. Make the edit without tracking?",
    ]);
    expect(editor.getDoc()).toBe(doc);
  });

  it('Shift-Tab never folds another person’s change into a replacement (C3)', async () => {
    const doc = `> Cotton wicks\n> burn slow today.\n>\n> Oil <!--ins m2bd-->lamps<!--/m2bd--> glow.\n\n${LEDGER}`;
    const { editor, asked } = told(doc, true);
    put(editor, 'today');
    press(editor, 'Tab', true);
    await new Promise((done) => setTimeout(done, 0));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Bo's pending insertion");
    expect(editor.getDoc()).toBe(doc);
  });
});
