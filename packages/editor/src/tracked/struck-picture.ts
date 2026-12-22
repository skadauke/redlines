// A picture block that was deleted, or moved away, drawn where it was as a struck block (#2188):
// the picture, faded, with a line through it in the color of whoever deleted it, as a deleted
// paragraph's text is struck through (docs/design.md, "Deleted blocks show as blocks"). It is no
// picture to act on: no handles, no move handle, and nothing to select. A remote picture is not
// fetched, as no picture in a pending change is (`imageDecoration`): its description is drawn in
// a box, struck.

import { pictureOf } from '@redlines/format';
import type { EditorView } from '@codemirror/view';
import { imageResolver, sourceOf } from '../preview/image-source.ts';
import { textPx } from '../preview/theme.ts';

/** A description as a person reads it: a Markdown escape and an HTML entity as the character. */
const readAlt = (alt: string) =>
  alt
    .replace(/\\(.)/g, '$1')
    .replace(
      /&(lt|gt|quot|amp);/g,
      (_, name: string) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[name] ?? '',
    );

/**
 * The struck picture that a deleted block's text is, all of it (a Markdown image or an `<img>` tag
 * alone), or null when the text is anything else.
 */
export function struckPictureDOM(view: EditorView, text: string): HTMLElement | null {
  const picture = pictureOf(text);
  if (!picture) return null;
  const alt = readAlt(picture.alt);
  const source = sourceOf(picture.src);
  const url =
    source.kind === 'local'
      ? (view.state.facet(imageResolver)?.(source.path) ?? null)
      : source.kind === 'data'
        ? source.url
        : null;
  const wrap = document.createElement('span');
  wrap.className = 'rl-image rl-image-own rl-image-struck';
  const box = () => {
    wrap.classList.add('rl-image-missing');
    const name = document.createElement('span');
    name.className = 'rl-del';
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
  const width = picture.width;
  if (width !== null) {
    const px = Number(width.replace(/px$/, ''));
    img.style.setProperty('width', Number.isFinite(px) && px > 0 ? textPx(px) : width);
  }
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
  '.rl-image-struck .rl-image-frame::after': {
    content: '""',
    position: 'absolute',
    left: '0',
    right: '0',
    top: '50%',
    borderTop: '2px solid var(--rl-color)',
    pointerEvents: 'none',
  },
  // A moved picture's new place: the move's double underline, under the picture, as under a moved
  // paragraph's text (format §3.14).
  '.rl-moved-picture .rl-image-own .rl-image-frame::before': {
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
};
