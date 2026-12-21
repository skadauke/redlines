// A read an agent couldn't make, inside what it may read: which file, and why as far as Redlines
// can tell, for a message that says what to do (design §8.6, Scope). The providers find the words
// of a refusal in their agent's event stream; this knows the paths and the causes, and nothing of
// an agent's events.

import type { AgentRequest, BlockedRead } from '@redlines/plugin-api';

/** What of a run decides what the agent may read: its scope, folder and the home folders. */
export type RunReach = Pick<
  AgentRequest,
  'scope' | 'folder' | 'documentPath' | 'homeRoots' | 'homeLinks'
>;

/** Whether `path` is inside `folder` by its name: absolute, never climbing out, and under it. */
function under(path: string, folder: string): boolean {
  if (!path.startsWith('/') || path.split('/').includes('..')) return false;
  return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);
}

/**
 * Whether a path the agent tried to read is inside what it may read at this scope: the document at
 * This document, its folder at This folder, and at This folder and my home folder the folders of
 * the home folder the host listed too. A refusal outside that is a limit doing its work.
 */
export function insideReach(path: string, run: RunReach): boolean {
  switch (run.scope) {
    case 'document':
      return run.documentPath !== undefined && path === run.documentPath;
    case 'folder':
      return run.folder !== undefined && under(path, run.folder);
    case 'everything':
      return (
        (run.folder !== undefined && under(path, run.folder)) ||
        (run.homeRoots ?? []).some((root) => under(path, root))
      );
  }
}

/** The folders macOS asks the person about before an app reads them (Files and Folders). */
const PROTECTED_AT_HOME = ['Desktop', 'Documents', 'Downloads'];

/**
 * The name of the folder macOS protects that `path` is in, or undefined: Desktop, Documents and
 * Downloads, iCloud Drive, a cloud folder (Dropbox, Google Drive, OneDrive, Box) and a removable or
 * network volume. The first read there makes macOS ask whether Redlines may read it, and a refusal
 * is `Operation not permitted`, whoever reads, because Redlines is the program responsible.
 *
 * A path through a link is the folder the link really leads to: `~/Documents`, a link into Dropbox,
 * is Dropbox as far as macOS is concerned (`links`, from the host, say where each leads).
 */
export function protectedFolder(
  path: string,
  links: readonly { from: string; to: string }[] = [],
): string | undefined {
  const parts = realPath(path, links).split('/');
  // /Users/<name>/<folder>/…
  if (parts[1] === 'Users' && parts[2] && parts[3] !== undefined) {
    if (PROTECTED_AT_HOME.includes(parts[3])) return parts[3];
  }
  const cloud = cloudFolder(path, links);
  if (cloud !== undefined) return cloud;
  if (parts[1] === 'Volumes' && parts[2]) return parts[2];
  return undefined;
}

/** The path a link in `links` really leads to, through the longest link it goes through. */
function realPath(path: string, links: readonly { from: string; to: string }[]): string {
  // The longest link the path goes through, so that a link inside a link is followed as far as it
  // is known.
  const through = links
    .filter((link) => under(path, link.from))
    .sort((one, other) => other.from.length - one.from.length)[0];
  return through === undefined ? path : through.to + path.slice(through.from.length);
}

/**
 * The cloud folder `path` is in, or undefined: `iCloud Drive`, or the folder's name in
 * `~/Library/CloudStorage` (`Dropbox`, `GoogleDrive-…`, `OneDrive-…`, `Box-Box`), where a file can
 * be online only, with its contents downloaded when it is first read.
 */
export function cloudFolder(
  path: string,
  links: readonly { from: string; to: string }[] = [],
): string | undefined {
  const parts = realPath(path, links).split('/');
  if (parts[1] !== 'Users' || !parts[2] || parts[3] !== 'Library') return undefined;
  if (parts[4] === 'Mobile Documents') return 'iCloud Drive';
  if (parts[4] === 'CloudStorage' && parts[5]) return parts[5];
  return undefined;
}

/**
 * How a read of a file that is online only fails when it can't be downloaded in time (#383): it
 * times out, the system gives up on it (`ECANCELED`), or the provider's file system says
 * `EDEADLK`, "Resource deadlock avoided", as Dropbox's and iCloud's do for a dataless file.
 */
const NOT_DOWNLOADED =
  /\bETIMEDOUT\b|\bEDEADLK\b|resource deadlock|\bECANCELED\b|operation cancell?ed|timed out/i;

/**
 * The agent's words with the file's path and name taken out: a word in a file or folder name
 * ("timeout-notes.md") is no reason (review of #2046, as `reasonOf` in the window does, #382).
 */
function withoutPath(words: string, path: string): string {
  const name = path.split('/').filter(Boolean).at(-1);
  let left = words.split(path).join(' ');
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  if (home) left = left.split(path.replace(home, '~')).join(' ');
  return name ? left.split(name).join(' ') : left;
}

/** Whether any part of a path is hidden: its name starts with a dot. */
function hidden(path: string): boolean {
  return path.split('/').some((part) => part.startsWith('.') && part !== '.' && part !== '..');
}

/**
 * Whether the scope leaves a file out on purpose: a hidden one, or one inside a hidden folder, and
 * an `.env` file by any name (`.env`, `.env.local`, `prod.env`).
 */
function leftOut(path: string): boolean {
  return hidden(path) || /\.env$/i.test(path);
}

/**
 * What the agent says of a read that failed for a reason that is no refusal: a file that isn't
 * there, a folder, one too large to read. Models look for paths that aren't there all the time, and
 * none of that is news.
 */
const NOT_A_REFUSAL =
  /does not exist|doesn['\u2019]?t exist|no such file|\bENOENT\b|\bEISDIR\b|is a directory|illegal operation on a directory|too large|too big|exceeds|maximum allowed|not a regular file|\bENAMETOOLONG\b/i;

/**
 * What a read that couldn't be made says when it was refused, or failed as a read of a file that
 * can't be had does (a cloud file that is downloading times out, a volume that is gone says so):
 * what Redlines can tell the person of, and no more.
 */
const A_FAILED_READ =
  /denied|not permitted|not allowed|refus|forbidden|blocked|not authori[sz]ed|unauthori[sz]ed|\bEPERM\b|\bEACCES\b|permission|outside|sandbox|\bEIO\b|i\/o error|\bETIMEDOUT\b|\bEDEADLK\b|\bECANCELED\b|timed out|timeout/i;

/** The most characters of a refusal's words that are kept. */
const WORDS = 200;

/** A refusal's words on one line, no longer than a line can hold. */
function oneLine(words: string): string {
  const line = words.replace(/\s+/g, ' ').trim();
  return line.length <= WORDS ? line : `${line.slice(0, WORDS - 1)}…`;
}

/**
 * What a refused read of `path` says, from the agent's own `words`, or undefined when it needs no
 * message: a read outside what the agent may read, which is a limit doing its work, a hidden file
 * or an `.env` file at This folder and my home folder, which that scope leaves out on purpose, and
 * a failure that is no refusal (a file that isn't there, a folder, one too large to read).
 */
export function blockedRead(path: string, words: string, run: RunReach): BlockedRead | undefined {
  if (!insideReach(path, run)) return undefined;
  if (run.scope === 'everything' && leftOut(path)) return undefined;
  // A file that isn't there, a folder, a file too large: an ordinary failure, and no news.
  if (NOT_A_REFUSAL.test(words)) return undefined;
  // `Operation not permitted` is macOS's privacy where it asks, and anything else is the agent's.
  const place = protectedFolder(path, run.homeLinks);
  if (/\b(?:EPERM|operation not permitted)\b/i.test(words) && place !== undefined) {
    return { path, cause: 'privacy', place };
  }
  if (/\b(?:EACCES|permission denied)\b/i.test(words)) return { path, cause: 'permission' };
  // The agent's own rules: Claude says "Permission to use Read has been denied", "Permission to
  // read <path> has been denied" and "denied by your permission settings", and when a mode, rules
  // or an organization's managed settings are the reason, says so.
  if (
    /permission to \S+( .*)? has been denied|denied by your permission settings|denied because .* (?:don't ask|dont ask) mode|permission rules?|managed settings/i.test(
      words,
    )
  ) {
    return { path, cause: 'settings' };
  }
  // A file in a cloud folder that timed out, or that the system gave up on, is most likely one that
  // isn't downloaded to the Mac: what to do is to download it, not to read the agent's words. After
  // the refusals above, which say what is really wrong, and never from a word in the file's name,
  // nor for the disk's own error.
  const cloud = cloudFolder(path, run.homeLinks);
  const said = withoutPath(words, path);
  if (cloud !== undefined && NOT_DOWNLOADED.test(said) && !/\bEIO\b|i\/o error/i.test(said)) {
    return { path, cause: 'cloud', place: cloud };
  }
  // What looks like no refusal and no failed read is not news.
  if (!A_FAILED_READ.test(words)) return undefined;
  return { path, cause: 'other', words: oneLine(words) };
}

/** The last part of a path. */
function baseName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

/** What the live line says when a read was refused: the file, in at most 40 characters. */
export function blockedStatus({ path }: BlockedRead): string {
  const line = `Couldn’t read ${baseName(path)}`;
  return line.length <= 40 ? line : `${line.slice(0, 39).trimEnd()}…`;
}

/**
 * The home folder and the folders of it a run at This folder and my home folder reads, or
 * undefined for any other run, and for one that was given nothing to name: such a run reads its
 * folder only.
 */
export function homeScope(
  request: Pick<AgentRequest, 'scope' | 'homeFolder' | 'homeRoots'>,
): { home: string; roots: readonly string[] } | undefined {
  const { scope, homeFolder: home, homeRoots: roots } = request;
  if (scope !== 'everything' || home === undefined || roots === undefined || roots.length === 0) {
    return undefined;
  }
  return { home, roots };
}
