// The size of a line of text, as CodeMirror counts the lines it hasn't drawn (#1875).
//
// CodeMirror draws only the lines near the window and counts every other line from a sample: the
// height of one line of text, and the width of a letter, which says how many rows a long line
// wraps to. It takes the sample from the document as drawn: the first line of at most 20 letters
// that holds nothing but plain text. In a document drawn as a page that line is often no plain
// line: a short paragraph's first line holds the space above its block as padding (`spacing.ts`),
// so "How it works:" read 43 px where a line of text is 27. Every time a new sample's height
// differed from the last one's, CodeMirror threw away every height it had measured and counted the
// whole document again from the new one, and the page changed its length by half in one frame
// while it was scrolled: the view jumped, forward at one place and back at another.
//
// The sample is taken here instead, always the same way: a line of plain letters with no class but
// a line's own, laid out in the content for a moment (which is what CodeMirror itself does for a
// document with no short line). It changes only when the text's own size does.
//
// CodeMirror has no setting for this, so its own measuring is replaced, on the class its views
// share. `text-size.test.ts` fails when an update of CodeMirror renames what this reaches for.

import type { EditorView } from '@codemirror/view';

/** What CodeMirror samples: a line's height, a letter's width and the height of the text in it. */
export interface TextSize {
  lineHeight: number;
  charWidth: number;
  textHeight: number;
}

/** The parts of CodeMirror's view this reaches for, none of them in its public types. */
interface Internals {
  docView?: { view?: EditorView; measureTextSize?: () => TextSize };
  observer?: { ignore?: (f: () => TextSize) => TextSize };
}

/** The letters of the sample: CodeMirror's own, so that a sample of ours counts as its would. */
const SAMPLE = 'abc def ghi jkl mno pqr stu';

const STEADY = Symbol('redlines.steadyTextSize');

/**
 * The size of a plain line of text in `view`, measured on a line made for it, or null where the
 * view can't take one (its content isn't in a page, or CodeMirror's internals have changed).
 */
export function plainTextSize(view: EditorView): TextSize | null {
  const ignore = (view as unknown as Internals).observer?.ignore;
  const content = view.contentDOM;
  if (typeof ignore !== 'function' || !content.isConnected) return null;
  const line = content.ownerDocument.createElement('div');
  line.className = 'cm-line';
  line.style.width = '99999px';
  line.style.position = 'absolute';
  line.textContent = SAMPLE;
  // The editor must not read the line as something typed into its content.
  return ignore.call((view as unknown as Internals).observer, () => {
    content.appendChild(line);
    try {
      const range = content.ownerDocument.createRange();
      range.selectNodeContents(line);
      const text = range.getClientRects()[0];
      const lineHeight = line.getBoundingClientRect().height;
      return {
        lineHeight,
        charWidth: text && text.width ? text.width / SAMPLE.length : 7,
        textHeight: text && text.height ? text.height : lineHeight,
      };
    } finally {
      line.remove();
    }
  });
}

/**
 * Makes CodeMirror take its sample of a line of text from a plain line, never from a line of the
 * document, for `view` and every view after it. False when CodeMirror's internals aren't what this
 * knows, and its own sampling stays.
 */
export function steadyTextSize(view: EditorView): boolean {
  const docView = (view as unknown as Internals).docView;
  if (!docView || typeof docView.measureTextSize !== 'function') return false;
  const shared = Object.getPrototypeOf(docView) as {
    measureTextSize: (() => TextSize) & { [STEADY]?: true };
  };
  if (shared.measureTextSize[STEADY]) return true;
  const own = shared.measureTextSize;
  const steady = function (this: { view?: EditorView }): TextSize {
    return (this.view && plainTextSize(this.view)) ?? own.call(this);
  };
  shared.measureTextSize = Object.assign(steady, { [STEADY]: true as const });
  return true;
}
