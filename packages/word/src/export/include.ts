// Quarto's includes in the Word export (#1363): `{{< include _part.qmd >}}` is the included file's
// text in its place, as Quarto renders it ("equivalent to copying and pasting the text"), with the
// include's own tracked changes and comments. Its ledger's entries join the document's, so the
// export writes them in Word's form as it does the document's own; an id the document uses already
// is given a new one in the include's text.
//
// The file is read as the document's bibliography is, through the reader of the files it names, or
// else the reader of its pictures; one neither gives is left out, and the report says so. An include
// inside an include is read too, a few deep, and a file that includes itself is not read again.

import {
  frontMatterEnd,
  idsIn,
  newId,
  parse,
  serializeLedger,
  type Ledger,
} from '@redlines/format';
import type { ReportEntry } from '../shared/report.ts';

/** How the export reads a file the document names. */
export interface IncludeReaders {
  files?: (path: string) => string | undefined | Promise<string | undefined>;
  images?: (path: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>;
}

/** An include on a line of its own, as Quarto writes it. */
const INCLUDE = /^[ \t]*\{\{<\s*include\s+(?:"([^"]+)"|'([^']+)'|(\S+?))\s*>\}\}[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const MOST_DEPTH = 4;

async function read(path: string, readers: IncludeReaders): Promise<string | undefined> {
  try {
    const text = await readers.files?.(path);
    if (text !== undefined) return text;
    const bytes = await readers.images?.(path);
    // A file that isn't UTF-8 is no text of the document's: it is reported, not pasted in.
    if (bytes) return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Told by the caller.
  }
  return undefined;
}

/** `text` without its ledger and front matter, and the ledger. */
function partsOf(text: string): { body: string; ledger: Ledger } {
  const parsed = parse(text);
  let body = parsed.ledgerRange ? text.slice(0, parsed.ledgerRange.from) : text;
  const front = frontMatterEnd(body);
  if (front > 0) body = body.slice(front);
  return { body: body.replace(/\s+$/, ''), ledger: parsed.ledger };
}

/** `body` with the id `from` of its markers as `to`. */
function renamed(body: string, from: string, to: string): string {
  return body.replace(new RegExp(`(<!--(?:/|[a-z]+ ))${from}(?=[\\s-])`, 'g'), `$1${to}`);
}

/**
 * The document's text with each include's text in its place and its ledger's entries in the
 * document's, or the text as it is when it has none.
 */
export async function withIncludes(
  text: string,
  readers: IncludeReaders,
  report: ReportEntry[],
): Promise<string> {
  if (!text.includes('{{<')) return text;
  const { ledger } = parse(text);
  const taken = idsIn(text);
  const joined: Ledger = {
    ...ledger,
    people: [...ledger.people],
    marks: { ...ledger.marks },
    comments: [...ledger.comments],
  };
  let changed = false;

  const expand = async (source: string, depth: number, within: string[]): Promise<string> => {
    const lines = source.split('\n');
    const out: string[] = [];
    let fence: string | null = null;
    for (const line of lines) {
      const mark = FENCE.exec(line)?.[1];
      if (mark && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) {
        fence = fence === null ? mark : null;
      }
      const found = fence === null ? INCLUDE.exec(line) : null;
      if (!found) {
        out.push(line);
        continue;
      }
      const path = (found[1] ?? found[2] ?? found[3])!;
      const included =
        within.includes(path) || depth >= MOST_DEPTH ? undefined : await read(path, readers);
      changed = true;
      if (included === undefined) {
        report.push({
          kind: 'include',
          message: within.includes(path)
            ? `The include ${path} includes itself, and is written once.`
            : depth >= MOST_DEPTH
              ? `The include ${path} is nested too deeply, so its text is not in the Word file.`
              : `The include ${path} couldn’t be read, so its text is not in the Word file.`,
        });
        continue;
      }
      let { body, ledger: own } = partsOf(included);
      // The include's entries join the document's; an id the document has is drawn again.
      for (const id of [...Object.keys(own.marks), ...own.comments.map((thread) => thread.id)]) {
        if (!taken.has(id)) {
          taken.add(id);
          continue;
        }
        const fresh = newId(taken);
        taken.add(fresh);
        body = renamed(body, id, fresh);
        own = {
          ...own,
          marks: Object.fromEntries(
            Object.entries(own.marks).map(([key, entry]) => [key === id ? fresh : key, entry]),
          ),
          // A thread about the mark is about it under its new id.
          comments: own.comments.map((thread) => ({
            ...thread,
            ...(thread.id === id ? { id: fresh } : {}),
            ...(thread.about === id ? { about: fresh } : {}),
          })),
        };
      }
      for (const person of own.people) {
        if (!joined.people.some((known) => known.handle === person.handle)) {
          joined.people.push(person);
        }
      }
      Object.assign(joined.marks, own.marks);
      joined.comments.push(...own.comments);
      out.push(await expand(body, depth + 1, [...within, path]));
    }
    return out.join('\n');
  };

  const parsed = parse(text);
  const body = parsed.ledgerRange ? text.slice(0, parsed.ledgerRange.from) : text;
  const expanded = await expand(body, 0, []);
  if (!changed) return text;
  return `${expanded.replace(/\s+$/, '')}\n\n${serializeLedger(joined)}`;
}
