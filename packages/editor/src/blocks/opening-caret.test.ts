// @vitest-environment happy-dom
// Where the caret is when a file opens (#2229): at the start of the first block's text, past its
// markers, in every view but Plain, which opens at the file's start.
import { newestView, originalView } from '@redlines/format';
import { readAs } from '@redlines/format/oracle';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** How far the parse was asked to read, the furthest of every call since the last reset. */
const asked = vi.hoisted(() => ({ upto: 0 }));
vi.mock('@codemirror/language', async (original) => {
  const language = await original<typeof import('@codemirror/language')>();
  return {
    ...language,
    ensureSyntaxTree: (...args: Parameters<typeof language.ensureSyntaxTree>) => {
      asked.upto = Math.max(asked.upto, args[1]);
      return language.ensureSyntaxTree(...args);
    },
  };
});
import type { ViewMode } from '../api.ts';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { OPENING_CHARS, openingCaret, tooLong } from './opening-caret.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(doc: string, tracking = false, dialect?: 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, { doc, author: ada, tracking, ...(dialect ? { dialect } : {}) }),
  );
  mounted.push(editor);
  return editor;
}

/** The file with `‸` where the caret opens, in `mode`. */
function opening(doc: string, mode: ViewMode = 'clean', dialect?: 'pandoc'): string {
  const editor = mount(doc, false, dialect);
  editor.setViewMode(mode);
  const at = openingCaret(editor.view.state);
  return `${doc.slice(0, at)}‸${doc.slice(at)}`;
}

/** Types `text` at the opening caret, as a keystroke does. */
function typeAtOpening(editor: Editor, text: string): void {
  const at = openingCaret(editor.view.state);
  editor.view.dispatch({ selection: { anchor: at } });
  editor.view.dispatch({
    changes: { from: at, insert: text },
    selection: { anchor: at + text.length },
    userEvent: 'input.type',
  });
}

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  'marks:',
  '  k3x9: {by: ada, at: 2026-12-01T10:00Z}',
  'comments:',
  '  c1ab:',
  '    by: ada',
  '    at: 2026-12-01T10:00Z',
  '    text: |-',
  '      Why?',
  '-->',
].join('\n');

describe('the caret of a file that opens (#2229)', () => {
  it('is past the first block’s markers, in Clean, Simple and Redlines', () => {
    for (const mode of ['clean', 'simple', 'redlines'] as const) {
      expect(opening('# Redlines design\n\nText.\n', mode)).toBe('# ‸Redlines design\n\nText.\n');
      expect(opening('> > Quoted twice.\n', mode)).toBe('> > ‸Quoted twice.\n');
      expect(opening('- One\n- Two\n', mode)).toBe('- ‸One\n- Two\n');
      expect(opening('1. One\n', mode)).toBe('1. ‸One\n');
      expect(opening('- [ ] To do\n', mode)).toBe('- [ ] ‸To do\n');
      expect(opening('Just text.\n', mode)).toBe('‸Just text.\n');
    }
  });

  it('is at the file’s start in Plain', () => {
    expect(opening('# Redlines design\n', 'raw')).toBe('‸# Redlines design\n');
    expect(opening('---\ntitle: A\n---\n\n# Heading\n', 'raw')).toBe(
      '‸---\ntitle: A\n---\n\n# Heading\n',
    );
  });

  it('passes over front matter, to the block after it', () => {
    expect(opening('---\ntitle: A\n---\n\n## Heading\n')).toBe(
      '---\ntitle: A\n---\n\n## ‸Heading\n',
    );
    // Nothing after it: the line after it.
    expect(opening('---\ntitle: A\n---\n')).toBe('---\ntitle: A\n---\n‸');
  });

  it('is in a table’s first cell, and at a code block’s first line of code', () => {
    expect(opening('| A | B |\n| - | - |\n| 1 | 2 |\n')).toBe('| ‸A | B |\n| - | - |\n| 1 | 2 |\n');
    expect(opening('```js\nlet a = 1;\n```\n')).toBe('```js\n‸let a = 1;\n```\n');
    expect(opening('> ```\n> code\n> ```\n')).toBe('> ```\n> ‸code\n> ```\n');
    // Left open at the file's end: its first line of code all the same.
    expect(opening('```\ncode')).toBe('```\n‸code');
    // No line of code: the fence's start, as before.
    expect(opening('```\n```\n')).toBe('‸```\n```\n');
  });

  it('is at the start of a picture and an empty file, as before', () => {
    expect(opening('![A cat](cat.png)\n')).toBe('‸![A cat](cat.png)\n');
    expect(opening('')).toBe('‸');
  });

  it('is where Home puts it, by a tracked mark’s or a comment’s opener', () => {
    const inserted = `# <!--ins k3x9-->New<!--/k3x9--> title\n\n${LEDGER}\n`;
    expect(opening(inserted, 'redlines')).toBe(
      `# <!--ins k3x9-->‸New<!--/k3x9--> title\n\n${LEDGER}\n`,
    );
    // In front of a comment's anchor: what is typed there is not in the commented text.
    const commented = `<!--cmt c1ab-->Text<!--/c1ab--> here.\n\n${LEDGER}\n`;
    expect(opening(commented, 'redlines')).toBe(
      `‸<!--cmt c1ab-->Text<!--/c1ab--> here.\n\n${LEDGER}\n`,
    );
  });

  it('types into the heading, with Track Changes off and on', () => {
    const off = mount('# Redlines design\n');
    typeAtOpening(off, 'Hi ');
    expect(off.getDoc()).toBe('# Hi Redlines design\n');

    const on = mount('# Redlines design\n', true);
    typeAtOpening(on, 'Hi ');
    expect(on.getDoc()).toMatch(
      /^# <!--ins [a-z0-9]{4}-->Hi <!--\/[a-z0-9]{4}-->Redlines design\n/,
    );
  });
});

// The rows the review of #2242 found wrong (#2257): an alert, and first blocks that take no text.
describe('the caret of a file whose first block takes no text there (#2257)', () => {
  const ROWS: [string, string, 'pandoc'?][] = [
    // A callout: the line under its head, never in front of `[!NOTE]` or on the `:::` fence.
    ['> [!NOTE]\n> Body.\n\nAfter.\n', '> [!NOTE]\n> ‸Body.\n\nAfter.\n'],
    ['> [!TIP] A title\n> Body.\n', '> [!TIP] A title\n> ‸Body.\n'],
    ['- > [!NOTE]\n  > Body.\n', '- > [!NOTE]\n  > ‸Body.\n'],
    ['::: {.callout-note}\nBody.\n:::\n', '::: {.callout-note}\n‸Body.\n:::\n', 'pandoc'],
    ['::: {.column}\nBody.\n:::\n', '::: {.column}\n‸Body.\n:::\n', 'pandoc'],
    // A head with no text under it takes none: the block after it.
    ['> [!NOTE]\n\nAfter.\n', '> [!NOTE]\n\n‸After.\n'],
    // Blocks that take no text: passed over.
    ['***\n\nText.\n', '***\n\n‸Text.\n'],
    ['---\n\n# Title\n', '---\n\n# ‸Title\n'],
    ['---\ntitle: A\n---\n\n---\n\nText.\n', '---\ntitle: A\n---\n\n---\n\n‸Text.\n'],
    ['-\n  Text.\n', '-\n  ‸Text.\n'],
    ['-\nText.\n', '-\n‸Text.\n'],
    ['```\n```\n\nText.\n', '```\n```\n\n‸Text.\n'],
    ['| - | - |\n\nText.\n', '| - | - |\n\n‸Text.\n'],
    ['---\ntitle: A\n\nText.\n', '---\n‸title: A\n\nText.\n'],
    ['<div>\nHi\n</div>\n\nText.\n', '<div>\nHi\n</div>\n\n‸Text.\n'],
    ['[a]: https://example.com\n\nText.\n', '[a]: https://example.com\n\n‸Text.\n'],
    ['[^1]: A note.\n\nText.\n', '[^1]: A note.\n\n‸Text.\n'],
    ['$$\nx\n$$\n\nText.\n', '$$\nx\n$$\n\n‸Text.\n'],
    ['***\n\n---\n\n> Quoted.\n', '***\n\n---\n\n> ‸Quoted.\n'],
    // A byte-order mark: past the heading's `#`, which Markdown reads as a heading.
    ['\uFEFF# Title\n', '\uFEFF# ‸Title\n'],
  ];

  it('opens where its text starts, past the blocks that take none', () => {
    for (const mode of ['clean', 'simple', 'redlines'] as const) {
      for (const [doc, want, dialect] of ROWS) expect(opening(doc, mode, dialect)).toBe(want);
    }
  });

  it('with nothing after them that takes text, at the first block’s place, as before', () => {
    expect(opening('***\n')).toBe('‸***\n');
    expect(opening('---\ntitle: A\n---')).toBe('---\ntitle: A\n---‸');
    expect(opening('<div>\n</div>\n\n***\n')).toBe('‸<div>\n</div>\n\n***\n');
  });

  it('types into the text, with Track Changes off and on, and the block stays what it was', () => {
    for (const [doc, want, dialect] of ROWS) {
      const at = want.indexOf('‸');
      const off = mount(doc, false, dialect);
      typeAtOpening(off, 'Hi ');
      expect(off.getDoc()).toBe(`${doc.slice(0, at)}Hi ${doc.slice(at)}`);
      const on = mount(doc, true, dialect);
      typeAtOpening(on, 'Hi ');
      const text = on.getDoc();
      // It reads as the same typing with it off, and the file before it is the original view (a
      // blank line more or less between blocks reads the same: a rule's, written as a change).
      const read = (view: string) => view.trimEnd().replace(/\n{2,}/g, '\n');
      expect(read(newestView(text).text)).toBe(read(newestView(off.getDoc()).text));
      expect(read(originalView(text).text)).toBe(read(originalView(doc).text));
      // No replacement of a whole block: at most the line break under an alert's head. (A Quarto
      // div's whole is replaced, typed at the start of its text, wherever the caret is put: #2268.)
      if (!dialect) expect(text).not.toMatch(/<!--sub [a-z0-9]{4} [^\\]/);
    }
  });

  /** A state with `text`, never drawn: the view would take long to draw it, not the caret. */
  const stateOf = (text: string) =>
    mount('').view.state.update({ changes: { from: 0, insert: text } }).state;

  it(
    'reads no more than its cap of the file: past it, the first line’s markers place it',
    {
      timeout: 60_000,
    },
    () => {
      // A heading over a paragraph of 200,000 lines: the parse needs its end to know the next block.
      const state = stateOf(`# Title\n\n${'w\n'.repeat(200_000)}`);
      asked.upto = 0;
      expect(openingCaret(state)).toBe('# '.length);
      expect(asked.upto, 'characters parsed').toBeLessThanOrEqual(OPENING_CHARS);
    },
  );

  it('reads no more than its cap past blocks it passes over, a short block then a long one', () => {
    // A rule, a heading, then a paragraph over the cap: finding the block after the heading parses
    // the paragraph, so the heading isn't reached, and nothing past the cap is read.
    const long = 'Some words in a line, *em* and a [link](u) and `code`.\n'.repeat(3_000);
    const state = stateOf(`***\n\n# T\n\n${long}`);
    asked.upto = 0;
    expect(openingCaret(state)).toBe(0);
    expect(asked.upto, 'characters parsed').toBeLessThanOrEqual(OPENING_CHARS);
  });

  it('past the cap, a fence’s caret is on the code’s first line, and a rule’s at its start', () => {
    const code = 'let a = 1;\n'.repeat(12_000);
    /** The code under a fence opened after `opener`, each line after `inside`. */
    const fenced = (opener: string, inside: string) =>
      [`${opener}\n${code.replace(/^/gm, inside)}`, `${opener}\n${inside}`.length] as const;
    for (const [doc, at] of [
      fenced('```js', ''),
      fenced('~~~', ''),
      fenced('> ```', '> '),
      [`---\ntitle: T\n---\n\n\`\`\`\n${code}`, '---\ntitle: T\n---\n\n```\n'.length],
      // In an item, in an item in a quote, in a quote in an item, a nested item and an ordered one.
      fenced('- ```', '  '),
      fenced('> - ```', '>   '),
      fenced('- > ```', '  > '),
      fenced('- - ```', '    '),
      fenced('1. ```', '   '),
      [`* * *\n${'Text, '.repeat(20_000)}\n`, 0],
      // An empty fence takes no text: the paragraph after it.
      [`\`\`\`\n\`\`\`\n\n${'Text, '.repeat(20_000)}\n`, '```\n```\n\n'.length],
    ] as const) {
      expect(doc.length).toBeGreaterThan(OPENING_CHARS);
      const place = openingCaret(stateOf(doc));
      expect(place, doc.slice(0, 20)).toBe(at);
      // A letter typed there, read by Markdown: the same blocks, with the letter at the start of the
      // code's first line (or of the paragraph's), and nothing else changed.
      const head = doc.slice(0, 300);
      const typed = readAs(`${head.slice(0, place)}Q${head.slice(place)}`);
      const want = doc.includes('let a') ? /<code[^>]*>Qlet a = 1;\n/ : /<p>QText, /;
      // A rule takes no text: typed at its start, the letter makes it text, never an item.
      if (doc.startsWith('* * *')) {
        expect(typed).not.toContain('<li>');
        continue;
      }
      expect(typed, doc.slice(0, 20)).toMatch(want);
      expect(typed.replace('Q', ''), doc.slice(0, 20)).toBe(readAs(head));
    }
  });

  it(
    'past the cap, a letter typed in a fence in a container is code, Track Changes off and on',
    {
      timeout: 60_000,
    },
    () => {
      const code = 'let a = 1;\n'.repeat(4_000);
      for (const [opener, inside] of [
        ['- ```', '  '],
        ['> - ```', '>   '],
        ['- > ```', '  > '],
        ['- - ```', '    '],
        ['1. ```', '   '],
      ]) {
        // Closed: with Track Changes on, a keystroke in an item's unclosed fence is dropped at any
        // size, the caret's place aside (filed apart from this).
        const doc = `${opener}\n${code.replace(/^/gm, inside!)}${inside!}\`\`\`\n`;
        expect(doc.length).toBeGreaterThan(OPENING_CHARS);
        for (const tracking of [false, true]) {
          const editor = mount(doc, tracking);
          typeAtOpening(editor, 'Q');
          // One more than the file's 300: the letter is in it.
          const text = newestView(editor.getDoc()).text.slice(0, 301);
          const read = readAs(text);
          expect(read, `${opener} ${tracking}`).toMatch(/<code[^>]*>Qlet a = 1;\n/);
          expect(read.replace('Q', ''), `${opener} ${tracking}`).toBe(readAs(doc.slice(0, 300)));
        }
      }
    },
  );

  it('reads a fence or an HTML block across its blank lines: past the cap, none is parsed', () => {
    const lines = `${'some text in it\n'.repeat(39)}\n`;
    for (const [open, close] of [
      ['<pre>', '</pre>'],
      ['<!--', '-->'],
      ['```', '```'],
    ]) {
      // The parse finishes the block whatever it is asked: the cap counts it whole.
      const state = stateOf(`${open}\n${lines.repeat(250)}${close}\n\nText.\n`);
      expect(tooLong(state, 0, 0), open).toBe(true);
      // By the first line: at its start, and a fence's on the code's first line.
      expect(openingCaret(state), open).toBe(open === '```' ? '```\n'.length : 0);
      // Short, it is read, and the caret passes it for the paragraph's text (code takes it).
      const short = `${open}\n${lines.repeat(3)}${close}\n\nText.\n`;
      expect(tooLong(stateOf(short), 0, 0), open).toBe(false);
    }
  });

  it('a block that ends at the cap, then the file’s last line break, is read', () => {
    // A rule passed over, then a paragraph whose last line ends at the cap: the parse reads it,
    // and the caret is at its text (past the cap, the first line's markers would put it at 0).
    const head = '***\n\n';
    const body = 'word '.repeat(30_000).slice(0, OPENING_CHARS - head.length - 1);
    const doc = `${head}${body}.\n`;
    expect(doc.length).toBe(OPENING_CHARS + 1);
    expect(openingCaret(stateOf(doc))).toBe(head.length);
  });

  /** A file whose first blocks take no text (a rule, HTML, display math, definitions, an alert's
   * head alone), padded to end `room` characters short of the cap, then a paragraph. */
  const passedOver = (room: number) => {
    const head = '***\n\n<div>\n';
    const tail = '</div>\n\n$$\nx^2\n$$\n\n[a]: https://example.org\n\n> [!NOTE]\n\nText.\n';
    const line = 'Some words inside the div, on a line of their own.\n';
    let pad = '';
    while (head.length + pad.length + line.length + tail.length <= OPENING_CHARS - room)
      pad += line;
    return head + pad + tail;
  };

  it('opens at the same place however slow the machine: the place depends on the text alone', () => {
    const under = passedOver(10);
    const over = passedOver(-200);
    expect(under.length).toBeLessThanOrEqual(OPENING_CHARS);
    expect(over.length).toBeGreaterThan(OPENING_CHARS);
    const stateOf = (doc: string) =>
      mount('').view.state.update({ changes: { from: 0, insert: doc } }).state;
    const fast = [openingCaret(stateOf(under)), openingCaret(stateOf(over))];
    // Past the five blocks that take no text, in the paragraph; past the cap, by the first line.
    expect(fast).toEqual([under.indexOf('Text.'), 0]);
    // A clock that jumps a second at every reading: no limit of time is met, nothing changes.
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 1000));
    expect([openingCaret(stateOf(under)), openingCaret(stateOf(over))]).toEqual(fast);
    vi.restoreAllMocks();
  });
});
