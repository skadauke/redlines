// A parse of nothing, and with it what a bundle without the HTML, JavaScript and CSS grammars has
// in place of `@codemirror/lang-html`.
//
// `@codemirror/lang-markdown` imports that package when it loads, and reads the HTML in a document
// a second time with its grammar, which brings the other two for `<script>` and `<style>`: about
// 170 KB of a bundle, minified. A bundler that resolves the package to this file instead (the
// website's embed does, apps/website-embed/vite.config.ts) leaves them out, and every block of
// HTML is then read as html-comments.ts reads a block that is only a comment: not again.
//
// Markdown's own parse names every `HTMLBlock`, `HTMLTag` and comment as before, and the editor's
// own code reads nothing else: it draws and edits HTML from those nodes and from the text. What
// goes with the second parse is what CodeMirror does with it, all of it inside a block of HTML:
//
//   - with Track Changes off, typing the `>` of an opening tag writes its closing tag too;
//   - a `-` there counts as part of a word (a double click, a move by a word);
//   - Return after an opening tag indents the new line, in Plain;
//   - a comment there is gray in Plain, as every comment in a paragraph still is;
//   - the system's own corrections stay out of a comment there (tracked/smart-typing.ts).
//
// The app keeps the grammars. no-html.test.ts runs the editor with this file in their place.

import { NodeType, Parser, Tree } from '@lezer/common';
import type { PartialParse } from '@lezer/common';

/** Parses nothing: a tree with no nodes, as long as the ranges. */
export class Nothing implements PartialParse {
  readonly parsedPos: number;
  stoppedAt: number | null = null;
  private readonly length: number;

  constructor(from: number, to: number) {
    this.parsedPos = to;
    this.length = to - from;
  }

  advance(): Tree {
    return new Tree(NodeType.none, [], [], this.length);
  }

  stopAt(pos: number): void {
    this.stoppedAt = pos;
  }
}

/** A parser that reads nothing in whatever it is given. */
class NoParser extends Parser {
  createParse(
    _input: unknown,
    _fragments: unknown,
    ranges: readonly { from: number; to: number }[],
  ): PartialParse {
    return new Nothing(ranges[0]?.from ?? 0, ranges[ranges.length - 1]?.to ?? 0);
  }
}

/**
 * `html()` of `@codemirror/lang-html`: a language whose parser reads nothing, with no support. It
 * is an extension too, as a language's support is: one that adds nothing.
 */
export function html(): { language: { parser: Parser }; support: never[]; extension: never[] } {
  return { language: { parser: new NoParser() }, support: [], extension: [] };
}

/** `htmlCompletionSource` of `@codemirror/lang-html`: no completions. */
export function htmlCompletionSource(): null {
  return null;
}
