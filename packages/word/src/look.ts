// The look of a Redlines document in Word: the one table of faces, sizes, colors and space that
// Export to Word (export/build.ts) and a copy for Word (the editor's clipboard/copy-html.ts) both
// read, so that a paste and an export look alike (#1361). Lengths are in points; the export writes
// them as twips, and the copy as CSS.
//
// The space between blocks, as the editor draws it: every block has the same space after it, and
// none before it but a heading's. A list's items stand together, as Word's own List Paragraph does,
// and the space comes after the list's last line. A table has no space of its own in Word, so the
// block after it takes the space as its own before. Code is shaded with room inside the shading,
// and a table cell's text has room around it and none after it.
//
// It imports nothing: the editor reads it as `@redlines/word/look`, and the rest of the package
// stays out of the editor's bundle.

export const WORD_LOOK = {
  /** The face of the text and the headings. */
  font: 'Arial',
  /** The face of code. */
  mono: 'Courier New',
  /** The text's size, and its line height as a multiple. */
  size: 11,
  line: 1.15,
  /** The sizes of headings 1 to 6. */
  headings: [16, 14, 13, 12, 11, 11],
  color: '222222',
  /** The space after every block, and before the block after a table. */
  gap: 6,
  /** The space above a heading 1, and above headings 2 to 6. */
  headingBefore: [18, 14],
  quote: {
    /** The text's color; it stays upright, as the editor's default theme draws a quote. */
    color: '555555',
    /** The rule at the quote's left, its width and the space between it and the text. */
    rule: 'BBBBBB',
    ruleWidth: 1.5,
    ruleSpace: 8,
    /** Where the quote's text starts, from the column's edge. */
    indent: 36,
  },
  code: {
    fill: 'F2F2F2',
    /** The room between the shading's edge and the text: above and below, and at the sides. */
    padY: 4,
    padX: 6,
  },
  table: {
    line: '999999',
    lineWidth: 0.5,
    /** The header row's shading. */
    headerFill: 'F2F2F2',
    /** The room around a cell's text: above and below, and at the sides. */
    padY: 3,
    padX: 6,
  },
} as const;

/** Points as twips, Word's twentieths of a point. */
export const twips = (points: number): number => Math.round(points * 20);

/** Points as eighths of a point, the width of a Word border. */
export const eighths = (points: number): number => Math.round(points * 8);

/** A heading's space above it, by its level (1 to 6). */
export const headingBefore = (level: number): number =>
  WORD_LOOK.headingBefore[level === 1 ? 0 : 1];

/** A heading's size, by its level (1 to 6). */
export const headingSize = (level: number): number =>
  WORD_LOOK.headings[Math.min(6, Math.max(1, level)) - 1] ?? WORD_LOOK.size;
