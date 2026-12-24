// @vitest-environment happy-dom
// The sample CodeMirror counts undrawn lines from is a plain line of text, never a line of the
// document (#1875). The layout here is a stand-in (happy-dom has none): a line is 27 px tall, and
// one that starts a block is 43, as the space above a paragraph makes it. The journey
// `scroll-steady.spec.ts` holds the page still through a real scroll.
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  columnShare,
  expectedRows,
  plainTextSize,
  steadyTextSize,
  type TextSize,
} from './text-size.ts';

interface Oracle {
  lineWrapping: boolean;
  lineLength: number;
  lineHeight: number;
  heightForLine(length: number): number;
}

interface Internals {
  docView: { measureTextSize(): TextSize };
  observer: { ignore(f: () => void): void };
}

const LINE = 27;
const SPACE = 16;

/** A document whose only short plain line starts a block: it holds the space above it. */
function page(): EditorView {
  const doc = `${'A first paragraph that is longer than twenty letters. '.repeat(3)}\n\nHow it works:\n`;
  const at = doc.indexOf('How it works:');
  return new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: EditorView.decorations.of(
        Decoration.set(Decoration.line({ class: 'rl-space-block' }).range(at)),
      ),
    }),
  });
}

describe('the sample of a line of text', () => {
  let own: (() => TextSize) | undefined;
  let view: EditorView;

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const height = LINE + (this.classList.contains('rl-space-block') ? SPACE : 0);
      return { top: 0, left: 0, right: 600, bottom: height, width: 600, height } as DOMRect;
    });
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
      const letters = this.toString().length;
      return [{ width: letters * 8, height: 21 }] as unknown as DOMRectList;
    });
    view = page();
    const shared = Object.getPrototypeOf((view as unknown as Internals).docView) as {
      measureTextSize: () => TextSize;
    };
    own ??= shared.measureTextSize;
    // Each test starts from CodeMirror's own measuring.
    shared.measureTextSize = own;
  });

  afterEach(() => {
    view.destroy();
    vi.restoreAllMocks();
  });

  it('is what CodeMirror reaches for: an update that renames these fails here', () => {
    const internals = view as unknown as Internals;
    expect(typeof internals.docView.measureTextSize).toBe('function');
    expect(typeof internals.observer.ignore).toBe('function');
    expect(steadyTextSize(view)).toBe(true);
  });

  it('was a line of the document, with the space above its block, in CodeMirror’s own measuring', () => {
    // What this guards against: when CodeMirror stops taking a short line of the document as its
    // sample, this fails, and `steadyTextSize` can go.
    expect((view as unknown as Internals).docView.measureTextSize().lineHeight).toBe(LINE + SPACE);
  });

  it('is a plain line, whatever lines the document shows', () => {
    steadyTextSize(view);
    const size = (view as unknown as Internals).docView.measureTextSize();
    expect(size).toEqual({ lineHeight: LINE, charWidth: 8, textHeight: 21 });
    expect(plainTextSize(view)).toEqual(size);
  });

  it('counts the letters in a row of the column, where the content keeps room at its sides (#1972)', () => {
    // CodeMirror divides the content's width by a letter's: 600 / 8 is 75 letters where the column
    // holds 552 / 8, 69, and every long paragraph was counted short. The letter it is given is
    // wider by the same share.
    steadyTextSize(view);
    const { contentDOM } = view;
    contentDOM.style.padding = '0 24px';
    Object.defineProperty(contentDOM, 'clientWidth', { configurable: true, get: () => 600 });
    expect(columnShare(contentDOM)).toBeCloseTo(600 / 552, 6);
    const size = (view as unknown as Internals).docView.measureTextSize();
    expect(size.charWidth).toBeCloseTo((8 * 600) / 552, 6);
    expect(600 / size.charWidth).toBeCloseTo(552 / 8, 6);
    // The line's height and the text's are their own.
    expect(size.lineHeight).toBe(LINE);
    expect(size.textHeight).toBe(21);
  });

  it('counts a line not drawn at the rows it is expected to fill, over its letters’ widths', () => {
    // A row of 100 letters: a line of 98 is one row unless its letters are wider than the sample's,
    // and one of 60 one row whatever they are.
    expect(expectedRows(60, 100)).toBe(1);
    expect(expectedRows(98, 100)).toBeGreaterThan(1);
    expect(expectedRows(98, 100)).toBeLessThan(2);
    expect(expectedRows(300, 100)).toBeCloseTo(300 / 95 + 0.5, 0);
    steadyTextSize(view);
    const oracle = (view as unknown as { viewState: { heightOracle: Oracle } }).viewState
      .heightOracle;
    oracle.lineWrapping = true;
    oracle.lineLength = 100;
    oracle.lineHeight = LINE;
    expect(oracle.heightForLine(98)).toBeCloseTo(expectedRows(98, 100) * LINE, 6);
    oracle.lineWrapping = false;
    expect(oracle.heightForLine(980)).toBe(LINE);
  });

  it('counts a gap of lines not drawn as its lines, one by one (#1972)', () => {
    // CodeMirror counted a gap as if every line were half a row and the rest of its letters filled
    // rows: three lines of 80 letters in a row of 100 were four rows.
    steadyTextSize(view);
    const oracle = (view as unknown as { viewState: { heightOracle: Oracle } }).viewState
      .heightOracle as Oracle & {
      heightForGap(from: number, to: number): number;
      setDoc(doc: EditorState['doc']): void;
    };
    const line = 'x'.repeat(80);
    oracle.setDoc(EditorState.create({ doc: `${line}\n${line}\n${line}` }).doc);
    oracle.lineWrapping = true;
    oracle.lineLength = 100;
    oracle.lineHeight = LINE;
    expect(oracle.heightForGap(0, 3 * 81 - 1)).toBeCloseTo(3 * expectedRows(80, 100) * LINE, 6);
    expect(oracle.heightForGap(81, 2 * 81 - 1)).toBeCloseTo(expectedRows(80, 100) * LINE, 6);
    oracle.lineWrapping = false;
    expect(oracle.heightForGap(0, 3 * 81 - 1)).toBe(3 * LINE);
  });

  it('leaves nothing in the content, and the editor reads no edit from taking it', () => {
    steadyTextSize(view);
    const before = view.contentDOM.innerHTML;
    const text = view.state.doc.toString();
    (view as unknown as Internals).docView.measureTextSize();
    expect(view.contentDOM.innerHTML).toBe(before);
    expect(view.state.doc.toString()).toBe(text);
  });

  it('holds for a view made after it, and for a document set anew', () => {
    steadyTextSize(view);
    const other = page();
    expect((other as unknown as Internals).docView.measureTextSize().lineHeight).toBe(LINE);
    other.setState(EditorState.create({ doc: 'Short.\n' }));
    expect((other as unknown as Internals).docView.measureTextSize().lineHeight).toBe(LINE);
    other.destroy();
  });

  it('is CodeMirror’s own where the content is in no page', () => {
    steadyTextSize(view);
    const { contentDOM } = view;
    expect(plainTextSize(view)).not.toBeNull();
    view.dom.remove();
    expect(contentDOM.isConnected).toBe(false);
    expect(plainTextSize(view)).toBeNull();
    expect(() => (view as unknown as Internals).docView.measureTextSize()).not.toThrow();
  });
});
