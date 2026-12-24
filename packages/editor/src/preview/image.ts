// Images in the preview (design, Rendering): a local path relative to the document, or a URL,
// drawn in place of its syntax, except while the caret is on it (but for a link a paste or a drop
// has just added, which is drawn while the caret is still at its end: `fresh.ts`). What a pending
// change contains is never fetched: an agent misled by text it read could otherwise leak what it
// read through an image URL the moment its edit lands, so the image shows its alt text until the
// change is accepted.

import type { EditorState, Extension } from '@codemirror/state';
import { Facet, StateEffect } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import {
  figureId,
  type ImageAlign,
  type ImageElement,
  IMAGE_NODES,
  imageAt,
  imageOfNode,
  noticeFacet,
  readMarkdown,
  setImageLook,
} from '../image-size.ts';
import { referenceDefinition, referenceLabel } from '../reference-definitions.ts';
import { shownRuns } from '../tracked/corrections.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { textPx } from './theme.ts';
import { blockRunAt } from '@redlines/format';
import { dragBlockAt } from '../blocks/drag.ts';
import { handleDots, markScale, objectHandleDescription, objectHandleLabel } from './handles.ts';
import { imageResolver, imageSizer, reserveSize, sourceOf } from './image-source.ts';
import { leaveAhead, picturesAhead, takeAhead } from './image-ahead.ts';

export { imageResolver, imageSizer, sourceOf };

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** A local image's bytes, base64, with its type, for a copy to embed; null when it can't be read. */
type ImageData = (path: string) => Promise<{ mimeType: string; data: string } | null>;

/** The host's reader of local image files (`EditorOptions.imageData`). */
export const imageReader = Facet.define<ImageData, ImageData | null>({
  combine: (values) => values[0] ?? null,
});

/** Find Pictures… for a missing picture's box (`EditorOptions.findPictures`, #1350). */
const pictureFinder = Facet.define<() => void, (() => void) | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * A local picture that isn't where its link says, as after a move made elsewhere, is a box with
 * its file's name, in the grays of an include's block, and Find… when the host can look (#1350).
 */
const missingTheme = EditorView.baseTheme({
  '.rl-image-box': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    maxWidth: '100%',
    boxSizing: 'border-box',
    padding: '4px 6px 4px 10px',
    borderRadius: '8px',
    border: '1px dashed var(--rl-rule)',
    backgroundColor: 'var(--rl-tint)',
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-scaled)',
    lineHeight: '1.4',
    verticalAlign: 'middle',
  },
  // The box stands where its picture would: at the left, unless the picture is placed (#1866).
  '.rl-image-own.rl-image-box': { display: 'flex', width: 'fit-content', margin: '0' },
  '.rl-image-own.rl-image-center.rl-image-box': { margin: '0 auto' },
  '.rl-image-own.rl-image-right.rl-image-box': { margin: '0 0 0 auto' },
  '.rl-image-box-name': {
    fontFamily: 'var(--rl-font-mono)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  '.rl-image-find': {
    border: 'none',
    background: 'transparent',
    color: 'var(--rl-ink)',
    font: 'inherit',
    cursor: 'pointer',
    borderRadius: '4px',
    padding: '0 6px',
  },
  '.rl-image-find:hover': { backgroundColor: 'var(--rl-rule)' },
  '.rl-image-find:focus-visible': { outline: '2px solid var(--rl-ink-3)', outlineOffset: '1px' },
});

/** The missing picture's box, and Find… in it when the host gives `find`. */
export function pictureFinding(find: (() => void) | undefined): Extension {
  return [missingTheme, find ? pictureFinder.of(find) : []];
}

/** The host's resolver would answer differently now: images are drawn again. */
export const refreshImagesEffect = StateEffect.define<null>();

/** Whether a pending change covers any of `from`–`to`: its markers or what they hold. */
function pending(state: EditorState, from: number, to: number): boolean {
  for (const mark of state.field(parsedField).marks) {
    // Highlights and comments change nothing in the text.
    if (mark.kind === 'hl' || mark.kind === 'cmt') continue;
    for (const { open, content, close, carrier } of mark.segments) {
      // Touching counts: a deletion or a split has no text of its own, and an image next to one,
      // with nothing but space between, may be what the change brings in.
      const end = Math.max(open.to, content.to, close?.to ?? 0, carrier?.to ?? 0);
      if (open.from < to && end > from) return true;
      if (close || content.from !== content.to) continue;
      const before = from >= end && !state.sliceDoc(end, from).trim();
      const after = open.from >= to && !state.sliceDoc(to, open.from).trim();
      if (before || after) return true;
    }
  }
  return false;
}

/** Warnings that mean a marker was read as plain text, so that `pending` can't know its range. */
const UNRELIABLE = new Set(['unclosed-mark', 'duplicate-id', 'kind-mismatch', 'unopened-close']);

/**
 * Whether the parse left out a marker it couldn't read, such as an opener never closed. A change
 * may hide there, so a document like that fetches no remote image at all.
 */
function misread(state: EditorState): boolean {
  return state.field(parsedField).warnings.some((warning) => UNRELIABLE.has(warning.code));
}

/** The least width of an image that is dragged smaller, in px at the theme's own text size. */
const LEAST_WIDTH = 24;

/** How near the image's own size a drag ends to give the image its own size again, in px. */
const SNAP = 4;

/** The width of a resize handle's strip at 100% (the theme's `.rl-image-handle`), which follows the
 * text size within limits (`markScale`, #2357). */
const HANDLE_WIDTH = 14;

/** The text column's width at `line`, in px as it is on screen: what an image may fill. */
function columnPx(view: EditorView, line: Element | null): number {
  const el = line ?? view.contentDOM;
  const style = getComputedStyle(el);
  return (
    el.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0')
  );
}

/**
 * The width of the text column in the unit a width is written in: px at the theme's own text size,
 * which the text size multiplies when the image is drawn. What a step of Bigger or Smaller stops at
 * (#2344).
 */
export function columnWidth(view: EditorView): number {
  const scale = parseFloat(getComputedStyle(view.contentDOM).getPropertyValue('--rl-text-scale'));
  const width = columnPx(view, null) / (scale || 1);
  return width > 0 ? width : 720;
}

/** The handles of a drawn picture, which a press on takes for itself: the resize strips and the move
 * handle (#1883). */
const PICTURE_HANDLES = '.rl-image-handle, .rl-image-move';

/** A list item's line, which hangs its text (`rl-hang`). */
const IN_ITEM = '.cm-line.rl-hang';

/** The picture, or its alt text. */
class ImageWidget extends WidgetType {
  readonly alt: string;
  /** What the image loads from; null draws the alt text. */
  readonly url: string | null;
  /** The image is a line of its own: a block, which an alignment places. */
  readonly own: boolean;
  /** The width the document gives it, in px at the theme's own text size, or null. */
  readonly width: number | null;
  /** Where it is drawn in its line (`drawnAlign`): at the left unless the document places it. */
  readonly align: ImageAlign;
  /** The local path the host may know the size of, or null. */
  readonly path: string | null;
  /** The selection is this image (a click on it): it is drawn with an outline and its handles. */
  readonly selected: boolean;
  /** The image is all of a link's text, which opens with the key that opens (design §5.2). */
  readonly linked: boolean;
  /** Its address is in a link definition: it has no size of its own, and no handles (#1849). */
  readonly fixed: boolean;

  constructor(
    alt: string,
    url: string | null,
    own: boolean,
    width: number | null = null,
    align: ImageAlign = 'left',
    path: string | null = null,
    selected = false,
    linked = false,
    fixed = false,
  ) {
    super();
    this.fixed = fixed;
    this.path = path;
    this.selected = selected;
    this.linked = linked;
    this.alt = alt;
    this.url = url;
    this.own = own;
    this.width = width;
    this.align = align;
  }

  override eq(other: ImageWidget): boolean {
    return (
      other.alt === this.alt &&
      other.url === this.url &&
      other.own === this.own &&
      other.width === this.width &&
      other.align === this.align &&
      other.path === this.path &&
      other.selected === this.selected &&
      other.linked === this.linked &&
      other.fixed === this.fixed
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = this.own ? 'rl-image rl-image-own' : 'rl-image';
    if (this.own && this.align !== 'left') wrap.classList.add(`rl-image-${this.align}`);
    if (this.selected) wrap.classList.add('rl-image-selected');
    // The link that holds the image is drawn on it: a mark has no text of its own to wrap.
    if (this.linked) wrap.classList.add('rl-link');
    const showAlt = () => {
      wrap.className += ' rl-image-missing';
      wrap.replaceChildren(this.alt || 'image');
      view.requestMeasure();
    };
    // A local picture whose file isn't there: a box with its name, and Find… (#1350).
    const showMissing = () => {
      if (this.path === null) return showAlt();
      wrap.classList.remove('rl-image-selected');
      wrap.classList.add('rl-image-missing', 'rl-image-box');
      const name = document.createElement('span');
      name.className = 'rl-image-box-name';
      name.textContent = this.path.split('/').pop() || this.path;
      wrap.title = `${this.path} isn’t there`;
      // The box shows the file's name; a screen reader still hears the picture's alt text.
      name.setAttribute('role', 'img');
      name.setAttribute('aria-label', this.alt ? `${this.alt}: ${wrap.title}` : wrap.title);
      wrap.replaceChildren(name);
      const find = view.state.facet(pictureFinder);
      if (find) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rl-image-find';
        button.textContent = 'Find…';
        button.setAttribute('aria-label', `Find ${name.textContent}`);
        // The press is the button's: the caret stays where it is, and the source stays hidden.
        button.addEventListener('mousedown', (event) => {
          event.preventDefault();
          event.stopPropagation();
        });
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          find();
        });
        wrap.append(button);
      }
      view.requestMeasure();
    };
    if (this.url === null) {
      showAlt();
      return wrap;
    }
    // A picture loaded before its line was drawn takes its image, which has its pixels (#2330).
    const ahead = takeAhead(view, this.url);
    const img = ahead ?? document.createElement('img');
    img.alt = this.alt;
    img.draggable = false;
    // The file is read when it is near, and its size is known before: the room is held, and the
    // page doesn't move when it arrives.
    if (!ahead) img.loading = 'lazy';
    img.decoding = 'async';
    this.reserve(view, img);
    // A remote image learns nothing of the document it is in.
    img.referrerPolicy = 'no-referrer';
    // The width that is written, times the text size, which a CSS max-width keeps within the column.
    if (this.width !== null) img.style.setProperty('width', textPx(this.width));
    const onLoad = () => {
      // At its natural width times the text size, unless the document says another.
      if (this.width === null && img.naturalWidth > 0) {
        img.style.setProperty('width', textPx(img.naturalWidth));
      }
      view.requestMeasure();
    };
    img.addEventListener('load', onLoad);
    img.addEventListener('error', showMissing);
    if (!ahead) img.src = this.url;
    // An image loaded already tells no load: what its load would do is done now.
    else if (img.complete) queueMicrotask(onLoad);
    // The image sits in a frame as big as it is, so that its handles are at its edges and as tall as
    // it: an image on a line of its own would else have them at the text column's, and one in a line of
    // text at the height of the line.
    const frame = document.createElement('span');
    frame.className = 'rl-image-frame';
    wrap.append(frame);
    frame.append(img);
    // Where the handles stand is known before the image is first drawn, and again when it loads or
    // its look changes: never only when the pointer moves, which showed them in the margin for a
    // moment (#1195).
    placeHandles(view, wrap, frame);
    const onHandles = () => placeHandles(view, wrap, frame);
    img.addEventListener('load', onHandles);
    // The listeners are this picture's, over its wrap and frame: an image that moves to another
    // picture (`handOver`) leaves them behind.
    unbind.set(img, () => {
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', showMissing);
      img.removeEventListener('load', onHandles);
    });
    // As the pointer moves over the image, so that a width or window that changed since is seen (a
    // toggle that changes nothing costs nothing).
    const place = () => writeHandles(frame, readHandles(wrap, frame));
    frame.addEventListener('pointerenter', place);
    frame.addEventListener('pointermove', place);
    // The image in the frame now: a line drawn again hands the loaded image of the old picture to
    // this one (`handOver`), and a drag resizes what is on the page.
    const here = () => frame.querySelector<HTMLImageElement>(':scope > img') ?? img;
    for (const side of ['left', 'right'] as const) {
      // The edge on the side an aligned image is anchored to stays where it is, so a handle there
      // would widen the image without the edge following the pointer (#633): there is none.
      if (this.own && this.align === side) continue;
      // A size has no place in its text, which holds no address (#1849).
      if (this.fixed) continue;
      const handle = document.createElement('span');
      handle.className = `rl-image-handle rl-image-handle-${side}`;
      handle.title = 'Drag to resize';
      handle.addEventListener('pointerdown', (event) =>
        beginResize(view, {
          wrap,
          frame,
          img: here(),
          side,
          event,
          own: this.own,
          align: this.align,
        }),
      );
      // The press is the handle's: the caret stays where it is, and the source stays hidden.
      handle.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      frame.append(handle);
    }
    // A picture on a line of its own has a table's handle at its top left (#1883), and so has one in
    // a list item's line, which the item moves by (#2333): the theme hides it in a paragraph's.
    if (!this.fixed) frame.append(moveHandle(view, wrap));
    shown.set(wrap, this);
    keepFor(view, this, wrap, frame, img);
    return wrap;
  }

  /**
   * A change of the selection alone (a click on the image, or the caret leaving it) changes the
   * outline and keeps the handles where they are: the picture isn't drawn again, so that nothing
   * flashes or moves (#1195).
   */
  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const before = shown.get(dom);
    if (!before || !before.sameButSelection(this)) return false;
    dom.classList.toggle('rl-image-selected', this.selected);
    shown.set(dom, this);
    const frame = dom.querySelector<HTMLElement>('.rl-image-frame');
    if (frame) placeHandles(view, dom, frame);
    return true;
  }

  private sameButSelection(other: ImageWidget): boolean {
    return new ImageWidget(
      this.alt,
      this.url,
      this.own,
      this.width,
      this.align,
      this.path,
      other.selected,
      this.linked,
      this.fixed,
    ).eq(other);
  }

  /**
   * Gives `img` the width and height of its file before it loads, from the host (`imageSize`): the
   * width attribute and the height attribute make the browser hold the aspect ratio, and, unless the
   * document says a width, the natural width times the text size is held too. Does nothing once the
   * image has loaded, which knows its own size.
   */
  private reserve(view: EditorView, img: HTMLImageElement): void {
    reserveSize(view, this.path, this.width, img);
  }

  /** A drag on a handle ends with the widget, whose pointer events then have nowhere to go. */
  override destroy(dom: HTMLElement): void {
    drags.get(dom)?.();
    handOver(dom);
    // Its image, if it is still its own, is held for a scroll back (#2330).
    const img = dom.querySelector<HTMLImageElement>(':scope > .rl-image-frame > img');
    const owner = owners.get(dom)?.view;
    if (img && owner && this.url !== null) {
      // The listeners are this picture's, over its wrap and frame, which are let go: the image
      // held keeps none of them (a late error would mark a wrap no longer drawn).
      unbind.get(img)?.();
      unbind.delete(img);
      leaveAhead(owner, this.url, img);
    }
  }

  /** A click on the image selects it (`imageSelection`); a handle is pressed instead. */
  override ignoreEvent(event: Event): boolean {
    return event.target instanceof Element && event.target.closest(PICTURE_HANDLES) !== null;
  }
}

/**
 * A press on a picture, or on its handle: the picture is selected, and a drag moves the line it is
 * in as blocks are moved (one step to undo, tracked with Track Changes on), never a selection of the
 * text and never the page's own drag of it (#2334). False where it is no picture's.
 */
function pressPicture(view: EditorView, wrap: Element, event: MouseEvent): boolean {
  const image = pictureAt(view, wrap);
  if (!image) return false;
  view.dispatch({
    selection: { anchor: image.from, head: image.to },
    userEvent: 'select.pointer',
  });
  view.focus();
  const line = view.state.doc.lineAt(image.from);
  // The block the line is in: itself, or the list item it is a paragraph of.
  const run = blockRunAt(view.state.doc.toString(), { from: line.from, to: line.to });
  const range = run
    ? { from: Math.min(line.from, run.textFrom), to: Math.max(line.to, run.to) }
    : { from: line.from, to: line.to };
  // The press already selected the picture, which is all a click does: nothing to run.
  dragBlockAt(view, range, event, () => {});
  return true;
}

/**
 * The handle at the top left of a picture, as a table has (#1883): a press selects the picture, and
 * a drag from it moves the picture's line as blocks are moved. A right-click on it is the picture's,
 * as one on the picture is: the toolbar opens there with the Image menu down.
 */
function moveHandle(view: EditorView, wrap: HTMLElement): HTMLElement {
  const handle = document.createElement('span');
  handle.className = 'rl-image-move';
  // A button VoiceOver names and explains; the keyboard selects and moves the picture without it.
  handle.setAttribute('role', 'button');
  handle.setAttribute('aria-label', objectHandleLabel('picture'));
  handle.setAttribute('aria-description', objectHandleDescription('picture'));
  handle.title = objectHandleLabel('picture');
  handle.append(handleDots());
  handle.addEventListener('mousedown', (event) => {
    // The press is the handle's: the caret doesn't come here, and the source stays hidden.
    event.preventDefault();
    event.stopPropagation();
    // A Control-click is a right-click on a Mac: no drag.
    if (event.button !== 0 || event.ctrlKey) return;
    pressPicture(view, wrap, event);
  });
  return handle;
}

/** The widget each drawn image shows, for `updateDOM` to tell what changed. */
const shown = new WeakMap<HTMLElement, ImageWidget>();

/** The pictures a view drew last, and what each element is for. */
interface Kept {
  /** What the picture is drawn from and how: the pictures that look alike share it. */
  key: string;
  wrap: HTMLElement;
  frame: HTMLElement;
  img: HTMLImageElement;
  /** The update that made it (`finished`). */
  made: number;
  /** Whether its image is another picture's, handed over. */
  given: boolean;
  /** The width the document gives it, or null for the image's own. */
  width: number | null;
}
const latest = new WeakMap<EditorView, Kept[]>();
const owners = new WeakMap<HTMLElement, { view: EditorView; entry: Kept }>();
/** The updates a view has finished: the pictures made in the one that is going on have this number. */
const finished = new WeakMap<EditorView, number>();
/** Takes a picture's own listeners off its image. */
const unbind = new WeakMap<HTMLImageElement, () => void>();

/** The most pictures a view remembers. */
const KEPT = 48;

/**
 * A picture drawn again keeps its image (#1573). CodeMirror draws a line again when its decorations
 * change (a selection across blocks makes it a whole block) or the window moves, and a picture that
 * starts the changed stretch is made again, not taken from the old line: its new `<img>` is blank
 * until it has loaded and decoded, and the picture flashed as an empty box in the selection's tint.
 * The picture is remembered here by what it is drawn from, not by where it stands: an edit above it
 * moves it, and CodeMirror keeps the element, which then holds the place it was made at. `handOver`,
 * called as the old one is let go, gives its loaded image to a picture made in the same update.
 */
function keepFor(
  view: EditorView,
  widget: ImageWidget,
  wrap: HTMLElement,
  frame: HTMLElement,
  img: HTMLImageElement,
): void {
  const key = JSON.stringify([
    widget.alt,
    widget.url,
    widget.own,
    widget.width,
    widget.align,
    widget.path,
    widget.linked,
  ]);
  let kept = latest.get(view);
  if (!kept) latest.set(view, (kept = []));
  const entry: Kept = {
    key,
    wrap,
    frame,
    img,
    made: finished.get(view) ?? 0,
    given: false,
    width: widget.width,
  };
  kept.push(entry);
  if (kept.length > KEPT) kept.shift();
  owners.set(wrap, { view, entry });
}

/**
 * The picture at `dom` is being let go: when others were made for the same look in the same update,
 * the first of them that has no image from another takes the image of this one, which is drawn
 * already, in place of its own, which is not. The pictures go in the order they stand, so that two
 * alike each keep theirs. The update is not painted until it is done, so nothing blinks.
 */
function handOver(dom: HTMLElement): void {
  const owner = owners.get(dom);
  const kept = owner && latest.get(owner.view);
  if (!owner || !kept) return;
  const at = kept.indexOf(owner.entry);
  if (at >= 0) kept.splice(at, 1);
  const old = dom.querySelector<HTMLImageElement>(':scope > .rl-image-frame > img');
  if (!old || !old.complete || old.naturalWidth === 0) return;
  const now = finished.get(owner.view) ?? 0;
  const next = kept.find(
    (k) => k.made === now && !k.given && k.key === owner.entry.key && k.img.parentNode === k.frame,
  );
  // Not replaced: the line went out of the window, or the picture is gone.
  if (!next) return;
  // The old image's listeners are the old picture's, over its wrap and frame.
  unbind.get(old)?.();
  unbind.delete(old);
  // An image is complete before its load event is told, and that event now goes to no one: the
  // width its load gives it is given here (a picture with a written width has it from the start).
  // Without it the picture stayed at its natural size, half its width at 200% (#1884, #1850).
  if (!old.style.width) old.style.setProperty('width', textPx(old.naturalWidth));
  next.frame.replaceChild(old, next.img);
  next.img = old;
  next.given = true;
  // Its natural width times the text size, as its own load would have given it: an image is complete
  // before its load event is dispatched, and one handed over in between has lost the listener that
  // was to set it (#1857: drawn at its own pixels at 200% text).
  if (next.width === null) old.style.setProperty('width', textPx(old.naturalWidth));
  placeHandles(owner.view, next.wrap, next.frame);
}

/**
 * A handle stands outside the picture, unless that is outside the text column (a column-wide
 * image): there it would lie in the margin, under a note, so it stands inside that edge instead.
 */
function placeHandles(view: EditorView, wrap: HTMLElement, frame: HTMLElement): void {
  // The layout is read together for every picture drawn at once, and the classes written after.
  view.requestMeasure({
    read: () => readHandles(wrap, frame),
    write: (inside) => writeHandles(frame, inside),
  });
}

/** Whether each handle stands inside its edge; null when nothing is to change. */
function readHandles(
  wrap: HTMLElement,
  frame: HTMLElement,
): { left: boolean; right: boolean } | null {
  // Not while a drag holds a handle: it stays where the pointer took it.
  if (frame.closest('.rl-image-resizing')) return null;
  const line = wrap.closest('.cm-line')?.getBoundingClientRect();
  const box = frame.getBoundingClientRect();
  if (!line || box.width === 0) return null;
  const width = Math.round(HANDLE_WIDTH * markScale(frame));
  return {
    left: box.left - width < line.left,
    right: box.right + width > line.right,
  };
}

function writeHandles(frame: HTMLElement, inside: { left: boolean; right: boolean } | null): void {
  if (!inside) return;
  frame.classList.toggle('rl-handle-in-left', inside.left);
  frame.classList.toggle('rl-handle-in-right', inside.right);
}

/** The drags that are going on, by the image they resize, which a widget that goes ends. */
const drags = new WeakMap<HTMLElement, () => void>();

/** What a drag on a handle is told about the image it resizes. */
interface Drag {
  wrap: HTMLElement;
  frame: HTMLElement;
  img: HTMLImageElement;
  side: 'left' | 'right';
  event: PointerEvent;
  own: boolean;
  align: ImageAlign;
}

/**
 * A drag on a handle: the image takes the width of the pointer as it moves (nothing is written),
 * and the width is written when the pointer is released, as one change that one Undo takes back. It
 * keeps its aspect, as its height follows its width. A centered image grows at both edges, so its
 * edge follows the pointer at twice the distance. A drag that ends at the image's own size, or
 * beyond what the column holds, gives it no width, so that it is `![]()` again; Escape gives the
 * size it had.
 */
function beginResize(view: EditorView, drag: Drag): void {
  const { wrap, frame, img, side, event, own, align } = drag;
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const handle = event.currentTarget as HTMLElement;
  const scale =
    parseFloat(getComputedStyle(view.contentDOM).getPropertyValue('--rl-text-scale')) || 1;
  const column = columnPx(view, wrap.closest('.cm-line'));
  const startWidth = img.getBoundingClientRect().width;
  const startX = event.clientX;
  const written = img.style.getPropertyValue('width');
  // The edge follows the pointer when the image grows at both of its edges.
  const gain = own && align === 'center' ? 2 : 1;
  const least = Math.min(LEAST_WIDTH * scale, column);
  const natural = img.naturalWidth * scale;
  let width = startWidth;
  const badge = document.createElement('span');
  badge.className = 'rl-image-badge';
  frame.append(badge);
  const show = () => {
    badge.textContent = `${Math.round(width / scale)} px`;
  };
  show();
  wrap.classList.add('rl-image-resizing');
  try {
    handle.setPointerCapture(event.pointerId);
  } catch {
    // A pointer that is gone already: the drag has nothing to follow.
  }

  const move = (at: PointerEvent) => {
    const delta = (side === 'right' ? at.clientX - startX : startX - at.clientX) * gain;
    width = Math.min(Math.max(startWidth + delta, least), column);
    img.style.setProperty('width', `${width}px`);
    show();
  };
  const finish = (commit: boolean) => {
    drags.delete(wrap);
    handle.removeEventListener('lostpointercapture', cancel);
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    badge.remove();
    wrap.classList.remove('rl-image-resizing');
    try {
      handle.releasePointerCapture(event.pointerId);
    } catch {
      // Released already.
    }
    img.style.setProperty('width', written);
    if (!commit || width === startWidth) return;
    // The image's own size, or the column's if that is less, is no width at all.
    const fit = natural > 0 ? Math.min(natural, column) : 0;
    const asked = fit > 0 && Math.abs(width - fit) <= SNAP ? null : Math.round(width / scale);
    let at: number;
    try {
      at = view.posAtDOM(wrap);
    } catch {
      // The widget was replaced while the pointer was down: the image is another now.
      return;
    }
    setImageLook(view, { width: asked }, at, view.state.facet(noticeFacet));
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = (at: Event) => {
    if ((at as KeyboardEvent).key !== 'Escape') return;
    at.stopPropagation();
    finish(false);
  };
  drags.set(wrap, cancel);
  handle.addEventListener('lostpointercapture', cancel);
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}

/** A pending change's markers, as docs/format.md §2.1 defines them: `<!--ins k3x9-->`, `<!--/k3x9-->`,
 * `<!--del k3x9 payload-->` (the payload on one line, any text but `-->`). */
const ID = '[bcdfghjkmnpqrstvwxz][bcdfghjkmnpqrstvwxz2-9]{3}';
const MARKER = new RegExp(
  `<!--(?:/${ID}|(?:ins|del|sub|fmt|hl|cmt|split) ${ID}(?: (?:(?!-->).)*)?)-->`,
  'g',
);

/**
 * Whether the image stands alone in its paragraph's line: nothing but space and the markers of a
 * pending change around it. Track Changes on writes the markers beside an image it adds, which must
 * not draw it in the line of text where the same image is a block with it off.
 */
export function aloneInItsLine(state: EditorState, node: { from: number; to: number }): boolean {
  const line = state.doc.lineAt(node.from);
  if (node.to > line.to) return false;
  // A list item's marker, its task box, and a quote's `>` in front of it are the line's container,
  // not words: a picture that is all of an item's line is on a line of its own (#2332). They are
  // only where the block that holds it (a paragraph, or the tag it is written as) starts on this
  // line after nothing but them: a line that reads `2. ` inside a paragraph (which a `2.` can't
  // interrupt) is the paragraph's words.
  let from = line.from;
  const block = blockAt(state, node.from);
  if (
    block !== null &&
    block.from > line.from &&
    block.from <= node.from &&
    CONTAINER_PREFIX.test(state.sliceDoc(line.from, block.from))
  ) {
    from = block.from;
    // (a task's box, at the start of its item's block)
    if (block.inItem) {
      const box = /^\[[ xX]\](?=[ \t])/.exec(state.sliceDoc(from, node.from));
      if (box) from += box[0].length;
    }
  }
  if (from === line.from && block !== null && block.from < line.from && line.number > 1) {
    // The block began on a line above: after a hard break (`\` or two spaces), or under a callout's
    // opener (`> [!NOTE]`), the picture starts a line of its own as drawn, and this line's quote
    // markers are its container, not words (#2374, the review of #2366).
    const above = state.doc.line(line.number - 1).text.replace(MARKER, '');
    if (/(?:\\| {2,})$/.test(above) || CALLOUT_OPENER.test(above)) {
      from += /^[ \t]*(?:>[ \t]?)*/.exec(state.sliceDoc(line.from, node.from))![0].length;
    }
  }
  const around = state.sliceDoc(from, node.from) + state.sliceDoc(node.to, line.to);
  return around.replace(MARKER, '').trim() === '';
}

/** A callout's first line, as Obsidian and GitHub write it: `> [!NOTE]`, with a title or not. */
const CALLOUT_OPENER = /^[ \t]*(?:>[ \t]?)+\[![A-Za-z]+\][+-]?(?:[ \t].*)?$/;

/** The block that holds `at` in a list item, a quote or the document: where it starts, and whether
 * it is an item's. Null where none holds it. */
function blockAt(state: EditorState, at: number): { from: number; inItem: boolean } | null {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(at, 1);
    node;
    node = node.parent
  ) {
    const parent = node.parent?.name;
    if (parent === 'ListItem' || parent === 'Blockquote' || parent === 'Document') {
      return { from: node.from, inItem: parent === 'ListItem' };
    }
  }
  return null;
}

/** The containers a line starts with, and nothing else: quotes' `>`, list items' bullets or
 * numbers, a task's box. */
const CONTAINER_PREFIX =
  /^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?))*[ \t]*$/;

/**
 * Where an image is drawn in its line (#1866): where its `align` says, and at the left with none,
 * as GitHub, Word and Quick Look draw it. A figure of a pandoc file (`{#fig-sketch}`, alone in its
 * line) is centered with its caption, as Quarto prints a figure. What the picture is drawn with,
 * and what the Image menu checks.
 */
export function drawnAlign(state: EditorState, image: ImageElement): ImageAlign {
  return figureId(image) !== null && aloneInItsLine(state, image) ? 'center' : image.align;
}

/** Whether an image node is inside a link that is drawn as one (it has a destination or a label). */
function isLinked(node: SyntaxNode): boolean {
  const link = node.parent;
  return (
    link?.name === 'Link' && (link.getChild('URL') !== null || link.getChild('LinkLabel') !== null)
  );
}

/**
 * The alt text of a Markdown image as a screen reader should read it (#1651): the words as the
 * page shows them, with no marker of a change, no mark of emphasis, code or a link, no address and no
 * escape: `A *very* [link](x)` is "A very link", and a formula is its TeX. Null for no words' place.
 */
export function plainAlt(state: EditorState, node: SyntaxNode): string | null {
  const [open, close] = node.getChildren('LinkMark');
  if (!open || !close) return null;
  const from = open.to;
  const to = close.from;
  // What is no part of the words: marks, addresses and titles, in the order of the text.
  const apart: [number, number][] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter(child) {
      if (child.from < from || child.to > to) return undefined;
      if (/Mark$/.test(child.name) || ['URL', 'LinkTitle', 'LinkLabel'].includes(child.name)) {
        apart.push([child.from, child.to]);
        return false;
      }
      return undefined;
    },
  });
  let text = '';
  for (const run of shownRuns(state, from, to)) {
    let at = run.from;
    for (const [start, end] of apart) {
      if (end <= at || start >= run.to) continue;
      if (start > at) text += state.sliceDoc(at, start);
      at = Math.max(at, Math.min(end, run.to));
    }
    if (at < run.to) text += state.sliceDoc(at, run.to);
  }
  return readMarkdown(text)
    .replace(/\$(\S(?:[^$]*\S)?)\$/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The decoration that draws an image node, or null for one that stays source. */
export function imageDecoration(state: EditorState, node: SyntaxNode): Decoration | null {
  const image = imageOfNode(state, node);
  if (!image) return null;
  const source = sourceOf(image.src);
  let url: string | null = null;
  let path: string | null = null;
  if (source.kind === 'remote') {
    // A reference-style image's address is in its definition, which a pending change may hold.
    const label = node.getChild('URL') ? null : referenceLabel(state, node);
    const defined = label === null ? null : referenceDefinition(state, label, false);
    const held =
      pending(state, image.from, image.to) ||
      (defined !== null && pending(state, defined.from, defined.to));
    url = misread(state) || held ? null : source.url;
  } else if (source.kind === 'data') {
    url = source.url;
  } else if (source.kind === 'local') {
    url = state.facet(imageResolver)?.(source.path) ?? null;
    if (url !== null) path = source.path;
  }
  const own = aloneInItsLine(state, image);
  const selected = state.selection.ranges.some(
    (range) => !range.empty && range.from === image.from && range.to === image.to,
  );
  // The caret steps over the image as one unit (`imageAtom`), as over a hard break's spaces.
  // A Markdown image's alt text, as a screen reader reads it: no marks, markers or addresses.
  const alt = image.form === 'markdown' ? (plainAlt(state, node) ?? image.alt) : image.alt;
  return Decoration.replace({
    widget: new ImageWidget(
      alt,
      url,
      own,
      image.width,
      drawnAlign(state, image),
      path,
      selected,
      isLinked(node),
      image.definition !== undefined,
    ),
    imageAtom: true,
  });
}

/**
 * The pictures near what is drawn are loaded before their lines are (#2330): local files and `data:`
 * pictures only, each from what its drawn picture would load. A remote picture is fetched only as
 * its line comes near the window, as before: opening a document fetches none it doesn't show (a
 * tracking pixel in a document someone sent), and none a pending change holds.
 */
export function picturesLoadedAhead(): Extension {
  return picturesAhead((state, node) => {
    const image = imageOfNode(state, node);
    if (!image || sourceOf(image.src).kind === 'remote') return null;
    const spec = imageDecoration(state, node)?.spec as { widget?: unknown } | undefined;
    const widget = spec?.widget;
    return widget instanceof ImageWidget ? widget.url : null;
  });
}

/**
 * The remote images the preview doesn't fetch, among the selected text of `state`: written
 * destinations of those in a pending change, or null when the file is misread, which holds back
 * every remote image. What the preview won't load, a copy won't hand to another app to load.
 */
export function heldRemoteImages(state: EditorState): Set<string> | null {
  if (misread(state)) return null;
  const held = new Set<string>();
  for (const { from, to } of state.selection.ranges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        if (!IMAGE_NODES.has(node.name)) return;
        const image = imageOfNode(state, node.node);
        if (!image) return;
        const source = sourceOf(image.src);
        if (source.kind === 'remote' && pending(state, image.from, image.to)) held.add(source.url);
      },
    });
  }
  return held;
}

/** The local path, as the document writes it and decoded, of an image node; null for a remote one. */
function localPathOf(state: EditorState, node: SyntaxNode): string | null {
  const image = imageOfNode(state, node);
  if (!image) return null;
  const source = sourceOf(image.src);
  return source.kind === 'local' ? source.path : null;
}

/** The `Image` node whose attribute block ends at `pos`, or null. */
function imageAtEnd(state: EditorState, pos: number): SyntaxNode | null {
  const image = imageAt(state, pos);
  if (image === null || image.to !== pos || image.form !== 'markdown' || image.block === null) {
    return null;
  }
  const node = syntaxTree(state).resolveInner(image.from, 1);
  return node.name === 'Image' ? node : null;
}

/** The image node, a `![]()` or an `<img>`, that holds or touches `pos`, or null. */
function imageNodeAt(state: EditorState, pos: number): SyntaxNode | null {
  // A caret after a pandoc image's attribute block is beside the image, as one after `)` is.
  const ended = imageAtEnd(state, pos);
  if (ended !== null) return ended;
  for (const side of [1, -1] as const) {
    for (
      let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      if (IMAGE_NODES.has(node.name) && imageOfNode(state, node)) return node;
    }
  }
  return null;
}

/**
 * The local image under the caret, or the first in the selection: its path as the document writes
 * it, decoded (`img/a b.png`). Null when there is none, or it is a remote one, which no other app
 * edits. What `openImage` is given, and what the command that edits an image answers to.
 */
export function localImageAt(state: EditorState): string | null {
  const { from, to, empty } = state.selection.main;
  if (empty) {
    const node = imageNodeAt(state, from);
    return node ? localPathOf(state, node) : null;
  }
  let found: string | null = null;
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      if (found !== null || !IMAGE_NODES.has(node.name)) return;
      found = localPathOf(state, node.node);
    },
  });
  return found;
}

/**
 * Whether the selection has an end strictly inside the image's syntax, which only a click in
 * hidden text or an edit can bring about: the source shows then, so that it can be read and
 * mended. A caret at either end of the image, or a selection of the whole image, does not show it.
 * An end in `except`, the words of a figure's caption (#1585), is none that shows it: they are text
 * in the line, edited where they are.
 */
export function selectionInside(
  state: EditorState,
  from: number,
  to: number,
  except?: { from: number; to: number },
): boolean {
  const inside = (pos: number) =>
    pos > from && pos < to && !(except && pos >= except.from && pos <= except.to);
  return state.selection.ranges.some((range) =>
    range.empty ? inside(range.head) : inside(range.from) || inside(range.to),
  );
}

/**
 * A click on an image selects it, drawn as the image with its handles and an outline; its Markdown
 * or HTML stays hidden (it shows in Plain, and the Image menu and the handles change its alt text
 * and size). The caret moves past it with the arrows, and Delete or typing replaces it.
 */
export function imageSelection(): Extension {
  return [selectedImageLook, clickSelects, countUpdates];
}

/** Counts the updates a view finishes, which the kept pictures are told apart by (`finished`). */
const countUpdates = EditorView.updateListener.of((update) => {
  finished.set(update.view, (finished.get(update.view) ?? 0) + 1);
});

/** While the selection is one image, the page's own selection color stays off the line: the image's
 * outline is the selection. */
const selectedImageLook = EditorView.editorAttributes.compute(
  ['selection', 'doc'],
  (state): Record<string, string> => {
    const { from, to, empty } = state.selection.main;
    // Raw draws no image: its selection is the page's own.
    if (empty || state.selection.ranges.length !== 1) return {};
    if (state.field(viewModeField, false) === 'raw') return {};
    const node = imageNodeAt(state, from);
    const image = node && imageOfNode(state, node);
    return image && image.from === from && image.to === to ? { class: 'rl-image-is-selected' } : {};
  },
);

/**
 * The text of the picture drawn at `element` (the picture, or anything in it, its handles among
 * them), or null where no picture is drawn there: what a right-click on it selects (#1883).
 */
export function pictureAt(view: EditorView, element: Element): { from: number; to: number } | null {
  const wrap = element.closest('.rl-image');
  if (!wrap || !view.contentDOM.contains(wrap)) return null;
  let node: SyntaxNode | null;
  try {
    node = imageNodeAt(view.state, view.posAtDOM(wrap));
  } catch {
    return null;
  }
  const image = node && imageOfNode(view.state, node);
  return image ? { from: image.from, to: image.to } : null;
}

// A click selects the picture; a press on it is the picture's too, whose drag moves its line, as
// one from its handle does (#2334). A second press is `imageOpening`'s, which comes first.
const clickSelects = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || event.detail > 1) return false;
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(PICTURE_HANDLES)) return false;
    // The picture as it is drawn (a box for a missing file, with its Find… button, is not), as a
    // block or in a list item's line: among a paragraph's words a drag selects text, as it does.
    const wrap = target.closest('.rl-image');
    if (!wrap || !wrap.querySelector('.rl-image-frame') || target.closest('button')) return false;
    if (!wrap.classList.contains('rl-image-own') && !wrap.closest(IN_ITEM)) return false;
    if (!view.contentDOM.contains(wrap) || !view.contentDOM.isContentEditable) return false;
    return pressPicture(view, wrap, event);
  },
  click(event, view) {
    if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return false;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(PICTURE_HANDLES)) return false;
    const image = pictureAt(view, target);
    if (!image) return false;
    view.focus();
    view.dispatch({
      selection: { anchor: image.from, head: image.to },
      userEvent: 'select.pointer',
    });
    return true;
  },
});

/** How long after the first click of a double-click the second may come, and how far it may move. */
const DOUBLE_CLICK_MS = 700;
const DOUBLE_CLICK_SLOP = 6;

/**
 * A double-click on an image hands its path to `open` (`EditorOptions.openImage`), the host's to
 * open in an app. The first click does what a click on an image does, puts the caret on it and so
 * shows its source, where the second lands; so the pair is told by the first click's image, and the
 * second press is taken whole: no word is selected. A remote image has no file: the pair does
 * nothing for it, not even select.
 */
export function imageOpening(open: (src: string) => void): Extension {
  return EditorView.domEventHandlers({ mousedown: imagePress(open) });
}

/** The press handler of `imageOpening`, for a test to call without the editor's own handling. */
export function imagePress(
  open: (src: string) => void,
): (event: MouseEvent, view: EditorView) => boolean {
  let first: { from: number; doc: EditorState['doc']; at: number; x: number; y: number } | null =
    null;
  return (event, view) => {
    if (event.button !== 0) return false;
    // A second press that lands on a picture is the picture's, whatever the first press did: it
    // opens a local one, and selects nothing, so that no word of its source is ever selected (#1196).
    if (event.detail >= 2) {
      const hit = event.target instanceof Element ? event.target : null;
      const wrap = hit?.closest('.rl-image');
      if (wrap && view.contentDOM.contains(wrap) && !hit?.closest(PICTURE_HANDLES)) {
        first = null;
        let node: SyntaxNode | null = null;
        try {
          node = imageNodeAt(view.state, view.posAtDOM(wrap));
        } catch {
          // The widget is gone already.
        }
        if (!node) return false;
        if (event.detail === 2) {
          const path = localPathOf(view.state, node);
          if (path !== null) {
            try {
              open(path);
            } catch (error) {
              console.warn('Could not open the image', error);
            }
          }
        }
        return true;
      }
    }
    if (event.detail === 2 && first) {
      const press = first;
      first = null;
      const near =
        Date.now() - press.at <= DOUBLE_CLICK_MS &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DOUBLE_CLICK_SLOP;
      if (!near || view.state.doc !== press.doc) return false;
      const node = imageNodeAt(view.state, press.from);
      if (!node) return false;
      const path = localPathOf(view.state, node);
      if (path !== null) {
        try {
          open(path);
        } catch (error) {
          console.warn('Could not open the image', error);
        }
      }
      return true;
    }
    first = null;
    const target = event.target;
    const wrap = target instanceof Element ? target.closest('.rl-image') : null;
    if (event.detail === 1 && wrap && view.contentDOM.contains(wrap)) {
      const node = imageNodeAt(view.state, view.posAtDOM(wrap));
      if (node) {
        first = {
          from: node.from,
          doc: view.state.doc,
          at: Date.now(),
          x: event.clientX,
          y: event.clientY,
        };
      }
    }
    return false;
  };
}
