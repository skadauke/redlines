// @vitest-environment happy-dom
// The space between a table, a quote, a code block and an alert (#1183), in the editor's lines: a
// quote's bar is kept out of the space around it, a table under a table has a spacer, and a block
// under a Quarto callout takes its space outside the callout's box.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { baseThemeSpec } from './theme.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor on `doc`, the caret at its start (so that nothing is open), and its lines' classes. */
function linesOf(doc: string, dialect: 'gfm' | 'pandoc' = 'gfm'): Lines {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: 0 } });
  open.push(editor);
  const found: Lines = [];
  for (const el of editor.view.contentDOM.querySelectorAll('.cm-line')) {
    found.push({ text: (el.textContent ?? '').trim(), classes: [...el.classList] });
  }
  return Object.assign(found, {
    get: (text: string) => found.find((line) => line.text === text)?.classes,
    withClass: (name: string) => found.find((line) => line.classes.includes(name))?.classes,
  });
}

type Lines = { text: string; classes: string[] }[] & {
  get?: (text: string) => string[] | undefined;
  withClass?: (name: string) => string[] | undefined;
};

describe('the space around a quote', () => {
  const spec = baseThemeSpec as Record<string, Record<string, string>>;

  it('keeps the quote’s bar out of the space above it and the space below it', () => {
    for (const kind of ['block', 'h1', 'heading']) {
      expect(spec[`.cm-line.rl-quote.rl-space-${kind}`]?.['clipPath']).toContain('--rl-clip-top');
    }
    for (const kind of ['block', 'h1', 'heading', 'item', 'loose']) {
      expect(spec[`.cm-line.rl-quote.rl-space-${kind}-below`]?.['clipPath']).toContain(
        '--rl-clip-bottom',
      );
    }
    // The space between a quote's paragraphs is inside it: the bar goes on.
    expect(spec['.cm-line.rl-quote.rl-space-loose']).toBeUndefined();
  });

  it('gives a quote under a paragraph and a code block under a quote their space', () => {
    const lines = linesOf('Text.\n\n> Quoted.\n\n```js\ncode\n```\n');
    expect(lines.get!('Quoted.')).toEqual(expect.arrayContaining(['rl-quote', 'rl-space-block']));
    // The code block is boxed: the quote's last line takes the space, below its text.
    expect(lines.get!('Quoted.')).toContain('rl-space-block-below');
  });
});

describe('a table under a table', () => {
  it('has the space above its first row, in its box, and no block between the two (#1875)', () => {
    const table = '| a | b |\n| - | - |\n| 1 | 2 |\n';
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: `${table}\n${table}\n\nText.\n`,
      author,
      dialect: 'gfm',
    });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
    // A block between them stood in a box of its own with no line in it, which CodeMirror left
    // out when it measured the lines drawn from there on (`scroll-steady.spec.ts`).
    const spaced = [...editor.view.contentDOM.querySelectorAll('.rl-space-block-table')];
    expect(spaced.map((line) => line.textContent)).toEqual(['ab']);
    expect(spaced[0]!.matches('.rl-tbl > .cm-line.rl-th')).toBe(true);
    const tables = [...editor.view.contentDOM.querySelectorAll('.rl-tbl')];
    expect(tables.map((table) => table.querySelectorAll('.rl-trow').length)).toEqual([2, 2]);
    expect(tables[1]!.contains(spaced[0]!)).toBe(true);
  });
});

describe('a block under a Quarto callout (#1183)', () => {
  const CALLOUT = '::: {.callout-note}\n## A note\n\nSays something.\n:::\n\n';

  it('puts an alert’s space outside the callout’s box, on the alert’s first line', () => {
    const lines = linesOf(`${CALLOUT}> [!NOTE]\n> An alert.\n`, 'pandoc');
    expect(lines.get!('Note')).toEqual(
      expect.arrayContaining(['rl-callout-first', 'rl-space-block-apart']),
    );
  });

  it('puts a code block’s space outside the box too', () => {
    const lines = linesOf(`${CALLOUT}\`\`\`js\ncode\n\`\`\`\n`, 'pandoc');
    const first = lines.withClass!('rl-codeblock-first');
    expect(first).toContain('rl-space-block-apart');
  });

  it('puts a table’s space on the callout’s last line, clipped out of the tint', () => {
    const lines = linesOf(`${CALLOUT}| a | b |\n| - | - |\n| 1 | 2 |\n`, 'pandoc');
    const last = lines.withClass!('rl-callout-last');
    expect(last).toContain('rl-space-block-clip');
  });

  it('does nothing to a paragraph under it, whose own space is outside the box', () => {
    const lines = linesOf(`${CALLOUT}After.\n`, 'pandoc');
    expect(lines.get!('After.')).toContain('rl-space-block');
    const last = lines.withClass!('rl-callout-last');
    expect(last).not.toContain('rl-space-block-clip');
    expect(last).not.toContain('rl-space-block-below');
  });
});

describe('a tight task list', () => {
  /** The space classes of each line, in order. */
  const spaces = (doc: string) =>
    linesOf(doc).map((line) => line.classes.filter((name) => name.startsWith('rl-space-')));
  /** `doc` with every list marker `- ` or `1. ` made a task's. */
  const tasks = (doc: string) => doc.replace(/^(\s*(?:> )?\s*(?:-|\d+\.) )/gm, '$1[ ] ');

  // Task items were no leaf blocks before #2076, and a task list had no space at all: none above
  // it, none between its items. It is spaced exactly as the same list with bullets.
  const shapes: Record<string, string> = {
    'after a paragraph': 'Text.\n\n- one\n- two\n- three\n\nAfter.\n',
    numbered: 'Text.\n\n1. one\n2. two\n3. three\n\nAfter.\n',
    nested: 'Text.\n\n- one\n  - one a\n  - one b\n- two\n\nAfter.\n',
    'in a quote': 'Text.\n\n> Quoted.\n>\n> - one\n> - two\n> - three\n\nAfter.\n',
    'with a pending change on an item':
      'Text.\n\n- one\n- <!--ins a1b2-->two<!--/a1b2-->\n- three\n\nAfter.\n',
  };
  for (const [name, doc] of Object.entries(shapes)) {
    it(`is spaced as the same list with bullets: ${name}`, () => {
      const bullets = spaces(doc);
      expect(bullets.flat()).toContain('rl-space-item');
      expect(spaces(tasks(doc))).toEqual(bullets);
    });
  }
});
