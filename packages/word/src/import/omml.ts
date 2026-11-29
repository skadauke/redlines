// An equation of Word (Office Math, `m:oMath`) as the TeX of a formula (#1362), so that a formula
// the export wrote comes back as one, edited in Word or not. It reads the shapes the export writes
// (export/math.ts) and the common ones Word's own equations have: runs, scripts, fractions, roots,
// fences, matrices, n-ary operators, accents, bars, limits and boxes. Anything else is read as the
// TeX of its text.

import { kid, kids, textOf, type XmlElement } from './xml.ts';

/** The TeX of an accent, by the combining character Word puts over the letter. */
const ACCENTS: Record<string, string> = {
  '̂': '\\hat',
  '̃': '\\tilde',
  '̄': '\\bar',
  '̅': '\\bar',
  '⃗': '\\vec',
  '̇': '\\dot',
  '̈': '\\ddot',
  '́': '\\acute',
  '̀': '\\grave',
  '̆': '\\breve',
  '̌': '\\check',
};

/** Names of functions that TeX writes as commands. */
const FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'lg',
  'exp',
  'lim',
  'liminf',
  'limsup',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'dim',
  'gcd',
  'deg',
  'arg',
  'ker',
  'hom',
  'Pr',
]);

/** A character of math text as TeX: its own, but for TeX's special ones and the spaces. */
function char(c: string): string {
  switch (c) {
    case '\\':
      return '\\backslash ';
    case '{':
    case '}':
    case '#':
    case '%':
    case '&':
    case '_':
    case '$':
      return `\\${c}`;
    case '^':
      return '\\hat{}';
    case '~':
      return '\\sim ';
    case ' ':
      return '\\quad ';
    case ' ':
      return '\\; ';
    case ' ':
      return '\\: ';
    case ' ':
      return '\\, ';
    // Temml's look-alikes of the keyboard's characters, which TeX writes as those.
    case '\u2212':
      return '-';
    case '\u2217':
      return '*';
    case '\u22c5':
      return '\\cdot ';
    default:
      return c;
  }
}

/** How many parts of the equation being read had no TeX form: left out, or read as their text. */
let lost = 0;

/** A part an element must have; one that is missing or empty is a loss. */
function need(element: XmlElement, name: string): string {
  const tex = arg(kid(element, name));
  if (tex === '') lost++;
  return tex;
}

const group = (tex: string) => (/^(?:\\[a-zA-Z]+|[^\\{}\s])$/u.test(tex) ? tex : `{${tex}}`);
const value = (element: XmlElement | undefined, name: string): string | undefined =>
  kid(element, name)?.attrs['m:val'];

/** The TeX of a run: its text, upright text as `\text{}`, a function's name as its command. */
function run(r: XmlElement): string {
  const text = kids(r, 'm:t').map(textOf).join('');
  const props = kid(r, 'm:rPr');
  if (kid(props, 'm:nor')) return `\\text{${text.replace(/[{}\\]/g, (c) => `\\${c}`)}}`;
  const upright = value(props, 'm:sty') === 'p';
  if (upright && FUNCTIONS.has(text)) return `\\${text} `;
  if (upright && /^\p{L}{2,}$/u.test(text)) return `\\operatorname{${text}}`;
  return [...text].map(char).join('');
}

/** The TeX of the elements in an argument (`m:e`, `m:num`, …). */
function arg(element: XmlElement | undefined): string {
  return element ? sequence(kids(element)) : '';
}

function sequence(elements: XmlElement[]): string {
  let out = '';
  for (const element of elements) {
    const tex = node(element);
    // A command's name and a letter after it would run together.
    if (/\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(tex)) out += ' ';
    out += tex;
  }
  return out;
}

/** A fence's TeX after `\left` or `\right`. */
const fence = (c: string | undefined, fallback: string) =>
  c === undefined ? fallback : c === '' ? '.' : c === '{' || c === '}' ? `\\${c}` : c;

function matrix(m: XmlElement, environment = 'matrix'): string {
  const rows = kids(m, 'm:mr').map((row) => kids(row, 'm:e').map(arg).join(' & '));
  return `\\begin{${environment}} ${rows.join(' \\\\ ')} \\end{${environment}}`;
}

function node(element: XmlElement): string {
  switch (element.name) {
    case 'm:r':
      return run(element);
    case 'm:sSup': {
      const base = group(need(element, 'm:e'));
      const sup = need(element, 'm:sup');
      // A prime is TeX's `'`.
      return /^′+$/u.test(sup) ? `${base}${"'".repeat([...sup].length)}` : `${base}^${group(sup)}`;
    }
    case 'm:sSub':
      return `${group(need(element, 'm:e'))}_${group(need(element, 'm:sub'))}`;
    case 'm:sSubSup':
      return `${group(need(element, 'm:e'))}_${group(need(element, 'm:sub'))}^${group(need(element, 'm:sup'))}`;
    case 'm:f': {
      const num = need(element, 'm:num');
      const den = need(element, 'm:den');
      // A fraction with no bar, out of the parentheses that make it a binomial.
      return value(kid(element, 'm:fPr'), 'm:type') === 'noBar'
        ? `\\genfrac{}{}{0pt}{}{${num}}{${den}}`
        : `\\frac{${num}}{${den}}`;
    }
    case 'm:rad': {
      const hidden = value(kid(element, 'm:radPr'), 'm:degHide');
      const degree = arg(kid(element, 'm:deg'));
      const body = need(element, 'm:e');
      return hidden === '1' || hidden === 'on' || degree === ''
        ? `\\sqrt{${body}}`
        : `\\sqrt[${degree}]{${body}}`;
    }
    case 'm:d': {
      const props = kid(element, 'm:dPr');
      const open = value(props, 'm:begChr');
      const close = value(props, 'm:endChr');
      const parts = kids(element, 'm:e');
      // A matrix in its brackets is TeX's environment of them.
      const only = parts.length === 1 ? kids(parts[0]) : [];
      // A fraction with no bar in parentheses is a binomial.
      const fraction = only.length === 1 && only[0]!.name === 'm:f' ? only[0]! : undefined;
      if (
        fraction &&
        (open ?? '(') === '(' &&
        (close ?? ')') === ')' &&
        value(kid(fraction, 'm:fPr'), 'm:type') === 'noBar'
      ) {
        return `\\binom{${arg(kid(fraction, 'm:num'))}}{${arg(kid(fraction, 'm:den'))}}`;
      }
      if (only.length === 1 && only[0]!.name === 'm:m') {
        const environment =
          open === undefined || open === '('
            ? 'pmatrix'
            : open === '['
              ? 'bmatrix'
              : open === '|'
                ? 'vmatrix'
                : open === '{' && close === ''
                  ? 'cases'
                  : null;
        if (environment) return matrix(only[0]!, environment);
      }
      const separator = value(props, 'm:sepChr') ?? '|';
      const body = parts.map(arg).join(` ${separator} `);
      return `\\left${fence(open, '(')} ${body} \\right${fence(close, ')')}`;
    }
    case 'm:m':
      return matrix(element);
    case 'm:nary': {
      const props = kid(element, 'm:naryPr');
      const chr = value(props, 'm:chr') ?? '∫';
      const sub = value(props, 'm:subHide') === '1' ? '' : arg(kid(element, 'm:sub'));
      const sup = value(props, 'm:supHide') === '1' ? '' : arg(kid(element, 'm:sup'));
      const operator =
        {
          '∑': '\\sum',
          '∏': '\\prod',
          '∫': '\\int',
          '∬': '\\iint',
          '∭': '\\iiint',
          '∮': '\\oint',
          '⋃': '\\bigcup',
          '⋂': '\\bigcap',
        }[chr] ?? chr;
      return `${operator}${sub ? `_${group(sub)}` : ''}${sup ? `^${group(sup)}` : ''} ${arg(kid(element, 'm:e'))}`;
    }
    case 'm:acc': {
      const chr = value(kid(element, 'm:accPr'), 'm:chr') ?? '̂';
      return `${ACCENTS[chr] ?? '\\hat'}{${arg(kid(element, 'm:e'))}}`;
    }
    case 'm:bar': {
      const bottom = value(kid(element, 'm:barPr'), 'm:pos') === 'bot';
      return `${bottom ? '\\underline' : '\\overline'}{${arg(kid(element, 'm:e'))}}`;
    }
    case 'm:groupChr': {
      const bottom = value(kid(element, 'm:groupChrPr'), 'm:pos') !== 'top';
      return `${bottom ? '\\underbrace' : '\\overbrace'}{${arg(kid(element, 'm:e'))}}`;
    }
    case 'm:limLow': {
      const base = arg(kid(element, 'm:e'));
      const limit = arg(kid(element, 'm:lim'));
      return /^\\(?:lim|max|min|sup|inf)/.test(base)
        ? `${base.trim()}_{${limit}}`
        : `\\underset{${limit}}{${base}}`;
    }
    case 'm:limUpp':
      return `\\overset{${arg(kid(element, 'm:lim'))}}{${arg(kid(element, 'm:e'))}}`;
    case 'm:borderBox':
    case 'm:box':
      return `\\boxed{${arg(kid(element, 'm:e'))}}`;
    case 'm:eqArr':
      return `\\begin{aligned} ${kids(element, 'm:e').map(arg).join(' \\\\ ')} \\end{aligned}`;
    case 'm:func':
      return `${arg(kid(element, 'm:fName'))} ${arg(kid(element, 'm:e'))}`;
    case 'm:sPre':
      return `{}_{${arg(kid(element, 'm:sub'))}}^{${arg(kid(element, 'm:sup'))}}${arg(kid(element, 'm:e'))}`;
    case 'm:phant':
      lost++;
      return '';
    default:
      // Properties (`m:oMathParaPr`, `m:ctrlPr`…), and what this doesn't know: its text.
      if (element.name.endsWith('Pr')) return '';
      lost++;
      return [...textOf(element)].map(char).join('');
  }
}

/** The TeX of an `m:oMath`, its spaces trimmed. */
export function texOf(oMath: XmlElement): { tex: string; lost: boolean } {
  lost = 0;
  const tex = sequence(kids(oMath))
    .replace(/[ \t]+/g, ' ')
    .trim();
  // An empty equation is Word's placeholder.
  return { tex, lost: lost > 0 || tex === '' };
}
