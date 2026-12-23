// @vitest-environment happy-dom
// A paragraph deleted from a list item is drawn struck at the item's text, not at the list's left
// edge, where it would read as a paragraph outside the list (#2193, from #1941's and #2206's
// reviews): a picture alone in it too.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\nmarks:\n  k3x9: {by: ada, at: 2026-11-01T10:00Z}\n-->\n';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.view.destroy();
  document.body.replaceChildren();
});

function struck(doc: string): HTMLElement {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: doc + LEDGER,
    author: { handle: 'ada', name: 'Ada' },
    view: 'redlines',
  });
  editors.push(editor);
  return editor.view.contentDOM.querySelector<HTMLElement>('.rl-struck-blocks > .rl-struck')!;
}

describe('a paragraph deleted from a list item', () => {
  it('hangs at the item’s text', () => {
    const block = struck('- One\n\n- Two<!--del k3x9 \\n\\n  Three.-->\n\n- Four\n');
    expect(block.textContent).toBe('Three.');
    expect(block.classList).toContain('rl-hang');
    expect(block.style.getPropertyValue('--rl-hang')).toBe('3');
    expect(parseFloat(block.style.textIndent)).toBe(0);
  });

  it('a picture alone in it too', () => {
    const block = struck('- One<!--del k3x9 \\n\\n  ![A box](box.png)-->\n\n- Next\n');
    expect(block.classList).toContain('rl-hang');
    expect(block.style.getPropertyValue('--rl-hang')).toBe('3');
  });

  it('a paragraph after a list, not indented, stays at the left edge', () => {
    const block = struck('- One\n- Two<!--del k3x9 \\n\\nThree.-->\n\nFour.\n');
    expect(block.textContent).toBe('Three.');
    expect(block.classList).not.toContain('rl-hang');
  });
});
