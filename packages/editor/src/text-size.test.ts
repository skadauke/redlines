// @vitest-environment happy-dom
// The sample CodeMirror counts undrawn lines from is a plain line of text, never a line of the
// document (#1875). The layout here is a stand-in (happy-dom has none): a line is 27 px tall, and
// one that starts a block is 43, as the space above a paragraph makes it. The journey
// `scroll-steady.spec.ts` holds the page still through a real scroll.
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plainTextSize, steadyTextSize, type TextSize } from './text-size.ts';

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
