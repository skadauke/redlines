// The format's check of a plain edit that a key writes as it stands (Tab and Shift-Tab in an empty
// item): the file must read, to micromark and in every order of decisions, as well as it did
// before the edit. What the edit breaks is what the caller widens to the list (format §3.12).
// A file that already reads wrongly somewhere (a pending deletion that empties an item, in another
// section) is no reason to refuse an edit elsewhere: what is compared is where each reading differs
// from its view, stretch by stretch, so only a new or changed stretch is worse (#1372).

import {
  EditError,
  acceptAll,
  applyChanges,
  newestView,
  originalView,
  parse,
  rejectAll,
} from '@redlines/format';
import { micromark } from 'micromark';
import { lineChanges } from '../diff.ts';

/** HTML as a reader sees it: comments left out, and white space next to tags. */
const readable = (html: string) =>
  html
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();

const read = (text: string) => readable(micromark(text, { allowDangerousHtml: true }));

/** The text of a file before its ledger. */
function body(file: string): string {
  const range = parse(file).ledgerRange;
  return range ? file.slice(0, range.from) : file;
}

/** A reading one token a line: each tag, and each run of text between tags. */
const tokens = (html: string) =>
  `${html
    .split(/(<[^>]*>)/)
    .filter(Boolean)
    .join('\n')}\n`;

/** Where a reading differs from the one it should be: each stretch, as its two sides. */
function stretches(got: string, want: string): string[] {
  if (got === want) return [];
  const a = tokens(got);
  return lineChanges(a, tokens(want)).map(
    (change) => `${a.slice(change.from, change.to)}\u0000${change.insert}`,
  );
}

/**
 * What a file reads wrongly, by name, each with where: its body as micromark reads it against the
 * newest view, all marks accepted against the newest view, all rejected against the original, and
 * the structural warnings of the parse.
 */
function readProblems(file: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (name: string, where: string[]) => {
    if (where.length) found.set(name, where);
  };
  const newest = newestView(file).text;
  add('render', stretches(read(body(file)), read(newest)));
  const decided = (changes: () => ReturnType<typeof acceptAll>, view: string, name: string) => {
    try {
      add(name, stretches(read(body(applyChanges(file, changes()))), read(view)));
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      add(name, ['refused']);
    }
  };
  decided(() => acceptAll(file), newest, 'accepted');
  decided(() => rejectAll(file), originalView(file).text, 'rejected');
  for (const warning of parse(file).warnings)
    found.set(`warning:${warning.code}:${warning.id ?? ''}`, ['']);
  return found;
}

/**
 * Whether `after` reads wrongly in something that `before` read rightly: a problem it didn't have,
 * or a stretch of one that wasn't there before (the stretches it had may stay, or go).
 */
export function readsWorse(before: string, after: string): boolean {
  const had = readProblems(before);
  for (const [problem, where] of readProblems(after)) {
    const left = [...(had.get(problem) ?? [])];
    for (const stretch of where) {
      const at = left.indexOf(stretch);
      if (at < 0) return true;
      left.splice(at, 1);
    }
  }
  return false;
}
