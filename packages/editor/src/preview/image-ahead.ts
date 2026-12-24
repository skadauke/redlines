// Pictures loaded before they are drawn (#2330). CodeMirror draws only the lines near the window,
// and draws more only when what it drew comes within a few px of the window's edge: a picture first
// drawn while the page scrolls was made 20 px or so outside the window, and it showed as an empty
// box, for a frame or more, as it came in, until its file had been read and decoded (a picture drawn
// again keeps its image, #1573, but this one had none yet).
//
// A few pictures past each end of what is drawn are loaded here, an image each, which the picture
// takes when its line is drawn: it has its pixels from its first frame. A drawn picture whose line
// goes out of what is drawn leaves its image here too, for the scroll back. Only `AHEAD` pictures
// each way are held, the nearest; the others are let go, so that what is held doesn't grow with the
// document. No file is read twice for one picture: a picture held is taken, not loaded again.

import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { IMAGE_NODES } from '../image-size.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';

/** How many pictures are held past each end of what is drawn. */
export const AHEAD = 3;

/** How far past each end of what is drawn the pictures are looked for, in characters. */
const SPAN = 20_000;

/** The most images a view holds: `AHEAD` each way, and those its drawn pictures leave. */
const MOST = 4 * AHEAD;

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** Each view's held images, by the address they load from, in the order they were held. */
const held = new WeakMap<EditorView, Map<string, HTMLImageElement>>();

/** The addresses the pictures near what is drawn load from, nearest first: a picture's image. */
type Find = (state: EditorState, from: number, to: number) => string[];

/** An image for the picture that loads from `url`, held for it, or null: it is no longer held. */
export function takeAhead(view: EditorView, url: string): HTMLImageElement | null {
  const images = held.get(view);
  const img = images?.get(url);
  if (!images || !img) return null;
  images.delete(url);
  // An image whose file couldn't be read is made again, which tells the picture so.
  if (img.complete && img.naturalWidth === 0) return null;
  return img;
}

/** A drawn picture's image, as its line goes out of what is drawn: held for a scroll back. */
export function leaveAhead(view: EditorView, url: string, img: HTMLImageElement): void {
  if (!img.complete || img.naturalWidth === 0) return;
  const images = held.get(view) ?? new Map<string, HTMLImageElement>();
  held.set(view, images);
  img.remove();
  images.delete(url);
  images.set(url, img);
  while (images.size > MOST) images.delete(images.keys().next().value!);
}

/** The images `view` holds now, by address: for the tests. */
export function heldAhead(view: EditorView): string[] {
  return [...(held.get(view)?.keys() ?? [])];
}

/** An image that loads `url` now, as a picture's would. */
function load(url: string): HTMLImageElement {
  const img = document.createElement('img');
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  return img;
}

/**
 * Holds, for `view`, the images of the `AHEAD` pictures nearest past each end of what it draws,
 * with `find` saying where they load from, and lets the others go.
 */
function hold(view: EditorView, find: Find): void {
  const { state } = view;
  if (state.field(viewModeField, false) === 'raw') return;
  const { from, to } = view.viewport;
  const end = state.field(parsedField, false)?.ledgerRange?.from ?? state.doc.length;
  const below = find(state, to, Math.min(end, to + SPAN)).slice(0, AHEAD);
  const above = find(state, Math.max(0, from - SPAN), from).slice(-AHEAD);
  const wanted = new Set([...below, ...above]);
  const images = held.get(view) ?? new Map<string, HTMLImageElement>();
  held.set(view, images);
  for (const url of [...images.keys()]) if (!wanted.has(url)) images.delete(url);
  // A picture drawn now has its image: it isn't loaded twice.
  const drawn = new Set(
    Array.from(view.contentDOM.querySelectorAll<HTMLImageElement>('.rl-image-frame > img'), (img) =>
      img.getAttribute('src'),
    ),
  );
  for (const url of wanted) {
    if (!images.has(url) && !drawn.has(url)) images.set(url, load(url));
  }
}

/**
 * Loads the pictures near what `view` draws, with `urlOf` saying what a picture's node loads from
 * (null for one that stays source, or loads nothing). Only a move of what is drawn looks again: a
 * keystroke costs nothing here.
 */
export function picturesAhead(
  urlOf: (state: EditorState, node: SyntaxNode) => string | null,
): Extension {
  const find: Find = (state, from, to) => {
    const urls: string[] = [];
    if (to <= from) return urls;
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        if (!IMAGE_NODES.has(node.name)) return;
        if (node.from < from || node.to > to) return;
        const url = urlOf(state, node.node);
        if (url !== null && !urls.includes(url)) urls.push(url);
      },
    });
    return urls;
  };
  return ViewPlugin.fromClass(
    class {
      private frame = 0;
      private readonly view: EditorView;
      constructor(view: EditorView) {
        this.view = view;
        this.soon();
      }
      update(update: ViewUpdate) {
        if (update.viewportChanged && !update.docChanged) this.soon();
      }
      private soon() {
        if (this.frame) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          hold(this.view, find);
        });
      }
      destroy() {
        if (this.frame) cancelAnimationFrame(this.frame);
        held.delete(this.view);
      }
    },
  );
}
