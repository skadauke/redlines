// A picture's height before it is drawn (#1431). CodeMirror draws only the lines near the window and
// counts the others by their text, so a line holding a picture counted as a line of text until it
// came into view, and then took the picture's height: the page grew as each picture was first drawn,
// and the scrollbar's thumb shrank and moved.
//
// Each picture on a line of its own gets, just above its line, a block widget with no height of its
// own whose `estimatedHeight` is what the picture adds to a line of text. CodeMirror counts it for
// as long as the line isn't drawn, and once it is drawn it measures the widget at 0 and the line at
// the picture's height: the page's height is the same before and after. (The picture's own widget
// can't say it: the preview draws it only near the window.) A picture's size is known before it is
// drawn (`imageSizer`, which the app answers at once for the pictures it asked about when the
// document opened, #1367); what it is drawn at depends on the text column and the text size, which
// are measured here, and when they change the pictures are counted again.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { IMAGE_NODES, imageOfNode } from '../image-size.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { aloneInItsLine, imageSizer, refreshImagesEffect, sourceOf } from './image.ts';

/** The space a picture on its own line keeps above and below it, in px at 100% (`.rl-image-own`). */
const OWN_PADDING = 6;

/** The space between blocks where the theme names none, in px at 100% (`SPACE` in theme.ts). */
const BLOCK_SPACE = 16;

/** How long the text or the column holds still before the pictures are counted again, in ms. */
const SETTLE_MS = 250;

/**
 * The text column's width in px as drawn, the text size, a line of text's height, and what a drawn
 * picture's line holds besides the picture (the space above its block and its padding), as measured
 * on a picture drawn now, or, before one is, as it is worked out.
 */
interface Column {
  width: number;
  scale: number;
  line: number;
  around: number;
}

/**
 * How much taller than a line of text a picture of `size` is drawn, in whole px: at the width the
 * document writes (in px at 100%) or its own, times the text size, at most the column's, with what
 * its line holds besides it.
 */
export function pictureRoom(
  size: { width: number; height: number },
  written: number | null,
  column: Column,
): number {
  if (!(column.width > 0) || !(size.width > 0) || !(size.height > 0)) return 0;
  const width = Math.min((written ?? size.width) * column.scale, column.width);
  const height = (width * size.height) / size.width + column.around;
  return Math.max(0, Math.round(height - column.line));
}

/** The room a picture adds, before its line is drawn: nothing drawn, only counted. */
class PictureRoom extends WidgetType {
  readonly room: number;
  constructor(room: number) {
    super();
    this.room = room;
  }
  override eq(other: PictureRoom): boolean {
    return other.room === this.room;
  }
  override get estimatedHeight(): number {
    return this.room;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'rl-picture-room';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const setRooms = StateEffect.define<DecorationSet>();

const roomsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setRooms)) return effect.value;
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The size of the local image at `path` when the host knows it at once; null otherwise. */
function knownSize(state: EditorState, path: string): { width: number; height: number } | null {
  const sizer = state.facet(imageSizer);
  if (!sizer) return null;
  try {
    const answer = sizer(path);
    return answer instanceof Promise ? null : answer;
  } catch {
    return null;
  }
}

/** The most redraws of the page a second, when its drawn height and CodeMirror's count differ. */
const REDRAWS_A_SECOND = 2;

/** How long a count may parse the text further, in ms; past it, what is parsed is counted. */
const PARSE_MS = 50;

/** The rooms of the pictures on lines of their own in `state`, as `[line start, room]`. */
export function pictureRooms(state: EditorState, column: Column): [number, number][] {
  if (state.field(viewModeField, false) === 'raw') return [];
  const rooms: [number, number][] = [];
  const ledger = state.field(parsedField, false)?.ledgerRange;
  let last = -1;
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS) ?? syntaxTree(state);
  tree.iterate({
    enter(node) {
      if (!IMAGE_NODES.has(node.name)) return;
      if (ledger && node.from < ledger.to && node.to > ledger.from) return false;
      const image = imageOfNode(state, node.node);
      if (!image || !aloneInItsLine(state, image)) return;
      const source = sourceOf(image.src);
      if (source.kind !== 'local') return;
      const size = knownSize(state, source.path);
      if (!size) return;
      const line = state.doc.lineAt(image.from).from;
      const room = pictureRoom(size, image.width, column);
      if (room > 0 && line !== last) rooms.push([line, room]);
      last = line;
    },
  });
  return rooms;
}

/** Text that may make or change a picture. */
const PICTURE = /!\[|<img|\]\(/i;

/** Measures the column, and counts the pictures again when it, the text or the images change. */
const roomsPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private column: Column = { width: 0, scale: 1, line: 0, around: 0 };
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(view: EditorView) {
      this.view = view;
      this.measure();
    }

    update(update: ViewUpdate) {
      if (update.geometryChanged) this.measure();
      if (update.geometryChanged || update.viewportChanged) this.check();
      const refreshed = update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(refreshImagesEffect)),
      );
      if (
        refreshed ||
        update.startState.field(viewModeField, false) !== update.state.field(viewModeField, false)
      ) {
        this.soon(0);
      } else if (update.docChanged && this.touchesPictures(update)) {
        this.soon(SETTLE_MS);
      } else if (syntaxTree(update.state).length > syntaxTree(update.startState).length) {
        // The parse reached further: pictures it hadn't read yet are counted.
        this.soon(SETTLE_MS);
      }
    }

    /** Whether an edit made, changed or took away a picture: what is counted again. */
    private touchesPictures(update: ViewUpdate): boolean {
      let touches = false;
      const rooms = update.startState.field(roomsField);
      // The lines already read, which held no picture: changes on one long line (a ranged delete's
      // old text is one) read it once, not once each.
      let readFrom = -1;
      let readTo = -1;
      update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
        if (touches) return;
        if (PICTURE.test(inserted.toString())) touches = true;
        else if (PICTURE.test(update.startState.sliceDoc(fromA, toA))) touches = true;
        else {
          const line = update.state.doc.lineAt(fromB);
          const end = update.state.doc.lineAt(toB);
          if (line.from < readFrom || end.to > readTo) {
            if (PICTURE.test(update.state.sliceDoc(line.from, end.to))) touches = true;
            readFrom = line.from;
            readTo = end.to;
          }
          rooms.between(fromA, toA, () => {
            touches = true;
          });
        }
      });
      return touches;
    }

    private measure() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const content = view.contentDOM;
          const style = getComputedStyle(content);
          const width =
            content.clientWidth -
            (parseFloat(style.paddingLeft) || 0) -
            (parseFloat(style.paddingRight) || 0);
          const scale = parseFloat(style.getPropertyValue('--rl-text-scale')) || 1;
          const line = view.defaultLineHeight;
          // A picture drawn now says what its line holds besides it; a few are read, the least.
          let around = Infinity;
          const frames = content.querySelectorAll('.cm-line > .rl-image-own .rl-image-frame');
          for (const frame of Array.from(frames).slice(0, 4)) {
            const own = frame.closest('.cm-line');
            const height = frame.getBoundingClientRect().height;
            if (own && height > 0) {
              around = Math.min(around, own.getBoundingClientRect().height - height);
            }
          }
          if (!Number.isFinite(around)) {
            const space = parseFloat(style.getPropertyValue('--rl-space-block')) || BLOCK_SPACE;
            around = (space + 2 * OWN_PADDING) * scale;
          }
          return { width, scale, line, around };
        },
        write: (column) => {
          const was = this.column;
          if (
            Math.abs(column.width - was.width) < 1 &&
            column.scale === was.scale &&
            Math.abs(column.around - was.around) < 1 &&
            Math.abs(column.line - was.line) < 0.5
          ) {
            return;
          }
          this.column = column;
          // After a pinch or a resize, once it holds still; else (the first time, a picture drawn
          // that says what its line holds, the fonts) at once.
          const resized =
            was.width > 0 &&
            (Math.abs(column.width - was.width) >= 1 || column.scale !== was.scale);
          this.soon(resized ? SETTLE_MS : 0);
        },
      });
    }

    private soon(ms: number) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.count(), ms);
    }

    private count() {
      if (!(this.column.width > 0)) return;
      // Not while a picture's handle is held: new rooms draw the picture's line again, which takes
      // the held handle out of the page and ends the drag (#1857: a second resize right after the
      // first was lost). Counted once it is let go.
      if (this.view.contentDOM.querySelector('.rl-image-resizing')) {
        this.soon(SETTLE_MS);
        return;
      }
      const rooms = pictureRooms(this.view.state, this.column);
      const now: string[] = [];
      this.view.state.field(roomsField).between(0, this.view.state.doc.length, (at, _to, deco) => {
        now.push(`${at}:${(deco.spec as { widget: PictureRoom }).widget.room}`);
      });
      if (rooms.map(([at, room]) => `${at}:${room}`).join(',') === now.join(',')) return;
      const decorations: Range<Decoration>[] = rooms.map(([at, room]) =>
        Decoration.widget({ widget: new PictureRoom(room), block: true, side: -1 }).range(at),
      );
      this.view.dispatch({ effects: setRooms.of(Decoration.set(decorations)) });
    }

    /**
     * Whether the page is drawn as tall as CodeMirror counts it. When a measure brings a picture's
     * line from its estimate to its height while the page is scrolled to its end, CodeMirror counts
     * it but can leave the room it keeps for the lines above the window as it was, which made the
     * page 900 px taller there than it is (#1431); an update draws that room again.
     */
    private check() {
      this.view.requestMeasure({
        key: this.checkKey,
        read: (view) => Math.abs(view.dom.getBoundingClientRect().height - view.contentHeight),
        write: (off) => {
          if (off <= 1 || this.redraw) return;
          // At most a few a second, whatever keeps the two apart: a redraw never runs in a loop.
          const now = Date.now();
          this.redraws = this.redraws.filter((at) => now - at < 1000);
          if (this.redraws.length >= REDRAWS_A_SECOND) return;
          this.redraws.push(now);
          this.redraw = setTimeout(() => {
            this.redraw = undefined;
            this.view.dispatch({});
          }, 0);
        },
      });
    }

    private readonly checkKey = {};
    private redraw: ReturnType<typeof setTimeout> | undefined;
    /** When the last redraws were asked for, in ms. */
    private redraws: number[] = [];

    destroy() {
      clearTimeout(this.redraw);
      clearTimeout(this.timer);
    }
  },
);

const theme = EditorView.baseTheme({
  '.rl-picture-room': { height: '0', overflow: 'hidden', pointerEvents: 'none' },
});

/** Pictures counted at their height before they are drawn (#1431). */
export function pictureEstimates(): Extension {
  return [roomsField, roomsPlugin, theme];
}
