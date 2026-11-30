// @vitest-environment happy-dom
// A selection leaves what it covers drawn (#1571): the marks of a heading, bold or a link, the TeX
// of a formula and the source of a chip stay hidden, as they are away from the caret. Only a caret
// in an element, or a selection made inside it, shows its source.

import { selectCharLeft, selectCharRight } from '@codemirror/commands';
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const engine = {
  renderToString: (tex: string, options?: { displayMode?: boolean }) =>
    `<math data-display="${options?.displayMode ? 1 : 0}"><mi>${tex}</mi></math>`,
};

/** Every kind of element that has marks or a source, between two plain paragraphs. */
const TEXT = [
  '---',
  'title: A title',
  '---',
  '',
  '# Heading one',
  '',
  '## Heading two',
  '',
  'Setext heading',
  '--------------',
  '',
  'Plain first paragraph.',
  '',
  'The **bold** word, *slanted* and ~~struck~~ words, `code`, a [link](https://example.com), <https://example.com/auto>, \\* an escape, &amp; an entity, H~2~O and x^2^.',
  '',
  '> A quote',
  '',
  '> [!NOTE]',
  '> An alert.',
  '',
  '```js',
  'let x = 1;',
  '```',
  '',
  '---',
  '',
  'An inline formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:',
  '',
  '$$ E = mc^2 $$ {#eq-mass}',
  '',
  'See @eq-mass and [@knuth1984].',
  '',
  '## Heading with attributes {#sec-attributes}',
  '',
  '::: {.callout-note}',
  'A Quarto callout.',
  ':::',
  '',
  '::: {.column width="50%"}',
  'In a div.',
  ':::',
  '',
  'Plain last paragraph.',
  '',
].join('\n');

/** The kinds a table, a list, a task and HTML draw. */
const BLOCKS = [
  'Plain first paragraph.',
  '',
  '| One | Two |',
  '| --- | --- |',
  '| **bold** | `code` |',
  '',
  '- A bullet with **bold**',
  '- [x] A task',
  '',
  '1. A number',
  '',
  'Some <kbd>Ctrl</kbd> and <sub>sub</sub> and <!-- a comment --> done.',
  '',
  'Plain last paragraph.',
  '',
].join('\n');

async function editorOf(doc: string, anchor: number, head = anchor): Promise<Editor> {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    dialect: 'pandoc',
    math: () => Promise.resolve(engine),
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // The formulas are drawn once the engine is loaded.
  const formulas = doc.includes('$') ? 2 : 0;
  for (let i = 0; i < 100 && editor.view.dom.querySelectorAll('.rl-math').length < formulas; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  editor.view.dispatch({ selection: { anchor, head } });
  return editor;
}

const shown = (editor: Editor) => editor.view.contentDOM.textContent ?? '';

/** Where `text` is in `doc`. */
function at(doc: string, text: string): number {
  const start = doc.indexOf(text);
  if (start < 0) throw new Error(`no ${text}`);
  return start;
}

describe('a selection across blocks leaves them drawn (#1571)', () => {
  const ABOVE = at(TEXT, 'Plain first') + 3;
  const BELOW = at(TEXT, 'Plain last') + 3;

  it('draws what a caret in plain text draws: no mark, no TeX, no source of a chip', async () => {
    const apart = shown(await editorOf(TEXT, ABOVE));
    // The baseline hides every mark.
    for (const raw of [
      '---',
      '# Heading',
      '## Heading',
      '**',
      '~~',
      '`',
      '](',
      '<https',
      '\\*',
      '&amp;',
      '~2~',
      '^2^',
      '> ',
      '[!NOTE]',
      '$',
      '{#eq-mass}',
      '@eq-mass',
      '[@knuth',
      '{#sec-attributes}',
      ':::',
      '{.callout',
      '{.column',
    ]) {
      expect(apart, raw).not.toContain(raw);
    }
    expect(apart).toContain('Heading one');
    expect(apart).toContain('E = mc^2');
    // The selection is across the blocks from the start, to the end, or from one plain paragraph to
    // another, in either direction.
    for (const [anchor, head] of [
      [0, TEXT.length],
      [TEXT.length, 0],
      [ABOVE, BELOW],
      [BELOW, ABOVE],
      [0, BELOW],
      [ABOVE, TEXT.length],
    ] as const) {
      const selected = await editorOf(TEXT, anchor, head);
      expect(shown(selected), `selection ${anchor}–${head}`).toBe(apart);
    }
  }, 60_000);

  it('draws a table, a list, a task and HTML the same', async () => {
    const above = at(BLOCKS, 'Plain first') + 3;
    const below = at(BLOCKS, 'Plain last') + 3;
    const apart = shown(await editorOf(BLOCKS, above));
    for (const raw of ['**', '`', '<kbd>', '<sub>', '<!--']) {
      expect(apart, raw).not.toContain(raw);
    }
    for (const [anchor, head] of [
      [0, BLOCKS.length],
      [above, below],
      [below, above],
    ] as const) {
      const selected = await editorOf(BLOCKS, anchor, head);
      expect(shown(selected), `selection ${anchor}–${head}`).toBe(apart);
    }
  }, 60_000);

  it('keeps the formulas and the chips drawn', async () => {
    const selected = await editorOf(TEXT, ABOVE, BELOW);
    const boxes = [...selected.view.dom.querySelectorAll('.rl-math')];
    expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual([
      'a^2 + b^2 = c^2',
      'E = mc^2',
    ]);
    expect(selected.view.dom.querySelectorAll('.rl-xref, .rl-cite')).toHaveLength(2);
  });

  it('puts a display formula in the selection’s band, as the blocks around it are', async () => {
    const whole = (editor: Editor) => editor.view.dom.querySelectorAll('.rl-math.rl-sel-whole');
    // The selection covers the formula's block and more: it is drawn in a band, and the
    // browser's tint is taken off it.
    expect(whole(await editorOf(TEXT, ABOVE, BELOW))).toHaveLength(1);
    expect(whole(await editorOf(TEXT, 0, TEXT.length))).toHaveLength(1);
    // A caret, a selection in the paragraph above it or a selection of the block alone has no band.
    const from = at(TEXT, '$$ E = mc^2');
    expect(whole(await editorOf(TEXT, ABOVE))).toHaveLength(0);
    expect(whole(await editorOf(TEXT, ABOVE, at(TEXT, 'stands alone')))).toHaveLength(0);
    expect(
      whole(await editorOf(TEXT, from, from + '$$ E = mc^2 $$ {#eq-mass}'.length)),
    ).toHaveLength(0);
  }, 60_000);
});

/** The elements, by their source in `TEXT`, and the mark that shows when their source does. */
const ELEMENTS = [
  { name: 'a bold phrase', source: '**bold**', raw: '**bold**' },
  { name: 'italics', source: '*slanted*', raw: '*slanted*' },
  { name: 'strikethrough', source: '~~struck~~', raw: '~~struck~~' },
  { name: 'inline code', source: '`code`', raw: '`code`' },
  { name: 'a link', source: '[link](https://example.com)', raw: '](https://example.com)' },
  { name: 'an autolink', source: '<https://example.com/auto>', raw: '<https://' },
  { name: 'an escape', source: '\\*', raw: '\\*' },
  { name: 'an entity', source: '&amp;', raw: '&amp;' },
  { name: 'a subscript', source: '~2~', raw: 'H~2~O' },
  { name: 'a superscript', source: '^2^', raw: 'x^2^' },
  { name: 'an inline formula', source: '$a^2 + b^2 = c^2$', raw: '$a^2' },
  { name: 'a display formula', source: '$$ E = mc^2 $$ {#eq-mass}', raw: '$$ E' },
  { name: 'a cross-reference', source: '@eq-mass', raw: '@eq-mass' },
  { name: 'a citation', source: '[@knuth1984]', raw: '[@knuth1984]' },
  { name: 'the attributes of a heading', source: '{#sec-attributes}', raw: '{#sec-attributes}' },
] as const;

describe('an element a selection covers, or reaches from beside it', () => {
  it.each(ELEMENTS)(
    'stays drawn: $name',
    async ({ source, raw }) => {
      const from = at(TEXT, source);
      const to = from + source.length;
      // The element alone, with a character on each side, from inside it to beyond it and from
      // before it to inside it: none of them is a selection made in its source.
      for (const [anchor, head] of [
        [from, to],
        [to, from],
        [from - 1, to + 1],
        [from + 1, to + 2],
        [from - 2, from + 1],
      ] as const) {
        const editor = await editorOf(TEXT, anchor, head);
        expect(shown(editor), `selection ${anchor}–${head}`).not.toContain(raw);
      }
    },
    60_000,
  );

  it.each(ELEMENTS)(
    'shows its source for a caret in it: $name',
    async ({ source, raw }) => {
      const from = at(TEXT, source);
      for (const caret of [from, from + 2, from + source.length]) {
        const editor = await editorOf(TEXT, caret);
        expect(shown(editor), `caret at ${caret}`).toContain(raw);
      }
    },
    60_000,
  );

  it.each([
    ['a bold phrase', '**bold**', 'bol'],
    ['a link', '[link](https://example.com)', 'ink'],
    ['an inline formula', '$a^2 + b^2 = c^2$', '2 + b'],
    ['a citation', '[@knuth1984]', 'knuth'],
  ])('shows its source for a selection made inside it: %s', async (_, source, inner) => {
    const from = at(TEXT, source) + source.indexOf(inner);
    const editor = await editorOf(TEXT, from, from + inner.length);
    expect(shown(editor)).toContain(source);
  });
});

describe('the lines of a block that a selection covers', () => {
  it.each([
    ['a heading', '# Heading one', '# Heading one'],
    ['a heading with marks after', '## Heading two', '## Heading two'],
    ['a quote', '> A quote', '> A quote'],
    ['an alert', '> [!NOTE]', '[!NOTE]'],
    ['a code block', '```js', '```js'],
    ['a rule', '---\n\nAn inline', '---An inline'],
    ['a callout', '::: {.callout-note}', '{.callout-note}'],
    ['a div', '::: {.column width="50%"}', '{.column width'],
  ])(
    'stays drawn, as a selection across it: %s',
    async (_, source, raw) => {
      const from = at(TEXT, source);
      // From the paragraph above to the one below it, and from its first character.
      const above = at(TEXT, 'Plain first') + 3;
      const below = at(TEXT, 'Plain last') + 3;
      for (const [anchor, head] of [
        [above, below],
        [from, from + 40],
        [from - 1, from + 1],
      ] as const) {
        const editor = await editorOf(TEXT, anchor, head);
        expect(shown(editor), `selection ${anchor}–${head}`).not.toContain(raw);
      }
    },
    60_000,
  );

  it.each([
    ['a heading', '# Heading one', 1, '# Heading one'],
    ['a quote', '> A quote', 1, '> A quote'],
    ['an alert', '> [!NOTE]', 4, '[!NOTE]'],
    ['a code block', '```js', 6, '```js'],
    ['a rule', '---\n\nAn inline', 1, '---An inline'],
    ['a callout', '::: {.callout-note}', 5, '{.callout-note}'],
    ['a div', '::: {.column width="50%"}', 5, '{.column width'],
  ])(
    'shows its marks for a caret in it: %s',
    async (_, source, offset, raw) => {
      const editor = await editorOf(TEXT, at(TEXT, source) + offset);
      expect(shown(editor)).toContain(raw);
    },
    60_000,
  );
});

describe('the marks that start a block', () => {
  it.each([
    ['a heading’s #s', '## Heading two', 3],
    ['a quote’s >', '> A quote', 2],
  ])(
    'show for a selection that lies in them and the space after: %s',
    async (_, source, hidden) => {
      // Shift-→ from the start of the line selects them as they are drawn, a character a press, and
      // they go when the selection reaches the text: no press selects nothing.
      const from = at(TEXT, source);
      for (let n = 1; n <= hidden; n++) {
        const editor = await editorOf(TEXT, from, from + n);
        expect(shown(editor), `${n} characters selected`).toContain(source);
      }
      const past = await editorOf(TEXT, from, from + hidden + 1);
      expect(shown(past), 'a character of the text selected').not.toContain(source);
    },
    60_000,
  );
});

describe('extending a selection over hidden syntax', () => {
  const head = (editor: Editor) => editor.view.state.selection.main.head;

  it('steps over the marks a selection hides in one press, and into those it shows', async () => {
    // Shift-← from the text of a heading, whose #s are hidden: past them in one press, not three.
    const heading = at(TEXT, '## Heading two');
    const text = heading + 3;
    const left = await editorOf(TEXT, text + 'Heading two'.length, text);
    selectCharLeft(left.view);
    expect(head(left), 'the #s are one step').toBe(heading);
    // Shift-→ from the text of a link, past the hidden destination in one press.
    const link = at(TEXT, '[link](https://example.com)');
    const right = await editorOf(TEXT, link - 3, link + 5);
    selectCharRight(right.view);
    expect(head(right), 'the destination is one step').toBe(
      link + '[link](https://example.com)'.length,
    );
    // From a caret, which shows what it is at, a press goes in a character.
    const caret = await editorOf(TEXT, link);
    selectCharRight(caret.view);
    expect(head(caret), 'a caret goes in').toBe(link + 1);
  });
});

describe('a callout folded as written', () => {
  const FOLDED = [
    'Above the callout.',
    '',
    '::: {.callout-warning collapse="true"}',
    '## Careful',
    '',
    'The body of the callout.',
    ':::',
    '',
    'Below the callout.',
    '',
  ].join('\n');

  it('stays folded under a selection across it, and opens for one made in its body', async () => {
    const above = at(FOLDED, 'Above') + 3;
    const below = at(FOLDED, 'Below') + 3;
    expect(shown(await editorOf(FOLDED, above))).not.toContain('The body');
    for (const [anchor, head] of [
      [above, below],
      [0, FOLDED.length],
    ] as const) {
      const across = await editorOf(FOLDED, anchor, head);
      expect(shown(across), `selection ${anchor}–${head}`).not.toContain('The body');
    }
    const body = at(FOLDED, 'The body');
    expect(shown(await editorOf(FOLDED, body + 2))).toContain('The body');
    expect(shown(await editorOf(FOLDED, body, body + 8))).toContain('The body');
    // A selection that starts in the body and goes on past the callout keeps it open.
    expect(shown(await editorOf(FOLDED, body + 2, below))).toContain('The body');
  });
});
