// The entry of the `redlines` program, which runs this logic in QuickJS (design: the `redlines`
// program). The program defines a global `__host` that does what the machine does for the command
// line, and calls `redlinesMain` with the arguments. QuickJS has no Node, so nothing here or in
// `run.ts` may import it.

import { run } from './run.ts';
import type { CliIo, OpenDocument } from './run.ts';
import { EditError } from '@redlines/format';
import { notUtf8 } from './files.ts';

/** What the program gives the logic. A method may return its result or a promise of it, and a
 * failure is an `Error` that is thrown or rejected, whose `message` says why (for example
 * `ENOENT: no such file or directory`). A file whose bytes aren't UTF-8 text is an `Error` with the
 * `name` `NotUtf8`. Paths are the ones the command line was given. */
interface Host {
  readFile(path: string): string | Promise<string>;
  writeFile(path: string, text: string, mode?: number): void | Promise<void>;
  stdout(s: string): void;
  stderr(s: string): void;
  /** Milliseconds since 1970-01-01T00:00Z. */
  nowMs(): number;
  realpath(path: string): string | Promise<string>;
  modeOf(path: string): number | Promise<number>;
  canWrite(path: string): boolean | Promise<boolean>;
  rename(from: string, to: string): void | Promise<void>;
  remove(path: string): void | Promise<void>;
  readStdin(): string | Promise<string>;
  /** The bytes of a file, for a .docx or a picture. */
  readBytes(path: string, max?: number): Uint8Array;
  /** Writes a file of bytes, and the folders above it that aren't there yet. */
  writeBytes(path: string, bytes: Uint8Array): void;
  /** Evaluates the Word half of the program (`quickjs-word.ts`), which sets `__redlinesWord`. It is
   * not evaluated unless a Word command asks, since it is most of the program's weight. */
  loadWord(): void;
  randomHex(n: number): string;
  /**
   * Sends one line to the running Redlines and gives its answer (#1351), over one connection that
   * lasts the command; null when the app isn't running, or went away. Absent where there is none.
   */
  appCall?(line: string): string | null | undefined;
}

declare const __host: Host;
declare const __redlinesWord: Required<Pick<CliIo, 'importDocx' | 'exportDocx'>>;

/** The Word half, loaded by the first command that needs it. */
function word() {
  if (typeof __redlinesWord === 'undefined') __host.loadWord();
  return __redlinesWord;
}

/** A text from the host, with a failure to decode it as the error that `nodeIo` gives. */
async function decoded(source: string, read: () => string | Promise<string>): Promise<string> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && error.name === 'NotUtf8') throw notUtf8(source);
    throw error;
  }
}

/** The result of a synchronous call as a promise, which a failure rejects, as `await` of an async
 * function would. */
function attempt<T>(call: () => T): Promise<T> {
  return new Promise((resolve) => resolve(call()));
}

/**
 * The file at `path` as a window of the running Redlines holds it, or null. The app answers
 * `{"open": path}` with `{"text": …}` for a file it has open, `{"error": why}` when the window
 * holding it doesn't answer, and anything else for a file it hasn't open, and `{"apply": next, "agent": name}` with `{"ok": true, "dropped": n}` or
 * `{"error": why}` (`src-tauri/src/command_line/documents.rs`).
 */
function openInApp(
  call: (line: string) => string | null | undefined,
  path: string,
): OpenDocument | null {
  const answer = call(JSON.stringify({ open: path }));
  if (answer === null || answer === undefined) return null;
  const read = JSON.parse(answer) as { text?: unknown; error?: unknown };
  // A window holds the file and can't say what it shows: the command fails rather than write the
  // file behind it.
  if (typeof read.error === 'string') throw new EditError(`${read.error} Run the command again.`);
  if (typeof read.text !== 'string') return null;
  return {
    text: read.text,
    apply: (next, agent) =>
      attempt(() => {
        const said = call(JSON.stringify({ apply: next, agent }));
        if (said === null || said === undefined) throw new Error('Redlines stopped answering.');
        const reply = JSON.parse(said) as { ok?: unknown; dropped?: unknown; error?: unknown };
        if (reply.ok !== true) {
          throw new Error(typeof reply.error === 'string' ? reply.error : 'It gave no answer.');
        }
        return { dropped: typeof reply.dropped === 'number' ? reply.dropped : 0 };
      }),
  };
}

function ioOf(host: Host): CliIo {
  const call = host.appCall?.bind(host);
  return {
    ...(call ? { openDocument: (path: string) => attempt(() => openInApp(call, path)) } : {}),
    readFile: (path) => decoded(path, () => host.readFile(path)),
    writeFile: async (path, text, mode) => host.writeFile(path, text, mode),
    stdout: (s) => host.stdout(s),
    stderr: (s) => host.stderr(s),
    now: () => new Date(host.nowMs()),
    realpath: async (path) => host.realpath(path),
    modeOf: async (path) => host.modeOf(path),
    canWrite: async (path) => host.canWrite(path),
    rename: async (from, to) => host.rename(from, to),
    remove: async (path) => host.remove(path),
    readStdin: () => decoded('Standard input', () => host.readStdin()),
    randomHex: (n) => host.randomHex(n),
    readBytes: (path, max) =>
      attempt(() => (max === undefined ? host.readBytes(path) : host.readBytes(path, max))),
    writeBytes: (path, bytes) => attempt(() => host.writeBytes(path, bytes)),
    importDocx: (bytes) => word().importDocx(bytes),
    exportDocx: (text, images, dialect) => word().exportDocx(text, images, dialect),
  };
}

/** Runs the command line and gives its exit code. A failure of the program itself is reported on
 * stderr as one line, with the code 70. */
async function redlinesMain(argv: string[]): Promise<number> {
  try {
    return await run(argv, ioOf(__host));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    __host.stderr(`redlines: ${reason}\n`);
    return 70;
  }
}

declare global {
  var redlinesMain: (argv: string[]) => Promise<number>;
}
globalThis.redlinesMain = redlinesMain;
