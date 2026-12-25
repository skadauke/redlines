// @vitest-environment happy-dom
// An item in a quote hangs as any item does (#2505): its first line and its later paragraphs and
// pictures get the item's hang (`--rl-hang`), counted after the quote's `>`s, and the whitespace
// after those `>`s is drawn as the item's indentation. Code and a quote in such an item keep the
// quote's column, as they did; an item in an alert draws no hang, as before.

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

function editorAt(doc: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // The caret is in the last line, away from the items, so that their syntax is hidden.
  editor.view.dispatch({ selection: { anchor: doc.length } });
  open.push(editor);
  return editor;
}

/** Each line's text and its `--rl-hang`, or '' for a line that doesn't hang. */
function hangs(editor: Editor): [string, string][] {
  return [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].map((line) => [
    line.textContent ?? '',
    line.classList.contains('rl-hang') ? line.style.getPropertyValue('--rl-hang').trim() : '',
  ]);
}

/** The text of each `.rl-indent` in the line whose text contains `text`. */
function indents(editor: Editor, text: string): string[] {
  const line = [...editor.view.contentDOM.querySelectorAll('.cm-line')].find((l) =>
    l.textContent?.includes(text),
  );
  return [...(line?.querySelectorAll('.rl-indent') ?? [])].map((el) => el.textContent ?? '');
}

describe('an item in a quote (#2505)', () => {
  it('hangs its first line, its later paragraph and its picture as it does outside a quote', () => {
    const inside = editorAt(
      '> - An item in a quote.\n>\n>   Its second paragraph.\n>\n> - Another.\n\nAfter.\n',
    );
    const outside = editorAt(
      '- An item in a quote.\n\n  Its second paragraph.\n\n- Another.\n\nAfter.\n',
    );
    const row = (editor: Editor, text: string) =>
      hangs(editor).find(([line]) => line.includes(text))?.[1];
    for (const text of ['An item in a quote.', 'Its second paragraph.', 'Another.']) {
      expect(row(inside, text), text).toBe(row(outside, text));
      expect(row(inside, text), text).not.toBe('');
    }
    // The spaces after `> ` are the item's indentation, drawn in monospace as they are outside.
    expect(indents(inside, 'Its second paragraph.')).toEqual(['  ']);
  });

  it('hangs an item in a quote in a quote after both `>`s', () => {
    const editor = editorAt('> > 1. One\n> >\n> >    More of one.\n\nAfter.\n');
    const rows = hangs(editor);
    expect(rows.find(([line]) => line.includes('One'))?.[1]).toBe('3');
    expect(rows.find(([line]) => line.includes('More of one.'))?.[1]).toBe('3');
  });

  it('keeps code and a quote in such an item at the quote’s column, unhung', () => {
    const editor = editorAt(
      '> - An item:\n>\n>   ```\n>   code\n>   ```\n>\n>   > Quoted.\n\nAfter.\n',
    );
    for (const line of editor.view.contentDOM.querySelectorAll('.cm-line.rl-codeblock')) {
      expect(line.classList.contains('rl-hang')).toBe(false);
      expect(line.classList.contains('rl-box-in-item')).toBe(false);
      expect(line.querySelector('.rl-indent')).toBeNull();
    }
    const quoted = [...editor.view.contentDOM.querySelectorAll('.cm-line')].find((l) =>
      l.textContent?.includes('Quoted.'),
    )!;
    expect(quoted.classList.contains('rl-hang')).toBe(false);
    expect(quoted.classList.contains('rl-box-in-item')).toBe(false);
  });

  it('keeps an item in a quote that is in an item as it was: it hangs from the item around it', () => {
    // The quote's lines start with the outer item's indentation before their `>`: the inner item
    // draws no hang of its own (#2505's review), as before.
    const inItem = hangs(editorAt('- Alpha\n\n  > - Bravo\n  >\n  >   more\n\nAfter.\n'));
    expect(inItem.find(([line]) => line.includes('Bravo'))?.[1]).toBe('3');
    expect(inItem.find(([line]) => line.includes('more'))?.[1]).toBe('2');
    // In a quote in a quoted item, the inner quote's bar stays at the outer quote's text, and its
    // item doesn't hang past it.
    const inQuoted = hangs(
      editorAt('> - Alpha\n>\n>   > - Bravo\n>   >\n>   >   more\n\nAfter.\n'),
    );
    expect(inQuoted.find(([line]) => line.includes('Alpha'))?.[1]).toBe('3');
    expect(inQuoted.find(([line]) => line.includes('Bravo'))?.[1]).toBe('');
    expect(inQuoted.find(([line]) => line.includes('more'))?.[1]).toBe('');
  });

  it('hangs a nested item in a quote one level in', () => {
    const rows = hangs(editorAt('> - Alpha\n>   - Bravo\n\nAfter.\n'));
    expect(rows.find(([line]) => line.includes('Alpha'))?.[1]).toBe('3');
    expect(rows.find(([line]) => line.includes('Bravo'))?.[1]).toBe('6');
  });

  it('draws no hang for an item in an alert, as before', () => {
    const editor = editorAt('> [!NOTE]\n> - An item in an alert.\n\nAfter.\n');
    expect(hangs(editor).find(([line]) => line.includes('An item in an alert.'))?.[1]).toBe('');
  });

  it('starts the hang after the quote’s bar and padding', () => {
    expect(baseThemeSpec['.rl-quote.rl-hang']).toEqual({
      paddingLeft: 'calc(var(--rl-quote-in) + var(--rl-hang) * 0.6em)',
    });
  });
});
