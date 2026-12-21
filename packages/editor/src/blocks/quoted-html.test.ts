// @vitest-environment happy-dom
// An HTML block in a quote ends at the quote's blank line (#1904).
import { forceParsing, syntaxTree } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** Each block the parse reads, with its text: `Name "text"`. */
function blocks(doc: string): string[] {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
  open.push(editor);
  forceParsing(editor.view, doc.length, 10_000);
  const found: string[] = [];
  syntaxTree(editor.view.state).iterate({
    enter: (node) => {
      if (/^(HTMLBlock|CommentBlock|Paragraph|Blockquote|FencedCode)$/.test(node.name)) {
        found.push(`${node.name} ${JSON.stringify(doc.slice(node.from, node.to))}`);
      }
    },
  });
  return found;
}

describe('an HTML block in a quote (#1904)', () => {
  it('ends at the quote’s blank line, and what follows is read as it is', () => {
    expect(
      blocks(
        [
          '> <p align="center">',
          '> Centered.',
          '> </p>',
          '>',
          '> ![A picture](a.png)',
          '>',
          '> > Inner.',
        ].join('\n'),
      ),
    ).toEqual([
      'Blockquote "> <p align=\\"center\\">\\n> Centered.\\n> </p>\\n>\\n> ![A picture](a.png)\\n>\\n> > Inner."',
      'HTMLBlock "<p align=\\"center\\">\\n> Centered.\\n> </p>"',
      'Paragraph "![A picture](a.png)"',
      'Blockquote "> Inner."',
      'Paragraph "Inner."',
    ]);
  });

  it('holds the quote marks of its own lines, and none after it', () => {
    const doc = ['> <div>', '> text', '>', '> After.'].join('\n');
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
    open.push(editor);
    forceParsing(editor.view, doc.length, 10_000);
    const html = syntaxTree(editor.view.state).topNode.firstChild?.getChild('HTMLBlock');
    expect(html && doc.slice(html.from, html.to)).toBe('<div>\n> text');
    expect(html?.getChildren('QuoteMark').map((mark) => mark.from)).toEqual([
      doc.indexOf('> text'),
    ]);
  });

  it('is one line where the line holds the whole element', () => {
    expect(blocks(['> <p align="center">centered</p>', '>', '> Text.'].join('\n'))).toEqual([
      'Blockquote "> <p align=\\"center\\">centered</p>\\n>\\n> Text."',
      'HTMLBlock "<p align=\\"center\\">centered</p>"',
      'Paragraph "Text."',
    ]);
  });

  it('leaves the HTML blocks a blank line doesn’t end, and those at the top level, as they were', () => {
    // A comment goes on to its end, over the quote's blank line.
    expect(blocks(['> <!-- a', '>', '> b -->', '>', '> Text.'].join('\n'))[1]).toBe(
      'CommentBlock "<!-- a\\n>\\n> b -->"',
    );
    expect(blocks(['<p>', 'a', '', 'Text.'].join('\n'))).toEqual([
      'HTMLBlock "<p>\\na"',
      'Paragraph "Text."',
    ]);
  });

  it('ends where the quote does, in a list item too', () => {
    expect(blocks(['- <div>', '  a', '', '  Text.'].join('\n'))).toEqual([
      'HTMLBlock "<div>\\n  a"',
      'Paragraph "Text."',
    ]);
    expect(blocks(['> <div>', 'lazy'].join('\n'))).toEqual([
      'Blockquote "> <div>"',
      'HTMLBlock "<div>"',
      'Paragraph "lazy"',
    ]);
  });
});
