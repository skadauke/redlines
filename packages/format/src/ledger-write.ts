// Writing the ledger (format §5.2–§5.7). The same state always gives the same bytes, so diffs stay
// small and merges are kept simple.

import { applyChanges, eolOf } from './changes.ts';
import type { Eol } from './changes.ts';
import { EditError } from './errors.ts';
import { idPositions, splitLedger } from './ledger-join.ts';
import { findLedger, findLedgers, ledgerHidden, readSpan, spanReadable } from './ledger-read.ts';
import type { LedgerSpan } from './ledger-read.ts';
import { scan, scanAfter } from './scan.ts';
import type { Scan } from './scan.ts';
import { encodePayload } from './payload.ts';
import type {
  ExtraFields,
  Ledger,
  MarkEntry,
  Person,
  TextChange,
  Thread,
  YamlValue,
} from './types.ts';

/** What a write says when the file's ledger can't be read. The app offers Open in Plain with it. */
export const UNREADABLE_LEDGER =
  "The list of changes at the end of this file is damaged, so Redlines can't record changes. Open it in Plain to fix it.";

const NOTE =
  "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.";

/** A time, which every YAML reader reads as a string (format §2.4). */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;

/** Text that is safe as a plain scalar in a block or a flow collection, in every YAML reader: it
 * starts with a letter or `_` and holds only letters, digits, spaces and the punctuation listed.
 * That leaves out `,[]{}#"` and `?` (PyYAML ends a flow scalar there), and line breaks. A colon is
 * checked separately. */
const PLAIN = /^[\p{L}_][\p{L}\p{M}\p{N} _.@/+()=!'\\|*&%$~^<>;:-]*$/u;

/** Words that YAML 1.1 readers turn into booleans or null (format §2.4). */
const YAML_WORD = /^(?:y|n|yes|no|on|off|true|false|null)$/i;

/** Control characters that YAML can't hold as they are. They are written as `\xHH`. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

const CONTROLS_SPLIT = new RegExp(CONTROLS.source);

function escapeControls(encoded: string): string {
  return encoded.replace(CONTROLS, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

/** The payload of a value, with its control characters escaped. A backslash before one is written
 * `\\`, since the `\x` of the escape would else pair with it (format §5.5). */
function encodeValue(value: string): string {
  const parts = value.split(CONTROLS_SPLIT);
  const found = value.match(CONTROLS) ?? [];
  return parts
    .map((part, i) => {
      const last = i === parts.length - 1;
      const encoded =
        !last && part.endsWith('\\') ? encodePayload(`${part}x`).slice(0, -1) : encodePayload(part);
      return last ? encoded : encoded + escapeControls(found[i] ?? '');
    })
    .join('');
}

/** A key that needs no quotes: what ids and handles are made of, with no `--`. */
const PLAIN_KEY = /^[A-Za-z_](?:[A-Za-z0-9_]|-(?!-))*$/;

/**
 * A key: an id, a handle or the name of a field. The reader takes keys as YAML gives them, with no
 * payload escapes, so a key is plain or, when it isn't made of letters, digits, `-` and `_`, is a
 * double-quoted YAML string. A `--` is written `-\x2d`, because older Markdown parsers end a
 * comment that contains one.
 */
function key(value: string): string {
  if (PLAIN_KEY.test(value) && !YAML_WORD.test(value)) return value;
  // A key is on one line, so a line break in it is an escape, as is what YAML 1.1 takes for one.
  const quoted = escapeControls(value.replaceAll('\\', '\\\\').replaceAll('"', '\\"'))
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll(String.fromCharCode(0x2028), '\\u2028')
    .replaceAll(String.fromCharCode(0x2029), '\\u2029');
  return `"${quoted.replace(/(?<=-)-/g, '\\x2d')}"`;
}

/** A one-line string as a YAML scalar: plain when that reads back the same in every parser, else
 * double-quoted. The payload escapes apply (format §5.5). */
function scalar(value: string): string {
  const encoded = encodeValue(value);
  const plain =
    TIME.test(encoded) ||
    (PLAIN.test(encoded) &&
      !/:(?:\s|$)/.test(encoded) &&
      !/\s$/.test(encoded) &&
      !YAML_WORD.test(encoded));
  return plain ? encoded : `"${encoded.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/** Free text as a literal block. A blank line is written as a line holding only `\`, and a line
 * holding only `\` as `\\`, because some Markdown tools end an HTML comment at a blank line
 * (format §5.5). */
function block(indent: string, name: string, text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return [
    `${indent}${name}: |-`,
    ...lines.map((line, i) => {
      let written: string;
      if (line === '') written = '\\';
      else if (line === '\\') written = '\\\\';
      else if (/^[ \t]+$/.test(line)) written = line.replace(/ /g, '\\x20').replace(/\t/g, '\\x09');
      else written = encodeValue(line);
      // The first line sets the block's indentation, so its leading spaces can't stay as they are.
      if (i === 0) written = written.replace(/^ +/, (spaces) => '\\x20'.repeat(spaces.length));
      return `${indent}  ${written}`;
    }),
  ];
}

/** A flow map or sequence, which can hold any value. */
function flow(value: YamlValue): string {
  if (typeof value === 'string') return scalar(value);
  if (Array.isArray(value)) return `[${value.map(flow).join(', ')}]`;
  return `{${Object.entries(value)
    .map(([name, item]) => `${key(name)}: ${flow(item)}`)
    .join(', ')}}`;
}

/**
 * A field whose value can be anything, in block style one level deep, and in flow style below that.
 * `name` is the key as it is written. A text of several lines is a literal block, as free text is.
 */
function valueLines(indent: string, name: string, value: YamlValue): string[] {
  if (typeof value === 'string') {
    return value.includes('\n')
      ? block(indent, name, value)
      : [`${indent}${name}: ${scalar(value)}`];
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? [`${indent}${name}: []`]
      : [`${indent}${name}:`, ...value.map((item) => `${indent}  - ${flow(item)}`)];
  }
  const entries = Object.entries(value);
  return entries.length === 0
    ? [`${indent}${name}: {}`]
    : [`${indent}${name}:`, ...entries.map(([k, item]) => `${indent}  ${key(k)}: ${flow(item)}`)];
}

/** The fields this version doesn't know, after the ones it does (format §5.7). */
function extraFields(extra: ExtraFields | undefined): [name: string, written: string][] {
  return Object.entries(extra ?? {}).map(([name, value]) => [key(name), flow(value)]);
}

/** `{key: value, …}` for values that are already written. */
function flowMap(fields: [name: string, written: string][]): string {
  return `{${fields.map(([name, written]) => `${name}: ${written}`).join(', ')}}`;
}

function flowList(items: string[]): string {
  return `[${items.map(scalar).join(', ')}]`;
}

function personLine(person: Person): string {
  const fields: [string, string][] = [['name', scalar(person.name)]];
  if (person.email !== undefined) fields.push(['email', scalar(person.email)]);
  if (person.org !== undefined) fields.push(['org', scalar(person.org)]);
  if (person.accounts) fields.push(['accounts', flowList(person.accounts)]);
  if (person.aliases) fields.push(['aliases', flowList(person.aliases)]);
  if (person.agent) fields.push(['agent', 'true']);
  if (person.for !== undefined) fields.push(['for', scalar(person.for)]);
  if (person.members) fields.push(['members', flowList(person.members)]);
  if (person.deleted) fields.push(['deleted', 'true']);
  fields.push(...extraFields(person.extra));
  return `  ${key(person.handle)}: ${flowMap(fields)}`;
}

function entryLine(id: string, entry: MarkEntry): string {
  const fields: [string, string][] = [
    ['by', scalar(entry.by)],
    ['at', scalar(entry.at)],
  ];
  if (entry.group !== undefined) fields.push(['group', scalar(entry.group)]);
  if (entry.note !== undefined) fields.push(['note', scalar(entry.note)]);
  if (entry.move !== undefined) fields.push(['move', scalar(entry.move)]);
  if (entry.parts !== undefined) fields.push(['parts', scalar(entry.parts)]);
  fields.push(...extraFields(entry.extra));
  return `  ${key(id)}: ${flowMap(fields)}`;
}

function threadLines(thread: Thread): string[] {
  const lines = [`  ${key(thread.id)}:`];
  const field = (name: string, value: string) => lines.push(`    ${name}: ${scalar(value)}`);
  field('by', thread.by);
  field('at', thread.at);
  if (thread.about !== undefined) field('about', thread.about);
  if (thread.edited !== undefined) field('edited', thread.edited);
  if (thread.resolved) field('resolved', `${thread.resolved.by} ${thread.resolved.at}`);
  if (thread.assigned !== undefined) field('assigned', thread.assigned);
  if (thread.done) lines.push('    done: true');
  if (thread.likes.length > 0) {
    lines.push('    likes:');
    for (const like of thread.likes) lines.push(`      - ${scalar(`${like.by} ${like.at}`)}`);
  }
  if (thread.reactions !== undefined)
    lines.push(...valueLines('    ', 'reactions', thread.reactions));
  if (thread.replies.length > 0) {
    lines.push('    replies:');
    for (const reply of thread.replies) {
      lines.push(
        `      - id: ${scalar(reply.id)}`,
        `        by: ${scalar(reply.by)}`,
        `        at: ${scalar(reply.at)}`,
        ...(reply.edited === undefined ? [] : [`        edited: ${scalar(reply.edited)}`]),
        ...block('        ', 'text', reply.text),
      );
      for (const [name, value] of Object.entries(reply.extra ?? {})) {
        lines.push(...valueLines('        ', key(name), value));
      }
    }
  }
  if (thread.quote !== undefined) lines.push(...block('    ', 'quote', thread.quote));
  lines.push(...block('    ', 'text', thread.text));
  for (const [name, value] of Object.entries(thread.extra ?? {})) {
    lines.push(...valueLines('    ', key(name), value));
  }
  return lines;
}

/**
 * The whole ledger comment, from `<!-- redlines` to `-->`, with LF line breaks and no trailing
 * newline. People are sorted by handle. Marks and threads are written in the order the ledger
 * holds them, which should be the order of the document.
 */
export function serializeLedger(ledger: Ledger): string {
  // A later version's number is kept in `extra` as it was read, and written back where it was (§5.2).
  const kept = ledger.extra?.['version'];
  const later = typeof kept === 'string' && /^[0-9]+$/.test(kept) && Number(kept) > 1;
  const lines = ['<!-- redlines', NOTE, `version: ${later ? kept : 1}`];
  if (ledger.tracking) lines.push(`tracking: ${ledger.tracking}`);
  if (ledger.view) lines.push(`view: ${ledger.view}`);
  if (ledger.history === 'full') lines.push('history: full');
  if (ledger.people.length > 0) {
    lines.push('people:');
    const sorted = ledger.people.toSorted((a, b) =>
      a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0,
    );
    lines.push(...sorted.map(personLine));
  }
  const marks = Object.entries(ledger.marks);
  if (marks.length > 0) lines.push('marks:', ...marks.map(([id, entry]) => entryLine(id, entry)));
  if (ledger.comments.length > 0) lines.push('comments:', ...ledger.comments.flatMap(threadLines));
  for (const [name, value] of Object.entries(ledger.extra ?? {}))
    if (name !== 'version') lines.push(...valueLines('', key(name), value));
  lines.push('-->');
  return lines.join('\n');
}

/**
 * Whether a ledger holds something that keeps it in the file: a mark, a comment, a setting or a key
 * of a later version (format §5.1). People and the view don't: a ledger left with nothing but them is
 * not written, and a view alone never makes one (format §5.6).
 */
export function keepsLedger(ledger: Ledger): boolean {
  return (
    Object.keys(ledger.marks).length > 0 ||
    ledger.comments.length > 0 ||
    !!ledger.tracking ||
    ledger.history === 'full' ||
    Object.keys(ledger.extra ?? {}).length > 0
  );
}

export interface SetLedgerOptions {
  /** Replace or remove a ledger that can't be read, and with it whatever is in it. */
  replaceUnreadable?: boolean;
  /** The file's line break before the edit that this ledger goes with: a new ledger is written in
   * it, so that a payload's line breaks, which are the file's own kind unless they say otherwise,
   * mean what they meant when a change took the file's last CRLF away (format §2.5). */
  eol?: Eol;
}

/** The file's last line break, which stays its last (format §5.1). A CR alone is one too, as in
 * CommonMark. */
const LAST_BREAK = /(?:\r\n|\r|\n)$/;

/**
 * The blank line in front of a ledger whose lines end in `eol`, after `text` up to `at` (format
 * §5.1): two line breaks of the file's, or two CRLFs after a CR alone, which the first LF of a
 * blank line would join into one CRLF for every reader but this one. A file with no text has it
 * too: the ledger would otherwise start the file, and text typed in front of it would join its
 * first line, where it can't be told from the ledger's own text.
 */
function blankLine(text: string, at: number, eol: Eol): string {
  return text[at - 1] === '\r' ? '\r\n\r\n' : eol + eol;
}

/**
 * The changes that make `ledger` the ledger of `text`: inserted after the body, replaced where it
 * is, or removed with its blank line when it holds nothing. An unchanged ledger gives no changes.
 * Line breaks follow the file's (`eolOf`).
 *
 * A new ledger goes in front of the file's last line break, after a blank line, so that the file
 * ends as it did: with the line break it had, or with `-->` when it had none. Removing the ledger
 * takes away only what adding it put in, and gives the file back its bytes (format §5.1, §9.2).
 *
 * @throws EditError when the file's ledger can't be read, for example after a merge conflict, or
 *   because it has CRs alone for line breaks: writing would lose what is in it, or add a second
 *   ledger. Pass `replaceUnreadable` to write anyway.
 */
export function setLedger(
  text: string,
  ledger: Ledger,
  options: SetLedgerOptions = {},
): TextChange[] {
  const scanned = scan(text);
  const spans = findLedgers(text, scanned);
  const existing = spans.at(-1);
  if (spans.some((span) => !options.replaceUnreadable && !spanReadable(span))) {
    throw new EditError(UNREADABLE_LEDGER, 'unreadable-ledger');
  }
  // A joined document has a ledger for each part: an entry goes to the one its marker reads
  // (format §5.1).
  if (spans.length > 1) return setLedgers(text, ledger, spans, scanned);
  if (!keepsLedger(ledger)) {
    return existing ? [{ from: existing.range.from, to: existing.range.to, insert: '' }] : [];
  }
  const eol = existing ? eolOf(text, existing.range) : (options.eol ?? eolOf(text, null));
  const written = serializeLedger(ledger).replaceAll('\n', eol);
  if (existing && !existing.crLines) {
    if (text.slice(existing.start, existing.range.to) === written) return [];
    return [{ from: existing.start, to: existing.range.to, insert: written }];
  }
  // A new ledger goes in front of the file's last line break. One that has CRs alone for line
  // breaks is written again whole, with its blank line.
  const at = existing
    ? existing.range.from
    : text.length - (LAST_BREAK.exec(text.slice(-2))?.[0].length ?? 0);
  const added = [
    {
      from: at,
      to: existing ? existing.range.to : at,
      insert: `${blankLine(text, at, eol)}${written}`,
    },
  ];
  // At the end of a code block or a comment that is never closed, the ledger would be code or
  // comment text, and the next save would add another one.
  const grown = applyChanges(text, added);
  if (!findLedger(grown, scanAfter(text, grown, added))) throw unclosedEnd();
  return added;
}

/** The changes that make `ledger` the ledgers of a file that has several (format §5.1): each
 * ledger gets the entries of the marks that read it, and one that is the same is left as it is. */
function setLedgers(
  text: string,
  ledger: Ledger,
  spans: LedgerSpan[],
  scanned: Scan,
): TextChange[] {
  const reads = spans.map(readSpan);
  const starts = spans.map((span) => span.start);
  const parts = splitLedger(
    ledger,
    reads.map((read) => read.ledger),
    starts,
    idPositions(scanned),
  );
  const changes: TextChange[] = [];
  spans.forEach((span, index) => {
    const part = parts[index]!;
    const read = reads[index]!;
    const written = serializeLedger(part);
    if (read.valid && !span.crLines && written === serializeLedger(read.ledger)) return;
    if (!keepsLedger(part)) {
      changes.push({ from: span.range.from, to: span.range.to, insert: '' });
      return;
    }
    const eol = eolOf(text, span.range);
    const lines = written.replaceAll('\n', eol);
    if (!span.crLines) {
      if (text.slice(span.start, span.range.to) === lines) return;
      changes.push({ from: span.start, to: span.range.to, insert: lines });
    } else {
      const at = span.range.from;
      changes.push({
        from: at,
        to: span.range.to,
        insert: `${blankLine(text, at, eol)}${lines}`,
      });
    }
  });
  return changes;
}

/**
 * Refuses a file whose ledger a lone `<!--` hides (format §5.1): an edit would write a second
 * ledger, or none, beside the one that nothing reads. Close or remove the `<!--`, and the ledger is
 * read again.
 *
 * @throws EditError (`unclosed-end`) when a comment that is never closed covers the ledger.
 */
export function assertLedgerVisible(text: string): void {
  if (ledgerHidden(text)) throw unclosedEnd();
}

function unclosedEnd(): EditError {
  return new EditError(
    "This file ends inside an unclosed code block or comment, so changes can't be recorded. Close it, then try again.",
    'unclosed-end',
  );
}
