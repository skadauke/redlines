// The dialect of the file being edited (format §9.1): GitHub's, which `.md` is, or pandoc's, which
// `.qmd` and `.Rmd` are. The rules that only pandoc has (a `:::` fence, `@fig-x` and `[@a; @b]`,
// `^x^`) apply to a pandoc file and not to a `.md`, where those characters are text. A caller names
// the dialect in the edit's context; the library holds it while the edit is made, so that an edit
// that calls another keeps its dialect, and the default is GitHub's.

/** The dialects of Markdown that the library tells apart. */
export type MarkdownDialect = 'gfm' | 'pandoc';

/**
 * A Quarto cross-reference in pandoc's text, `@sec-methods`, its label in group 1: a kind that Quarto
 * numbers (`fig`, `tbl`, `eq`, `lst`, `sec`), a dash, and a label that ends in no `:`, `.` or `-`.
 * Not after a letter or a digit of any script (`ada@sec-x.org`, `中@sec-x`), an `@`, or a `/` or
 * `.` of an address (`https://x.org/@sec-x`), where pandoc reads no citation (#1709). An escaped
 * `\@sec-x` is the caller's to tell (an odd run of backslashes before it). One rule for the
 * editor, the Word export and Quick Look.
 */
export const CROSS_REFERENCE =
  /(?<![\p{L}\p{N}_@/.])@((?:fig|tbl|eq|lst|sec)-[\w][\w:.-]*)(?<![:.-])/gu;

/** The dialect of a file by its name or path: pandoc's for `.qmd` and `.Rmd`, else GitHub's. */
export function dialectOfName(name: string): MarkdownDialect {
  return /\.(?:qmd|rmd)$/i.test(name) ? 'pandoc' : 'gfm';
}

let current: MarkdownDialect = 'gfm';

/** Whether the edit under way is in a file of the pandoc dialect. */
export function isPandoc(): boolean {
  return current === 'pandoc';
}

/** Runs `run` in `dialect`; where it is undefined, the dialect of the edit that called stays. */
export function withDialect<T>(dialect: MarkdownDialect | undefined, run: () => T): T {
  if (dialect === undefined || dialect === current) return run();
  const before = current;
  current = dialect;
  try {
    return run();
  } finally {
    current = before;
  }
}
