// Which module each byte of a built bundle came from, read from the bundle's source map. Nothing
// here is in the bundle: scripts/size-report.ts runs it in Node after a build.

/** The part of a source map that says where the bundle's text came from. */
export interface SourceMap {
  /** The source files' paths, as the bundler wrote them. */
  sources: readonly string[];
  /** The mappings, in the source map format's base64 VLQ. */
  mappings: string;
}

/** A stretch of the bundle's text, in UTF-16 units, and the source it came from (-1: none). */
interface Run {
  start: number;
  end: number;
  source: number;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * The bundle's text as runs of one source each, in order and without gaps: a mapping holds from
 * its column to the next mapping's, or to the end of its line. Text before a line's first mapping,
 * and text a mapping gives no source for, belongs to none.
 */
export function sourceRuns(code: string, map: SourceMap): Run[] {
  const runs: Run[] = [];
  const add = (start: number, end: number, source: number) => {
    if (end <= start) return;
    const last = runs[runs.length - 1];
    if (last && last.source === source && last.end === start) last.end = end;
    else runs.push({ start, end, source });
  };
  const lines = map.mappings.split(';');
  let lineStart = 0;
  // The source's index runs on from line to line; the column starts again on each.
  let source = 0;
  for (let line = 0; lineStart <= code.length; line++) {
    const newline = code.indexOf('\n', lineStart);
    // A line's run takes its newline with it.
    const lineEnd = newline < 0 ? code.length : newline + 1;
    const mappings = lines[line] ?? '';
    let column = 0;
    let at = lineStart;
    let owner = -1;
    let i = 0;
    while (i < mappings.length) {
      // One segment: the column, then (when it has a source) the source, its line and its column,
      // then perhaps a name. Each is a difference from the one before.
      const fields: number[] = [];
      while (i < mappings.length && mappings[i] !== ',') {
        let value = 0;
        let shift = 0;
        let digit: number;
        do {
          digit = BASE64.indexOf(mappings[i++] ?? '');
          if (digit < 0) throw new Error(`a source map's mappings hold a character outside base64`);
          value += (digit & 31) * 2 ** shift;
          shift += 5;
        } while (digit & 32);
        fields.push(value % 2 ? -(value - 1) / 2 : value / 2);
      }
      i++;
      if (fields.length === 0) continue;
      column += fields[0] ?? 0;
      const start = lineStart + column;
      if (start > lineEnd) throw new Error(`a mapping points past the end of line ${line + 1}`);
      add(at, start, owner);
      at = start;
      if (fields.length > 1) {
        source += fields[1] ?? 0;
        owner = source;
      } else owner = -1;
    }
    add(at, lineEnd, owner);
    if (newline < 0) {
      if (lines.length > line + 1 && lines.slice(line + 1).some((rest) => rest !== ''))
        throw new Error('the source map has mappings for more lines than the bundle has');
      break;
    }
    lineStart = lineEnd;
  }
  return runs;
}

/** What belongs to no source file: the bundler's own glue between the modules. */
export const BUNDLER = '(bundler)';

/**
 * The module a source file belongs to, from its path under the repository's root: an npm package
 * by its name, a workspace package by its folder (`packages/format`), anything else by its path.
 */
export function moduleOf(path: string): string {
  if (path.includes('\0')) return BUNDLER;
  const npm = /^(?:.*\/)?node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path);
  if (npm?.[1]) return npm[1];
  return /^(?:packages|plugins|apps)\/[^/]+(?=\/)/.exec(path)?.[0] ?? path;
}

/** A source file by its path under the repository's root, or from its npm package's name. */
export function fileOf(path: string): string {
  if (path.includes('\0')) return BUNDLER;
  const npm = /^(?:.*\/)?node_modules\/(.*)$/.exec(path);
  return npm?.[1] ?? path;
}

/** One line of a size report. */
interface Share {
  name: string;
  /** Its bytes in the minified bundle, as UTF-8. */
  bytes: number;
  /** The stretches of the bundle that are its own. */
  runs: Run[];
}

/** The bundle's bytes per name (`nameOf` of each source), largest first. */
export function shares(
  code: string,
  map: SourceMap,
  nameOf: (source: string) => string,
  runs: readonly Run[] = sourceRuns(code, map),
): Share[] {
  const names = map.sources.map(nameOf);
  const byName = new Map<string, Share>();
  // The bundle is nearly all ASCII: a run's UTF-8 length is counted only where it isn't.
  const ascii = !/[^\0-\x7f]/.test(code);
  const encoder = new TextEncoder();
  for (const run of runs) {
    const name = run.source < 0 ? BUNDLER : (names[run.source] ?? BUNDLER);
    let share = byName.get(name);
    if (!share) byName.set(name, (share = { name, bytes: 0, runs: [] }));
    const text = code.slice(run.start, run.end);
    share.bytes += ascii ? text.length : encoder.encode(text).length;
    share.runs.push(run);
  }
  return [...byName.values()].sort((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : 1));
}

/** The bundle's text without the given stretches (which are in order). */
export function without(code: string, runs: readonly Run[]): string {
  let out = '';
  let at = 0;
  for (const run of runs) {
    out += code.slice(at, run.start);
    at = run.end;
  }
  return out + code.slice(at);
}
