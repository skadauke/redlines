// What a file keeps and loses of its identity on disk when it is renamed, moved, copied, saved or
// checked out (#1592, docs/research/chat-identity.md). A chat is found again by the file it is
// about, and a path is the one thing a rename in Finder changes: this prints, for each thing that
// happens to a document, whether the file's device and inode (what a macOS bookmark and the file
// resource identifier stand on, on APFS) and its birth time are still those of the file the chat
// was made for, and whether the old path still holds a file.
//
//   node apps/desktop/scripts/file-identity-check.ts [folder]
//
// It works in a fresh folder under the system's temp folder (or `folder`, which must be empty or
// absent, to try another volume: a move to it is the cross-volume case), and removes what it made.
// Node 24 or later (it runs the TypeScript as it is); `git` on the PATH for the checkout rows. It
// reads nothing else.

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

interface Identity {
  dev: number;
  ino: number;
  birth: number;
}

const id = (path: string): Identity => {
  const { dev, ino, birthtimeMs } = statSync(path, { bigint: false });
  return { dev, ino, birth: Math.round(birthtimeMs) };
};
const same = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;
/** The inode and the birth time, which do not depend on the device number a volume is mounted as. */
const sameBorn = (a: Identity, b: Identity) => a.ino === b.ino && a.birth === b.birth;

const root = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'redlines-identity-'));
mkdirSync(root, { recursive: true });
const rows: Record<string, string>[] = [];

/** Runs `change` on a fresh document and records what became of its identity. */
function row(what: string, change: (folder: string, path: string) => string | null): void {
  const folder = mkdtempSync(join(root, 'case-'));
  const path = join(folder, 'plan.md');
  writeFileSync(path, '# Plan\n\nThe importer ships in April.\n');
  const before = id(path);
  const after = change(folder, path);
  const found = after && existsSync(after) ? id(after) : null;
  const old = existsSync(path) ? id(path) : null;
  rows.push({
    what,
    'same file at the new path': found === null ? 'no file' : same(before, found) ? 'yes' : 'NO',
    'inode and birth time kept':
      found === null ? 'no file' : sameBorn(before, found) ? 'yes' : 'NO',
    'old path still a file':
      old === null ? 'no' : same(before, old) ? 'yes, the same' : 'yes, another',
  });
}

row('renamed in Finder (same folder)', (folder, path) => {
  const next = join(folder, 'plan v2.md');
  renameSync(path, next);
  return next;
});
row('moved to another folder (same volume)', (folder, path) => {
  mkdirSync(join(folder, 'archive'));
  const next = join(folder, 'archive', 'plan.md');
  renameSync(path, next);
  return next;
});
row('duplicated (Finder copy, cp)', (folder, path) => {
  const next = join(folder, 'plan copy.md');
  copyFileSync(path, next);
  return next;
});
row('saved in place (an editor that writes the open file)', (_folder, path) => {
  const fd = openSync(path, 'r+');
  writeSync(fd, '# Plan\n\nThe importer ships in May.\n');
  closeSync(fd);
  return path;
});
row(
  'saved atomically (write a temp file, rename it over: Redlines, the CLI, most editors)',
  (folder, path) => {
    const temp = join(folder, '.plan.md.tmp');
    writeFileSync(temp, '# Plan\n\nThe importer ships in May.\n');
    renameSync(temp, path);
    return path;
  },
);
row('deleted and written again (a sync client or a script)', (_folder, path) => {
  const text = readFileSync(path, 'utf8');
  unlinkSync(path);
  writeFileSync(path, text);
  return path;
});
row('renamed, then saved atomically (two things between two looks)', (folder, path) => {
  const next = join(folder, 'plan v2.md');
  renameSync(path, next);
  const temp = join(folder, '.plan.tmp');
  writeFileSync(temp, '# Plan\n\nNew.\n');
  renameSync(temp, next);
  return next;
});

try {
  const repo = mkdtempSync(join(root, 'git-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.email', 'a@example.test');
  git('config', 'user.name', 'A');
  const path = join(repo, 'plan.md');
  writeFileSync(path, '# Plan\n\nOne.\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  const before = id(path);
  writeFileSync(path, '# Plan\n\nTwo.\n');
  git('checkout', '--', 'plan.md');
  const after = id(path);
  rows.push({
    what: 'git checkout -- plan.md (after an edit)',
    'same file at the new path': same(before, after) ? 'yes' : 'NO',
    'inode and birth time kept': sameBorn(before, after) ? 'yes' : 'NO',
    'old path still a file': 'yes, the same path',
  });
  const moved = join(repo, 'plan-renamed.md');
  const beforeMove = id(path);
  git('mv', 'plan.md', 'plan-renamed.md');
  rows.push({
    what: 'git mv',
    'same file at the new path': same(beforeMove, id(moved)) ? 'yes' : 'NO',
    'inode and birth time kept': sameBorn(beforeMove, id(moved)) ? 'yes' : 'NO',
    'old path still a file': existsSync(path) ? 'yes' : 'no',
  });
} catch (error) {
  rows.push({ what: `git rows skipped: ${String(error).split('\n')[0]}` });
}

console.table(rows);
if (process.argv[2] === undefined) rmSync(root, { recursive: true, force: true });
