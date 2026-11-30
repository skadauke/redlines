// The files a Quarto document includes (`{{< include _part.qmd >}}`, #1358), as last read, and the
// document as Quarto reads it: each include line replaced by the included file's text, which
// Quarto's documentation calls "equivalent to copying and pasting" it in. The expanded document
// numbers the figures, tables, equations and sections of the main file and its includes together,
// so that a reference reaches a target in either, and an include's headings are the outline's.
// An include of an include is expanded too, a few deep, and one that includes itself, or a file
// that can't be read, stays a line. The texts come from the host (`includeFacet`), read by
// quarto-include.ts; this module only keeps them and reads them.

import { type EditorState, Facet, StateEffect, StateField, Text } from '@codemirror/state';
import { newestView, originalView } from '@redlines/format';
import type { IncludeHost } from '../api.ts';
import { parsedField } from '../tracked/field.ts';

/** The host's way to reach included files; without it the block names the file and does no more. */
export const includeFacet = Facet.define<IncludeHost, IncludeHost | null>({
  combine: (values) => values[0] ?? null,
});

/** A line that is an include shortcode alone: `{{< include path >}}`, any spacing, either quotes. */
const INCLUDE =
  /^[ \t]*\{\{<[ \t]+include[ \t]+(?:"([^"]+)"|'([^']+)'|([^\s>]+))[ \t]+>\}\}[ \t]*$/;

/** How deep includes of includes are expanded. */
export const INCLUDE_DEPTH = 4;

/** The path an include line names, or null when the line is not one. */
export function includePath(line: string): string | null {
  const found = INCLUDE.exec(line);
  return found ? (found[1] ?? found[2] ?? found[3] ?? null) : null;
}

/** An include line of a document: where it is, and the path it names. */
interface IncludeLine {
  from: number;
  to: number;
  path: string;
}

const linesKept = new WeakMap<Text, IncludeLine[]>();

/**
 * The include lines of `doc`, outside its front matter, code, display math and (from `end`) its
 * ledger.
 */
export function includeLinesOf(doc: Text, end = doc.length): IncludeLine[] {
  const known = end === doc.length ? linesKept.get(doc) : undefined;
  if (known) return known;
  const found: IncludeLine[] = [];
  if (doc.sliceString(0, end).includes('{{<')) {
    let code: string | null = null;
    let math = false;
    let n = 1;
    if (doc.lines > 1 && /^---[ \t]*$/.test(doc.line(1).text)) {
      for (let i = 2; i <= doc.lines; i++) {
        if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(i).text)) {
          n = i + 1;
          break;
        }
      }
    }
    for (; n <= doc.lines; n++) {
      const line = doc.line(n);
      if (line.from >= end) break;
      if (/^[ \t]*\$\$[ \t]*$/.test(line.text)) math = !math;
      if (math) continue;
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line.text);
      if (code !== null) {
        if (fence?.[1] && fence[1][0] === code[0] && fence[1].length >= code.length) code = null;
        continue;
      }
      if (fence?.[1]) {
        code = fence[1];
        continue;
      }
      const path = includePath(line.text);
      if (path !== null) found.push({ from: line.from, to: line.to, path });
    }
  }
  if (end === doc.length) linesKept.set(doc, found);
  return found;
}

/** The include lines of a file's text, as read from the host. */
export function includeLinesOfText(text: string): IncludeLine[] {
  return includeLinesOf(Text.of(text.split(/\r\n?|\n/)));
}

/** The texts of the included files by the paths the lines write, null for one that can't be read. */
export type IncludeTexts = ReadonlyMap<string, string | null>;

export const setIncludeTexts = StateEffect.define<IncludeTexts>();

/** The included files as last read, the includes of includes among them. */
export const includeTextsField = StateField.define<IncludeTexts>({
  create: () => new Map(),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setIncludeTexts)) return effect.value;
    return value;
  },
});

/** Whether two sets of texts are the same. */
export function sameTexts(a: IncludeTexts, b: IncludeTexts): boolean {
  if (a.size !== b.size) return false;
  for (const [path, text] of a) if (!b.has(path) || b.get(path) !== text) return false;
  return true;
}

/**
 * Whether every file that the document includes has been read, and every file those include, as far
 * as Quarto reads includes (`INCLUDE_DEPTH`): a target that the document and the files read lack
 * may be in a file that is not read yet, or can't be, so none is called missing before (#1531).
 * True for a document that includes nothing.
 */
export function includesRead(state: EditorState): boolean {
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const lines = includeLinesOf(state.doc, ledger?.from ?? state.doc.length);
  if (lines.length === 0) return true;
  const texts = state.field(includeTextsField, false);
  if (!texts) return false;
  const known = (paths: readonly string[], seen: readonly string[]): boolean => {
    for (const path of paths) {
      if (seen.includes(path)) continue;
      const text = texts.get(path);
      if (text === undefined || text === null) return false;
      // As `includedText` reads: the includes of an included file are not followed past the depth.
      if (seen.length + 1 >= INCLUDE_DEPTH) continue;
      const inner = includeLinesOfText(newestView(text).text.replace(/\s+$/, ''));
      if (
        !known(
          inner.map((line) => line.path),
          [...seen, path],
        )
      )
        return false;
    }
    return true;
  };
  return known(
    lines.map((line) => line.path),
    [],
  );
}

/** The document with its includes in it, and where each place of it is in the document. */
interface Expansion {
  doc: Text;
  /** The place in the document of a place in the expansion: an include's text is its line. */
  toDocument(pos: number): number;
}

/** A stretch of the expansion: from the document (`shift` maps it), or an include's (`line`). */
interface Piece {
  from: number;
  to: number;
  shift?: number;
  line?: number;
}

const expansionsKept = new WeakMap<Text, { texts: IncludeTexts; expansion: Expansion | null }>();

/**
 * `text` as Quarto reads it: each include line replaced by the text of the file it names, as last
 * read, an include of an include too, a few deep. A line whose file can't be read, or that includes
 * a file already being included, stays a line.
 */
export function expandedText(
  text: string,
  texts: IncludeTexts,
  seen: readonly string[],
  view: 'clean' | 'original' = 'clean',
): string {
  const doc = Text.of(text.split('\n'));
  let out = '';
  let at = 0;
  for (const line of includeLinesOf(doc)) {
    if (seen.includes(line.path)) continue;
    const inner = includedText(line.path, texts, [...seen, line.path], view);
    if (inner === null) continue;
    out += doc.sliceString(at, line.from) + inner;
    at = line.to;
  }
  return out + doc.sliceString(at);
}

/**
 * An included file's text as Quarto reads it: every change taken (or, in the Original, every one
 * rejected), and its own includes in it.
 */
function includedText(
  path: string,
  texts: IncludeTexts,
  seen: readonly string[],
  view: 'clean' | 'original' = 'clean',
): string | null {
  const text = texts.get(path);
  if (text === undefined || text === null) return null;
  const read = (view === 'original' ? originalView(text) : newestView(text)).text;
  const shown = read.replace(/\s+$/, '');
  return seen.length >= INCLUDE_DEPTH ? shown : expandedText(shown, texts, seen, view);
}

/**
 * The document of `state` with its includes in it, or null when it has none whose text is known.
 * Read once for each text and set of included texts.
 */
export function expansionOf(state: EditorState): Expansion | null {
  const texts = state.field(includeTextsField, false);
  if (!texts || texts.size === 0) return null;
  const { doc } = state;
  const kept = expansionsKept.get(doc);
  if (kept && kept.texts === texts) return kept.expansion;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const pieces: Piece[] = [];
  let text = '';
  let at = 0;
  for (const line of includeLinesOf(doc, ledger?.from ?? doc.length)) {
    const inner = includedText(line.path, texts, [line.path]);
    if (inner === null) continue;
    const before = doc.sliceString(at, line.from);
    pieces.push({ from: text.length, to: text.length + before.length, shift: at - text.length });
    text += before;
    pieces.push({ from: text.length, to: text.length + inner.length, line: line.from });
    text += inner;
    at = line.to;
  }
  if (pieces.length === 0) {
    expansionsKept.set(doc, { texts, expansion: null });
    return null;
  }
  const rest = doc.sliceString(at);
  pieces.push({ from: text.length, to: text.length + rest.length, shift: at - text.length });
  text += rest;
  const expanded = Text.of(text.split('\n'));
  const expansion: Expansion = {
    doc: expanded,
    toDocument(pos) {
      // The last piece that starts at or before `pos`: an include's text ends where the next
      // stretch of the document starts, at the end of the include line.
      let found = pieces[0]!;
      for (const piece of pieces) {
        if (piece.from > pos) break;
        found = piece;
      }
      if (found.line !== undefined) return found.line;
      return Math.min(Math.max(pos + (found.shift ?? 0), 0), doc.length);
    },
  };
  expansionsKept.set(doc, { texts, expansion });
  return expansion;
}
