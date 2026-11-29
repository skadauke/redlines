// Quarto's callouts and columns as Word draws them in Quarto's own Word output (#1363): a callout is
// a box of one cell, a colored rule at its left and its title in bold, and columns are a table with
// no borders, a cell to a column at the column's width.
//
// The Markdown that the export reads has no form for either, so `quartoToMarkdown` writes a
// paragraph where each one opens and closes (`Boxes`), the export writes those as the paragraphs
// they are, and `Boxes.write` then puts what stands between them into a table, in the written
// document, and takes the paragraphs out. A marker holds a nonce that the document's text doesn't,
// so no text of the person's is ever taken for one. An outer box is done first, so that the boxes
// inside it take the width of the cell they stand in.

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

type Kind = 'callout' | 'columns' | 'column';

/**
 * The paragraph after a box: two tables side by side would be one in Word, and the block after a
 * box has the space of a block after it, 6 pt, which no table has of its own.
 */
const AFTER_BOX =
  '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';

/** Twips, from points. */
const tw = (points: number) => Math.round(points * 20);
/** A callout's cell margins at the sides, and its rule. */
const CALLOUT_SIDES = tw(8) * 2 + tw(3);
/** A column's cell margins at the sides. */
const COLUMN_SIDES = tw(6) * 2;
/** EMUs, the unit of a picture's size, in a twip. */
const EMU_PER_TWIP = 635;

/**
 * The pictures of a cell's body that are wider than the cell, `width` twips less its padding, made
 * that wide, in their proportions (#1541): a picture is sized for the page's text before its cell
 * is known, and Word cuts off what a fixed cell can't hold.
 */
function fitPictures(xml: string, width: number): string {
  const most = Math.max(1, width) * EMU_PER_TWIP;
  return xml.replace(/<w:drawing\b[\s\S]*?<\/w:drawing>/g, (drawing) => {
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"\/>/.exec(drawing);
    const cx = Number(extent?.[1]);
    if (!extent || cx <= most) return drawing;
    const cy = Math.max(1, Math.round((Number(extent[2]) * most) / cx));
    return drawing.replace(
      /(<(?:wp:extent|a:ext) )cx="\d+" cy="\d+"/g,
      (_, open: string) => `${open}cx="${most}" cy="${cy}"`,
    );
  });
}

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
    `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/>${margins}<w:tblLook w:val="0000"/></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>` +
    `<w:tr><w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${cellBody(body)}</w:tc></w:tr></w:tbl>`
  );
}

/** The widths of columns, in twips of `width`: those with none share what the others leave. */
function columnWidths(given: (number | null)[], width: number): number[] {
  const sized = given.reduce<number>((sum, percent) => sum + (percent ?? 0), 0);
  const unsized = given.filter((percent) => percent === null).length;
  const rest = unsized > 0 ? Math.max(0, 100 - sized) / unsized : 0;
  const percents = given.map((percent) => percent ?? rest);
  const total = percents.reduce((sum, percent) => sum + percent, 0) || 100;
  return percents.map((percent) => Math.round((width * percent) / Math.max(100, total)));
}

/** A row of columns: a table with no borders, a cell to a column at its width. */
function columnsTable(columns: { width: number; body: string }[]): string {
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => border(side, 'nil'))
    .join('');
  const margins = `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="${tw(6)}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${tw(6)}" w:type="dxa"/></w:tblCellMar>`;
  const cells = columns
    .map(
      (column) =>
        `<w:tc><w:tcPr><w:tcW w:w="${column.width}" w:type="dxa"/></w:tcPr>${cellBody(column.body)}</w:tc>`,
    )
    .join('');
  const total = columns.reduce((sum, column) => sum + column.width, 0);
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/>` +
    `<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>${margins}<w:tblLook w:val="0000"/></w:tblPr>` +
    `<w:tblGrid>${columns.map((column) => `<w:gridCol w:w="${column.width}"/>`).join('')}</w:tblGrid>` +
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
  kind: Kind;
  close: boolean;
  /** A callout's type, or a column's width in percent. */
  detail: string;
}

/** A box: its opening marker, its closing one (null when it was never closed), and those inside. */
interface Box {
  open: Marker;
  end: Marker | null;
  inner: Box[];
}

/** The markers of an export's boxes: written by `quartoToMarkdown`, read back by `write`. */
export class Boxes {
  /** Letters that the document's text doesn't hold, which every marker of this export holds. */
  readonly nonce: string;
  private written = 0;

  constructor(text: string) {
    const draw = () =>
      Array.from({ length: 10 }, () =>
        String.fromCharCode(97 + Math.floor(Math.random() * 26)),
      ).join('');
    let nonce = draw();
    while (text.includes(nonce)) nonce = draw();
    this.nonce = nonce;
  }

  private marker(what: string): string {
    this.written++;
    return `${OPEN}${this.nonce} ${what}${CLOSE}`;
  }

  /** The paragraph that opens a callout of a type. */
  calloutOpen(type: CalloutType): string {
    return this.marker(`callout ${type}`);
  }

  /** The paragraph that opens a row of columns. */
  columnsOpen(): string {
    return this.marker('columns');
  }

  /** The paragraph that opens a column, with its width in percent of the row's when it has one. */
  columnOpen(width: number | null): string {
    return this.marker(`column${width === null ? '' : ` ${width}`}`);
  }

  /** The paragraph that ends what the last of these opened. */
  close(what: Kind): string {
    return this.marker(`/${what}`);
  }

  /** The paragraphs of the written document that are this export's markers. */
  private markers(xml: string): Marker[] {
    const pattern = new RegExp(
      `<w:p(?: [^>]*)?>(?:(?!</w:p>)[\\s\\S])*?${OPEN}${this.nonce} (/?)(callout|columns|column)(?: ([^${CLOSE}<]*))?${CLOSE}(?:(?!</w:p>)[\\s\\S])*?</w:p>`,
      'g',
    );
    return [...xml.matchAll(pattern)].map((found) => ({
      from: found.index,
      to: found.index + found[0].length,
      close: found[1] === '/',
      kind: found[2] as Kind,
      detail: found[3] ?? '',
    }));
  }

  /** The boxes of a stretch, outermost first, each with those inside it. */
  private tree(markers: Marker[]): Box[] {
    const top: Box[] = [];
    const open: Box[] = [];
    for (const marker of markers) {
      if (!marker.close) {
        const box: Box = { open: marker, end: null, inner: [] };
        (open.at(-1)?.inner ?? top).push(box);
        open.push(box);
        continue;
      }
      // The innermost box of its kind closes; any inside it that never closed stay unclosed.
      const at = open.findLastIndex((box) => box.open.kind === marker.kind);
      if (at < 0) continue;
      open[at]!.end = marker;
      open.length = at;
    }
    return top;
  }

  /** A stretch of the document with its boxes written, at `width` twips wide. */
  private render(xml: string, offset: number, boxes: Box[], width: number): string {
    let out = '';
    let at = offset;
    for (const [i, box] of boxes.entries()) {
      out += xml.slice(at, box.open.from);
      if (!box.end) {
        // A marker left without its other half is taken out; what it held stays where it is.
        const next = boxes[i + 1]?.open.from ?? xml.length;
        out += this.render(xml.slice(0, next), box.open.to, box.inner, width);
        at = next;
        continue;
      }
      const inside = (inner: Box[], from: number, to: number, w: number) =>
        this.render(xml.slice(0, to), from, inner, w);
      if (box.open.kind === 'callout') {
        const type = (box.open.detail in CALLOUT_COLORS ? box.open.detail : 'note') as CalloutType;
        const inner = width - CALLOUT_SIDES;
        const body = fitPictures(inside(box.inner, box.open.to, box.end.from, inner), inner);
        out += calloutTable(type, body, width) + AFTER_BOX;
      } else if (box.open.kind === 'columns') {
        const columns = box.inner.filter((inner) => inner.open.kind === 'column');
        const widths = columnWidths(
          columns.map((column) => {
            const size = Number(column.open.detail);
            return column.open.detail !== '' && Number.isFinite(size) && size > 0 ? size : null;
          }),
          width,
        );
        out += columns.length
          ? columnsTable(
              columns.map((column, i) => {
                const inner = widths[i]! - COLUMN_SIDES;
                const to = column.end?.from ?? box.end!.from;
                return {
                  width: widths[i]!,
                  body: fitPictures(inside(column.inner, column.open.to, to, inner), inner),
                };
              }),
            ) + AFTER_BOX
          : inside(box.inner, box.open.to, box.end.from, width);
      } else {
        // A column outside a row of columns: its text, without its markers.
        out += inside(box.inner, box.open.to, box.end.from, width);
      }
      at = box.end.to;
    }
    return out + xml.slice(at);
  }

  /** The written document with every box made a table, and its markers taken out. */
  write(xml: string): string {
    if (this.written === 0) return xml;
    const boxes = this.tree(this.markers(xml));
    // A closing marker that matched no opening one is no paragraph of the document either.
    const out = this.render(xml, 0, boxes, textWidth(xml));
    return out.replace(
      new RegExp(
        `<w:p(?: [^>]*)?>(?:(?!</w:p>)[\\s\\S])*?${OPEN}${this.nonce} [^${CLOSE}<]*${CLOSE}(?:(?!</w:p>)[\\s\\S])*?</w:p>`,
        'g',
      ),
      '',
    );
  }
}
