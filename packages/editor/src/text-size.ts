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
// CodeMirror also counts how many letters a line holds from the width of the whole content, which
// here keeps room at its sides (the column is the content less its padding): every long paragraph
// was counted at a row or more too few, and the page grew as it was scrolled (#1972). The letter's
// width it is given is widened by the same share, so that the letters it counts to a row are the
// column's.
//
// And a line not drawn is counted at the rows its letters fill, cut off at the row's end: a line of
// 98 letters at a row of 97.7 was two rows, though the text's own letters, a little narrower than
// the sample's, drew it in one, and one of 96 letters, bold, was one row and drew two. In a
// document whose lines are wrapped by hand near a row's length, each line was a coin thrown. A line
// is counted at the rows it is expected to fill over the spread of widths that a text's letters
// have about the sample's (`expectedRows`), so that over the lines of a document the count is
// what is drawn.
//
// A run of lines with nothing drawn between them (a gap) CodeMirror counts as a whole, from its
// letters: as if every line were half a row long, and the rest of the letters filled whole rows.
// A document wrapped by hand fills most of each row: a list of 70 items, each three lines of 60
// to 80 letters, was counted a third taller than drawn, a row too many in every two lines. A gap
// is counted as its lines are, one by one (#1972).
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
  viewState?: { heightOracle?: Oracle };
}

/** CodeMirror's reckoning of the lines it hasn't drawn (its `HeightOracle`). */
interface Oracle {
  lineWrapping: boolean;
  lineHeight: number;
  lineLength: number;
  doc?: {
    lineAt(pos: number): { number: number };
    iterLines(from?: number, to?: number): Iterable<string>;
  };
  heightForLine(length: number): number;
  heightForGap?(from: number, to: number): number;
}

/**
 * How much wider or narrower than the sample's the letters of a line are: a line of plain words is
 * narrower (more spaces), one in bold or capitals wider. The counts are the mean over them. Centred
 * a little past the sample's (1.04): a written line's capitals, bold and code make its letters wider
 * on the whole than `abc def…`. Measured on 114 documents at three widths and two text sizes, a
 * line of 77 to 80 letters at a row of 79 wrapped every time, and with every line of a gap counted
 * one by one (`expectedGaps`), a spread centred on 1 put a long document's height 3.9% short;
 * centred on 1.04 it is within 0.4%, and the mean error over the 114 goes from 3.6% to 3.5% (#2324).
 */
const SPREAD = [0.92, 0.96, 1, 1.04, 1.08, 1.12, 1.16];

/**
 * The rows a line of `letters` is expected to fill in a row of `perRow` of the sample's letters:
 * CodeMirror's own reckoning (`HeightOracle.heightForLine`, which counts a row of 5 letters less
 * for the words that don't fit), over the spread of letters' widths.
 */
export function expectedRows(letters: number, perRow: number): number {
  let sum = 0;
  for (const f of SPREAD) {
    sum += 1 + Math.max(0, Math.ceil((letters * f - perRow) / Math.max(1, perRow - 5)));
  }
  return sum / SPREAD.length;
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
      const charWidth = text && text.width ? text.width / SAMPLE.length : 7;
      return {
        lineHeight,
        charWidth: charWidth * columnShare(content),
        textHeight: text && text.height ? text.height : lineHeight,
      };
    } finally {
      line.remove();
    }
  });
}

/**
 * How much wider the content is than its column, the content less the room at its sides: CodeMirror
 * divides the content's width by a letter's to count the letters in a row. 1 where there is no
 * layout to read.
 */
export function columnShare(content: HTMLElement): number {
  const outer = content.getBoundingClientRect().width;
  const style = getComputedStyle(content);
  const column =
    content.clientWidth -
    (parseFloat(style.paddingLeft) || 0) -
    (parseFloat(style.paddingRight) || 0);
  return outer > 0 && column > 0 && column < outer ? outer / column : 1;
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
  expectedLineCounts(view);
  return true;
}

/**
 * Makes CodeMirror count a line it hasn't drawn at the rows it is expected to fill
 * (`expectedRows`), for `view` and every view after it. False when its internals aren't what this
 * knows, and its own count stays.
 */
export function expectedLineCounts(view: EditorView): boolean {
  const oracle = (view as unknown as Internals).viewState?.heightOracle;
  if (!oracle || typeof oracle.heightForLine !== 'function') return false;
  const shared = Object.getPrototypeOf(oracle) as {
    heightForLine: ((this: Oracle, length: number) => number) & { [STEADY]?: true };
  };
  if (shared.heightForLine[STEADY]) return true;
  const own = shared.heightForLine;
  const expected = function (this: Oracle, length: number): number {
    if (!this.lineWrapping || !(this.lineLength > 0)) return own.call(this, length);
    return expectedRows(length, this.lineLength) * this.lineHeight;
  };
  shared.heightForLine = Object.assign(expected, { [STEADY]: true as const });
  expectedGaps(oracle);
  return true;
}

/** Makes CodeMirror count a gap at the sum of its lines' expected rows (`expectedLineCounts`). */
function expectedGaps(oracle: Oracle): void {
  const shared = Object.getPrototypeOf(oracle) as {
    heightForGap?: ((this: Oracle, from: number, to: number) => number) & { [STEADY]?: true };
  };
  const own = shared.heightForGap;
  if (typeof own !== 'function' || own[STEADY]) return;
  const counted = function (this: Oracle, from: number, to: number): number {
    const doc = this.doc;
    if (!this.lineWrapping || !(this.lineLength > 0) || !doc) return own.call(this, from, to);
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    let height = 0;
    for (const text of doc.iterLines(first, last + 1)) height += this.heightForLine(text.length);
    return height;
  };
  shared.heightForGap = Object.assign(counted, { [STEADY]: true as const });
}
