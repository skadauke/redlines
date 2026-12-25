// Reading the ledger (format §5): finding the comment, parsing its YAML, and turning the result into
// a `Ledger`. Nothing here throws: a ledger that can't be read becomes an empty one and a warning.

import { isScalar, parseDocument, visit } from 'yaml';
import { isId } from './ids.ts';
import { decodeText } from './payload.ts';
import { scan } from './scan.ts';
import type { Scan } from './scan.ts';
import type {
  ExtraFields,
  Ledger,
  MarkEntry,
  Person,
  Range,
  Reply,
  Thread,
  Warning,
  WarningCode,
  YamlValue,
} from './types.ts';

/** Where the ledger comment sits in a file. */
export interface LedgerSpan {
  /** The comment, plus the blank line (or just the line break) before it: what adding the ledger
   * put in, and removing it takes away. The file's last line break, after it, is the body's. */
  range: Range;
  /** Where `<!-- redlines` starts. */
  start: number;
  /** The YAML between the first line and `-->`, with LF line endings. */
  source: string;
  /** Written with CRs alone for line breaks: a ledger that can't be read (format §5.1). */
  crLines?: true;
}

/** The line breaks in front of the ledger that are its own (format §5.1): the two LFs or two CRLFs
 * that make its blank line, or the one that another tool may leave (format §9.5). A CR in front of
 * them is the body's, a line break of its own and not half of a CRLF. Four characters hold the
 * longest, `\r\n\r\n`. */
const BLANK_LINE = /(\r?\n)\1$|\r?\n$/;

/** The blank line in front of a ledger written with CRs alone, which may be CRs too. */
const CR_BLANK_LINE = /(\r\n|\r|\n)\1$|(?:\r\n|\r|\n)$/;

/** The message of a ledger written with CRs alone for line breaks, as the app did before in a file
 * whose first line break is a CR. The app reads it, as it reads every line break, and writes it
 * again as the format does with the next edit. */
const CR_LINES =
  "The ledger's line breaks are CRs alone, which Redlines reads only in the app; an edit there writes them again";

/** The ledger is the last `<!-- redlines` … `-->` comment in the file, outside code (format §5.1).
 * Pass the file's `scan` if you have it. */
export function findLedger(text: string, scanned: Scan = scan(text)): LedgerSpan | null {
  const found = scanned.ledgers.at(-1);
  return found ? spanOf(text, found) : null;
}

/** Every ledger in the file, in order: a document joined from several files has one for each part
 * (format §5.1). The last is the one `findLedger` gives. */
export function findLedgers(text: string, scanned: Scan = scan(text)): LedgerSpan[] {
  return scanned.ledgers.map((found) => spanOf(text, found));
}

function spanOf(text: string, found: Scan['ledgers'][number]): LedgerSpan {
  const front = text.slice(Math.max(0, found.start - 4), found.start);
  const breaks = (found.crLines ? CR_BLANK_LINE : BLANK_LINE).exec(front);
  const span: LedgerSpan = {
    range: { from: found.start - (breaks?.[0].length ?? 0), to: found.end + 3 },
    start: found.start,
    source: text.slice(found.headerEnd, found.end).replaceAll('\r\n', '\n'),
  };
  if (found.crLines) span.crLines = true;
  return span;
}

/** A `<!-- redlines` line, alone on it (format §5.1), inside an HTML comment. */
const HIDDEN_HEAD = /(?:^|[\r\n])<!-- redlines[ \t]*(?=[\r\n]|$)/;

/**
 * Whether a ledger sits inside an HTML comment that something opened before it: a `<!--` with no
 * `-->` of its own runs to the first `-->` after it, which is the ledger's, so `findLedger` doesn't
 * find that ledger (format §5.1). A ledger that is found is never covered by a comment. Pass the
 * file's `scan` if you have it.
 */
export function ledgerHidden(text: string, scanned?: Scan): boolean {
  if (!text.includes('<!-- redlines')) return false;
  const read = scanned ?? scan(text);
  // A ledger that is found is read: a comment that holds another `<!-- redlines` line is an
  // ordinary comment about one.
  if (read.ledgers.length > 0) return false;
  for (const part of read.verbatim) {
    if (part.kind !== 'comment') continue;
    // The comment's `-->` ends the file: it is the ledger's own.
    if (text.slice(part.to).trim() !== '') continue;
    if (HIDDEN_HEAD.test(text.slice(part.from + 4, part.to))) return true;
  }
  return false;
}

/** What reading the ledger of `span` gives: its YAML, read, or nothing for a ledger that was written
 * with CRs alone for line breaks. */
export function readSpan(span: LedgerSpan): LedgerRead {
  if (!span.crLines) return readLedger(span.source, span.range);
  return {
    ledger: emptyLedger(),
    warnings: [{ code: 'bad-ledger', message: CR_LINES, range: span.range }],
    valid: false,
  };
}

/** Whether the ledger of `span` can be read: `readSpan(span).valid`, without turning its entries
 * into a `Ledger`. Only CRs alone for line breaks, YAML that can't be read (`yamlOf`: not valid, a
 * key twice, too many aliases), YAML that isn't a mapping, or a value that holds itself where the
 * reader reads it (an alias can build one) make a ledger invalid (`readLedger`); any other fault in
 * an entry is only a warning. Every tracked edit asks before it writes: reading thousands of
 * entries for it was most of what a letter typed beside them cost (#2194). A ledger with an alias,
 * which Redlines never writes, is read whole, since only that tells where a value that holds
 * itself is read (#2224). */
export function spanReadable(span: LedgerSpan): boolean {
  if (span.crLines) return false;
  let read: YamlRead;
  try {
    read = yamlReadOf(lastOfRepeatedSettings(span.source));
  } catch {
    return false;
  }
  if (read.aliased) return readSpan(span).valid;
  return read.doc === null || read.doc === undefined || isMap(read.doc);
}

/** A ledger with nothing in it. */
export function emptyLedger(): Ledger {
  return { version: 1, people: [], marks: {}, comments: [] };
}

export interface LedgerRead {
  ledger: Ledger;
  warnings: Warning[];
  /** False when the YAML couldn't be read, so `ledger` is empty. */
  valid: boolean;
}

const TOP_KEYS = new Set(['version', 'tracking', 'view', 'history', 'people', 'marks', 'comments']);
/** Kept in `Ledger.extra` without a warning: used by a later version of Redlines (format §3.8). */
const KEPT_KEYS = new Set(['frontmatter']);
const PERSON_KEYS = new Set([
  'name',
  'email',
  'org',
  'accounts',
  'aliases',
  'agent',
  'for',
  'members',
  'deleted',
]);
const ENTRY_KEYS = new Set(['by', 'at', 'note', 'group', 'move', 'parts']);
const THREAD_KEYS = new Set([
  'by',
  'at',
  'about',
  'edited',
  'resolved',
  'assigned',
  'done',
  'likes',
  'reactions',
  'replies',
  'quote',
  'text',
]);
const REPLY_KEYS = new Set(['id', 'by', 'at', 'edited', 'text']);

type Raw = Record<string, unknown>;

/** A key with nothing after it, which the `failsafe` schema reads as an empty string. */
function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function isMap(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decodes a ledger string: the payload escapes, with a line holding only `\` standing for a blank
 * line (format §5.5). */
function decodeValue(value: string): string {
  return value
    .split('\n')
    .map((line) => (line === '\\' ? '' : decodeText(line)))
    .join('\n');
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? decodeValue(value) : undefined;
}

function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.flatMap((item: unknown) => str(item) ?? []);
  return items.length > 0 ? items : undefined;
}

/** Thrown where a value read for the ledger holds itself, which an alias can build: no reading of
 * it ends, so the ledger can't be read (format §5.1, #2224). */
class HoldsItself extends Error {}

function toYamlValue(value: unknown, open = new Set<object>()): YamlValue {
  if (typeof value === 'string') return decodeValue(value);
  if (!Array.isArray(value) && !isMap(value)) return '';
  if (open.has(value)) throw new HoldsItself('A value of the ledger holds itself');
  open.add(value);
  const read = Array.isArray(value)
    ? value.map((item) => toYamlValue(item, open))
    : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toYamlValue(v, open)]));
  open.delete(value);
  return read;
}

/** `handle time`, as in `resolved` and `likes`. */
function byAt(value: string): { by: string; at: string } {
  const space = value.indexOf(' ');
  return space === -1
    ? { by: value, at: '' }
    : { by: value.slice(0, space), at: value.slice(space + 1) };
}

/** The YAML of the ledgers read last. A change, and the checks after it, read the same few ledgers
 * again and again, and reading YAML is most of the time a decision takes. What is kept is only read,
 * never changed: `readLedger` copies every value it uses. */
const yamlRead = new Map<string, YamlRead | { error: unknown }>();

/** The YAML of a ledger, and whether it holds an alias, which can build a value that holds itself
 * (`&x {self: *x}`, `&x {? &k {v: *x} : 1, other: *k}`). */
interface YamlRead {
  doc: unknown;
  aliased: boolean;
}
const YAML_KEPT = 64;

/**
 * The YAML of `source`, read with every value a string, and an error for a key that a map holds
 * twice. The `yaml` package's own check (`uniqueKeys`) compares each key with every key before it,
 * so a ledger of 20,000 marks took 12 s to read, against 1 s with the check made here, with a set.
 */
function parseYamlUnique(source: string): YamlRead {
  const document = parseDocument(source, {
    schema: 'failsafe',
    uniqueKeys: false,
    logLevel: 'error',
  });
  const [error] = document.errors;
  if (error !== undefined) throw error;
  let aliased = false;
  visit(document, {
    Alias() {
      aliased = true;
    },
    Map(_, map) {
      const seen = new Set<unknown>();
      for (const pair of map.items) {
        // Only scalar keys repeat: the `yaml` package takes two collections or aliases for two keys.
        if (!isScalar(pair.key)) continue;
        const name: unknown = pair.key.value;
        if (seen.has(name)) throw new Error('Map keys must be unique');
        seen.add(name);
      }
    },
  });
  return { doc: document.toJS(), aliased };
}

function yamlOf(source: string): unknown {
  return yamlReadOf(source).doc;
}

function yamlReadOf(source: string): YamlRead {
  let found = yamlRead.get(source);
  if (found === undefined) {
    try {
      found = parseYamlUnique(source);
    } catch (error) {
      found = { error };
    }
    if (yamlRead.size >= YAML_KEPT) yamlRead.clear();
    yamlRead.set(source, found);
  }
  if ('error' in found) throw found.error;
  return found;
}

/** A setting that is one word, which keeping both sides of a merge can leave twice (format §7.3). */
const SETTING_LINE = /^(tracking|view|history):/;

/**
 * `source` with each of the settings `tracking`, `view` and `history` on its last line only, so
 * that a merge that kept both sides leaves a ledger that reads (format §5.5, §7.3): either side of
 * it is right, and the next write puts one line. Any other repeated key is still an error.
 */
function lastOfRepeatedSettings(source: string): string {
  if (!/^(?:tracking|view|history):[^]*\n(?:tracking|view|history):/m.test(source)) return source;
  const lines = source.split('\n');
  const seen = new Set<string>();
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    const key = SETTING_LINE.exec(line)?.[1];
    if (key !== undefined) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(line);
  }
  return kept.reverse().join('\n');
}

/** Reads the YAML inside a ledger comment. `range` is attached to the warnings. */
function readLedger(source: string, range: Range): LedgerRead {
  try {
    return readLedgerOnce(source, range);
  } catch (error) {
    if (!(error instanceof HoldsItself)) throw error;
    return {
      ledger: emptyLedger(),
      warnings: [
        { code: 'bad-ledger', message: `The ledger is not valid YAML: ${error.message}`, range },
      ],
      valid: false,
    };
  }
}

function readLedgerOnce(source: string, range: Range): LedgerRead {
  const warnings: Warning[] = [];
  const warn = (code: WarningCode, message: string, id?: string) =>
    warnings.push(id === undefined ? { code, message, range } : { code, message, range, id });
  const fail = (message: string): LedgerRead => {
    warn('bad-ledger', message);
    return { ledger: emptyLedger(), warnings, valid: false };
  };

  let doc: unknown;
  try {
    doc = yamlOf(lastOfRepeatedSettings(source));
  } catch (error) {
    const reason = error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error);
    return fail(`The ledger is not valid YAML: ${reason}`);
  }
  if (doc === null || doc === undefined) return { ledger: emptyLedger(), warnings, valid: true };
  if (!isMap(doc)) return fail('The ledger is not a mapping');

  const ledger = emptyLedger();
  const ids = new Set<string>();
  const claim = (id: string) => {
    if (ids.has(id)) warn('duplicate-id', `The id ${id} is used more than once in the ledger`, id);
    ids.add(id);
  };
  // Fields this version doesn't know are reported, and kept as they were read (format §5.2).
  const unknownFields: UnknownFields = (where, map, known) => {
    const found: [string, YamlValue][] = [];
    for (const [name, value] of Object.entries(map)) {
      if (known.has(name)) continue;
      if (!newer) warn('unknown-key', `The key ${name} in ${where} is not known and is kept`);
      found.push([name, toYamlValue(value)]);
    }
    return found.length > 0 ? Object.fromEntries(found) : undefined;
  };

  // A ledger of a later version is never downgraded (format §5.2): its number is kept as it was
  // read (in `extra`, where `serializeLedger` writes it back in `version`'s place), so are the fields
  // it has that this version doesn't know, and the reader warns once, not for each of them.
  const version = str(doc['version']);
  const newer = version !== undefined && /^[0-9]+$/.test(version) && Number(version) > 1;
  if (newer)
    warn(
      'bad-ledger',
      `This file's ledger is version ${version}, newer than this Redlines reads (1). Its fields are kept as they are and its version number is not changed; update Redlines to read it fully.`,
    );
  else if (version !== undefined && version !== '1')
    warn('bad-ledger', `Unsupported ledger version ${version}`);

  const tracking = str(doc['tracking']);
  if (tracking === 'everyone') ledger.tracking = 'everyone';
  else if (tracking !== undefined) warn('bad-ledger', `Unknown tracking setting ${tracking}`);

  const view = str(doc['view']);
  if (view === 'clean' || view === 'redlines' || view === 'simple') ledger.view = view;
  else if (view !== undefined) warn('bad-ledger', `Unknown view setting ${view}`);

  const history = str(doc['history']);
  if (history === 'full') ledger.history = 'full';
  else if (history !== undefined && history !== 'current') {
    warn('bad-ledger', `Unknown history setting ${history}`);
  }

  const people = doc['people'];
  if (isMap(people)) {
    for (const [handle, value] of Object.entries(people)) {
      ledger.people.push(readPerson(handle, value, warn, unknownFields));
    }
  } else if (!isBlank(people)) warn('bad-ledger', 'people is not a mapping');

  const marks = doc['marks'];
  const entries: [string, MarkEntry][] = [];
  if (isMap(marks)) {
    for (const [id, value] of Object.entries(marks)) {
      if (!isId(id)) {
        warn('orphan-entry', `${id} in marks is not a valid id and is ignored`, id);
        continue;
      }
      claim(id);
      entries.push([id, readEntry(id, value, warn, unknownFields)]);
    }
  } else if (!isBlank(marks)) warn('bad-ledger', 'marks is not a mapping');
  ledger.marks = Object.fromEntries(entries);

  const comments = doc['comments'];
  if (isMap(comments)) {
    for (const [id, value] of Object.entries(comments)) {
      if (!isId(id)) {
        warn('orphan-thread', `${id} in comments is not a valid id and is ignored`, id);
        continue;
      }
      claim(id);
      ledger.comments.push(readThread(id, value, warn, unknownFields, claim));
    }
  } else if (!isBlank(comments)) warn('bad-ledger', 'comments is not a mapping');

  const extra: [string, YamlValue][] = [];
  for (const [key, value] of Object.entries(doc)) {
    if (TOP_KEYS.has(key)) continue;
    if (!KEPT_KEYS.has(key) && !newer)
      warn('unknown-key', `The key ${key} in the ledger is not known and is kept`);
    extra.push([key, toYamlValue(value)]);
  }
  if (newer) extra.unshift(['version', version]);
  if (extra.length > 0) ledger.extra = Object.fromEntries(extra);

  return { ledger, warnings, valid: true };
}

type Warn = (code: WarningCode, message: string, id?: string) => void;
type UnknownFields = (where: string, map: Raw, known: Set<string>) => ExtraFields | undefined;

function readPerson(
  handle: string,
  value: unknown,
  warn: Warn,
  unknownFields: UnknownFields,
): Person {
  const map = isMap(value) ? value : {};
  if (!isMap(value)) warn('bad-ledger', `The person ${handle} is not a mapping`);
  const extra = unknownFields(`people.${handle}`, map, PERSON_KEYS);
  const name = str(map['name']);
  if (name === undefined && isMap(value)) warn('bad-ledger', `The person ${handle} has no name`);
  const person: Person = { handle, name: name ?? handle };
  const email = str(map['email']);
  if (email !== undefined) person.email = email;
  const org = str(map['org']);
  if (org !== undefined) person.org = org;
  const accounts = strings(map['accounts']);
  if (accounts) person.accounts = accounts;
  const aliases = strings(map['aliases']);
  if (aliases) person.aliases = aliases;
  if (str(map['agent']) === 'true') person.agent = true;
  const forHandle = str(map['for']);
  if (forHandle !== undefined) person.for = forHandle;
  const members = strings(map['members']);
  if (members) person.members = members;
  if (str(map['deleted']) === 'true') person.deleted = true;
  if (extra) person.extra = extra;
  return person;
}

function readEntry(
  id: string,
  value: unknown,
  warn: Warn,
  unknownFields: UnknownFields,
): MarkEntry {
  const map = isMap(value) ? value : {};
  if (!isMap(value)) warn('bad-ledger', `The entry for ${id} is not a mapping`, id);
  const extra = unknownFields(`marks.${id}`, map, ENTRY_KEYS);
  const by = str(map['by']);
  if (by === undefined && isMap(value)) warn('bad-ledger', `The entry for ${id} has no author`, id);
  const entry: MarkEntry = { by: by ?? 'unknown', at: str(map['at']) ?? '' };
  const note = str(map['note']);
  if (note !== undefined) entry.note = note;
  const group = str(map['group']);
  if (group !== undefined) entry.group = group;
  const move = str(map['move']);
  if (move !== undefined) entry.move = move;
  const parts = str(map['parts']);
  if (parts !== undefined) entry.parts = parts;
  if (extra) entry.extra = extra;
  return entry;
}

function readThread(
  id: string,
  value: unknown,
  warn: Warn,
  unknownFields: UnknownFields,
  claim: (id: string) => void,
): Thread {
  const map = isMap(value) ? value : {};
  if (!isMap(value)) warn('bad-ledger', `The thread ${id} is not a mapping`, id);
  const extra = unknownFields(`comments.${id}`, map, THREAD_KEYS);
  const thread: Thread = {
    id,
    by: str(map['by']) ?? 'unknown',
    at: str(map['at']) ?? '',
    likes: (strings(map['likes']) ?? []).map(byAt),
    replies: [],
    text: str(map['text']) ?? '',
  };
  const about = str(map['about']);
  if (about !== undefined) thread.about = about;
  const edited = str(map['edited']);
  if (edited !== undefined) thread.edited = edited;
  const resolved = str(map['resolved']);
  if (resolved !== undefined) thread.resolved = byAt(resolved);
  const assigned = str(map['assigned']);
  if (assigned !== undefined) thread.assigned = assigned;
  if (str(map['done']) === 'true') thread.done = true;
  const quote = str(map['quote']);
  if (quote !== undefined) thread.quote = quote;
  if (!isBlank(map['reactions'])) thread.reactions = toYamlValue(map['reactions']);

  const replies = map['replies'];
  if (Array.isArray(replies)) {
    for (const item of replies as unknown[]) {
      const replyId = isMap(item) ? str(item['id']) : undefined;
      if (!isMap(item) || replyId === undefined) {
        warn('bad-ledger', `A reply in ${id} has no id and is ignored`, id);
        continue;
      }
      const replyExtra = unknownFields(`comments.${id}.replies`, item, REPLY_KEYS);
      claim(replyId);
      const reply: Reply = {
        id: replyId,
        by: str(item['by']) ?? 'unknown',
        at: str(item['at']) ?? '',
        text: str(item['text']) ?? '',
      };
      const replyEdited = str(item['edited']);
      if (replyEdited !== undefined) reply.edited = replyEdited;
      if (replyExtra) reply.extra = replyExtra;
      thread.replies.push(reply);
    }
  }
  if (extra) thread.extra = extra;
  return thread;
}
