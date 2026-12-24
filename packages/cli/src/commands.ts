// The commands of the `redlines` command line (design §8.3). Each takes the text of a file and what
// the command line said, and gives back what to print and, when the file changed, its new text. The
// file itself is read and written by `main.ts`.

import {
  EditError,
  UNTRUSTED_NOTE,
  accept,
  acceptMarks,
  applyChanges,
  commentOnQuote,
  describeEdits,
  heldChangesOf,
  dialectOfName,
  hideEmbedded,
  lighten,
  newestView,
  originalView,
  parse,
  reject,
  rejectMarks,
  reply,
  reviewView,
  suggestReplaceAsOne,
  suggestionOf,
  warningNotes,
} from '@redlines/format';
import type { EditContext, LightDocument, Parsed, Person, TextChange } from '@redlines/format';

/** A command line that can't be understood: an option or an argument is wrong or missing. */
export class UsageError extends Error {
  override name = 'UsageError';
}

/** What a command is given. */
interface Input {
  /** The arguments after the file, in the order the command names them. */
  args: readonly string[];
  /** The options that were given. An option without a value, such as `--review`, has an empty one. */
  flags: ReadonlyMap<string, string>;
  now: Date;
  /** The file's name or path, which says its dialect (format §9.1). */
  file?: string;
}

/** What a command gives back. */
interface Outcome {
  /** The new text of the file; absent when the command left it as it was. */
  text?: string;
  /** What the command prints. */
  output: string;
  /** Lines for stderr, which come before the output. */
  notes?: string[];
}

export interface Command {
  /** How the command is written after its name, for the usage text. */
  usage: string;
  /** The arguments after the file name. */
  args: readonly string[];
  /** The options that take a value. */
  flags: readonly string[];
  /** The options among them that hold a text, which can be given as a file instead: `--old` and
   * `--old-file`. */
  texts: readonly string[];
  /** The options that stand alone. */
  switches: readonly string[];
  run(text: string, input: Input): Outcome;
}

/** The value of an option the command can't do without. */
function need(input: Input, name: string): string {
  const value = input.flags.get(name);
  if (value === undefined) throw new UsageError(`Missing --${name}`);
  return value;
}

/** The value of an option that may be left out. An empty value counts as left out. */
function optional(input: Input, name: string): string | undefined {
  return input.flags.get(name) || undefined;
}

/** A time as the ledger has it: UTC, to the minute (format §2.4). */
function minute(date: Date): string {
  return `${date.toISOString().slice(0, 16)}Z`;
}

/** A handle uses lowercase letters, digits, `-` and `_`, starts with a letter, and is never a word
 * that YAML 1.1 readers turn into a boolean, nor `unknown` (format §2.4). */
const HANDLE = /^[a-z][a-z0-9_-]*$/;
const RESERVED = new Set(['y', 'n', 'yes', 'no', 'on', 'off', 'true', 'false', 'null', 'unknown']);

function handleOf(value: string): string {
  if (!HANDLE.test(value) || RESERVED.has(value)) {
    throw new EditError(
      `"${value}" can't be a handle. A handle uses lowercase letters, digits, - and _, starts with a letter, and isn't y, n, yes, no, on, off, true, false, null or unknown.`,
    );
  }
  return value;
}

/** An agent has a handle of its own for each person it works for (format §2.4): `claude-ada` is
 * Claude working for Ada. A handle that the file has for someone else can't be used for it. */
function checkAgent(people: readonly Person[], handle: string, person: string): void {
  const known = people.find((candidate) => candidate.handle === handle);
  const own = `An agent that works for "${person}" needs a handle of its own, such as claude-${person}.`;
  if (known && !known.agent) {
    throw new EditError(`"${handle}" is a person in this file, not an agent. ${own}`);
  }
  if (known?.for !== undefined && known.for !== person) {
    throw new EditError(
      `"${handle}" works for "${known.for}" in this file, not for "${person}". ${own}`,
    );
  }
}

/** Who makes the edit, and when. `--for` marks an agent that works for that person. */
function contextOf(text: string, input: Input): EditContext {
  const handle = handleOf(need(input, 'as'));
  const author: Person = { handle, name: optional(input, 'name') ?? handle };
  const person = optional(input, 'for');
  if (person !== undefined) {
    author.agent = true;
    author.for = handleOf(person);
    checkAgent(parse(text).ledger.people, handle, author.for);
  }
  const dialect = input.file === undefined ? undefined : dialectOfName(input.file);
  return { author, time: minute(input.now), note: optional(input, 'note'), dialect };
}

/** The text of a comment or a reply, which can't be empty. */
function bodyOf(input: Input, what: 'comment' | 'reply'): string {
  const body = need(input, 'text');
  if (body.trim() === '') throw new EditError(`The ${what} is empty.`);
  return body;
}

function view(text: string, input: Input): Outcome {
  const review = input.flags.has('review');
  const original = input.flags.has('original');
  if (review && original) throw new UsageError('Use --review or --original, not both');
  const parsed = parse(text);
  // Every view says that the text is not from the agent's person: deleted text, comments and HTML
  // comments are hidden from people but not from agents, and a prompt injection hides there.
  const notes = [...warningNotes(parsed), UNTRUSTED_NOTE];
  // A picture embedded as a data: address is a short stand-in in every view: its base64 is tens of
  // thousands of tokens to read, on every read (#1622). An edit made of the stand-in keeps the picture.
  if (review) return { output: hideEmbedded(reviewView(text)), notes };
  return {
    output: hideEmbedded(original ? originalView(text).text : newestView(text).text),
    notes,
  };
}

/**
 * Text that an agent wrote from a view, as the light document has it (`lighten`): each stand-in for
 * a picture embedded as a `data:` address is that picture's address with a short base64, so that
 * the text is found in the light document and compared with its words, which a hundred thousand
 * letters of base64 would take minutes to do. A stand-in of a picture the file doesn't hold is a
 * problem the agent is told.
 */
function lightened(light: LightDocument, written: string): string {
  const found = light.lightenText(written);
  if ('error' in found) throw new EditError(found.error, 'no-match');
  return found.text;
}

function strReplace(text: string, input: Input): Outcome {
  // The edit is made to the light document, and written to the file, which keeps its pictures.
  const light = lighten(text);
  const { changes, markIds, extendedIds } = suggestReplaceAsOne(
    light.text,
    lightened(light, need(input, 'old')),
    lightened(light, need(input, 'new')),
    contextOf(text, input),
  );
  if (changes.length === 0) return { output: 'Suggested 0 changes.\n' };
  return {
    text: applyChanges(text, light.toDocument(changes)),
    output: `${describeEdits({ markIds, extendedIds }).join('\n')}\n`,
  };
}

function commentOn(text: string, input: Input): Outcome {
  const quote = need(input, 'quote');
  const body = bodyOf(input, 'comment');
  const light = lighten(text);
  const { changes, id } = commentOnQuote(
    light.text,
    lightened(light, quote),
    body,
    contextOf(text, input),
  );
  return { text: applyChanges(text, light.toDocument(changes)), output: `Added comment ${id}\n` };
}

function replyTo(text: string, input: Input): Outcome {
  const [thread = ''] = input.args;
  const changes = reply(text, thread, bodyOf(input, 'reply'), contextOf(text, input));
  return { text: applyChanges(text, changes), output: `Replied to ${thread}\n` };
}

/**
 * Other people's pending changes that the replacements in `ids` hold in their old text (format
 * §3.12), which accepting them settles: their words stay as the new text reads them, whatever is
 * decided on them (#2325). A change held by its holder's own author, or decided with it, is left
 * out. Words such as `2 pending changes by Bo Chen (t2nq, pgxz)`, or empty.
 */
function heldWords(parsed: Parsed, ids: readonly string[]): string {
  const deciding = new Set(ids);
  const byPerson = new Map<string, string[]>();
  for (const mark of parsed.marks) {
    if (!deciding.has(mark.id)) continue;
    for (const held of heldChangesOf(parsed, mark)) {
      if (held.entry.by === mark.entry.by || deciding.has(held.id)) continue;
      byPerson.set(held.entry.by, [...(byPerson.get(held.entry.by) ?? []), held.id]);
    }
  }
  const parts = [...byPerson].map(([handle, held]) => {
    const name = parsed.ledger.people.find((one) => one.handle === handle)?.name.trim() || handle;
    const n = held.length;
    return `${n} pending ${n === 1 ? 'change' : 'changes'} by ${name} (${held.join(', ')})`;
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('');
}

/** The switch that lets `accept` settle the changes of others that a replacement holds. */
const SETTLE_HELD = 'settle-held';

/**
 * A command that accepts or rejects the change with the id it is given, with the other marks of
 * its suggestion (format §5.4, `group`): the marks of one edit only read right decided together,
 * and a person decides them as one card. A mark of no group is decided alone, as before.
 */
function decision(
  one: (text: string, id: string) => TextChange[],
  many: (text: string, ids: readonly string[]) => TextChange[],
  done: string,
): (text: string, input: Input) => Outcome {
  return (text, input) => {
    const [id = ''] = input.args;
    const parsed = parse(text);
    const ids = suggestionOf(parsed, id);
    // Accepting a replacement that holds other people's pending changes settles them: only when
    // the caller says so, and the output names them (#2325).
    const held = done === 'Accepted' ? heldWords(parsed, ids.length ? ids : [id]) : '';
    if (held && !input.flags.has(SETTLE_HELD)) {
      throw new EditError(
        `${id} holds ${held} in the text it replaces. Accepting it keeps their words as its new text reads them, whatever is decided on them. Tell your person, and run the command again with --${SETTLE_HELD} only if they want that.`,
      );
    }
    const settled = held ? `; it held ${held}, settled as written` : '';
    if (ids.length <= 1)
      return { text: applyChanges(text, one(text, id)), output: `${done} ${id}${settled}\n` };
    const rest = ids.filter((other) => other !== id).join(', ');
    return {
      text: applyChanges(text, many(text, ids)),
      output: `${done} ${id}, with ${rest} of the same suggestion${settled}\n`,
    };
  };
}

export const COMMANDS: Record<string, Command> = {
  view: {
    usage: '<file> [--review | --original]',
    args: [],
    flags: [],
    texts: [],
    switches: ['review', 'original'],
    run: view,
  },
  'str-replace': {
    usage:
      '<file> (--old <text> | --old-file <path>) (--new <text> | --new-file <path>) --as <handle> [--name <name>] [--for <handle>] [--note <text>]',
    args: [],
    flags: ['old', 'new', 'as', 'name', 'for', 'note'],
    texts: ['old', 'new'],
    switches: [],
    run: strReplace,
  },
  comment: {
    usage:
      '<file> (--quote <text> | --quote-file <path>) (--text <text> | --text-file <path>) --as <handle> [--name <name>] [--for <handle>]',
    args: [],
    flags: ['quote', 'text', 'as', 'name', 'for'],
    texts: ['quote', 'text'],
    switches: [],
    run: commentOn,
  },
  reply: {
    usage:
      '<file> <thread> (--text <text> | --text-file <path>) --as <handle> [--name <name>] [--for <handle>]',
    args: ['thread'],
    flags: ['text', 'as', 'name', 'for'],
    texts: ['text'],
    switches: [],
    run: replyTo,
  },
  accept: {
    usage: `<file> <id> [--${SETTLE_HELD}]`,
    args: ['id'],
    flags: [],
    texts: [],
    switches: [SETTLE_HELD],
    run: decision(accept, acceptMarks, 'Accepted'),
  },
  reject: {
    usage: '<file> <id>',
    args: ['id'],
    flags: [],
    texts: [],
    switches: [],
    run: decision(reject, rejectMarks, 'Rejected'),
  },
};
