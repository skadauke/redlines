// @vitest-environment happy-dom
// A picture block that was deleted, or moved away, is drawn where it was as a struck picture, with
// the look of what it was (docs/design.md, "Deleted blocks show as blocks"), not as its Markdown
// source struck through; a moved picture's new place has the move's double underline, under the
// picture, as a moved paragraph's text has it (#2188).
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-12-22T09:30Z}\n-->\n';

/** A move of the picture `source` from under `One.` to under `Three.`, as a drag writes it. */
const moved = (source: string) =>
  `One.\n\n<!--del m2b4 ${source}\\n\\n-->\n\nThree.\n\n<!--ins p5q6-->\n\n${source}<!--/p5q6--><!--split r7s8-->\n\nFour.\n\n<!-- redlines\nversion: 1\nmarks:\n  m2b4: {by: ada, at: 2026-12-22T09:30Z, group: k3x9, move: p5q6}\n  p5q6: {by: ada, at: 2026-12-22T09:30Z, group: k3x9, move: m2b4}\n  r7s8: {by: ada, at: 2026-12-22T09:30Z, group: k3x9}\n-->\n`;

function load(doc: string, options: Partial<Parameters<typeof createEditor>[1]> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    resolveImage: (path: string) => `file:///notes/${path}`,
    ...options,
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  editor.view.dispatch({ selection: { anchor: doc.indexOf('Four') + 1 } });
  return editor;
}

const struck = (editor: Editor) => [
  ...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-struck'),
];

describe('a picture block deleted or moved away is a struck picture (#2188)', () => {
  it('a deleted local picture: the picture, struck, and none of its source', () => {
    const editor = load(
      `One.\n\n<!--del k3x9 ![A pale blue square](figure.png)\\n\\n-->\n\nFour.${LEDGER}`,
    );
    const [block] = struck(editor);
    expect(block?.dataset['mark']).toBe('k3x9');
    expect(block?.classList.contains('rl-bar')).toBe(true);
    const picture = block?.querySelector('.rl-image-struck');
    expect(picture?.querySelector('img')?.getAttribute('src')).toBe('file:///notes/figure.png');
    expect(picture?.querySelector('img')?.alt).toBe('A pale blue square');
    expect(block?.textContent).not.toContain('![');
    // It is no picture to act on: no handles and no move handle.
    expect(block?.querySelector('.rl-image-handle, .rl-image-move')).toBeNull();
  });

  it('a deleted remote picture is not fetched: its description in a box, struck', () => {
    const editor = load(
      `One.\n\n<!--del k3x9 ![A harbor](https://example.com/h.png)\\n\\n-->\n\nFour.${LEDGER}`,
    );
    const picture = struck(editor)[0]?.querySelector('.rl-image-struck');
    expect(picture?.querySelector('img')).toBeNull();
    expect(picture?.classList.contains('rl-image-missing')).toBe(true);
    expect(picture?.textContent).toBe('A harbor');
  });

  // Placed and sized as the live picture (`imageDecoration`): a width in pixels and a figure's
  // centering in a pandoc file; any other width, its own size; in another file, an attribute block
  // is text after the picture, and the block stays source.
  const deleted = (picture: string) => `One.\n\n<!--del k3x9 ${picture}\\n\\n-->\n\nFour.${LEDGER}`;
  const img = (editor: Editor) =>
    struck(editor)[0]?.querySelector<HTMLImageElement>('.rl-image-struck img') ?? null;

  it('a picture with a width in pixels keeps it, in a pandoc file', () => {
    const editor = load(deleted('![A](figure.png){width=120}'), { dialect: 'pandoc' });
    expect(img(editor)?.style.width).toContain('120px');
  });

  it('a width that is no number of pixels is drawn at its own size, as live', () => {
    const editor = load(deleted('![A](figure.png){width=5000%}'), { dialect: 'pandoc' });
    expect(img(editor)).not.toBeNull();
    expect(img(editor)?.style.width).toBe('');
  });

  it('a figure is centered, as live', () => {
    const editor = load(deleted('![A](figure.png){#fig-harbor}'), { dialect: 'pandoc' });
    expect(struck(editor)[0]?.querySelector('.rl-image-struck.rl-image-center')).not.toBeNull();
  });

  it('a picture with an attribute block in a GitHub file stays struck source', () => {
    const editor = load(deleted('![A](figure.png){width=120}'));
    expect(img(editor)).toBeNull();
    expect(struck(editor)[0]?.textContent).toContain('{width=120}');
  });

  it('its room is held before it loads, from the size the host gives', () => {
    const editor = load(deleted('![A](figure.png)'), {
      imageSize: (path: string) => (path === 'figure.png' ? { width: 300, height: 200 } : null),
    });
    expect(img(editor)?.getAttribute('width')).toBe('300');
    expect(img(editor)?.getAttribute('height')).toBe('200');
    expect(img(editor)?.style.width).toContain('300px');
  });

  it('a moved picture: struck at the old place, the double underline at the new', () => {
    const editor = load(moved('![A pale blue square](figure.png)'));
    const [block] = struck(editor);
    expect(block?.querySelector('.rl-image-struck img')).not.toBeNull();
    expect(block?.textContent).not.toContain('![');
    const line = [...editor.view.contentDOM.querySelectorAll('.cm-line')].find((el) =>
      el.querySelector('.rl-image-own'),
    );
    expect(line?.classList.contains('rl-moved-picture')).toBe(true);
    expect([...(line?.classList ?? [])].some((name) => /^rl-author-\d+$/.test(name))).toBe(true);
  });

  it('a moved paragraph is drawn as before: struck text, and the double underline', () => {
    const editor = load(moved('Two moved.'));
    expect(struck(editor)[0]?.querySelector('.rl-del')?.textContent).toBe('Two moved.');
    expect(editor.view.contentDOM.querySelector('.rl-ins.rl-moved')?.textContent).toBe(
      'Two moved.',
    );
    expect(editor.view.contentDOM.querySelector('.rl-moved-picture')).toBeNull();
  });

  // A picture alone in a list item or in a quote is drawn in the line of the item or the quote, as
  // the live one is: beside the bullet, inside the quote's bar.
  for (const [name, doc] of [
    [
      'a list item',
      'One.\n\n- one\n- <!--del k3x9 ![A pale blue square](figure.png)\\n- -->\n  two\n\nFour.',
    ],
    ['a quote', 'One.\n\n<!--del k3x9 > ![A pale blue square](figure.png)\\n\\n-->\n\nFour.'],
    [
      'a paragraph of a quote',
      'One.\n\n> one\n>\n> <!--del k3x9 ![A pale blue square](figure.png)\\n>\\n> -->\n>\n> two\n\nFour.',
    ],
  ] as const) {
    it(`a deleted picture alone in ${name}: the picture, struck, in its line`, () => {
      const editor = load(`${doc}${LEDGER}`);
      const block = editor.view.contentDOM.querySelector<HTMLElement>('.rl-struck-blocks');
      const picture = block?.querySelector('.rl-image-struck');
      expect(picture?.querySelector('img')?.getAttribute('src')).toBe('file:///notes/figure.png');
      expect(picture?.classList.contains('rl-image-own')).toBe(false);
      expect(block?.textContent).not.toContain('![');
    });
  }

  it('a deleted <img> line is an HTML block, and stays struck source', () => {
    const editor = load(
      `One.\n\n<!--del k3x9 <img src="figure.png" alt="A">\\n\\n-->\n\nFour.${LEDGER}`,
    );
    expect(struck(editor)[0]?.querySelector('.rl-image-struck')).toBeNull();
    expect(struck(editor)[0]?.textContent).toContain('<img');
  });

  it('a deleted paragraph with a picture in its text stays text', () => {
    const editor = load(
      `One.\n\n<!--del k3x9 See ![A square](figure.png) here.\\n\\n-->\n\nFour.${LEDGER}`,
    );
    expect(struck(editor)[0]?.querySelector('.rl-image-struck')).toBeNull();
    expect(struck(editor)[0]?.textContent).toContain('See');
  });
});
