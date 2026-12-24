// The `redlines` command line (design §8.3): views of a Redlines file, and the edits an agent makes
// to it. An edit is a tracked change or a comment by the author given with `--as`. This file and
// the ones it imports use nothing of Node: everything of the machine arrives through `CliIo`, so
// the same logic runs in Node and in the QuickJS of the `redlines` program.

import { dialectOfName, EditError, useGridTables } from '@redlines/format';
import type { MarkdownDialect } from '@redlines/format';
import { gridFitting } from '@redlines/format/grid-fit';
import { COMMANDS, UsageError } from './commands.ts';
import type { Command } from './commands.ts';
import { cannot, readText, readTextOptions, saveText } from './files.ts';
import { isPlainOnly } from './plain-only.ts';

// Edits in a grid table of a `.qmd` or `.Rmd` file are fitted to it (format §9.7): the command line
// has the fitting from the start, which the library leaves to its host (#2237).
useGridTables(gridFitting);

/**
 * The file open in Redlines (#1351): its text as the window holds it, unsaved edits and all, and
 * the way to hand that window an edit, which it shows at once as a step of the agent's. The file is
 * written when someone saves it there.
 */
export interface OpenDocument {
  text: string;
  /**
   * Hands the window `next`, made from `text`, as `agent`'s. Resolves to how many of its changes
   * couldn't be placed, since the person changed the same words meanwhile. Rejects with what the
   * app said when it couldn't take it.
   */
  apply(next: string, agent: string): Promise<{ dropped: number }>;
}

/** What the command line reads and writes, so tests can run it in memory. */
export interface CliIo {
  /** The text of a file. Rejects with an `EditError` when the file isn't UTF-8 text. */
  readFile(path: string): Promise<string>;
  /** Writes the text of a file. A new file gets the permissions `mode`. */
  writeFile(path: string, text: string, mode?: number): Promise<void>;
  stdout(s: string): void;
  stderr(s: string): void;
  now(): Date;
  /** Where a path really is: the file that a symbolic link leads to. */
  realpath(path: string): Promise<string>;
  /** The permissions of a file. */
  modeOf(path: string): Promise<number>;
  /** Whether the file can be written to. A file with the mode 0444 can't be, though a rename
   * could replace it. Rejects when that can't be told, for a file that isn't there. */
  canWrite(path: string): Promise<boolean>;
  /** Renames a file, replacing the file at the new path in one step. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Everything on standard input, as UTF-8 text. */
  readStdin(): Promise<string>;
  /** `n` random bytes as `2 * n` lowercase hexadecimal digits, from the operating system. */
  randomHex(n: number): string;
  /** Writes a binary file. Absent where the command line can't make one (the app's program). */
  writeBytes?(path: string, bytes: Uint8Array): Promise<void>;
  /** The bytes of a file; a file longer than `max` bytes (when given) is not read, and the promise
   * rejects. Absent where `importDocx` is. */
  readBytes?(path: string, max?: number): Promise<Uint8Array>;
  /** A .docx as Markdown, with what could not be kept. Absent where `exportDocx` is. */
  importDocx?(
    bytes: Uint8Array,
  ): Promise<{ markdown: string; notes: string[]; media: Record<string, Uint8Array> }>;
  /** The text as a .docx and what the file can't hold. `images` gives the bytes of a picture by the
   * address in the Markdown, or nothing; `dialect` is the file's, by its name. Absent where
   * `writeBytes` is. */
  exportDocx?(
    text: string,
    images?: (src: string) => Promise<Uint8Array | undefined>,
    dialect?: MarkdownDialect,
  ): Promise<{ bytes: Uint8Array; notes: string[] }>;
  /**
   * The file at `path` (its real path) as a window of the running Redlines holds it, or null when
   * the app isn't running or the file isn't open in it. Rejects with an `EditError` when a window
   * holds it but doesn't say what it shows. Absent where no app can be asked.
   */
  openDocument?(path: string): Promise<OpenDocument | null>;
}

/** Said on stderr when an edit went to the open window rather than to the file. */
export const IN_THE_APP =
  'The file is open in Redlines: the edit is in its window, and the file is written when it is saved there.';

/** The window that holds `file`, or null: the app is asked by the file's real path, and an app that
 * can't be asked holds nothing. An app that says a window holds it but can't tell what it shows
 * (an `EditError`) fails the command: the file isn't to be written behind that window. */
async function openIn(io: CliIo, file: string): Promise<OpenDocument | null> {
  if (!io.openDocument) return null;
  try {
    return await io.openDocument(await io.realpath(file));
  } catch (error) {
    if (error instanceof EditError) throw error;
    return null;
  }
}

const USAGE = `Usage: redlines <command> <file> [options]

Commands:
  redlines export-docx <file> [-o <out.docx>]   (-o replaces a file there; without it, one is never)
  redlines import-docx <file.docx> [-o <out.md>]
${Object.entries(COMMANDS)
  .map(([name, command]) => `  redlines ${name} ${command.usage}`)
  .join('\n')}

view prints the newest text, with every change accepted. --review adds the pending changes and
comments, each with its id and author; --original is the text with every change rejected.
--old and --quote must match the newest text exactly once. accept and reject decide a change with
the rest of its suggestion: the marks of one edit, which share a group, an author and a note.

A text can be given as a file instead: --old-file, --new-file, --quote-file and --text-file take a
path, or - for standard input (once in a command). A final line break is not part of the text.
Use a file, or single quotes, for text with backticks or $, which a shell expands in double quotes.

--as is who makes the edit. An agent acts for a person: --as claude-ada --name Claude --for ada.
--note is the reason for a change; agents always give one.
`;

interface CommandLine {
  file: string;
  /** The arguments after the file. */
  args: string[];
  flags: Map<string, string>;
}

/** Whether the command takes a value for `--option`: one of its options, or the `-file` option of
 * one of its texts. */
function takesValue(command: Command, option: string): boolean {
  if (command.flags.includes(option)) return true;
  return option.endsWith('-file') && command.texts.includes(option.slice(0, -'-file'.length));
}

/** Splits the arguments of a command into the file, other arguments and options. An option that
 * takes a value takes the next argument, whatever it looks like, so that text can start with a
 * dash. */
function parseArguments(command: Command, argv: readonly string[]): CommandLine {
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  const rest = [...argv];
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const option = arg.slice(2, equals === -1 ? undefined : equals);
    const given = equals === -1 ? undefined : arg.slice(equals + 1);
    if (command.switches.includes(option)) {
      if (given !== undefined) throw new UsageError(`--${option} takes no value`);
      flags.set(option, '');
    } else if (takesValue(command, option)) {
      const value = given ?? rest.shift();
      if (value === undefined) throw new UsageError(`--${option} needs a value`);
      flags.set(option, value);
    } else {
      throw new UsageError(`Unknown option: --${option}`);
    }
  }
  const [file, ...args] = positionals;
  if (file === undefined) throw new UsageError('Missing <file>');
  const missing = command.args[args.length];
  if (missing !== undefined) throw new UsageError(`Missing <${missing}>`);
  const extra = args[command.args.length];
  if (extra !== undefined) throw new UsageError(`Unexpected argument: ${extra}`);
  for (const text of command.texts) {
    if (flags.has(text) && flags.has(`${text}-file`)) {
      throw new UsageError(`Use --${text} or --${text}-file, not both`);
    }
  }
  if (command.texts.filter((text) => flags.get(`${text}-file`) === '-').length > 1) {
    throw new UsageError('Only one option can read standard input');
  }
  return { file, args, flags };
}

/** The most bytes of a picture the export reads (as the app's own reading of one is held to). */
const MAX_PICTURE_BYTES = 50 * 1024 * 1024;

/** The pictures of a document: the file that an address names, beside the document. An address with
 * a scheme (`https:`, `data:`) is not a file, a path that leaves the document's folder is not one
 * it may read, and a file that can't be read is no picture. */
function pictureReader(
  document: string,
  io: CliIo,
): ((src: string) => Promise<Uint8Array | undefined>) | undefined {
  if (!io.readBytes) return undefined;
  const folder = document.includes('/') ? document.slice(0, document.lastIndexOf('/') + 1) : '';
  return async (src) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return undefined;
    let name = src.split(/[?#]/)[0] ?? '';
    try {
      name = decodeURIComponent(name);
    } catch {
      return undefined;
    }
    // Only a file in the document's own folder or below it: no absolute path, no `..`.
    if (name === '' || name.startsWith('/') || name.includes('\\')) return undefined;
    if (name.split('/').includes('..')) return undefined;
    // A file that can't be read, or is too large, rejects, and the export says so.
    return io.readBytes?.(folder + name, MAX_PICTURE_BYTES);
  };
}

/** `redlines export-docx <file.md> [-o out.docx]`: the file as a Word file, with its tracked
 * changes and comments, beside the file by default and never over a file that is there; `-o` names
 * the file to write, and replaces it. It leaves the file alone, so it is no command of the table. */
async function exportDocx(rest: string[], io: CliIo): Promise<number> {
  let file: string | undefined;
  let out: string | undefined;
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    if (arg === '-o' || arg === '--output') {
      out = rest.shift();
      if (out === undefined) throw new UsageError(`${arg} needs a value`);
    } else if (arg.startsWith('-')) {
      throw new UsageError(`Unknown option: ${arg}`);
    } else if (file === undefined) {
      file = arg;
    } else {
      throw new UsageError(`Unexpected argument: ${arg}`);
    }
  }
  if (file === undefined) throw new UsageError('Missing <file>');
  if (!io.exportDocx || !io.writeBytes) {
    throw new EditError('export-docx is not in this copy of redlines. Use the one in a checkout.');
  }
  const text = await readText(io, file);
  const target = out ?? file.replace(/\.[^./\\]*$/, '') + '.docx';
  if (target === file)
    throw new EditError(`${file} is the file to export; give another name with -o.`);
  // Only a name given with -o replaces a file that is there; the default name never does.
  if (
    out === undefined &&
    (await io.realpath(target).then(
      () => true,
      () => false,
    ))
  ) {
    throw new EditError(
      `${target} is there already; pass -o ${target} to replace it, or -o with another name.`,
    );
  }
  const { bytes, notes } = await io
    .exportDocx(text, pictureReader(file, io), dialectOfName(file))
    .catch((error) => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new EditError(`${file} could not be written as a Word file: ${reason}`);
    });
  await io.writeBytes(target, bytes).catch(cannot('write', target));
  for (const note of notes) io.stderr(`${note}\n`);
  io.stdout(`${target}\n`);
  return 0;
}

/** `redlines import-docx <file.docx> [-o out.md]`: a Word or Google Docs file as a Redlines file,
 * beside the .docx by default; never over a file that is there. */
async function importDocx(rest: string[], io: CliIo): Promise<number> {
  let file: string | undefined;
  let out: string | undefined;
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    if (arg === '-o' || arg === '--output') {
      out = rest.shift();
      if (out === undefined) throw new UsageError(`${arg} needs a value`);
    } else if (arg.startsWith('-')) {
      throw new UsageError(`Unknown option: ${arg}`);
    } else if (file === undefined) {
      file = arg;
    } else {
      throw new UsageError(`Unexpected argument: ${arg}`);
    }
  }
  if (file === undefined) throw new UsageError('Missing <file>');
  if (!io.importDocx || !io.readBytes) {
    throw new EditError('import-docx is not in this copy of redlines. Use the one in a checkout.');
  }
  const bytes = await io.readBytes(file).catch(cannot('read', file));
  const target = out ?? file.replace(/\.[^./\\]*$/, '') + '.md';
  if (target === file)
    throw new EditError(`${file} is the file to import; give another name with -o.`);
  const { markdown, notes, media } = await io.importDocx(bytes).catch(() => {
    throw new EditError(`${file} is not a Word file that redlines can read.`);
  });
  // Never over a file that is there, whatever its name came from.
  if (
    await io.realpath(target).then(
      () => true,
      () => false,
    )
  ) {
    throw new EditError(`${target} is there already; give another name with -o.`);
  }
  // The pictures go beside the Markdown, where its links name them (`media/image1.png`), and
  // never over a file that is there.
  const folder = target.includes('/') ? target.slice(0, target.lastIndexOf('/') + 1) : '';
  if (Object.keys(media).length > 0 && !io.writeBytes) {
    throw new EditError('This copy of redlines cannot write the pictures of a file.');
  }
  const pictures = Object.entries(media).filter(
    ([name]) => /^media\/[^/\\]+$/.test(name) && name !== 'media/..',
  );
  if (pictures.length < Object.keys(media).length) {
    notes.push('Some pictures have names redlines does not write, and were left out.');
  }
  for (const [name] of pictures) {
    if (
      await io.realpath(folder + name).then(
        () => true,
        () => false,
      )
    ) {
      throw new EditError(`${folder + name} is there already; give another folder with -o.`);
    }
  }
  // If any write fails, the pictures written so far are removed again.
  const written: string[] = [];
  try {
    for (const [name, picture] of pictures) {
      // Listed before the write: a file that stopped half way goes too (none was there before).
      written.push(folder + name);
      await io.writeBytes?.(folder + name, picture).catch(cannot('write', folder + name));
    }
    await io.writeFile(target, markdown).catch(cannot('write', target));
  } catch (error) {
    for (const path of written) await io.remove(path).catch(() => undefined);
    throw error;
  }
  for (const note of notes) io.stderr(`${note}\n`);
  io.stdout(`${target}\n`);
  return 0;
}

/** Runs a command and returns its exit code: 0 when it worked, 1 when the edit or the file was
 * refused (the message is on stderr), and 2 when the command line was wrong. */
export async function run(argv: string[], io: CliIo): Promise<number> {
  const [name, ...rest] = argv;
  if (name === '--help' || name === '-h') {
    io.stdout(USAGE);
    return 0;
  }
  try {
    if (name === undefined) throw new UsageError('Missing <command>');
    if (name === 'export-docx') return await exportDocx(rest, io);
    if (name === 'import-docx') return await importDocx(rest, io);
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (command === undefined) throw new UsageError(`Unknown command: ${name}`);
    const { file, args, flags } = parseArguments(command, rest);
    // Open in Redlines, the file is what its window shows, and the edit goes there (#1351).
    const open = isPlainOnly(file) ? null : await openIn(io, file);
    const text = open ? open.text : await readText(io, file);
    if (isPlainOnly(file)) {
      // Text and code hold no marks: `view` is the file as it is, and no command makes one.
      if (name !== 'view') {
        throw new EditError(
          `${file} is not a Markdown document: text and code files hold no tracked changes or comments. Edit the file as text.`,
        );
      }
      io.stdout(text);
      return 0;
    }
    await readTextOptions(io, command, flags);
    const outcome = command.run(text, { args, flags, now: io.now(), file });
    for (const note of outcome.notes ?? []) io.stderr(`${note}\n`);
    if (outcome.text !== undefined && open) {
      // Undo names the step for the agent; a decision, which names nobody, for the command line.
      const agent = flags.get('name') ?? flags.get('as') ?? 'Command Line';
      const { dropped } = await open.apply(outcome.text, agent).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        throw new EditError(`Redlines didn't take the edit: ${reason} Run the command again.`);
      });
      io.stderr(`${IN_THE_APP}\n`);
      if (dropped > 0) {
        io.stderr(
          `${dropped} of its changes were left out: the words they changed were edited in the window meanwhile. View the file again.\n`,
        );
      }
    } else if (outcome.text !== undefined) {
      await saveText(io, file, text, outcome.text);
    }
    io.stdout(outcome.output);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`${error.message}\n\n${USAGE}`);
      return 2;
    }
    if (error instanceof EditError) {
      io.stderr(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
