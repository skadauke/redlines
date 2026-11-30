// @vitest-environment happy-dom
// A copy for Word with the real math engine (#1588): what Temml writes, an `aligned` environment, a
// formula in a table cell and one in a list item, comes out as MathML with none of the engine's
// own `class` or `style`, which are for its stylesheet. The editor package's tests use an engine
// that writes what it is asked; this is Temml's own output.

import { createEditor, type Editor } from '@redlines/editor';
import temml from 'temml';
import { afterEach, describe, expect, it, vi } from 'vitest';

const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
  document.getSelection()?.removeAllRanges();
});

const DOC = [
  'Inline $a^2$ here.',
  '',
  '$$\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}$$',
  '',
  '| Formula | Note |',
  '| - | - |',
  '| $x^2 + y^2$ | in a cell |',
  '',
  '- A list item with $q_1$ in it',
  '',
].join('\n');

/** The `text/html` of copying all of `text` from an editor that has loaded Temml. */
async function copied(text: string): Promise<string> {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: text,
    author: { handle: 'ada', name: 'Ada' },
    math: () => Promise.resolve(temml),
  });
  open.push(editor);
  // The engine loads once the document has a formula, and the editor draws it.
  await vi.waitFor(() => expect(editor.view.dom.querySelector('.rl-math math')).not.toBeNull());
  editor.view.dispatch({ selection: { anchor: 0, head: text.length } });
  document.getSelection()?.selectAllChildren(editor.view.contentDOM);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const clipboardData = new DataTransfer();
  const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true });
  editor.view.contentDOM.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  return clipboardData.getData('text/html');
}

describe('a copy for Word with Temml (#1588)', () => {
  it('writes every formula as MathML in its namespace, in a line, a display, a cell and an item', async () => {
    const html = await copied(DOC);
    const formulas = [...html.matchAll(/<math\b[\s\S]*?<\/math>/g)].map((found) => found[0]);
    expect(formulas).toHaveLength(4);
    for (const formula of formulas) {
      expect(formula).toMatch(/^<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/);
    }
    // `aligned` is a table, whose cells Temml pads with a `style` and marks with a `class`.
    const aligned = formulas.find((formula) => formula.includes('<mtable'));
    expect(aligned, 'the aligned environment').toBeDefined();
    expect(aligned).toContain('<mtd');
    expect(aligned).toContain('display="block"');
    // None has the engine's class or style, on the root or on any element inside, both on one.
    for (const formula of formulas) expect(formula).not.toMatch(/\s(?:class|style)=/);
    // Each is where it was written.
    expect(html).toMatch(/<td[^>]*><math xmlns=/);
    expect(html).toMatch(/<li[^>]*>A list item with <math xmlns=/);
    expect(html).toMatch(/Inline <math xmlns=[^>]*>[\s\S]*?<\/math> here\./);
    expect(html).not.toContain('$');
  });
});
