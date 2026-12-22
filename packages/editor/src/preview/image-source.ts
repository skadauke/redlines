// Where a picture's file is, the host's resolver of local ones and its sizer: what a view needs to
// draw a picture, apart from the picture's widget and its handles (`image.ts`), so that a struck
// picture (`tracked/struck-picture.ts`) is drawn without them (#2188).

import { Facet } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { textPx } from './theme.ts';

/** Turns a local image path, as written in the document, into a URL the page can load, or null. */
export type ImageResolver = (src: string) => string | null;

/** The host's resolver (`EditorOptions.resolveImage`). */
export const imageResolver = Facet.define<ImageResolver, ImageResolver | null>({
  combine: (values) => values[0] ?? null,
});

/** An image's size in px, as its file says: what a page may reserve the room for before it loads. */
interface ImageSize {
  width: number;
  height: number;
}

/** The host's answer for the size of a local image, as written in the document; null for unknown. */
type ImageSizer = (src: string) => ImageSize | null | Promise<ImageSize | null>;

/** The host's sizer (`EditorOptions.imageSize`). */
export const imageSizer = Facet.define<ImageSizer, ImageSizer | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * Gives `img` the width and height of the local picture at `path` before it loads, from the host
 * (`imageSize`): the width attribute and the height attribute make the browser hold the aspect
 * ratio, and, unless the document says a width (`written`), the natural width times the text size
 * is held too. Does nothing once the image has loaded, which knows its own size.
 */
export function reserveSize(
  view: EditorView,
  path: string | null,
  written: number | null,
  img: HTMLImageElement,
): void {
  const sizer = path === null ? null : view.state.facet(imageSizer);
  if (!sizer || path === null) return;
  const apply = (size: ImageSize | null) => {
    if (!size || !(size.width > 0) || !(size.height > 0) || img.naturalWidth > 0) return;
    img.setAttribute('width', String(size.width));
    img.setAttribute('height', String(size.height));
    if (written === null && !img.style.getPropertyValue('width')) {
      img.style.setProperty('width', textPx(size.width));
    }
  };
  let answer: ReturnType<ImageSizer>;
  try {
    answer = sizer(path);
  } catch {
    return;
  }
  if (answer instanceof Promise) answer.then(apply, () => {});
  else apply(answer);
}

const REMOTE = /^https?:\/\//i;
/** Embedded image data: nothing is fetched, so a pending change doesn't hold it back. */
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:|^\/\//i;

/** Where an image's file is, as a URL or a path written in the document. */
export type Source =
  | { kind: 'remote'; url: string }
  | { kind: 'data'; url: string }
  | { kind: 'local'; path: string }
  | { kind: 'none' };

export function sourceOf(written: string): Source {
  let url = written.trim();
  if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
  if (REMOTE.test(url)) return { kind: 'remote', url };
  if (DATA_IMAGE.test(url)) return { kind: 'data', url };
  if (!url || SCHEME.test(url)) return { kind: 'none' };
  return { kind: 'local', path: decodePath(url) };
}

/**
 * A path written as a link destination, with every percent code decoded, those of `#` and `?`
 * included, which a path in a document is never a fragment or a query of: `Photo%20%232.png` is
 * `Photo #2.png`. A name whose codes are broken, such as a lone `%`, stays as it is written.
 */
function decodePath(url: string): string {
  return url
    .split('/')
    .map((name) => {
      try {
        return decodeURIComponent(name);
      } catch {
        return name;
      }
    })
    .join('/');
}
