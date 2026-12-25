// The toolbar's line icons: drawn on a 16 × 16 grid with round 1.3 strokes in the current text
// color, as the interface's others are (apps/desktop/src/ui/icons.ts), so a control's color is its
// icon's color. They have no labels: a hint names each on hover.

const ICONS = {
  /** Body: a pilcrow. */
  paragraph: '<path d="M7 13V3h5M10 3v10"/><path d="M7 3a2.6 2.6 0 0 0 0 5.2"/>',
  /** Check Item: a box with a tick. */
  check: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.2 8.2l2 2 3.8-4.2"/>',
  /** Indent: lines, and an arrow into them. */
  indent: '<path d="M7 4h7M7 8h7M7 12h7"/><path d="M2 5.5L4.5 8 2 10.5"/>',
  /** Outdent: lines, and an arrow out of them. */
  outdent: '<path d="M7 4h7M7 8h7M7 12h7"/><path d="M4.5 5.5L2 8l2.5 2.5"/>',
  /** Horizontal Rule: a line across. */
  rule: '<path d="M2 8h12"/><path d="M4 4.5h8M4 11.5h8" opacity="0.4"/>',
  /** Citation: an at sign's ring and a bracket. */
  citation: '<path d="M5 3H3.5v10H5M11 3h1.5v10H11"/><path d="M6.5 8h3"/>',
  /** Add Comment: a speech bubble. */
  comment:
    '<path d="M3.6 2.6h8.8a1.6 1.6 0 0 1 1.6 1.6v5a1.6 1.6 0 0 1-1.6 1.6H8.2L5.2 13.4v-2.6H3.6A1.6 1.6 0 0 1 2 9.2v-5a1.6 1.6 0 0 1 1.6-1.6z"/>',
  /** Highlight: a marker over a stroke of its color. */
  highlight:
    '<path d="M9.6 2.4l4 4-5.2 5.2H5.1V8.3z"/><path d="M2.6 14.2h6.2" stroke-width="2.4" opacity="0.45"/>',
  /** Ask: a four-pointed spark, the agents' mark. */
  ask: '<path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z"/>',
  /** Table: a grid. */
  table:
    '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M2 6.4h12M2 9.7h12M7.9 3v10"/>',
  /** Code Block: angle brackets in a box. */
  'code-block':
    '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M6.4 6.2L4.6 8l1.8 1.8M9.6 6.2L11.4 8 9.6 9.8"/>',
  /** Alert: a callout box with an exclamation mark. */
  alert:
    '<rect x="2" y="3" width="12" height="10" rx="1.8"/><path d="M8 5.8v2.8"/><path d="M8 10.5h.01" stroke-width="1.8"/>',
  /** Image: a frame with a hill and a sun. */
  image:
    '<rect x="2" y="3" width="12" height="10" rx="1.6"/><circle cx="5.8" cy="6.5" r="1.1"/><path d="M2.5 12l3.6-3.4 2.6 2.4 2.1-1.9 2.7 2.3"/>',
  /** Quote: a rule beside lines of text. */
  quote: '<path d="M3 3.5v9"/><path d="M6 5.5h7M6 8h7M6 10.5h4.5"/>',
  /** Link: two links of a chain. */
  link: '<path d="M6.9 9.1a2.4 2.4 0 0 0 3.4 0l2.1-2.1a2.4 2.4 0 0 0-3.4-3.4L8.1 4.5"/><path d="M9.1 6.9a2.4 2.4 0 0 0-3.4 0L3.6 9a2.4 2.4 0 0 0 3.4 3.4l.9-.9"/>',
  /** Bold: a heavy B. */
  bold: '<path d="M5.2 3v10M5.2 3h3.1a2.4 2.4 0 0 1 0 4.8H5.2M5.2 7.8h3.6a2.6 2.6 0 0 1 0 5.2H5.2" stroke-width="1.5"/>',
  /** Italic: a slanted I. */
  italic: '<path d="M9.8 3H7M9 13H6.2M8.9 3l-1.8 10"/>',
  /** Subscript: an x with a small 2 under it. */
  subscript:
    '<path d="M2.5 3.5l5.6 6.6M8.1 3.5L2.5 10.1"/><path d="M10.2 11.4c.2-.8 1.2-1.1 2-.8.8.3.9 1.3.3 1.9l-2.3 2h3.1"/>',
  /** Superscript: an x with a small 2 over it. */
  superscript:
    '<path d="M2.5 5.9l5.6 6.6M8.1 5.9L2.5 12.5"/><path d="M10.2 2.6c.2-.8 1.2-1.1 2-.8.8.3.9 1.3.3 1.9l-2.3 2h3.1"/>',
  /** Clear Formatting: a T struck through. */
  clear: '<path d="M4 3.5h8M8 3.5v6.5"/><path d="M4.5 13.5L12 6.5"/>',
  /** Strikethrough: a line through a word. */
  strike:
    '<path d="M3 8h10"/><path d="M10.6 5c-.3-1.1-1.3-1.8-2.7-1.8-1.5 0-2.6.8-2.6 2 0 .8.5 1.3 1.3 1.6M5.4 11c.4 1.1 1.4 1.8 2.8 1.8 1.6 0 2.6-.8 2.6-2 0-.5-.2-.9-.5-1.2"/>',
  /** Code: angle brackets. */
  code: '<path d="M6 4.5L2.5 8 6 11.5M10 4.5L13.5 8 10 11.5"/>',
  /** Accept: a check mark. */
  accept: '<path d="M3 8.4l3.2 3.2L13 4.6"/>',
  /** Reject: a cross. */
  reject: '<path d="M4 4l8 8M12 4l-8 8"/>',
  /** Review Changes: a sheet with a check. */
  review:
    '<path d="M4 2.5h5.5L12.5 5.5v8H4z"/><path d="M9.5 2.5v3h3"/><path d="M6 9.6l1.3 1.3L10 8.2"/>',
  /** Bullets: dots beside lines. */
  bullets:
    '<path d="M6.5 4h7M6.5 8h7M6.5 12h7"/><path d="M3 4h.01M3 8h.01M3 12h.01" stroke-width="2"/>',
  /** Numbers: digits beside lines. */
  numbers:
    '<path d="M7 4h6.5M7 8h6.5M7 12h6.5"/><path d="M2.6 3.2l1-.5v3M2.4 8.6c.2-.7 1.5-.8 1.6 0 .1.6-1.2 1.2-1.7 1.8H4.2"/>',
  /** Checkboxes: boxes beside lines. */
  checkboxes:
    '<rect x="2" y="2.8" width="3.2" height="3.2" rx=".8"/><rect x="2" y="9.6" width="3.2" height="3.2" rx=".8"/><path d="M7.5 4.4h6M7.5 11.2h6"/>',
  /** No List: lines with a stroke across. */
  'no-list': '<path d="M3 4.5h10M3 8h10M3 11.5h6"/><path d="M11 10.5l3 3M14 10.5l-3 3"/>',
  /** Collapsible Section: a triangle beside a line. */
  collapsible: '<path d="M3.5 4.5l3 3-3 3z"/><path d="M8.5 6h4.5M8.5 10h4.5"/>',
  /** Table menu: a row or column added beside a table's edge. */
  'row-above': '<rect x="2.5" y="8" width="11" height="5.5" rx="1.2"/><path d="M8 2v4M6 4h4"/>',
  'row-below': '<rect x="2.5" y="2.5" width="11" height="5.5" rx="1.2"/><path d="M8 10v4M6 12h4"/>',
  'col-left': '<rect x="8" y="2.5" width="5.5" height="11" rx="1.2"/><path d="M2 8h4M4 6v4"/>',
  'col-right': '<rect x="2.5" y="2.5" width="5.5" height="11" rx="1.2"/><path d="M10 8h4M12 6v4"/>',
  /** Arrows, for the moves. */
  'move-up': '<path d="M8 13V3.5M4.5 7L8 3.5 11.5 7"/>',
  'move-down': '<path d="M8 3v9.5M4.5 9L8 12.5 11.5 9"/>',
  'move-left': '<path d="M13 8H3.5M7 4.5L3.5 8 7 11.5"/>',
  'move-right': '<path d="M3 8h9.5M9 4.5L12.5 8 9 11.5"/>',
  /** Select: a dashed frame. */
  select: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.6" stroke-dasharray="2.2 2"/>',
  /** Delete: a bin. */
  delete: '<path d="M3 4.5h10M6.4 4.5V3h3.2v1.5M4.4 4.5l.6 8.5h6l.6-8.5M7 7v3.6M9 7v3.6"/>',
  /** Alignment: lines flush to one side or centered. */
  'align-left': '<path d="M3 4h10M3 7.3h6M3 10.6h10M3 13.9h6" transform="translate(0 -1)"/>',
  'align-center': '<path d="M3 4h10M5 7.3h6M3 10.6h10M5 13.9h6" transform="translate(0 -1)"/>',
  'align-right': '<path d="M3 4h10M7 7.3h6M3 10.6h10M7 13.9h6" transform="translate(0 -1)"/>',
  /** Image sizes: the frame grows from small to large; original size is the frame's own corners. */
  'size-smaller': '<rect x="5" y="5.5" width="6" height="5" rx="1"/>',
  'size-bigger': '<rect x="2" y="3" width="12" height="10" rx="1.4"/>',
  'original-size': '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  /** Edit in Preview: a frame with an arrow leaving it. */
  preview:
    '<path d="M7 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="M9.5 2.5h4v4M13.5 2.5L8 8"/>',
  /** Alt Text: a frame with a line of words under it. */
  'alt-text': '<rect x="2" y="2.5" width="12" height="7" rx="1.4"/><path d="M3 12.5h10M3 14.5h6"/>',
  /** A command with no icon of its own: a slider's line and knob. */
  command:
    '<path d="M2.5 5h4M10.5 5h3M2.5 11h2M8.5 11h5"/><circle cx="8.5" cy="5" r="1.7"/><circle cx="6.5" cy="11" r="1.7"/>',
  /** The search box's mark. */
  search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2L13.5 13.5"/>',
  /** Crop: two corner marks crossing. */
  crop: '<path d="M4.5 1.8v9.7h9.7M1.8 4.5h9.7v9.7"/>',
  /** The mark of a menu in the bar. */
  chevron: '<path d="M4.5 6.5L8 10l3.5-3.5"/>',
  /** Cut: scissors. */
  cut: '<circle cx="4.8" cy="11.6" r="1.8"/><circle cx="11.2" cy="11.6" r="1.8"/><path d="M6 10.2L12 2.8M10 10.2L4 2.8"/>',
  /** Copy: two sheets. */
  copy: '<rect x="5.6" y="5.6" width="8" height="8" rx="1.6"/><path d="M10.4 5.6V4.1a1.6 1.6 0 0 0-1.6-1.6H4.1A1.6 1.6 0 0 0 2.5 4.1v4.7a1.6 1.6 0 0 0 1.6 1.6h1.5"/>',
  /** Accept all: two ticks. */
  acceptAll: '<path d="M1.8 8.6l2.8 2.8L10.4 5"/><path d="M7.8 11l.4.4L14.2 5"/>',
  /** Next and Previous Change: an arrow down, an arrow up. */
  next: '<path d="M8 3v10M4.2 9.2L8 13l3.8-3.8"/>',
  previous: '<path d="M8 13V3M4.2 6.8L8 3l3.8 3.8"/>',
  /** Paste as Plain Text: the clipboard with a T. */
  pastePlain:
    '<rect x="3" y="3.6" width="10" height="9.9" rx="1.6"/><path d="M6 3.6v-.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v.5"/><path d="M5.8 7.4h4.4M8 7.4v4.4"/>',
  /** Paste: a clipboard. */
  paste:
    '<rect x="3" y="3.6" width="10" height="9.9" rx="1.6"/><path d="M6 3.6v-.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v.5"/><path d="M5.8 7.8h4.4M5.8 10.3h2.8"/>',
} as const;

export type ToolbarIcon = keyof typeof ICONS;

/** An icon as an inline SVG, `size` pixels square, hidden from assistive technology. */
export function toolbarIcon(name: ToolbarIcon, size = 16): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" ` +
    `stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ` +
    `focusable="false">${ICONS[name]}</svg>`;
  const svg = template.content.firstElementChild;
  if (!(svg instanceof SVGSVGElement)) throw new Error(`Couldn't draw the ${name} icon`);
  return svg;
}
