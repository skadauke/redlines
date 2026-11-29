// The formulas of a page (#1536): a print draws them as the editor's Clean view does. They are read
// as the editor reads them (`mathOf`: its own reading, pandoc's rules), taken out of the text before
// the Markdown renderer sees it, as words that nothing reads as markup (so that `a_1` is never
// emphasis), and put back in the page's HTML, drawn in the editor's boxes with the engine it loaded,
// with an equation's number, or with no engine as the source as written. Only a page of the
// editor's (`editorDocumentHtml`) uses it, so that an embed that never prints doesn't hold it.

import { Text } from '@codemirror/state';
import { type MathEngine, type MathRange, mathOf } from '../preview/math.ts';
import { targetsOf } from '../preview/quarto-refs.ts';

/** What `documentHtml` is given to draw formulas: the text with them taken out, and a way to put
 * them back in the HTML made of it. */
export type PageFormulas = (text: string) => { text: string; put: (html: string) => string };

/** The word for formula `n`: letters only (its digits as a to j), which no Markdown reads. */
const word = (mark: string, n: number) =>
  `${mark}${String(n).replace(/\d/g, (digit) => String.fromCharCode(97 + Number(digit)))}XQ`;

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A formula as HTML in the boxes and classes the editor draws it in (math.ts, `MathWidget`). */
function formulaHtml(range: MathRange, engine: MathEngine, number?: string): string {
  const { tex, display, block } = range;
  let drawn: string;
  try {
    drawn = engine.renderToString(tex, { displayMode: display, throwOnError: false });
  } catch {
    drawn = escape(tex);
  }
  const className = `rl-math${display ? ' rl-math-display' : ''}${block ? ' rl-math-block' : ''}`;
  const label = number ? `<span class="rl-math-number">(${escape(number)})</span>` : '';
  return `<span class="${className}" role="math" aria-label="${escape(tex)}"><span class="rl-math-formula">${drawn}</span>${label}</span>`;
}

/**
 * The formulas of a page, drawn by `engine` (the editor's, once loaded); with none, each is its
 * source as written. A formula inside a tag (an image's alt text) is its source.
 */
export function pageFormulas(engine: MathEngine | null): PageFormulas {
  return (source) => {
    let mark = 'RLMATHQX';
    while (source.includes(mark)) mark += 'Q';
    const formulas = source.includes('$') ? mathOf(Text.of(source.split('\n'))) : [];
    let text = source;
    for (let n = formulas.length - 1; n >= 0; n--) {
      const { from, to } = formulas[n]!;
      text = text.slice(0, from) + word(mark, n) + text.slice(to);
    }
    const put = (html: string) => {
      if (formulas.length === 0) return html;
      const words = new RegExp(`${mark}([a-j]+)XQ`, 'g');
      const targets =
        engine && formulas.some((formula) => formula.label)
          ? targetsOf(Text.of(source.split('\n')))
          : null;
      const formulaOf = (letters: string) =>
        formulas[Number(letters.replace(/[a-j]/g, (letter) => String(letter.charCodeAt(0) - 97)))];
      const written = (whole: string, letters: string) => {
        const formula = formulaOf(letters);
        return formula ? escape(source.slice(formula.from, formula.to)) : whole;
      };
      const drawn = (whole: string, letters: string) => {
        const formula = formulaOf(letters);
        if (!formula || !engine) return written(whole, letters);
        const number = formula.label
          ? targets?.get(formula.label)?.text.replace(/^\D+/, '')
          : undefined;
        return formulaHtml(formula, engine, number);
      };
      return html
        .split(/(<[^>]*>)/)
        .map((part, index) => part.replace(words, index % 2 === 1 ? written : drawn))
        .join('');
    };
    return { text, put };
  };
}
