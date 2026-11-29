// Formulas as Word equations (#1362). A formula, `$x^2$` inline or `$$ E = mc^2 $$` as a display, in
// a Markdown or a Quarto file, is typeset by Temml as MathML, the way the editor draws it, and the
// MathML is written as Office Math (OMML), which Word draws and edits as its own equations.
//
// The formulas are found before the Markdown is read, and each is replaced by a token of private
// characters as long as the formula, so that no Markdown is read inside one (`_` or `*` emphasis, `\,`
// an escape) and every offset of the text stays where it was. The runs that the tokens come out in
// are then replaced, in the written document, by the equations: a display formula alone in its
// paragraph is a display (`m:oMathPara`), with its number at the right when Quarto numbered it, and
// any other is inline (`m:oMath`).
//
// A formula that Temml can't read, or that has MathML this doesn't know, stays as its TeX, and so
// does one inside a tracked change (Word tracks an equation's runs one by one); the report says so.
//
// The reading follows pandoc, as the editor's does (preview/math.ts): an opening `$` has no space
// after it, a closing `$` none before it and no digit after it, so "costs $5 and $6" is no math;
// `\$` is a dollar; code (a fence, a code span), front matter, a marker and the ledger are text.

import temml from 'temml';
import type { ReportEntry } from '../shared/report.ts';
import { parseXml, type XmlElement, type XmlNode } from '../import/xml.ts';

/** A formula: its TeX, whether it is a display, and the number Quarto gave it. */
export interface Formula {
  tex: string;
  display: boolean;
  number?: string;
}

const START = '';
const END = '';
const FILL = '';
const FIRST = 0xe100;
const LAST = 0xf8ff;

/** The characters a token starts and ends with, which a text that has its own can't take. */
export const TOKEN_CHARACTERS = /[\uE000-\uE002]/;

/** A token in written text: its index, as one private character after the start. */
const TOKEN = /([-])*/g;

/** The formulas of a text, and the tokens that stand for them. */
export class Formulas {
  readonly list: Formula[] = [];

  /** The token for `formula`, `length` characters long (3 at least), or null when there are too
   * many formulas to hold. */
  token(formula: Formula, length = 3): string | null {
    const index = this.list.length;
    if (FIRST + index > LAST || length < 3) return null;
    this.list.push(formula);
    return `${START}${String.fromCharCode(FIRST + index)}${FILL.repeat(length - 3)}${END}`;
  }

  get size(): number {
    return this.list.length;
  }
}

/** `$x^2$`, as pandoc reads it: no space inside the dollars, no digit after the closing one. */
export const INLINE_MATH = /(?<![\\$])\$(?![\s$])((?:\\.|[^$\\\n])*?)(?<![\s\\])\$(?![\d$])/g;
/** `$$ … $$`, on one line or across lines of one paragraph. */
export const DISPLAY_MATH = /(?<!\\)\$\$((?:\\.|[^$\\]|\$(?!\$))+?)\$\$/g;
const LEDGER = /\n<!-- redlines\n[\s\S]*$/;

/** The stretches of `text` that are never math: front matter, code, the ledger, comments. */
function textOnly(text: string): [number, number][] {
  const out: [number, number][] = [];
  const front = /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (front) out.push([0, front[0].length]);
  const ledger = LEDGER.exec(text);
  if (ledger) out.push([ledger.index, text.length]);
  // Fenced code, by lines.
  let fence: string | null = null;
  let fenceFrom = 0;
  let at = 0;
  for (const line of text.split('\n')) {
    const end = at + line.length + 1;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null && mark) {
      fence = mark;
      fenceFrom = at;
    } else if (fence !== null && mark && mark[0] === fence[0] && mark.length >= fence.length) {
      out.push([fenceFrom, end]);
      fence = null;
    }
    at = end;
  }
  if (fence !== null) out.push([fenceFrom, text.length]);
  // Code spans, and the markers and comments of the format.
  for (const found of text.matchAll(/(`+)[\s\S]*?(?<!`)\1(?!`)|<!--[\s\S]*?-->/g)) {
    out.push([found.index, found.index + found[0].length]);
  }
  return out;
}

/**
 * `text` with each formula replaced by a token of its own length, and the formulas in `formulas`.
 * A formula that holds a marker of the format (a change inside it) is left as it is.
 */
export function mathTokens(text: string, formulas: Formulas): string {
  if (!text.includes('$')) return text;
  const skip = textOnly(text);
  const free = (from: number, to: number) => skip.every(([a, b]) => to <= a || from >= b);
  const found: { from: number; to: number; formula: Formula }[] = [];
  const taken = (from: number, to: number) => found.some((f) => from < f.to && f.from < to);
  for (const match of text.matchAll(DISPLAY_MATH)) {
    const from = match.index;
    const to = from + match[0].length;
    // A display ends with its paragraph.
    if (/\n[ \t]*\n/.test(match[0]) || !free(from, to)) continue;
    found.push({ from, to, formula: { tex: match[1]!.trim(), display: true } });
  }
  for (const match of text.matchAll(INLINE_MATH)) {
    const from = match.index;
    const to = from + match[0].length;
    if (!free(from, to) || taken(from, to)) continue;
    found.push({ from, to, formula: { tex: match[1]!, display: false } });
  }
  if (found.length === 0) return text;
  found.sort((a, b) => a.from - b.from);
  let out = '';
  let at = 0;
  for (const { from, to, formula } of found) {
    const token = formula.tex.trim() ? formulas.token(formula, to - from) : null;
    if (token === null) continue;
    out += text.slice(at, from) + token;
    at = to;
  }
  return out + text.slice(at);
}

// ---------------------------------------------------------------------------------------------
// MathML to OMML

/** The TeX of a formula as MathML, by Temml, as the editor draws it; null when Temml can't. */
function mathml(formula: Formula): XmlElement | null {
  try {
    const written = temml.renderToString(formula.tex, {
      displayMode: formula.display,
      throwOnError: true,
    });
    const read = parseXml(written);
    const root = read.name === 'math' ? read : read.children.find(isElement);
    return root?.name === 'math' ? root : null;
  } catch {
    return null;
  }
}

class Unknown extends Error {}

const isElement = (node: XmlNode): node is XmlElement => typeof node !== 'string';
const kids = (element: XmlElement) => element.children.filter(isElement);
const textOf = (element: XmlElement): string =>
  element.children.map((node) => (typeof node === 'string' ? node : textOf(node))).join('');

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';

/** A run of math text: `plain` upright, `normal` as text, else as Word draws math. */
function run(text: string, style: 'math' | 'plain' | 'normal' = 'math'): string {
  if (text === '') return '';
  const props =
    style === 'plain'
      ? '<m:rPr><m:sty m:val="p"/></m:rPr>'
      : style === 'normal'
        ? '<m:rPr><m:nor/></m:rPr>'
        : '';
  return `<m:r>${props}${FONT}<m:t xml:space="preserve">${escape(text)}</m:t></m:r>`;
}

const wrap = (tag: string, body: string) => `<m:${tag}>${body}</m:${tag}>`;
const val = (tag: string, value: string) => `<m:${tag} m:val="${escape(value)}"/>`;

/** The large operators, which Word writes as an n-ary with its limits. */
const NARY = /^[∑∏∐∫∬∭∮∯∰⋃⋂⋁⋀⨀⨁⨂⨄⨆]$/u;
/** Those whose limits stand at the side, as an integral's do. */
const SIDE_LIMITS = /^[∫∬∭∮∯∰]$/u;

/** The accents Word puts over a letter, by the character MathML gives. */
const ACCENTS: Record<string, string> = {
  ˆ: '̂',
  '^': '̂',
  '˜': '̃',
  '~': '̃',
  '¯': '̅',
  '‾': '̅',
  '→': '⃗',
  '⃗': '⃗',
  '˙': '̇',
  '¨': '̈',
  '´': '́',
  '`': '̀',
  '˘': '̆',
  ˇ: '̌',
};

/** The large operator an element is, or is the base of: its character, else null. */
function naryOf(element: XmlElement): string | null {
  if (element.name === 'mo') {
    const text = textOf(element).trim();
    return NARY.test(text) ? text : null;
  }
  if (['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(element.name)) {
    const base = kids(element)[0];
    return base ? naryOf(base) : null;
  }
  return null;
}

/** An n-ary operator with its limits, and what it acts on. */
function nary(element: XmlElement, operand: string): string {
  const chr = naryOf(element)!;
  const parts = kids(element);
  let sub = '';
  let sup = '';
  if (element.name === 'msub' || element.name === 'munder') sub = convert(parts[1]!);
  else if (element.name === 'msup' || element.name === 'mover') sup = convert(parts[1]!);
  else if (element.name === 'msubsup' || element.name === 'munderover') {
    sub = convert(parts[1]!);
    sup = convert(parts[2]!);
  }
  const side = element.name.startsWith('msu') || SIDE_LIMITS.test(chr);
  const props =
    val('chr', chr) +
    val('limLoc', side ? 'subSup' : 'undOvr') +
    (sub ? '' : val('subHide', '1')) +
    (sup ? '' : val('supHide', '1'));
  return wrap(
    'nary',
    wrap('naryPr', props) + wrap('sub', sub) + wrap('sup', sup) + wrap('e', operand),
  );
}

/** Whether an element is a fence that grows with what it holds (`\left(`, a matrix's bracket). */
function stretchyFence(element: XmlElement | undefined): element is XmlElement {
  return (
    element?.name === 'mo' && element.attrs.fence === 'true' && element.attrs.stretchy !== 'false'
  );
}

/** The elements of a row, with rows that only group spread into it. */
function spread(elements: XmlElement[]): XmlElement[] {
  return elements.flatMap((element) =>
    element.name === 'mrow' && !fenced(element) ? spread(kids(element)) : [element],
  );
}

/** A row between two growing fences: their characters and what they hold; else null. */
function fenced(element: XmlElement): { open: string; close: string; inner: XmlElement[] } | null {
  if (element.name !== 'mrow') return null;
  const parts = kids(element);
  const open = parts[0];
  const close = parts[parts.length - 1];
  if (parts.length < 2 || !stretchyFence(open) || !stretchyFence(close)) return null;
  return { open: textOf(open), close: textOf(close), inner: parts.slice(1, -1) };
}

/** A row of elements as OMML: n-ary operators take what follows them as their operand. */
function sequence(elements: XmlElement[]): string {
  const items = spread(elements);
  let out = '';
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (naryOf(item)) {
      const next = items[i + 1];
      // Spaces and the invisible operators between are no operand.
      const operand = next && !['mspace'].includes(next.name) ? convert(next) : '';
      if (operand) i++;
      out += nary(item, operand);
    } else out += convert(item);
  }
  return out;
}

function space(element: XmlElement): string {
  const width = /^([\d.]+)(em|pt|ex|mu)?$/.exec(element.attrs.width ?? '');
  if (!width) return '';
  const em =
    Number(width[1]) *
    (width[2] === 'pt' ? 0.1 : width[2] === 'ex' ? 0.5 : width[2] === 'mu' ? 1 / 18 : 1);
  if (em <= 0.01) return '';
  return run(em >= 0.9 ? ' '.repeat(Math.round(em)) : em >= 0.25 ? ' ' : ' ');
}

/** One MathML element as OMML; `Unknown` for an element this doesn't write. */
function convert(element: XmlElement): string {
  const parts = kids(element);
  const one = (index: number) => {
    const part = parts[index];
    if (!part) throw new Unknown(element.name);
    return convert(part);
  };
  switch (element.name) {
    case 'math':
    case 'mstyle':
    case 'mpadded':
      return sequence(parts);
    case 'semantics':
      return parts[0] ? convert(parts[0]) : '';
    case 'mrow': {
      const fence = fenced(element);
      if (!fence) return sequence(parts);
      return wrap(
        'd',
        wrap('dPr', val('begChr', fence.open) + val('endChr', fence.close)) +
          wrap('e', sequence(fence.inner)),
      );
    }
    case 'annotation':
    case 'annotation-xml':
    case 'mphantom':
    case 'none':
    case 'mprescripts':
      return '';
    case 'mi': {
      const text = textOf(element).trim();
      const upright = [...text].length > 1 || element.attrs.mathvariant === 'normal';
      return run(text, upright ? 'plain' : 'math');
    }
    case 'mn':
      return run(textOf(element).trim());
    case 'mo': {
      // The invisible function application, times and separator are not drawn.
      const text = textOf(element).replace(/[⁡-⁤]/g, '');
      return run(text, 'plain');
    }
    case 'mtext':
    case 'ms':
      return run(textOf(element), 'normal');
    case 'mspace':
      return space(element);
    case 'msup':
      return wrap('sSup', wrap('e', one(0)) + wrap('sup', one(1)));
    case 'msub':
      return wrap('sSub', wrap('e', one(0)) + wrap('sub', one(1)));
    case 'msubsup':
      return wrap('sSubSup', wrap('e', one(0)) + wrap('sub', one(1)) + wrap('sup', one(2)));
    case 'mfrac': {
      const bar = /^0(?:\.0*)?(?:px|pt|em)?$/.test(element.attrs.linethickness ?? '')
        ? wrap('fPr', val('type', 'noBar'))
        : '';
      return wrap('f', bar + wrap('num', one(0)) + wrap('den', one(1)));
    }
    case 'msqrt':
      return wrap(
        'rad',
        wrap('radPr', val('degHide', '1')) + '<m:deg/>' + wrap('e', sequence(parts)),
      );
    case 'mroot':
      return wrap('rad', wrap('deg', one(1)) + wrap('e', one(0)));
    case 'mover':
    case 'munder': {
      const mark = parts[1];
      const sign = mark?.name === 'mo' ? textOf(mark).trim() : '';
      if (element.name === 'mover' && ACCENTS[sign]) {
        return wrap('acc', wrap('accPr', val('chr', ACCENTS[sign])) + wrap('e', one(0)));
      }
      if (sign === '‾' || sign === '¯' || sign === '_' || sign === '―') {
        return wrap(
          'bar',
          wrap('barPr', val('pos', element.name === 'mover' ? 'top' : 'bot')) + wrap('e', one(0)),
        );
      }
      if (/^[⏞⏟︷︸]$/u.test(sign)) {
        return wrap(
          'groupChr',
          wrap(
            'groupChrPr',
            val('chr', sign) + val('pos', element.name === 'mover' ? 'top' : 'bot'),
          ) + wrap('e', one(0)),
        );
      }
      return element.name === 'mover'
        ? wrap('limUpp', wrap('e', one(0)) + wrap('lim', one(1)))
        : wrap('limLow', wrap('e', one(0)) + wrap('lim', one(1)));
    }
    case 'munderover':
      return wrap(
        'limUpp',
        wrap('e', wrap('limLow', wrap('e', one(0)) + wrap('lim', one(1)))) + wrap('lim', one(2)),
      );
    case 'mtable': {
      const rows = parts.filter((row) => row.name === 'mtr' || row.name === 'mlabeledtr');
      const width = Math.max(1, ...rows.map((row) => kids(row).length));
      const body = rows
        .map((row) => {
          const cells = kids(row).map((cell) => wrap('e', sequence(kids(cell))));
          while (cells.length < width) cells.push('<m:e/>');
          return wrap('mr', cells.join(''));
        })
        .join('');
      return wrap('m', body);
    }
    case 'menclose': {
      const notation = element.attrs.notation ?? '';
      if (notation === 'top' || notation === 'bottom') {
        return wrap(
          'bar',
          wrap('barPr', val('pos', notation === 'top' ? 'top' : 'bot')) +
            wrap('e', sequence(parts)),
        );
      }
      return wrap('borderBox', wrap('e', sequence(parts)));
    }
    default:
      throw new Unknown(element.name);
  }
}

/**
 * `text` with each formula as the text of its equation's runs, as Word shows it flat: what an
 * equation and the TeX it came from have alike, so that a block that came back from Word unedited
 * is known for the block of the file it was (import/map.ts).
 */
export function flatMath(text: string): string {
  const flat = (tex: string, display: boolean) => {
    const xml = omml({ tex, display });
    return xml ? [...xml.matchAll(/<m:t[^>]*>([^<]*)<\/m:t>/g)].map((m) => m[1]).join('') : tex;
  };
  return text
    .replace(DISPLAY_MATH, (_all, tex: string) => flat(tex.trim(), true))
    .replace(INLINE_MATH, (_all, tex: string) => flat(tex, false));
}

/** A formula as an `m:oMath`, or null when it can't be written as one. */
export function omml(formula: Formula): string | null {
  const root = mathml(formula);
  if (!root) return null;
  try {
    const body = convert(root);
    return body ? wrap('oMath', body) : null;
  } catch (error) {
    if (error instanceof Unknown) return null;
    throw error;
  }
}

/** A paragraph of the written document. */
const PARAGRAPH = /<w:p(?: [^>]*)?>(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/g;
/** A run, and the openings and ends of the tracked changes that runs stand in. */
const RUN_OR_CHANGE =
  /<w:r>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>|<w:(?:ins|del|moveTo|moveFrom)(?: [^>]*)?>|<\/w:(?:ins|del|moveTo|moveFrom)>/g;
const RUN_TEXT = /<(w:t|w:delText)(?: [^>]*)?>([^<]*)<\/\1>/;

/** The properties a paragraph's `w:tabs` comes after, in the schema's order (§17.3.1.26). */
const BEFORE_TABS = [
  'pStyle',
  'keepNext',
  'keepLines',
  'pageBreakBefore',
  'framePr',
  'widowControl',
  'numPr',
  'suppressLineNumbers',
  'pBdr',
  'shd',
];

/** A paragraph with `tabs` in its properties, where the schema puts them. */
function withTabStops(paragraph: string, tabs: string): string {
  const props = /<w:pPr>((?:(?!<\/w:pPr>)[\s\S])*)<\/w:pPr>/.exec(paragraph);
  if (!props)
    return paragraph.replace(/^<w:p(?: [^>]*)?>/, (open) => `${open}<w:pPr>${tabs}</w:pPr>`);
  // The paragraph mark's own run properties come last, and are no place to look.
  const inner = props[1]!.split(/<w:rPr>|<w:sectPr|<w:pPrChange/)[0]!;
  let at = 0;
  for (const name of BEFORE_TABS) {
    const element = new RegExp(`<w:${name}\\b[^>]*?(?:/>|>[\\s\\S]*?</w:${name}>)`).exec(inner);
    if (element) at = Math.max(at, element.index + element[0].length);
  }
  const start = props.index + '<w:pPr>'.length;
  return paragraph.slice(0, start + at) + tabs + paragraph.slice(start + at);
}

/** The text width of the written page, in twips: its width less its margins. */
function textWidth(xml: string): number {
  const page = Number(/<w:pgSz [^>]*w:w="(\d+)"/.exec(xml)?.[1] ?? 11906);
  const left = Number(/<w:pgMar [^>]*w:left="(\d+)"/.exec(xml)?.[1] ?? 1440);
  const right = Number(/<w:pgMar [^>]*w:right="(\d+)"/.exec(xml)?.[1] ?? 1440);
  return page - left - right;
}

/**
 * `xml`, the written document, with the runs that the formulas' tokens came out in replaced by
 * equations. A formula that can't be one, or that stands in a tracked change, is its TeX, and the
 * report says how many.
 */
export function writeEquations(xml: string, formulas: Formulas, report: ReportEntry[]): string {
  if (formulas.size === 0 || !xml.includes(START)) return xml;
  const made = new Map<number, string | null>();
  const equation = (index: number) => {
    if (!made.has(index)) made.set(index, omml(formulas.list[index]!));
    return made.get(index) ?? null;
  };
  const indexOf = (token: string) => token.charCodeAt(1) - FIRST;
  const kept: Formula[] = [];
  const tex = (formula: Formula) => {
    kept.push(formula);
    return escape(formula.display ? `$$${formula.tex}$$` : `$${formula.tex}$`);
  };
  const alone = new RegExp(`^${TOKEN.source}$`);

  // A display formula alone in its paragraph is a display, and Quarto's number is at the right.
  let out = xml.replace(PARAGRAPH, (paragraph) => {
    if (!paragraph.includes(START) || /<w:(?:ins|del|moveTo|moveFrom) /.test(paragraph)) {
      return paragraph;
    }
    const runs = [...paragraph.matchAll(/<w:r>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g)];
    const only = runs.length === 1 ? runs[0]![0] : null;
    const token = only ? alone.exec(RUN_TEXT.exec(only)?.[2] ?? '') : null;
    const formula = token ? formulas.list[indexOf(token[0])] : undefined;
    if (!only || !token || !formula?.display) return paragraph;
    const math = equation(indexOf(token[0]));
    if (!math) return paragraph;
    if (formula.number === undefined) return paragraph.replace(only, wrap('oMathPara', math));
    const width = textWidth(xml);
    const tabs = `<w:tabs><w:tab w:val="center" w:pos="${Math.round(width / 2)}"/><w:tab w:val="right" w:pos="${width}"/></w:tabs>`;
    const withTabs = withTabStops(paragraph, tabs);
    const number = `<w:r><w:tab/><w:t xml:space="preserve">(${escape(formula.number)})</w:t></w:r>`;
    return withTabs.replace(only, `<w:r><w:tab/></w:r>${math}${number}`);
  });

  // Every other formula is inline where it stands, but in a tracked change, where it is its TeX.
  let changes = 0;
  out = out.replace(RUN_OR_CHANGE, (piece) => {
    if (piece.startsWith('</')) {
      changes = Math.max(0, changes - 1);
      return piece;
    }
    if (!piece.startsWith('<w:r>')) {
      if (!piece.endsWith('/>')) changes++;
      return piece;
    }
    if (!piece.includes(START)) return piece;
    const text = RUN_TEXT.exec(piece);
    if (!text) return piece;
    const [whole, tag, body] = text as unknown as [string, string, string];
    const tracked = changes > 0 || tag === 'w:delText';
    const before = piece.slice(0, text.index);
    const after = piece.slice(text.index + whole.length);
    const part = (value: string) =>
      value ? `${before}<${tag} xml:space="preserve">${value}</${tag}>${after}` : '';
    let result = '';
    let pending = '';
    let at = 0;
    for (const found of body.matchAll(TOKEN)) {
      const formula = formulas.list[indexOf(found[0])];
      pending += body.slice(at, found.index);
      at = found.index + found[0].length;
      const math = formula && !tracked ? equation(indexOf(found[0])) : null;
      if (math) {
        result += part(pending) + math;
        pending = '';
      } else pending += formula ? tex(formula) : '';
    }
    return result + part(pending + body.slice(at));
  });
  if (kept.length > 0) {
    const shown = kept[0]!.tex.length > 60 ? `${kept[0]!.tex.slice(0, 57)}…` : kept[0]!.tex;
    report.push({
      kind: 'math',
      message:
        kept.length === 1
          ? `A formula is written as its TeX, since it couldn’t be made a Word equation or is in a tracked change (${shown}).`
          : `${kept.length} formulas are written as their TeX, since they couldn’t be made Word equations or are in tracked changes.`,
    });
  }
  return out;
}
