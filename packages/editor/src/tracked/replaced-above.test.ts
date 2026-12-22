// @vitest-environment happy-dom
// A block that became another kind of block, written as one replacement with its opener alone on
// its line above the new block (#2187): the old block is drawn struck above the new one, with the
// look of what it was (docs/design.md, "Deleted blocks show as blocks"), not as struck source on
// the new block's line, with the caret in the new block or away from it.
import { forceParsing } from '@codemirror/language';
import { applyChanges, suggestReplaceAsOne } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript } from '../blocks/script.ts';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const withLedger = (body: string, eol = '\n') =>
  `${body}\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-12-22T09:30Z}\n-->\n`.replace(
    /\n/g,
    eol,
  );

function load(doc: string, caret: number): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, tracking: true });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  editor.view.dispatch({ selection: { anchor: caret } });
  return editor;
}

/** The page as drawn, a line per element: a struck block as `~text~` and its look, a line of the
 * text as its text, and the struck text drawn in a line of the text as `[del:…]`. */
function page(editor: Editor): string[] {
  const look = (el: Element) =>
    [...el.classList].filter((name) => /^rl-(?:li|h\d|quote)$/.test(name)).join(' ');
  return [...editor.view.contentDOM.children].flatMap((el) => {
    if (el.matches('.rl-struck-blocks')) {
      return [...el.querySelectorAll('.rl-struck')].map((block) =>
        `~${block.textContent ?? ''}~ ${look(block)}`.trimEnd(),
      );
    }
    if (!el.matches('.cm-line')) return [];
    const struck = [...el.querySelectorAll('.rl-del')].map((del) => `[del:${del.textContent}]`);
    return [[el.textContent ?? '', ...struck, look(el)].filter(Boolean).join(' ')];
  });
}

// What Backspace before the text writes, with Track Changes on (the keys' rows below).
const SETEXT_ITEM =
  '<!--sub k3x9 - Harbor log\\n  -\\-\\-\\n-->\nHarbor log\n  ---\n<!--/k3x9-->\nAfter the log.';
const ATX_ITEM = '<!--sub k3x9 - # Harbor log-->\nHarbor log<!--/k3x9-->\n\nAfter the log.';
const SETEXT_JOIN =
  '<!--sub k3x9 Harbor\\n-\\-\\-\\n\\nlog book\\n-->\n\nHarborlog book\n---\n<!--/k3x9-->\nAfter.';

describe('a block made another kind of block, its old block struck above (#2187)', () => {
  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ])('a list item made a heading by its own underline: a struck item above (%s)', (_, eol) => {
    const doc = withLedger(SETEXT_ITEM, eol);
    for (const caret of [doc.indexOf('After'), doc.indexOf(`Harbor log${eol}  ---${eol}<`) + 3]) {
      const editor = load(doc, caret);
      const drawn = page(editor);
      expect(drawn.slice(0, 2)).toEqual(['~•Harbor log~ rl-li', 'Harbor log rl-h2']);
      expect(drawn.at(-1)).toBe('After the log.');
      // No struck source on the heading's line.
      expect(editor.view.contentDOM.querySelector('.cm-line .rl-del')).toBeNull();
      const struck = editor.view.contentDOM.querySelector<HTMLElement>('.rl-struck');
      expect(struck?.dataset['mark']).toBe('k3x9');
      expect(struck?.classList.contains('rl-bar')).toBe(true);
      editor.destroy();
      open.pop();
    }
  });

  it('a list item whose text is a heading, made a paragraph: a struck item, without the marks', () => {
    const doc = withLedger(ATX_ITEM);
    expect(page(load(doc, doc.indexOf('After')))).toEqual([
      '~•Harbor log~ rl-li',
      'Harbor log',
      'After the log.',
    ]);
  });

  it('a heading and a paragraph joined into one heading: both struck above it', () => {
    const doc = withLedger(SETEXT_JOIN);
    expect(page(load(doc, doc.indexOf('After')))).toEqual([
      '~Harbor~ rl-h2',
      '~log book~',
      'Harborlog book rl-h2',
      'After.',
    ]);
  });

  // An agent's rewrite of one paragraph puts a blank line under the opener: the old text is struck
  // above the new in the same block, as before (docs/design.md), not a block of its own.
  it('a paragraph rewritten whole, a blank line under the opener, stays struck in its block', () => {
    const doc = withLedger('<!--sub k3x9 Old words.-->\n\nNew words.<!--/k3x9-->\n\nAfter.');
    const editor = load(doc, doc.indexOf('After'));
    expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
    expect(page(editor)).toContain('Old words.New words. [del:Old words.]');
  });

  // An agent's rewrite of several paragraphs as one replacement (`suggestReplaceAsOne`) is a word
  // diff: its replacements start and end mid-paragraph. None of them is whole blocks, so none is
  // drawn as blocks: no paragraph that never was (`Old`) is struck above (#2201's review).
  const agent = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };
  let byte = 0;
  const rewrite = (text: string, old: string, added: string) =>
    applyChanges(
      text,
      suggestReplaceAsOne(text, old, added, {
        author: agent,
        time: '2026-12-22T09:30Z',
        random: (n) => Uint8Array.from({ length: n }, () => (byte = (byte * 31 + 17) % 256)),
      }).changes,
    );
  it.each([
    ['one', 'Intro.\n\nOld one here.\n\nAfter.\n', 'Old one here.', 'Fresh text.'],
    ['two', 'Intro.\n\nOld one.\n\nOld two.\n\nAfter.\n', 'Old one.\n\nOld two.', 'New words.'],
    [
      'three',
      'Intro.\n\nOld one here.\n\nOld two here.\n\nOld three text.\n\nAfter.\n',
      'Old one here.\n\nOld two here.\n\nOld three text.',
      'Fresh three text.',
    ],
    // Starting mid-block too: the agent keeps the first words.
    [
      'two, kept start',
      'Intro.\n\nKeep one.\n\nOld two.\n\nAfter.\n',
      'Keep one.\n\nOld two.',
      'Keep new.',
    ],
  ])('an agent merging %s old paragraphs into one: no struck block', (_, text, old, added) => {
    const doc = rewrite(text, old, added);
    const editor = load(doc, doc.indexOf('After'));
    expect(editor.view.contentDOM.querySelector('.rl-struck'), doc).toBeNull();
    expect(editor.view.contentDOM.querySelector('.cm-line .rl-del'), doc).not.toBeNull();
  });

  it('old text that ends mid-paragraph, under a lone opener, stays inline', () => {
    // Hand-written in the agent's shape: one and a half paragraphs, then the rest of the second.
    const doc = withLedger(
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld-->\n\nNew<!--/k3x9--> two.\n\nAfter.',
    );
    const editor = load(doc, doc.indexOf('After'));
    expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
    expect(page(editor)).toContain('Old one. OldNew two. [del:Old one. Old]');
  });

  // An item whose text is a lone `#` (or `##`, `#tag`) is no heading: it is drawn as a struck item
  // with that text, as before; a heading's closing marks are none of its text.
  it.each([
    ['- #', '•#'],
    ['- ##', '•##'],
    ['- # ', '•#'],
    ['- #tag', '•#tag'],
    ['1. #', '1.#'],
    ['- # Harbor #', '•Harbor'],
  ])('a deleted item %j is a struck item', (item, drawn) => {
    const doc = withLedger(`Before.\n\n<!--del k3x9 ${item}\\n\\n-->\nAfter.`);
    const editor = load(doc, doc.indexOf('After'));
    expect(page(editor)).toEqual(['Before.', `~${drawn}~ rl-li`, 'After.']);
  });

  // The files above are what the keys write: if a writer changes, the rows above say what they draw.
  it.each([
    ['- ‸Harbor log⏎  ---⏎⏎After the log.', SETEXT_ITEM],
    ['- # ‸Harbor log⏎⏎After the log.', ATX_ITEM],
    ['Harbor⏎---⏎⏎‸log book⏎⏎After.', SETEXT_JOIN],
  ])('Backspace in %s writes the file drawn above', (doc, body) => {
    const result = runScript(
      {
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: true,
        expect: {},
        ids: ['k3x9', 'm2b4', 'p5q6', 'r7s8'],
      },
      { light: true },
    );
    const written = result.file.slice(0, result.file.indexOf('\n\n<!-- redlines'));
    // The id the writer drew, whichever of the script's it took.
    const id = /<!--sub ([a-z0-9]{4})/.exec(written)?.[1] ?? '';
    expect(written.replaceAll(id, 'k3x9')).toBe(body);
  });
});
