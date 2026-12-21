// The commands of an image's size and alignment (#526), for a host's Image menu: Small, Medium and
// Large are a fraction of the text column, Original size takes the width away, and each of the
// alignments writes where the image stands in its line (the left is no alignment). All of them act
// on the image under the caret or in the selection (`image-size.ts`).

import type { EditorCommand } from './api.ts';
import {
  figureId,
  IMAGE_ATTRIBUTES,
  IMAGE_IN_DEFINITION,
  type ImageAlign,
  type ImageLook,
  imageInSelection,
  keepsAttributes,
  setImageLook,
} from './image-size.ts';
import { aloneInItsLine, columnWidth, drawnAlign } from './preview/image.ts';

/** The sizes a menu offers, as the part of the text column the image fills. */
const IMAGE_SIZES = [
  { id: 'small', title: 'Small Image', share: 0.25 },
  { id: 'medium', title: 'Medium Image', share: 0.5 },
  { id: 'large', title: 'Large Image', share: 0.75 },
] as const;

const ALIGNMENTS: readonly { align: ImageAlign; title: string }[] = [
  { align: 'left', title: 'Align Image Left' },
  { align: 'center', title: 'Align Image Center' },
  { align: 'right', title: 'Align Image Right' },
];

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
    ...IMAGE_SIZES.map(({ id, title, share }) => ({
      id: `image.size.${id}`,
      title,
      disabledReason: here,
      run: run((column) => ({ width: Math.round(column * share) })),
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
    ...ALIGNMENTS.map(({ align, title }) => ({
      id: `image.align.${align}`,
      title,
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
      run: run({ align }),
    })),
  ];
}
