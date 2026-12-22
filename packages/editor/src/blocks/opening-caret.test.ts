// @vitest-environment happy-dom
// Where the caret is when a file opens (#2229): at the start of the first block's text, past its
// markers, in every view but Plain, which opens at the file's start.
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewMode } from '../api.ts';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { openingCaret } from './opening-caret.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(doc: string, tracking = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(createEditor(parent, { doc, author: ada, tracking }));
  mounted.push(editor);
  return editor;
}

/** The file with `‸` where the caret opens, in `mode`. */
function opening(doc: string, mode: ViewMode = 'clean'): string {
  const editor = mount(doc);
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

  it('is at the start of a rule, a picture and an empty file, as before', () => {
    expect(opening('---\n\nText.\n')).toBe('‸---\n\nText.\n');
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
