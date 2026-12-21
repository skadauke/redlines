// The files, the terminal and the clock of the machine the command line runs on.

import { randomBytes } from 'node:crypto';
import {
  access,
  chmod,
  constants,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { buffer } from 'node:stream/consumers';
import type { ReportEntry } from '@redlines/word';
import { notUtf8 } from './files.ts';
import type { CliIo } from './run.ts';

/** The text of `bytes`, which came from `source`. It is decoded so that writing it back gives the
 * same bytes (format §9.2): a byte order mark stays as U+FEFF, and bytes that aren't UTF-8 throw
 * instead of becoming U+FFFD. */
function decode(bytes: Uint8Array, source: string): string {
  try {
    return new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes);
  } catch {
    throw notUtf8(source);
  }
}

/** A reader that stops reading, as `head` does after its first line, closes the pipe. That is not
 * a failure of ours, so writing to it raises no error. A program that reads through a socket, as
 * Node's child processes do on macOS, can leave it as ENOTCONN instead of EPIPE. */
export function ignoreBrokenPipe(stream: NodeJS.EventEmitter): void {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE' && error.code !== 'ENOTCONN') throw error;
  });
}

export const nodeIo: CliIo = {
  readFile: async (path) => decode(await readFile(path), path),
  async writeFile(path, text, mode) {
    await writeFile(path, text, { encoding: 'utf8', mode });
    // The mode given to a new file is cut down by the umask; this sets it as it was asked.
    if (mode !== undefined) await chmod(path, mode);
  },
  realpath: (path) => realpath(path),
  modeOf: async (path) => (await stat(path)).mode & 0o7777,
  async canWrite(path) {
    try {
      await access(path, constants.W_OK);
      return true;
    } catch (error) {
      // Not being allowed to is an answer; a file that isn't there is not.
      if (['EACCES', 'EPERM', 'EROFS'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        return false;
      }
      throw error;
    }
  },
  rename: (from, to) => rename(from, to),
  remove: (path) => rm(path),
  readStdin: async () => decode(await buffer(process.stdin), 'Standard input'),
  stdout: (s) => {
    process.stdout.write(s);
  },
  stderr: (s) => {
    process.stderr.write(s);
  },
  now: () => new Date(),
  randomHex: (n) => randomBytes(n).toString('hex'),
  writeBytes: async (path, bytes) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  },
  readBytes: async (path, max) => {
    if (max !== undefined && (await stat(path)).size > max)
      throw new Error('the file is too large');
    return new Uint8Array(await readFile(path));
  },
  async importDocx(bytes) {
    const { importDocx } = await import('@redlines/word');
    const result = importDocx(bytes);
    const notes = result.report.entries.map((entry) => entry.message);
    return { markdown: result.markdown, notes, media: result.media };
  },
  async exportDocx(text, images, dialect) {
    // Loaded here and not in `run.ts`, so the program in the app, which has no Node, never holds it.
    const { exportDocx } = await import('@redlines/word');
    const report: ReportEntry[] = [];
    const bytes = await exportDocx(text, {
      report,
      ...(images ? { images } : {}),
      ...(dialect ? { dialect } : {}),
    });
    return { bytes, notes: report.map((entry) => entry.message) };
  },
};
