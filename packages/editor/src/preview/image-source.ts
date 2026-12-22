// Where a picture's file is, and the host's resolver of local ones: what a view needs to draw a
// picture, apart from the picture's widget and its handles (`image.ts`), so that a struck picture
// (`tracked/struck-picture.ts`) is drawn without them (#2188).

import { Facet } from '@codemirror/state';

/** Turns a local image path, as written in the document, into a URL the page can load, or null. */
export type ImageResolver = (src: string) => string | null;

/** The host's resolver (`EditorOptions.resolveImage`). */
export const imageResolver = Facet.define<ImageResolver, ImageResolver | null>({
  combine: (values) => values[0] ?? null,
});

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
