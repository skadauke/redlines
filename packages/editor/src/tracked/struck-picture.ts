// A picture that was deleted, or moved away, drawn where it was in a struck block (#2188): the
// picture, faded, with a line through it in the color of whoever deleted it, as a deleted
// paragraph's text is struck through (docs/design.md, "Deleted blocks show as blocks"). It is a
// Markdown picture alone in its block: a paragraph, where it is drawn as a block of its own, placed
// and sized as the live one; a list item or a quote, where it is drawn in the line, as the live one
// is. An `<img>` line is an HTML block, and stays struck source. It is no picture to act on: no
// handles, no move handle, and nothing to select. A remote picture is not fetched, as no picture in
// a pending change is (`imageDecoration`): its description is drawn in a box, struck.

import { pictureOf } from '@redlines/format';
import type { EditorView } from '@codemirror/view';
import { dialectFacet } from '../dialect.ts';
import { FIGURE_BLOCK, readBlock, readWidth } from '../image-size.ts';
import { imageResolver, reserveSize, sourceOf } from '../preview/image-source.ts';
import { textPx } from '../preview/theme.ts';

/** A description as a person reads it: a Markdown escape and an HTML entity as the character. */
const readAlt = (alt: string) =>
  alt
    .replace(/\\(.)/g, '$1')
    .replace(
      /&(lt|gt|quot|amp);/g,
      (_, name: string) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[name] ?? '',
    );

/** The attribute block after a Markdown picture (`{#fig-x width=300}`), as `image-size.ts` reads it. */
const BLOCK = /\)(\{[^{}<>\r\n]*\})$/;

/**
 * The struck picture that a deleted block's text is, all of it (a Markdown picture alone), or null
 * when the text is anything else. `own` is a picture that is a block of its own, a paragraph;
 * otherwise it is in the line of its item or quote.
 */
export function struckPictureDOM(
  view: EditorView,
  text: string,
  own: boolean,
  moved = false,
): HTMLElement | null {
  const written = text.trim();
  if (!written.startsWith('![')) return null;
  const picture = pictureOf(written);
  if (!picture) return null;
  // An attribute block is the picture's in a pandoc file only; in another it is text after it, and
  // the live picture is drawn in a line of text, as this is: as source.
  const block = written.endsWith('}') ? (BLOCK.exec(written)?.[1] ?? null) : null;
  if (written.endsWith('}') && (block === null || view.state.facet(dialectFacet) !== 'pandoc')) {
    return null;
  }
  // As the live picture: a width in pixels, and centered as a figure (`drawnAlign`).
  const width = block === null ? null : readWidth(readBlock(block).width).width;
  const center = own && block !== null && FIGURE_BLOCK.test(block);
  const alt = readAlt(picture.alt);
  const source = sourceOf(picture.src);
  const path = source.kind === 'local' ? source.path : null;
  const url =
    path !== null
      ? (view.state.facet(imageResolver)?.(path) ?? null)
      : source.kind === 'data'
        ? source.url
        : null;
  const wrap = document.createElement('span');
  wrap.className = own ? 'rl-image rl-image-own rl-image-struck' : 'rl-image rl-image-struck';
  if (center) wrap.classList.add('rl-image-center');
  // The old place of a move (format §3.14): two lines through it, as a moved row's (#2235).
  if (moved) wrap.classList.add('rl-image-moved');
  const box = () => {
    wrap.classList.add('rl-image-missing');
    const name = document.createElement('span');
    name.className = moved ? 'rl-del rl-moved' : 'rl-del';
    name.textContent = alt || 'image';
    wrap.replaceChildren(name);
    view.requestMeasure();
  };
  if (url === null) {
    box();
    return wrap;
  }
  const frame = document.createElement('span');
  frame.className = 'rl-image-frame';
  const img = document.createElement('img');
  img.alt = alt;
  img.draggable = false;
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  // Its room is held before it loads, as the live picture's is, so that the page doesn't move.
  reserveSize(view, path, width, img);
  if (width !== null) img.style.setProperty('width', textPx(width));
  img.addEventListener('load', () => {
    if (width === null && img.naturalWidth > 0) {
      img.style.setProperty('width', textPx(img.naturalWidth));
    }
    view.requestMeasure();
  });
  img.addEventListener('error', box);
  img.src = url;
  frame.append(img);
  wrap.append(frame);
  return wrap;
}

/** The struck picture's look, and the double underline under a moved picture's new place. */
export const struckPictureTheme = {
  // The picture faded, as deleted text is drawn in its author's color, and one line through its
  // middle in that color, as through deleted text.
  '.rl-image-struck .rl-image-frame': { position: 'relative', display: 'inline-block' },
  '.rl-image-struck img': { opacity: '0.45' },
  // A press goes through it to its block, as one beside it does: the caret goes where a click on a
  // struck line of text puts it.
  '.rl-image-struck': { pointerEvents: 'none' },
  '.rl-image-struck .rl-image-frame::after': {
    content: '""',
    position: 'absolute',
    left: '0',
    right: '0',
    top: '50%',
    borderTop: '2px solid var(--rl-color)',
    pointerEvents: 'none',
  },
  // A moved picture's old place: two lines through its middle, as through a moved row's old text
  // (#2235), drawn as the double underline at its new place is.
  '.rl-image-struck.rl-image-moved .rl-image-frame::after': {
    top: 'calc(50% - 2px)',
    height: '4px',
    borderTop: '1.5px solid var(--rl-color)',
    borderBottom: '1.5px solid var(--rl-color)',
    boxSizing: 'border-box',
  },
  // A moved picture's new place: the move's double underline, under the picture, as under a moved
  // paragraph's text (format §3.14).
  '.rl-moved-picture .rl-image .rl-image-frame::before': {
    content: '""',
    position: 'absolute',
    left: '0',
    right: '0',
    bottom: '-6px',
    height: '4px',
    borderTop: '1.5px solid var(--rl-color)',
    borderBottom: '1.5px solid var(--rl-color)',
    boxSizing: 'border-box',
    pointerEvents: 'none',
  },
  // A new place with no frame, a remote picture held while it is pending or a file that isn't
  // there: the double underline is under its description, as under moved text.
  '.rl-moved-picture .rl-image-missing': {
    textDecoration: 'underline double',
    textDecorationColor: 'var(--rl-color)',
    textDecorationThickness: '1.5px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
};
