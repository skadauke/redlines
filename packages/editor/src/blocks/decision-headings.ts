// For tests: the headings that some order of decisions makes, which neither the file before a key
// nor the file Track Changes off writes has (the second look at #2146: two marks of one key decided
// apart brought back the heading the key was written to keep away).
import {
  acceptMarks,
  applyChanges,
  EditError,
  newestView,
  originalView,
  parse,
  rejectMarks,
} from '@redlines/format';
import { micromark } from 'micromark';

/** The headings micromark reads in a file's text, front matter left out. */
const headings = (markdown: string): string[] =>
  [
    ...micromark(markdown.replace(/^---\r?\ntitle: T\r?\n---\r?\n/, '')).matchAll(
      /<h\d>([^]*?)<\/h\d>/g,
    ),
  ].map((m) => m[1]!.replace(/\s+/g, ' '));

/**
 * The headings that some order of up to three decisions (a group decided as one, as people decide
 * it) makes in the newest or the original view, and that neither `before` (the file before the key,
 * either view) nor `off` (the file Track Changes off writes) has.
 */
export function headingsMadeByDecisions(before: string, off: string, file: string): string[] {
  const known = new Set([
    ...headings(newestView(before).text),
    ...headings(originalView(before).text),
    ...headings(off),
  ]);
  const found = new Set<string>();
  const look = (text: string) => {
    for (const view of [newestView(text).text, originalView(text).text]) {
      for (const h of headings(view)) if (!known.has(h)) found.add(h);
    }
  };
  const units = (text: string): string[][] => {
    const byGroup = new Map<string, string[]>();
    for (const mark of parse(text).marks) {
      const key = mark.entry.group ?? `#${mark.id}`;
      byGroup.set(key, [...(byGroup.get(key) ?? []), mark.id]);
    }
    return [...byGroup.values()];
  };
  const walk = (text: string, depth: number) => {
    look(text);
    if (depth === 0) return;
    for (const ids of units(text)) {
      for (const decide of [acceptMarks, rejectMarks]) {
        let next: string;
        try {
          next = applyChanges(text, decide(text, ids));
        } catch (error) {
          if (error instanceof EditError) continue;
          throw error;
        }
        walk(next, depth - 1);
      }
    }
  };
  walk(file, 3);
  return [...found];
}
