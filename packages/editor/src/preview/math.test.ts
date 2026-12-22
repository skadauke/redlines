// @vitest-environment happy-dom
// Math (#1173): `$…$` and `$$…$$` are read as pandoc reads them, and drawn once the host's engine
// is there; dollar signs that aren't math, code and front matter are left alone.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forceParsing } from '@codemirror/language';
import { Text } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { displayEstimate, mathOf } from './math.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const found = (text: string, dialect: 'gfm' | 'pandoc' = 'gfm') =>
  mathOf(Text.of(text.split('\n')), dialect).map((formula) => ({
    tex: formula.tex,
    display: formula.display,
    block: formula.block,
    ...(formula.label ? { label: formula.label } : {}),
  }));

describe('reading math', () => {
  it('reads inline math with no space inside its dollars', () => {
    expect(found('Mass $m$ and energy $E = mc^2$ here.')).toEqual([
      { tex: 'm', display: false, block: false },
      { tex: 'E = mc^2', display: false, block: false },
    ]);
  });

  it('leaves dollar signs that are money, escaped or alone', () => {
    expect(found('It costs $5 and $6 each.')).toEqual([]);
    expect(found('Pay \\$5 or \\$6, then $ x $ and 20$.')).toEqual([]);
    expect(found('A $ lone dollar, and $10.')).toEqual([]);
    expect(found('Price is $a$5 here.')).toEqual([]);
  });

  it('reads a display on a line, and across lines, with its label', () => {
    expect(found('Before $$ E = mc^2 $$ after.')).toEqual([
      { tex: 'E = mc^2', display: true, block: false },
    ]);
    expect(found('$$ E = mc^2 $$ {#eq-mass}')).toEqual([
      { tex: 'E = mc^2', display: true, block: true, label: 'eq-mass' },
    ]);
    expect(found('$$\n\\int_0^1 x\\,dx\n= \\tfrac12\n$$ {#eq-int}\n\ntext')).toEqual([
      { tex: '\\int_0^1 x\\,dx\n= \\tfrac12', display: true, block: true, label: 'eq-int' },
    ]);
  });

  it('leaves code, front matter, a marker inside a formula and the ledger alone', () => {
    const text = [
      '---',
      'title: "$x$"',
      '---',
      '',
      'Real $a$ and `code $b$`, an inserted <!--ins k3x9-->$c$<!--/k3x9-->, and $d<!--ins p3x9-->e<!--/p3x9-->$.',
      '',
      '```',
      '$f$ and $$g$$',
      '```',
      '',
      '<!-- redlines',
      'comments: $h$',
      '-->',
    ].join('\n');
    expect(found(text).map((formula) => formula.tex)).toEqual(['a', 'c']);
  });
});

/** The lines both readers hold (packages/format/src/fixtures/math-lines.json), the same for both. */
const LINES = (
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../../format/src/fixtures/math-lines.json'),
      'utf8',
    ),
  ) as { cases: { text: string; tex: string[] }[] }
).cases;

describe('the lines the editor and Quick Look read alike (#1965)', () => {
  it.each(LINES.map((line) => [line.text, line.tex] as const))('%j holds %j', (text, tex) => {
    expect(found(text).map((formula) => formula.tex)).toEqual(tex);
  });

  it('keeps the formulas it read before: an inequality, and a paragraph that starts with a tag', () => {
    // (These read the same at the base of #1990; its first rule lost them.)
    expect(found('Inequalities $x<y$ and $z>w$ here.').map((f) => f.tex)).toEqual(['x<y', 'z>w']);
    expect(found('text <!--ins k3x9-->$a<b$<!--/k3x9--> and $c>d$').map((f) => f.tex)).toEqual([
      'a<b',
      'c>d',
    ]);
    expect(found('<b>Note:</b> see $x^2$ and more $y$.').map((f) => f.tex)).toEqual(['x^2', 'y']);
    expect(found('<span>hi</span> $x$\ncontinued $y$\n\nafter $z$').map((f) => f.tex)).toEqual([
      'x',
      'y',
      'z',
    ]);
    expect(found('Line $x [i](j) y$ end.').map((f) => f.tex)).toEqual(['x [i](j) y']);
  });
});

describe('reading math only in prose (#1965)', () => {
  it('reads none in an address, a link’s destination, an autolink or a tag', () => {
    expect(found('[prices](https://x.com/find?q=$item&max=$limit) and $a$.')).toEqual([
      { tex: 'a', display: false, block: false },
    ]);
    expect(found('See https://example.com/a$b/c$d and www.example.com/e$f/g$h, then $a$.')).toEqual(
      [{ tex: 'a', display: false, block: false }],
    );
    expect(found('An autolink <https://x.com/x$y$z>, a tag <span title="$t$">x</span>.')).toEqual(
      [],
    );
    expect(found('[ref]: https://x.com/a$b/c$d')).toEqual([]);
  });

  it('reads none in an indented code block, but reads an item’s indented paragraph', () => {
    const code = 'Set the path:\n\n    export PATH=$HOME/bin:$PATH\n    echo $x^2$\n\nThen $a$.';
    expect(found(code).map((formula) => formula.tex)).toEqual(['a']);
    expect(found('- An item:\n\n    with $x$ in it').map((formula) => formula.tex)).toEqual(['x']);
    // Four spaces that go on a paragraph are no code.
    expect(found('A line\n    and $y$ more').map((formula) => formula.tex)).toEqual(['y']);
  });

  it('reads none in an HTML block of a .md file, where pandoc reads its Markdown', () => {
    const html = '<div>A note: $x^2$ here.</div>\n\n<p>\n$y$\n</p>\n\nThen $a$.';
    expect(found(html).map((formula) => formula.tex)).toEqual(['a']);
    expect(found(html, 'pandoc').map((formula) => formula.tex)).toEqual(['x^2', 'y', 'a']);
  });
});

describe('drawing math', () => {
  const engine = {
    renderToString: (tex: string, options?: { displayMode?: boolean }) =>
      `<math data-display="${options?.displayMode ? 1 : 0}"><mi>${tex}</mi></math>`,
  };

  function editorOf(doc: string, withEngine = true): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author,
      dialect: 'pandoc',
      ...(withEngine ? { math: () => Promise.resolve(engine) } : {}),
    });
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection, which
    // CodeMirror then reads during its own update: the press that reaches it is left unfocused.
    editor.view.focus = () => {};
    editor.view.contentDOM.focus = () => {};
    open.push(editor);
    return editor;
  }

  const drawn = async (editor: Editor, count: number) => {
    for (let i = 0; i < 100 && editor.view.dom.querySelectorAll('.rl-math').length < count; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return [...editor.view.dom.querySelectorAll('.rl-math')];
  };

  const DOC =
    'Text with $x^2$ inline.\n\nSecond.\n\n$$ E = mc^2 $$ {#eq-mass}\n\n$$\n\\sum_i a_i\n$$\n\nEnd.\n';

  it('draws inline and display formulas with the engine, and the equation’s number', async () => {
    const editor = editorOf(DOC);
    // The caret is at the start, away from every formula.
    const boxes = await drawn(editor, 3);
    expect(boxes).toHaveLength(3);
    expect(boxes[0]?.querySelector('math')?.getAttribute('data-display')).toBe('0');
    expect(boxes[0]?.getAttribute('role')).toBe('math');
    expect(boxes[1]?.classList.contains('rl-math-block')).toBe(true);
    expect(boxes[1]?.textContent).toContain('(1)');
    expect(boxes[2]?.textContent).toContain('\\sum_i a_i');
    expect(editor.view.dom.textContent).not.toContain('$$');
  });

  it('shows a formula the engine can’t read as it is written, not as an error (#1965)', async () => {
    const strict = {
      renderToString: (tex: string, options?: { throwOnError?: boolean }) => {
        if (tex.includes('frac{a') && options?.throwOnError) throw new Error('ParseError');
        return tex.includes('frac{a')
          ? '<span class="error">ParseError</span>'
          : `<math>${tex}</math>`;
      },
    };
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: 'End.\n\nA $\\frac{a$ here.\n',
      author,
      dialect: 'pandoc',
      math: () => Promise.resolve(strict),
    });
    open.push(editor);
    const boxes = await drawn(editor, 1);
    expect(boxes[0]?.textContent).toBe('$\\frac{a$');
    expect(editor.view.dom.textContent).not.toContain('ParseError');
  });

  it('shows the source while the caret is in a formula', async () => {
    const editor = editorOf(DOC);
    await drawn(editor, 3);
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('x^2') + 1 } });
    expect(editor.view.dom.querySelectorAll('.rl-math')).toHaveLength(2);
    expect(editor.view.dom.textContent).toContain('$x^2$');
  });

  it('shows the source where the host has no engine, and when the document has no formula', async () => {
    const none = editorOf(DOC, false);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(none.view.dom.querySelectorAll('.rl-math')).toHaveLength(0);
    expect(none.view.dom.textContent).toContain('$x^2$');
    let loaded = 0;
    const parent = document.createElement('div');
    document.body.append(parent);
    open.push(
      createEditor(parent, {
        doc: 'It costs $5 and $6.\n',
        author,
        math: () => {
          loaded++;
          return Promise.resolve(engine);
        },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(loaded).toBe(0);
  });

  const press = (el: Element) =>
    el.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));

  for (const tracking of [false, true]) {
    it(`puts the caret in a formula’s source on a click (#1356, tracking ${tracking ? 'on' : 'off'})`, async () => {
      const editor = editorOf(DOC);
      editor.setTracking(tracking);
      const boxes = await drawn(editor, 3);
      // Inline: after the opening dollar.
      press(boxes[0]!);
      expect(editor.view.state.selection.main.head).toBe(DOC.indexOf('x^2'));
      expect(editor.view.dom.textContent).toContain('$x^2$');
      expect(editor.view.dom.querySelectorAll('.rl-math')).toHaveLength(2);
      // Clicking away draws it again.
      editor.view.dispatch({ selection: { anchor: DOC.indexOf('Second') } });
      const again = await drawn(editor, 3);
      expect(again).toHaveLength(3);
      // A display on one line: after `$$ `.
      press(again[1]!);
      expect(editor.view.state.selection.main.head).toBe(DOC.indexOf('E = mc^2'));
      // A display across lines: the start of its TeX, on the line after `$$`.
      editor.view.dispatch({ selection: { anchor: DOC.indexOf('Second') } });
      press((await drawn(editor, 3))[2]!);
      expect(editor.view.state.selection.main.head).toBe(DOC.indexOf('\\sum'));
      expect(editor.view.state.doc.toString()).toBe(DOC);
    });
  }

  it('draws math in a Markdown file too', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: 'Euler: $e^{i\\pi}+1=0$.\n\nNext.\n',
      author,
      dialect: 'gfm',
      math: () => Promise.resolve(engine),
    });
    open.push(editor);
    expect(await drawn(editor, 1)).toHaveLength(1);
  });
});

describe('a display not drawn yet', () => {
  it('is counted in lines of the text, so that it follows the text’s size (#1972)', () => {
    const fraction = 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}';
    // Drawn at about 60 px with lines of 27, and 121 with lines of 54.
    expect(displayEstimate(fraction, 27)).toBe(61);
    expect(displayEstimate(fraction, 54)).toBe(122);
    expect(displayEstimate('E = mc^2', 27)).toBe(41);
    // Each row of an aligned display is another.
    expect(displayEstimate('a &= b \\\\ c &= d', 27)).toBe(68);
    // Until the line is known, as before.
    expect(displayEstimate(fraction, 0)).toBe(48);
  });
});
