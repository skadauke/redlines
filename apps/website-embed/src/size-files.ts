// The files the size report reads and writes besides the bundle: the numbers of a run (--json, and
// --against reads them back) and GitHub's step summary. None of them may stop the report: a file
// that can't be read or written is said in a sentence, which these return in place of throwing.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

/** A run's numbers, as --json writes them. */
export interface Numbers {
  /** The whole bundle: minified, and gzipped as check-size.ts measures it. */
  bytes: number;
  gzipBytes: number;
  /** Per row, by its name: its bytes, and what the gzipped bundle loses without them. */
  lines: Record<string, { bytes: number; gzipBytes: number }>;
}

/** The row of everything under 1 KB. Its name holds no count, so that two runs' rows compare. */
export const SMALLER = 'smaller ones';

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

const isCount = (value: unknown): value is number => typeof value === 'number' && value >= 0;

function isNumbers(value: unknown): value is Numbers {
  if (typeof value !== 'object' || value === null) return false;
  const { bytes, gzipBytes, lines } = value as Record<string, unknown>;
  if (!isCount(bytes) || !isCount(gzipBytes)) return false;
  if (typeof lines !== 'object' || lines === null) return false;
  return Object.values(lines).every((line) => {
    if (typeof line !== 'object' || line === null) return false;
    const row = line as Record<string, unknown>;
    return isCount(row.bytes) && isCount(row.gzipBytes);
  });
}

/** The numbers an earlier run wrote to `file`, or a sentence saying why there are none. */
export function readNumbers(file: string): Numbers | string {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return `${file} can't be read (${why(error)})`;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return `${file} isn't JSON`;
  }
  return isNumbers(value) ? value : `${file} doesn't hold a size report's numbers`;
}

/** Writes `text` to `file`, at its end with `append`. A sentence when it can't, or null. */
export function writeText(file: string, text: string, append = false): string | null {
  try {
    if (append) appendFileSync(file, text);
    else writeFileSync(file, text);
    return null;
  } catch (error) {
    return `${file} can't be written (${why(error)})`;
  }
}
