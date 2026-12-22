// Math in the preview of a Quarto or a Markdown file (#1216, #1855, as #1173 draws it in the app):
// `$x^2$` and `$$ E = mc^2 $$` are typeset as MathML by Temml, which the preview's WebKit draws
// with the system's math font, so the page holds no font and no script. Markdown would read the TeX
// as emphasis, so the formulas are taken out of the text before it is parsed, as words that nothing
// reads as markup, and put back, typeset, in the page's HTML. The rules are pandoc's: an opening
// `$` has no space after it, a closing one no space before it and no digit after it ("costs $5 and
// $6" is no math); `\$` is a dollar; code, a fence or a span, is text. A display's label
// (`{#eq-mass}`) becomes its number.

import { htmlBlockStart } from '@redlines/format';
import temml from 'temml';

/** A formula taken out of the text. */
interface Formula {
  tex: string;
  display: boolean;
  /** The text it was written as, dollars and all, which is put back where it is no formula: in an
   * address, an attribute or code that the Markdown reader found (`putMath`). */
  source: string;
  /** The Quarto label after a display (`eq-mass`). */
  label?: string;
}

const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const LABEL = /^[ \t]*\{[^}\n]*#(eq-[\w][\w:.-]*)[^}\n]*\}/;
/** The word that stands in for formula `n` under `mark`: letters only (its digits as a to j), so that
 * nothing reads it as markup. */
const word = (mark: string, n: number) =>
  `${mark}${String(n).replace(/\d/g, (digit) => String.fromCharCode(97 + Number(digit)))}XQ`;
const unword = (letters: string) =>
  Number(letters.replace(/[a-j]/g, (letter) => String(letter.charCodeAt(0) - 97)));

/** A prefix for the stand-in words that is in no part of `source`, so that a text which happens to
 * hold one is never taken for a formula. */
function markFor(source: string): string {
  let mark = 'RLMATHQX';
  while (source.includes(mark)) mark += 'Q';
  return mark;
}

function closingDisplay(text: string, from: number): number {
  for (let i = from; i < text.length - 1; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '$' && text[i + 1] === '$') return i;
  }
  return -1;
}

function closingInline(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '$') {
      if (/\s/.test(text[i - 1] ?? ' ') || text[i + 1] === '$' || /\d/.test(text[i + 1] ?? '')) {
        return -1;
      }
      return i;
    }
  }
  return -1;
}

/** One line's formulas outside its code spans, replaced by words; `line` is returned changed. */
function inLine(line: string, formulas: Formula[], mark: string): string {
  // Code spans are kept: only the stretches between them are read.
  return line
    .split(/(`+[^`]*`+)/)
    .map((part, index) =>
      index % 2 === 1 || !part.includes('$') ? part : stretch(part, formulas, mark),
    )
    .join('');
}

function stretch(text: string, formulas: Formula[], mark: string): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] !== '$') continue;
    if (text[i + 1] === '$') {
      const close = closingDisplay(text, i + 2);
      const tex = close < 0 ? '' : text.slice(i + 2, close).trim();
      if (!tex) {
        i++;
        continue;
      }
      let to = close + 2;
      const label = LABEL.exec(text.slice(to));
      if (label) to += label[0].length;
      out += text.slice(from, i) + word(mark, formulas.length);
      formulas.push({
        tex,
        display: true,
        source: text.slice(i, to),
        ...(label?.[1] ? { label: label[1] } : {}),
      });
      from = to;
      i = to - 1;
      continue;
    }
    if (/[\s$]/.test(text[i + 1] ?? ' ')) continue;
    const close = closingInline(text, i + 1);
    if (close < 0) continue;
    out += text.slice(from, i) + word(mark, formulas.length);
    formulas.push({
      tex: text.slice(i + 1, close),
      display: false,
      source: text.slice(i, close + 1),
    });
    from = close + 1;
    i = close;
  }
  return out + text.slice(from);
}

/** What was taken out of a text: the text, the formulas, and the prefix of the words in their place. */
interface TakenMath {
  text: string;
  formulas: Formula[];
  mark: string;
}

/**
 * `source` with its formulas taken out, and the formulas. In a Markdown file (`markdown`), an HTML
 * block is HTML, whose text is not read as Markdown, so its dollars are left as they are; Quarto
 * reads Markdown inside HTML, and so formulas in it.
 */
export function takeMath(source: string, markdown = false): TakenMath {
  const mark = markFor(source);
  if (!source.includes('$')) return { text: source, formulas: [], mark };
  const formulas: Formula[] = [];
  // Line ends are read as any Markdown reader reads them: LF, CRLF and CR.
  const lines = source.split(/\r\n|\r|\n/);
  const out: string[] = [];
  let code: string | null = null;
  // The end of the HTML block the lines are in (null: a blank line), as CommonMark starts and ends
  // one (`htmlBlockStart`, the editor's rule too): `<b>Note:</b> $x$` is a paragraph's text.
  let html: RegExp | null | undefined;
  let afterBlank = true;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] ?? '';
    const fence = FENCE.exec(line);
    const wasBlank = afterBlank;
    afterBlank = line.trim() === '';
    if (html !== undefined) {
      if (html === null ? afterBlank : html.test(line)) html = undefined;
      out.push(line);
      continue;
    }
    const opens = markdown && code === null ? htmlBlockStart(line, !wasBlank) : undefined;
    if (opens !== undefined) {
      if (opens === null || !opens.test(line)) html = opens;
      out.push(line);
      continue;
    }
    if (code !== null) {
      if (fence?.[1] && fence[1][0] === code[0] && fence[1].length >= code.length) code = null;
      out.push(line);
      continue;
    }
    if (fence?.[1]) {
      code = fence[1];
      out.push(line);
      continue;
    }
    // A display across lines: `$$` alone on a line, the formula, `$$` (and a label) on a line. A
    // line indented by four spaces or more may be code, whose lines a formula must not take.
    if (/^ {0,3}\$\$[ \t]*$/.test(line)) {
      let close = -1;
      for (let m = n + 1; m < Math.min(lines.length, n + 200); m++) {
        if (/^\s*\$\$[ \t]*(\{[^}\n]*\})?[ \t]*$/.test(lines[m] ?? '')) {
          close = m;
          break;
        }
      }
      const tex =
        close < 0
          ? ''
          : lines
              .slice(n + 1, close)
              .join('\n')
              .trim();
      if (close > 0 && tex) {
        const label = /#(eq-[\w][\w:.-]*)/.exec(lines[close] ?? '')?.[1];
        out.push(word(mark, formulas.length));
        formulas.push({
          tex,
          display: true,
          source: lines.slice(n, close + 1).join('\n'),
          ...(label ? { label } : {}),
        });
        n = close;
        continue;
      }
    }
    out.push(line.includes('$') ? inLine(line, formulas, mark) : line);
  }
  return { text: out.join('\n'), formulas, mark };
}

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One formula as HTML: MathML, or the text it was written as where Temml can't read it, never an
 * error of Temml's. */
function drawn(formula: Formula, targets: ReadonlyMap<string, string>): string {
  let math: string;
  try {
    math = temml.renderToString(formula.tex, {
      displayMode: formula.display,
      throwOnError: true,
    });
  } catch {
    return escape(formula.source);
  }
  if (!formula.display) return `<span class="rl-math">${math}</span>`;
  const number = formula.label ? targets.get(formula.label)?.replace(/^\D+/, '') : undefined;
  return `<span class="rl-math rl-math-display">${math}${
    number ? `<span class="rl-math-number">(${escape(number)})</span>` : ''
  }</span>`;
}

const escapeAttribute = (text: string): string => escape(text).replace(/"/g, '&quot;');

/**
 * `html` with the words that stand for formulas put back: typeset in the text, and as they were
 * written where the Markdown reader found no text (#1855): in a tag (a link's address, an image's
 * alt text), in code (an indented block as well as a fenced one) and in a link whose address held
 * one (an address with dollars, `https://example.com/a$b/c$d`, is written as its own text).
 */
export function putMath(
  html: string,
  taken: Pick<TakenMath, 'formulas' | 'mark'>,
  targets: ReadonlyMap<string, string>,
): string {
  if (taken.formulas.length === 0) return html;
  const stand = new RegExp(`${taken.mark}([a-j]+)XQ`, 'g');
  const holds = (part: string) => part.includes(taken.mark) && new RegExp(stand.source).test(part);
  const put = (part: string, as: (formula: Formula) => string) =>
    part.replace(stand, (whole, letters: string) => {
      const formula = taken.formulas[unword(letters)];
      return formula ? as(formula) : whole;
    });
  let code = 0;
  // For each open link, whether its address held a formula's word.
  const links: boolean[] = [];
  return html
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith('<')) {
        if (/^<(?:pre|code)\b/i.test(part)) code++;
        else if (/^<\/(?:pre|code)\b/i.test(part)) code = Math.max(0, code - 1);
        else if (/^<a\b/i.test(part)) links.push(holds(part));
        else if (/^<\/a\b/i.test(part)) links.pop();
        return holds(part) ? put(part, (formula) => escapeAttribute(formula.source)) : part;
      }
      if (!holds(part)) return part;
      const written = code > 0 || links.includes(true);
      return put(part, (formula) => (written ? escape(formula.source) : drawn(formula, targets)));
    })
    .join('');
}
