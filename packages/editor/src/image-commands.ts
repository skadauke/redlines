// The commands of an image's size and alignment (#526), for a host's Image menu: Bigger and Smaller
// make it a step of about 12% wider or narrower (#2344), up to the text column's width and down to a
// width that still shows it, Original size takes the width away, and each of the alignments writes
// where the image stands in its line (the left is no alignment). All of them act on the image under
// the caret or in the selection (`image-size.ts`). With a picture selected, ⌘L, ⌘E and ⌘R align it,
// and ⇧⌘. and ⇧⌘, (⌘> and ⌘<) make it a step bigger or smaller (#1884).

import type { EditorCommand } from './api.ts';
import {
  figureId,
  IMAGE_ATTRIBUTES,
  IMAGE_IN_DEFINITION,
  type ImageAlign,
  type ImageLook,
  imageInSelection,
  keepsAttributes,
  selectedImage,
  setImageLook,
  type ImageElement,
} from './image-size.ts';
import type { EditorView } from '@codemirror/view';
import { aloneInItsLine, columnWidth, drawnAlign } from './preview/image.ts';

const ALIGNMENTS: readonly { align: ImageAlign; title: string; shortcut: string }[] = [
  { align: 'left', title: 'Align Image Left', shortcut: 'Mod-l' },
  { align: 'center', title: 'Align Image Center', shortcut: 'Mod-e' },
  { align: 'right', title: 'Align Image Right', shortcut: 'Mod-r' },
];

/** What a step of Bigger multiplies a picture's width by, and one of Smaller divides it by. */
const STEP = 1.12;
/** How near the column's width a picture counts as at it, or near the least width as at that. */
const AT_STEP = 0.02;
/**
 * The least width a step makes, in px at the theme's text size: a picture still seen as one, twice
 * the least its handle drags it to.
 */
const LEAST_STEP = 48;

/**
 * The part of the column a step from `share` makes the picture, or undefined where none is left:
 * it is as wide as the column already, or as narrow as a step makes it.
 */
export function stepFrom(share: number, column: number, bigger: boolean): number | undefined {
  // Wider than the column, it is drawn as wide as the column, and steps from there.
  const from = Math.min(share, 1);
  if (bigger) {
    if (from >= 1 - AT_STEP) return undefined;
    const next = from * STEP;
    return next >= 1 - AT_STEP ? 1 : next;
  }
  const least = Math.min(LEAST_STEP / column, 1);
  if (from <= least * (1 + AT_STEP)) return undefined;
  return Math.max(from / STEP, least);
}

/** The part of the text column the picture fills as it is drawn, or null where it isn't drawn. */
function shareOf(view: EditorView, image: ImageElement): number | null {
  const column = columnWidth(view);
  if (image.width !== null) return image.width / column;
  for (const wrap of view.contentDOM.querySelectorAll('.rl-image')) {
    let at: number;
    try {
      at = view.posAtDOM(wrap);
    } catch {
      continue;
    }
    if (at < image.from || at > image.to) continue;
    const img = wrap.querySelector('img');
    if (!img) return null;
    const scale =
      parseFloat(getComputedStyle(view.contentDOM).getPropertyValue('--rl-text-scale')) || 1;
    const width = img.getBoundingClientRect().width;
    // Not laid out yet: nothing to step from.
    return width > 0 ? width / scale / column : null;
  }
  return null;
}

export function imageSizeCommands(notice?: (message: string) => void): EditorCommand[] {
  const run =
    (look: ImageLook | ((column: number) => ImageLook)) =>
    (editor: Parameters<EditorCommand['run']>[0]) =>
      setImageLook(
        editor.view,
        typeof look === 'function' ? look(columnWidth(editor.view)) : look,
        undefined,
        notice,
      );
  /** Why an image command is disabled where no image is selected. */
  const NO_IMAGE = 'Select an image to change it.';
  const here = (state: Parameters<NonNullable<EditorCommand['disabledReason']>>[0]) => {
    const image = imageInSelection(state);
    if (image === null) return NO_IMAGE;
    // A size or an alignment has no address to go with in its text (#1849).
    return image.definition ? IMAGE_IN_DEFINITION : undefined;
  };
  return [
    ...(['bigger', 'smaller'] as const).map((way): EditorCommand => ({
      id: `image.size.${way}`,
      title: way === 'bigger' ? 'Make Image Bigger' : 'Make Image Smaller',
      shortcut: way === 'bigger' ? 'Mod-Shift-.' : 'Mod-Shift-,',
      keyWhere: (state) => selectedImage(state) !== null,
      disabledReason: here,
      run: (editor) => {
        const { view } = editor;
        const image = imageInSelection(view.state);
        if (!image) return false;
        const share = shareOf(view, image);
        const next =
          share === null ? undefined : stepFrom(share, columnWidth(view), way === 'bigger');
        if (next === undefined) {
          notice?.(
            share === null
              ? 'Show the picture to change its size by a step.'
              : way === 'bigger'
                ? 'This image is as wide as the text column.'
                : 'This image is as small as a step makes it; drag its handle to make it smaller.',
          );
          return false;
        }
        return run((column) => ({ width: Math.round(column * next) }))(editor);
      },
    })),
    {
      id: 'image.size.original',
      title: 'Original Image Size',
      disabledReason: (state) => {
        const image = imageInSelection(state);
        if (image === null) return NO_IMAGE;
        if (image.definition) return IMAGE_IN_DEFINITION;
        return image.width !== null || image.widthText !== null
          ? undefined
          : 'This image is at its original size already.';
      },
      run: run({ width: null }),
    },
    ...ALIGNMENTS.map(({ align, title, shortcut }) => ({
      id: `image.align.${align}`,
      title,
      shortcut,
      // Only for a selected picture: elsewhere ⌘E is Use Selection for Find, and in a table these
      // align the column.
      keyWhere: (state: Parameters<typeof here>[0]) => selectedImage(state) !== null,
      disabledReason: (state: Parameters<typeof here>[0]) => {
        const image = imageInSelection(state);
        if (image === null) return NO_IMAGE;
        if (image.definition) return IMAGE_IN_DEFINITION;
        if (!aloneInItsLine(state, image)) {
          return 'An image among words stays in its line; put it on a line of its own to align it.';
        }
        // A figure is centered with its caption, and no tag can hold what makes it one; any other
        // image is placed by a tag, which must hold all it has. The left is no tag's.
        if (figureId(image) !== null) return IMAGE_ATTRIBUTES;
        return align !== 'left' && !keepsAttributes(image) ? IMAGE_ATTRIBUTES : undefined;
      },
      // The alignment that is drawn: the left for an image that has none (#1866).
      isActive: (state: Parameters<typeof here>[0]) => {
        const image = imageInSelection(state);
        return image !== null && aloneInItsLine(state, image) && drawnAlign(state, image) === align;
      },
      // Already so: it says so, as a table's column does, and writes nothing.
      run: (editor: Parameters<EditorCommand['run']>[0]) => {
        const image = imageInSelection(editor.view.state);
        if (image !== null && drawnAlign(editor.view.state, image) === align) {
          notice?.('The image is already aligned this way.');
          return false;
        }
        return run({ align })(editor);
      },
    })),
  ];
}
