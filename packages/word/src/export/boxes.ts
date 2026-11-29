// Quarto's callouts and columns as Word draws them in Quarto's own Word output (#1363): a callout is
// a box of one cell, a colored rule at its left and its title in bold, and columns are a table with
// no borders, a cell to a column at the column's width.
//
// The Markdown that the export reads has no form for either, so `quartoToMarkdown` writes a
// paragraph of private characters where each one opens and closes (`boxOpen` and the rest below),
// the export writes those as the paragraphs they are, and `writeBoxes` then puts what stands between
// them into a table, in the written document, and takes the paragraphs out. A box inside a box is
// done first, so that the outer one holds a table.

const OPEN = '';
const CLOSE = '';

/** The callouts Quarto has, and the color of each one's rule, as Quarto's own. */
export const CALLOUT_COLORS = {
  note: '0758E5',
  tip: '00A047',
  warning: 'FFC107',
  caution: 'FD7E14',
  important: 'DC3545',
} as const;

export type CalloutType = keyof typeof CALLOUT_COLORS;

/** The paragraph that opens a callout of a type. */
export const calloutOpen = (type: CalloutType) => `${OPEN}callout ${type}${CLOSE}`;
/** The paragraph that opens a row of columns. */
export const columnsOpen = () => `${OPEN}columns${CLOSE}`;
/** The paragraph that opens a column, with its width in percent of the row's when it has one. */
export const columnOpen = (width: number | null) =>
  `${OPEN}column${width === null ? '' : ` ${width}`}${CLOSE}`;
/** The paragraph that ends what the last of these opened. */
export const boxClose = (what: 'callout' | 'columns' | 'column') => `${OPEN}/${what}${CLOSE}`;

/**
 * The paragraph after a box: two tables side by side would be one in Word, and the block after a
 * box has the space of a block after it, 6 pt, which no table has of its own.
 */
const AFTER_BOX =
  '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';

/** A paragraph of the written document that is one of these, with what it says. */
const MARKER = new RegExp(
  `<w:p(?: [^>]*)?>(?:(?!</w:p>)[\\s\\S])*?${OPEN}([^${CLOSE}<]*)${CLOSE}(?:(?!</w:p>)[\\s\\S])*?</w:p>`,
  'g',
);

/** Twips, from points. */
const tw = (points: number) => Math.round(points * 20);

/** The body of a cell: what stands in it, ending with a paragraph, as Word wants a cell to. */
function cellBody(xml: string): string {
  const body = xml.trim();
  return body === '' || body.endsWith('</w:tbl>') ? `${body}<w:p/>` : body;
}

const border = (side: string, value: string, size = 0, color = 'auto') =>
  value === 'nil'
    ? `<w:${side} w:val="nil"/>`
    : `<w:${side} w:val="${value}" w:sz="${size}" w:space="0" w:color="${color}"/>`;

/** A callout's box: one cell, a rule of its color at its left and a thin one around. */
function calloutTable(type: CalloutType, body: string, width: number): string {
  const color = CALLOUT_COLORS[type];
  const borders =
    border('top', 'single', 4, color) +
    border('left', 'single', 24, color) +
    border('bottom', 'single', 4, color) +
    border('right', 'single', 4, color) +
    border('insideH', 'nil') +
    border('insideV', 'nil');
  const margins = `<w:tblCellMar><w:top w:w="${tw(6)}" w:type="dxa"/><w:left w:w="${tw(8)}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${tw(8)}" w:type="dxa"/></w:tblCellMar>`;
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/>${margins}<w:tblLook w:val="0000"/></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>` +
    `<w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="pct"/></w:tcPr>${cellBody(body)}</w:tc></w:tr></w:tbl>`
  );
}

/** A row of columns: a table with no borders, a cell to a column at its width. */
function columnsTable(columns: { width: number | null; body: string }[], width: number): string {
  const given = columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  const unsized = columns.filter((column) => column.width === null).length;
  // Columns with no width share what the others leave, as Quarto's do.
  const rest = unsized > 0 ? Math.max(0, 100 - given) / unsized : 0;
  const percents = columns.map((column) => column.width ?? rest);
  const total = percents.reduce((sum, percent) => sum + percent, 0) || 100;
  const twips = percents.map((percent) => Math.round((width * percent) / Math.max(100, total)));
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => border(side, 'nil'))
    .join('');
  const margins = `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="${tw(6)}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${tw(6)}" w:type="dxa"/></w:tblCellMar>`;
  const cells = columns
    .map(
      (column, i) =>
        `<w:tc><w:tcPr><w:tcW w:w="${twips[i]}" w:type="dxa"/></w:tcPr>${cellBody(column.body)}</w:tc>`,
    )
    .join('');
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${twips.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
    `<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>${margins}<w:tblLook w:val="0000"/></w:tblPr>` +
    `<w:tblGrid>${twips.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
    `<w:tr>${cells}</w:tr></w:tbl>`
  );
}

/** The text width of the written page, in twips: its width less its margins. */
function textWidth(xml: string): number {
  const page = Number(/<w:pgSz [^>]*w:w="(\d+)"/.exec(xml)?.[1] ?? 11906);
  const left = Number(/<w:pgMar [^>]*w:left="(\d+)"/.exec(xml)?.[1] ?? 1440);
  const right = Number(/<w:pgMar [^>]*w:right="(\d+)"/.exec(xml)?.[1] ?? 1440);
  return page - left - right;
}

interface Marker {
  from: number;
  to: number;
  what: string;
}

function markers(xml: string): Marker[] {
  return [...xml.matchAll(MARKER)].map((found) => ({
    from: found.index,
    to: found.index + found[0].length,
    what: found[1]!,
  }));
}

/**
 * `xml`, the written document, with every callout and row of columns made a table, and their
 * paragraphs taken out. A marker left without its other half (a callout never closed) is taken out
 * and what it held stays where it is.
 */
export function writeBoxes(xml: string): string {
  if (!xml.includes(OPEN)) return xml;
  const width = textWidth(xml);
  let out = xml;
  for (let round = 0; round < 1000; round++) {
    const found = markers(out);
    // The last callout or row of columns to open holds no other: it is done first.
    let at = -1;
    for (let i = found.length - 1; i >= 0; i--) {
      if (/^(?:callout|columns)\b/.test(found[i]!.what)) {
        at = i;
        break;
      }
    }
    if (at < 0) break;
    const open = found[at]!;
    const kind = open.what.startsWith('callout') ? 'callout' : 'columns';
    const end = found.slice(at + 1).find((marker) => marker.what === `/${kind}`);
    if (!end) {
      out = out.slice(0, open.from) + out.slice(open.to);
      continue;
    }
    const inner = out.slice(open.to, end.from);
    let table: string;
    if (kind === 'callout') {
      const type = open.what.split(' ')[1] as CalloutType;
      table = calloutTable(CALLOUT_COLORS[type] ? type : 'note', inner, width);
    } else {
      // The columns, between their own markers; what stands outside any is no column's.
      const parts = markers(inner);
      const columns: { width: number | null; body: string }[] = [];
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        if (!part.what.startsWith('column')) continue;
        const close = parts.slice(i + 1).find((marker) => marker.what === '/column');
        const size = Number(part.what.split(' ')[1]);
        columns.push({
          width: Number.isFinite(size) && size > 0 ? size : null,
          body: inner.slice(part.to, close ? close.from : inner.length),
        });
      }
      table = columns.length > 0 ? columnsTable(columns, width) : inner;
    }
    out = out.slice(0, open.from) + table + AFTER_BOX + out.slice(end.to);
  }
  // Any marker that is left (a column outside a row of columns) is no paragraph of the document.
  return out.replace(MARKER, '');
}
