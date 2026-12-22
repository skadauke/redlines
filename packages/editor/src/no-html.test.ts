// @vitest-environment happy-dom
// @whole-tree: reads an installed package's source, which changes with the lockfile
// The editor as a bundle without the HTML grammar has it (the website's embed): no-html.ts in place
// of `@codemirror/lang-html`. A document's HTML is read by Markdown's parse alone, and drawn and
// edited as it is with the grammar.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { forceParsing, syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type EditorOptions } from './index.ts';
import * as standIn from './no-html.ts';

vi.mock('@codemirror/lang-html', () => import('./no-html.ts'));

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, ...options });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editors.push(editor);
  return editor;
}

/** The names of the nodes around `pos`, innermost first, as a reader of the tree meets them. */
function around(editor: Editor, pos: number): string[] {
  const names: string[] = [];
  for (
    let node: ReturnType<typeof syntaxTree>['topNode'] | null = syntaxTree(
      editor.view.state,
    ).resolveInner(pos, 1);
    node;
    node = node.parent
  ) {
    names.push(node.name);
  }
  return names;
}

/** Types a key as the browser does: the input handlers first, and the text as it is otherwise. */
function key(editor: Editor, text: string): void {
  const { view } = editor;
  const { from, to } = view.state.selection.main;
  const insert = () =>
    view.state.update({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      userEvent: 'input.type',
    });
  const handled = view.state
    .facet(EditorView.inputHandler)
    .some((handler) => handler(view, from, to, text, insert));
  if (!handled) view.dispatch(insert());
}

const BLOCK =
  '<p align="center">\n<b>Bold</b> and <!-- a note --> <a href="https://x.dev">a link</a>\n</p>';
const DOC = [
  '# Title',
  BLOCK,
  'Water is H<sub>2</sub>O, <span class="a">said</span> <!-- aside --> twice.<br>',
  '<!-- a comment --> and text after it',
  '<img src="a.png" width="40">',
  '<script>\n// not read\nlet a = 1;\n</script>',
  'After.',
].join('\n\n');

describe('the editor without the HTML grammar', () => {
  it('reads HTML by the Markdown parse alone', () => {
    const editor = load(DOC);
    // Under a block of HTML is the parse of nothing, as under a block that is only a comment
    // with the grammar (html-comments.ts): a node with no name, and no other.
    for (const inside of ['Bold', 'a note', 'not read']) {
      expect(around(editor, DOC.indexOf(inside)), inside).toEqual(['', 'HTMLBlock', 'Document']);
    }
    expect(around(editor, DOC.indexOf('and text after'))).toEqual(['', 'CommentBlock', 'Document']);
    // Every name in the tree, at every position, is Markdown's or the editor's own.
    const grammar = /^(?:Element|OpenTag|CloseTag|TagName|Attribute\w*|Text|Script|StyleSheet)$/;
    for (let pos = 0; pos <= DOC.length; pos++) {
      expect(around(editor, pos).filter((name) => grammar.test(name))).toEqual([]);
    }
  });

  it('draws a block of HTML, and the tags in a line', () => {
    const editor = load(DOC, { view: 'redlines' });
    const block = editor.view.contentDOM.querySelector('.rl-html-block');
    expect(block?.querySelector('b')?.textContent).toBe('Bold');
    expect(block?.querySelector('a')?.getAttribute('href')).toBe('https://x.dev');
    expect(editor.view.contentDOM.querySelector('.rl-sub')?.textContent).toBe('2');
  });

  it('writes a typed tag as it was typed, tracked or not', () => {
    for (const tracking of [false, true]) {
      const editor = load('Text.\n\n<div', { tracking });
      editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
      key(editor, '>');
      // No closing tag is written with it, which the grammar's own key does with tracking off.
      const { text, ledgerRange } = editor.getParsed();
      const body = ledgerRange ? text.slice(0, ledgerRange.from).trimEnd() : text;
      expect(body.replace(/<!--(?:ins \w+|\/\w+)-->/g, ''), `tracking ${tracking}`).toBe(
        'Text.\n\n<div>',
      );
    }
  });

  it('colors Plain from the Markdown parse', () => {
    const editor = load(DOC, { view: 'raw' });
    const gray = [...editor.view.contentDOM.querySelectorAll('.rl-tok-comment')].map(
      (mark) => mark.textContent,
    );
    // A comment in a paragraph is gray. One in a block of HTML, or at the start of its own block,
    // is the block's text, as the ledger is with the grammar.
    expect(gray).toEqual(['<!-- aside -->']);
  });
});

describe('the stand-in', () => {
  it('has every name @codemirror/lang-markdown imports from the HTML package', () => {
    // The package's module build, beside the one `require` finds.
    const main = createRequire(import.meta.url).resolve('@codemirror/lang-markdown');
    const source = readFileSync(join(dirname(main), 'index.js'), 'utf8');
    const names = [
      ...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@codemirror\/lang-html['"]/g),
    ].flatMap((found) => found[1]!.split(',').map((name) => name.trim().split(/\s+as\s+/)[0]!));
    expect(names).toContain('html');
    // And no other way of importing it, which this test would not read.
    expect(source.match(/@codemirror\/lang-html/g)).toHaveLength(1);
    for (const name of names) expect(Object.keys(standIn)).toContain(name);
  });

  it('is a language that reads nothing, and an extension that adds nothing', () => {
    const language = standIn.html();
    const tree = language.language.parser.parse('<p>some <b>HTML</b></p>');
    expect(tree.length).toBe(23);
    expect(tree.topNode.firstChild).toBeNull();
    expect(language.support).toEqual([]);
    expect(language.extension).toEqual([]);
    expect(standIn.htmlCompletionSource()).toBeNull();
  });
});
