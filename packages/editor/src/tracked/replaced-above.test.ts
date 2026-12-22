// @vitest-environment happy-dom
// A block that became another kind of block, written as one replacement with its opener alone on
// its line above the new block (#2187): the old block is drawn struck above the new one, with the
// look of what it was (docs/design.md, "Deleted blocks show as blocks"), not as struck source on
// the new block's line, with the caret in the new block or away from it.
import { forceParsing } from '@codemirror/language';
import { applyChanges, suggestReplaceAsOne } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript } from '../blocks/script.ts';
import { struckStats } from './decorations.ts';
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
const struckTexts = (editor: Editor) =>
  [...editor.view.contentDOM.querySelectorAll('.rl-struck')].map((el) => el.textContent);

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
  it('an agent rewriting one old paragraph: no struck block', () => {
    const doc = rewrite('Intro.\n\nOld one here.\n\nAfter.\n', 'Old one here.', 'Fresh text.');
    const editor = load(doc, doc.indexOf('After'));
    expect(editor.view.contentDOM.querySelector('.rl-struck'), doc).toBeNull();
    expect(editor.view.contentDOM.querySelector('.cm-line .rl-del'), doc).not.toBeNull();
  });

  // The owner's answer on #2187: an agent's join of blocks is one replacement of the whole blocks,
  // which is drawn as its old paragraphs struck above the new one.
  it.each([
    ['two', 'Intro.\n\nOld one.\n\nOld two.\n\nAfter.\n', 'Old one.\n\nOld two.', 'New words.', 2],
    [
      'three',
      'Intro.\n\nOld one here.\n\nOld two here.\n\nOld three text.\n\nAfter.\n',
      'Old one here.\n\nOld two here.\n\nOld three text.',
      'Fresh three text.',
      3,
    ],
    // Starting mid-block too: the agent keeps the first words.
    [
      'two, kept start',
      'Intro.\n\nKeep one.\n\nOld two.\n\nAfter.\n',
      'Keep one.\n\nOld two.',
      'Keep new.',
      2,
    ],
  ] as const)(
    'an agent merging %s old paragraphs into one: the old paragraphs struck above',
    (_, text, old, added, count) => {
      const doc = rewrite(text, old, added);
      const editor = load(doc, doc.indexOf('After'));
      expect(editor.view.contentDOM.querySelectorAll('.rl-struck'), doc).toHaveLength(count);
      expect(editor.view.contentDOM.querySelector('.cm-line .rl-del'), doc).toBeNull();
    },
  );

  it('old text that ends mid-paragraph, under a lone opener, stays inline', () => {
    // Hand-written in the agent's shape: one and a half paragraphs, then the rest of the second.
    const doc = withLedger(
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld-->\n\nNew<!--/k3x9--> two.\n\nAfter.',
    );
    const editor = load(doc, doc.indexOf('After'));
    expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
    expect(page(editor)).toContain('Old one. OldNew two. [del:Old one. Old]');
  });

  // Hard-wrapped paragraphs (#2201's second look): a line's end inside a paragraph is no block's
  // end. Each file is what the writer named writes, and each is drawn struck in the line, as at the
  // Epic, with LF and with CRLF: the original (every change rejected) reads the old text with the
  // line after it, or the line before it, as one paragraph.
  const MID = {
    'the agent: the closer ends its line, the paragraph goes on':
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld two first-->\n\nFresh<!--/k3x9-->\ntwo second.\n\nAfter.',
    'keys: a selection to the line’s end':
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld two first-->\n\nNew<!--/k3x9-->\ntwo second.\n\nAfter.',
    'keys: a selection through the line break (Shift+↓)':
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld two first\\n-->\n\nNew<!--/k3x9-->two second.\n\nAfter.',
    'keys, in a list item':
      '- Intro.\n\n  <!--sub k3x9 Old one.\\n\\n  Old two first\\n  -->\n\n  New<!--/k3x9-->two second.\n\nAfter.',
    'keys, in a quote':
      '> Intro.\n>\n> <!--sub k3x9 Old one.\\n>\\n> Old two first\\n> -->\n>\n> New<!--/k3x9-->two second.\n\nAfter.',
    'keys, in a quote whose next line is lazy':
      '> Intro.\n>\n> <!--sub k3x9 Old one.\\n>\\n> Old two first\\n-->\n>\n> New<!--/k3x9-->two second.\n\nAfter.',
    'hand-written, in a quote':
      '> Intro.\n>\n> <!--sub k3x9 Old one.\\n>\\n> Old quote line\\n-->\n>\n> New<!--/k3x9-->quote rest.\n\nAfter.',
    'hand-written, the first line of a two-line paragraph':
      'Intro.\n\n<!--sub k3x9 Old first line\\n-->\n\nNew<!--/k3x9-->\nsecond line.\n\nAfter.',
    // The other end: an opener alone on a line inside a paragraph (no writer makes it).
    'hand-written, an opener under a line of the same paragraph':
      'Intro.\n\nFirst line\n<!--sub k3x9 Old one.\\n\\nOld two.\\n-->\nNew line<!--/k3x9-->\n\nAfter.',
  };
  for (const [eol, name] of [
    ['\n', 'LF'],
    ['\r\n', 'CRLF'],
  ] as const) {
    it.each(Object.entries(MID))(`%s: struck in the line (${name})`, (_, body) => {
      const doc = withLedger(body, eol);
      const editor = load(doc, doc.indexOf('After'));
      expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
      expect(editor.view.contentDOM.querySelector('.cm-line .rl-del')).not.toBeNull();
    });
  }

  // And what is whole blocks in the original is still drawn as blocks, a blank line or a block
  // after it: the old text ending in a line break with a blank line after the closer, and the
  // closer ending its line before a blank line.
  it.each([
    [
      'ending in a line break',
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld two.\\n-->\n\nNew<!--/k3x9-->\n\nAfter.',
    ],
    [
      'the closer ending its line',
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld two.-->\n\nNew<!--/k3x9-->\n\nAfter.',
    ],
    [
      'a heading after it',
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld two.\\n-->\n\nNew<!--/k3x9-->\n# After.',
    ],
  ])('two whole old paragraphs, %s: struck blocks above', (_, body) => {
    const doc = withLedger(body);
    const editor = load(doc, doc.indexOf('After'));
    expect(struckTexts(editor)).toEqual(['Old one.', 'Old two.']);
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
    ['- # #', '•# #'],
  ])('a deleted item %j is a struck item', (item, drawn) => {
    const doc = withLedger(`Before.\n\n<!--del k3x9 ${item}\\n\\n-->\nAfter.`);
    const editor = load(doc, doc.indexOf('After'));
    expect(page(editor)).toEqual(['Before.', `~${drawn}~ rl-li`, 'After.']);
  });

  // One block whose old text has a line of `>` alone in it (a quote of two paragraphs) is one
  // block still: a rewrite of it, a blank line under the opener, stays struck in its block.
  it('a quote of two paragraphs rewritten whole, a blank line under the opener, stays struck in its block', () => {
    const doc = withLedger(
      '<!--sub k3x9 > Old a.\\n>\\n> Old b.-->\n\nNew words.<!--/k3x9-->\n\nAfter.',
    );
    const editor = load(doc, doc.indexOf('After'));
    expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
  });

  // Old text that leaves a quote or an item's own paragraph (#2201's third review): whole blocks
  // or not, a block drawn in the opener's quote, or out of its item, would be one it never was, so
  // each stays struck in the line, as at the Epic. Each file is what the keys write.
  it.each([
    [
      'a quote and the paragraph after it',
      'Intro.⏎⏎> [A quoted remark here.⏎⏎My reply to it.]⏎⏎After.',
    ],
    [
      'a two-line quote and the paragraph after it',
      'Intro.⏎⏎> [A quoted remark⏎> here.⏎⏎My reply to it.]⏎⏎After.',
    ],
    ['the last paragraph of a quote and the one after', '> q one⏎>⏎> [q three⏎⏎After.]⏎⏎End.'],
    // An item whose code, after a blank line, is still its own (#2273's review's shape): the window
    // the original is read in reaches it.
    [
      'paragraphs and an item without its later code',
      '[para⏎    not code⏎⏎    code⏎⏎- item]⏎⏎      item code⏎⏎After.',
    ],
    [
      'an item’s own paragraph, the next item and a paragraph',
      '- item one⏎⏎  [item para⏎- item two⏎⏎After.]⏎⏎End.',
    ],
  ])('%s, replaced by keys: struck in the line', (_, doc) => {
    const result = runScript(
      { name: doc, doc, keys: [{ type: 'New' }], tc: true, expect: {}, ids: ['k3x9'] },
      { light: true },
    );
    const editor = load(result.file, 0);
    expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
    expect(editor.view.contentDOM.querySelector('.cm-line .rl-del')).not.toBeNull();
  });

  // Each item drawn with the number the page showed: a list written all `1.` (#2273's review).
  it('draws a list written all 1. with the numbers it showed', () => {
    const doc = withLedger(
      'One.\n\n<!--sub k3x9 1. a\\n1. b\\n1. c-->\nNew text.<!--/k3x9-->\n\nAfter.',
    );
    const editor = load(doc, doc.indexOf('After'));
    expect(struckTexts(editor)).toEqual(['1.a', '2.b', '3.c']);
  });

  // The window the original is read in starts where the parse's top-level block does (#2287's
  // review): a line at the left edge after a blank line may be inside an HTML block that runs across
  // blank lines, or be the next item of a loose list. Neither is a block's start.
  const HTML_KINDS = [
    ['<pre>', '</pre>'],
    ['<script>', '</script>'],
    ['<style>', '</style>'],
    ['<textarea>', '</textarea>'],
    ['<?php', '?>'],
    ['<!DOCTYPE html', '>'],
    ['<![CDATA[', ']]>'],
  ];
  for (const [eol, name] of [
    ['\n', 'LF'],
    ['\r\n', 'CRLF'],
  ] as const) {
    it.each(HTML_KINDS)(
      `a list replaced inside %s … %s stays in the line (${name})`,
      (open, close) => {
        const doc = withLedger(
          `${open}\n\nTop\n\n<!--sub k3x9 - a\\n- b-->\nPara<!--/k3x9-->\n\n${close}\n\nAfter.`,
          eol,
        );
        const editor = load(doc, doc.indexOf('After'));
        expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
      },
    );
  }
  it('a list replaced after 30 items of a loose list is no guess at its numbers', () => {
    const doc = withLedger(
      `${'1. i\n\n'.repeat(30)}<!--sub k3x9 1. a\\n1. b-->\nPara<!--/k3x9-->\n\nAfter.`,
    );
    const editor = load(doc, doc.indexOf('After'));
    expect(struckTexts(editor)).not.toContain('2.a');
    expect(struckTexts(editor).filter((text) => /^\d/.test(text ?? ''))).toEqual(
      struckTexts(editor).length ? ['31.a', '32.b'] : [],
    );
  });

  // A count, not a time (#2287's review): a file of thousands of such replacements reads the
  // original for at most 200 of them in a drawing, on load and on a keystroke, more than its cache
  // holds; the rest stay struck in the line.
  it('reads the original for at most 200 replacements a drawing', () => {
    const ids = Array.from({ length: 1500 }, (_, i) =>
      [i % 10, Math.floor(i / 10) % 10, Math.floor(i / 100) % 10, Math.floor(i / 1000)]
        .map((d) => 'bcdfghjkmn'[d])
        .join(''),
    );
    const body = ids
      .map(
        (id, i) =>
          `Para ${i}.\n\n<!--sub ${id} Old ${i}.\\n\\nMore ${i}.\\n-->\n\nNew ${i}.<!--/${id}-->`,
      )
      .join('\n\n');
    const doc = `${body}\n\n<!-- redlines\nversion: 1\nmarks:\n${ids.map((id) => `  ${id}: {by: ada, at: 2026-12-22T09:30Z}`).join('\n')}\n-->\n`;
    const start = struckStats.wholeRead;
    const editor = load(doc, 0);
    expect(struckStats.wholeRead - start).toBeLessThanOrEqual(200);
    const before = struckStats.wholeRead;
    editor.view.dispatch({ changes: { from: 0, insert: 'x' } });
    expect(struckStats.wholeRead - before).toBeLessThanOrEqual(200);
    expect(editor.view.contentDOM.querySelector('.rl-struck')).not.toBeNull();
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
