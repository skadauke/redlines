#!/usr/bin/env node
// PR screenshots live on one branch, `pr-screenshots`, in a folder per PR (#1343). `gh` can't
// upload images, so a PR's pictures are pushed there with git plumbing and its body links them.
//
//   node scripts/pr-screenshots.mjs add [--folder <name>] <file>...
//   node scripts/pr-screenshots.mjs fold [--all] [--dry-run]
//
// `add` puts the files at `<folder>/<name>` (the folder is the current branch's name unless
// `--folder` says otherwise), pushes, and prints the link to put in the PR's body for each:
// `https://github.com/<repo>/blob/pr-screenshots/<folder>/<name>?raw=true`. It never touches the
// working tree or the index, and it never force-pushes: when another lane pushed first, it
// builds on theirs and tries again.
//
// `fold` folds the old branches, one per lane (`screenshots/<x>`, `screenshots-<x>`), into
// `pr-screenshots`, as `<x>/` and `screenshots-<x>/`. Each fold is a commit whose second parent is
// the old branch, so nothing in it is lost. It then rewrites the links in every issue, PR and
// comment to the folded branch's files, and deletes the old branches. An open Epic's lanes may
// still be pushing to theirs (`screenshots/e<n>-…` while `epic/<n>` exists): those wait for
// `--all`, which the Epic's close runs. `--dry-run` says what it would do and changes nothing.
// The bodies as they were are written to a file first (`fold` prints where), for an undo.
//
// No dependencies: plain Node 24, `git`, and the token from GITHUB_TOKEN, GH_TOKEN or `gh`.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const BRANCH = 'pr-screenshots';

// ---------------------------------------------------------------------------------------------
// Names and links: no git, no network, so the tests feed them strings.

/**
 * The folder an old screenshots branch folds into: `screenshots/<x>` → `<x>`, and any other name
 * (`screenshots-b3`) as it is. Null for a branch that isn't a screenshots branch.
 * @param {string} branch
 */
export function folderOf(branch) {
  if (branch.startsWith('screenshots/')) return branch.slice('screenshots/'.length) || null;
  if (branch.startsWith('screenshots-')) return branch;
  return null;
}

/**
 * The old branches `fold` leaves alone: an open Epic's (`screenshots/e<n>-…` while `epic/<n>`
 * exists), whose lanes may still push to them.
 * @param {string[]} branches @param {number[]} openEpics
 */
export function keptBranches(branches, openEpics) {
  return branches.filter((branch) =>
    openEpics.some((n) => branch.startsWith(`screenshots/e${n}-`)),
  );
}

/** @param {string} s */
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A body with every link to a file on the folded branches pointed at `pr-screenshots` instead:
 * `github.com/<repo>/blob|raw|tree/<branch>/<path>` and
 * `raw.githubusercontent.com/<repo>/[refs/heads/]<branch>/<path>`. The changed body, or null.
 * @param {string} body @param {string} repo @param {string[]} branches
 */
export function rewriteLinks(body, repo, branches) {
  let out = body;
  // Longest first, so that `screenshots/B2/` is never read as `screenshots/B` and a `2/` path.
  for (const branch of [...branches].sort((a, b) => b.length - a.length)) {
    const folder = folderOf(branch);
    if (!folder) continue;
    const name = literal(branch);
    const site = new RegExp(`(github\\.com/${literal(repo)}/(?:blob|raw|tree)/)${name}/`, 'g');
    const raw = new RegExp(
      `(raw\\.githubusercontent\\.com/${literal(repo)}/)(?:refs/heads/)?${name}/`,
      'g',
    );
    out = out.replace(site, `$1${BRANCH}/${folder}/`).replace(raw, `$1${BRANCH}/${folder}/`);
  }
  return out === body ? null : out;
}

/**
 * The link to a file on `pr-screenshots`, as a PR's body shows it.
 * @param {string} repo @param {string} folder @param {string} name
 */
export function linkOf(repo, folder, name) {
  const path = [...folder.split('/'), name].map(encodeURIComponent).join('/');
  return `https://github.com/${repo}/blob/${BRANCH}/${path}?raw=true`;
}

// ---------------------------------------------------------------------------------------------
// Git

/** @param {string[]} args @param {{ input?: string, env?: NodeJS.ProcessEnv }} [options] */
function git(args, options = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    input: options.input,
    env: options.env ?? process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

/** The remote's branches under these patterns, as { name, sha }. @param {string[]} patterns */
function remoteBranches(patterns) {
  const out = git(['ls-remote', 'origin', ...patterns.map((p) => `refs/heads/${p}`)]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha = '', ref = ''] = line.split('\t');
      return { name: ref.replace(/^refs\/heads\//, ''), sha };
    });
}

/** The tip of `pr-screenshots` on the remote, fetched, or null when there is none yet. */
function fetchTip() {
  const [tip] = remoteBranches([BRANCH]);
  if (!tip) return null;
  git(['fetch', '--quiet', 'origin', `refs/heads/${BRANCH}`]);
  return tip.sha;
}

/**
 * A tree: `base`'s, with these files written over it.
 * @param {string | null} base @param {{ mode: string, sha: string, path: string }[]} files
 */
function treeWith(base, files) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-screenshots-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') };
    if (base) git(['read-tree', base], { env });
    else git(['read-tree', '--empty'], { env });
    const info = files.map((f) => `${f.mode} ${f.sha}\t${f.path}\n`).join('');
    git(['update-index', '--add', '--index-info'], { env, input: info });
    return git(['write-tree'], { env });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} tree @param {string[]} parents @param {string} message */
function commit(tree, parents, message) {
  return git(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message]);
}

/** Pushes a commit to `pr-screenshots`, never forced; false when the remote moved first. */
function push(/** @type {string} */ sha) {
  try {
    git(['push', '--quiet', 'origin', `${sha}:refs/heads/${BRANCH}`]);
    return true;
  } catch (error) {
    const text = String(/** @type {{ stderr?: unknown }} */ (error).stderr ?? error);
    if (/rejected|non-fast-forward|fetch first/i.test(text)) return false;
    throw error;
  }
}

/** The repository's owner/name, from `--repo`, GITHUB_REPOSITORY or the origin's URL. */
function repoOf(/** @type {string | null} */ given) {
  if (given) return given;
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = git(['remote', 'get-url', 'origin']);
  const match = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url);
  if (!match?.[1]) throw new Error(`can't read owner/name from the origin, ${url}: pass --repo`);
  return match[1];
}

// ---------------------------------------------------------------------------------------------
// GitHub

function token() {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return env;
  return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
}

/**
 * @param {string} url @param {RequestInit} [init]
 * @returns {Promise<{ body: unknown, link: string }>}
 */
async function api(url, init = {}) {
  const full = url.startsWith('https://') ? url : `https://api.github.com${url}`;
  const res = await globalThis.fetch(full, {
    ...init,
    headers: {
      authorization: `Bearer ${token()}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'pr-screenshots',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${full}\n${await res.text()}`);
  return {
    body: res.status === 204 ? null : /** @type {unknown} */ (await res.json()),
    link: res.headers.get('link') ?? '',
  };
}

/** @param {string} path @returns {Promise<{ id: number, number?: number, body: string | null, html_url: string }[]>} */
async function every(path) {
  /** @type {{ id: number, number?: number, body: string | null, html_url: string }[]} */
  const out = [];
  /** @type {string | undefined} */
  let url = path;
  while (url) {
    const { body, link } = await api(url);
    out.push(.../** @type {typeof out} */ (body));
    url = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Commands

/** @param {string[]} files @param {string | null} folder @param {string} repo */
function add(files, folder, repo) {
  const into = folder ?? git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!into || into === 'HEAD') throw new Error('no branch checked out: pass --folder <name>');
  if (!files.length) throw new Error('usage: pr-screenshots.mjs add [--folder <name>] <file>...');
  const blobs = files.map((file) => ({
    mode: '100644',
    sha: git(['hash-object', '-w', '--', file]),
    path: `${into}/${basename(file)}`,
  }));
  for (let attempt = 0; attempt < 5; attempt++) {
    const tip = fetchTip();
    const tree = treeWith(tip, blobs);
    const sha = commit(tree, tip ? [tip] : [], `Screenshots: ${into}`);
    if (push(sha)) {
      for (const file of files) process.stdout.write(`${linkOf(repo, into, basename(file))}\n`);
      return;
    }
  }
  throw new Error(`${BRANCH} kept moving: try again`);
}

/** @param {{ all: boolean, dryRun: boolean, repo: string }} options */
async function fold({ all, dryRun, repo }) {
  const old = remoteBranches(['screenshots/*', 'screenshots-*']);
  const epics = remoteBranches(['epic/*'])
    .map((b) => Number(b.name.slice('epic/'.length)))
    .filter(Number.isInteger);
  const kept = new Set(
    all
      ? []
      : keptBranches(
          old.map((b) => b.name),
          epics,
        ),
  );
  const folding = old.filter((b) => !kept.has(b.name) && folderOf(b.name));
  for (const name of kept) process.stderr.write(`kept for its open Epic: ${name}\n`);
  if (!folding.length) {
    process.stderr.write('nothing to fold\n');
    return;
  }

  // 1. The branches, each a commit on pr-screenshots with the old tip as its second parent.
  git(['fetch', '--quiet', 'origin', ...folding.map((b) => `refs/heads/${b.name}`)]);
  for (let attempt = 0; ; attempt++) {
    const tip = fetchTip();
    let head = tip;
    for (const branch of folding) {
      const folder = /** @type {string} */ (folderOf(branch.name));
      const files = git(['ls-tree', '-r', '-z', branch.sha])
        .split('\0')
        .filter(Boolean)
        .map((entry) => {
          const [meta = '', path = ''] = entry.split('\t');
          const [mode = '', , sha = ''] = meta.split(' ');
          return { mode, sha, path: `${folder}/${path}` };
        });
      const tree = treeWith(head, files);
      head = commit(tree, head ? [head, branch.sha] : [branch.sha], `Fold ${branch.name}`);
      process.stderr.write(`folded ${branch.name} into ${folder}/ (${files.length} files)\n`);
    }
    if (dryRun || head === tip) break;
    if (push(/** @type {string} */ (head))) break;
    if (attempt === 4) throw new Error(`${BRANCH} kept moving: try again`);
  }

  // 2. The links, in every issue, PR and comment.
  const names = folding.map((b) => b.name);
  const sources = [
    { kind: 'issue', list: `/repos/${repo}/issues?state=all&per_page=100`, edit: 'issues' },
    {
      kind: 'comment',
      list: `/repos/${repo}/issues/comments?per_page=100`,
      edit: 'issues/comments',
    },
    {
      kind: 'review comment',
      list: `/repos/${repo}/pulls/comments?per_page=100`,
      edit: 'pulls/comments',
    },
  ];
  /** @type {{ kind: string, url: string, path: string, before: string, after: string }[]} */
  const edits = [];
  for (const source of sources) {
    for (const item of await every(source.list)) {
      const after = item.body ? rewriteLinks(item.body, repo, names) : null;
      if (after === null || item.body === null) continue;
      const id = source.kind === 'issue' ? item.number : item.id;
      edits.push({
        kind: source.kind,
        url: item.html_url,
        path: `/repos/${repo}/${source.edit}/${id}`,
        before: item.body,
        after,
      });
    }
  }
  const backup = join(tmpdir(), `pr-screenshots-bodies-${Date.now()}.json`);
  writeFileSync(backup, JSON.stringify(edits, null, 2));
  process.stderr.write(
    `${edits.length} bodies link the folded branches; as they were: ${backup}\n`,
  );
  for (const edit of edits) {
    process.stderr.write(`${dryRun ? 'would rewrite' : 'rewrite'} ${edit.kind} ${edit.url}\n`);
    if (!dryRun) {
      await api(edit.path, { method: 'PATCH', body: JSON.stringify({ body: edit.after }) });
    }
  }

  // 3. The old branches, each only if it is still the tip that was folded.
  for (const branch of folding) {
    if (dryRun) {
      process.stderr.write(`would delete ${branch.name}\n`);
      continue;
    }
    const ref = `/repos/${repo}/git/ref/heads/${branch.name.split('/').map(encodeURIComponent).join('/')}`;
    const { body } = await api(ref);
    const now = /** @type {{ object: { sha: string } }} */ (body).object.sha;
    if (now !== branch.sha) {
      process.stderr.write(`kept ${branch.name}: it moved after the fold; fold again\n`);
      continue;
    }
    await api(ref.replace('/git/ref/', '/git/refs/'), { method: 'DELETE' });
    process.stderr.write(`deleted ${branch.name}\n`);
  }
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  /** @type {{ command: string, files: string[], folder: string | null, all: boolean, dryRun: boolean, repo: string | null }} */
  const args = {
    command: command ?? '',
    files: [],
    folder: null,
    all: false,
    dryRun: false,
    repo: null,
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? '';
    if (arg === '--folder') args.folder = rest[++i] ?? null;
    else if (arg === '--repo') args.repo = rest[++i] ?? null;
    else if (arg === '--all') args.all = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else args.files.push(arg);
  }
  if (args.command !== 'add' && args.command !== 'fold') {
    throw new Error(
      'usage: pr-screenshots.mjs add [--folder <name>] <file>... | fold [--all] [--dry-run]',
    );
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repo = repoOf(args.repo);
  if (args.command === 'add') add(args.files, args.folder, repo);
  else await fold({ all: args.all, dryRun: args.dryRun, repo });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
