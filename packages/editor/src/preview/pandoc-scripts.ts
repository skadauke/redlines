// Pandoc's subscript and superscript, `H~2~O` and `x^2^`, as nodes of the parse, for the page a print
// draws (clipboard/document-html.ts). The preview draws them as decorations (quarto-script.ts); a
// page is HTML, so they are the same `Subscript` and `Superscript` nodes that the tags `<sub>` and
// `<sup>` make (script.ts), and the renderer draws both. Only a `.qmd` or `.Rmd` file has them
// (format §9.1): in a Markdown file `~2~` is text and `^2^` is text.
//
// Pandoc's rule, as quarto-script.ts has it: the text between the marks has no space, and no
// backslash; `~~` is strikethrough, `^[` an inline note (and `[^1]` a footnote's mark, whose caret
// no superscript starts at). A mark in code, math or an HTML comment is no mark: the parser never
// reads those as inline text.

import type { MarkdownConfig } from '@lezer/markdown';

const TILDE = 126;
const CARET = 94;
const BRACKET = 91;

/** The longest a script is looked for: a word, never a paragraph. */
const SPAN = 240;

/** `~sub~` and `^sup^` as `Subscript` and `Superscript`, which `scriptTags` defines too. */
export const pandocScripts: MarkdownConfig = {
  parseInline: [
    {
      name: 'PandocScript',
      parse(cx, next, pos) {
        if (next !== TILDE && next !== CARET) return -1;
        const text = cx.slice(pos, Math.min(cx.end, pos + SPAN));
        let found: RegExpExecArray | null;
        if (next === TILDE) {
          // `~~` is strikethrough.
          if (cx.char(pos - 1) === TILDE || cx.char(pos + 1) === TILDE) return -1;
          found = /^~[^\s~\\]+~(?!~)/.exec(text);
        } else {
          // `^[` starts an inline note, and `[^` is a footnote's mark.
          if (cx.char(pos - 1) === BRACKET || cx.char(pos + 1) === BRACKET) return -1;
          found = /^\^[^\s^\\[][^\s^\\]*\^/.exec(text);
        }
        if (!found) return -1;
        const end = pos + found[0].length;
        const type = next === TILDE ? 'Subscript' : 'Superscript';
        const mark = `${type}Mark`;
        return cx.addElement(
          cx.elt(type, pos, end, [cx.elt(mark, pos, pos + 1), cx.elt(mark, end - 1, end)]),
        );
      },
    },
  ],
};
