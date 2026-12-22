#!/usr/bin/env node
// Which open pull requests change the same file (#2238): before a lane starts, it is told where
// another lane already works, and the hot files, where Epic #1899's conflicts were, come first.
//
//   node scripts/pr-overlap.mjs --base epic/2199 [--repo owner/name] [--json] [--fail-on-hot]
//                               [--hot <path>]… [--verify]
//
// For each pair of open pull requests against the base that change the same file, it says which
// file, each one's branch (its lane), whether each is a draft, and how close their changes come in
// the base file, from the lines each diff changes (the `-` lines of its hunks, and the place a run
// of `+` lines goes in; never the hunk's three lines of context):
//
// - `overlap`: the changes touch, with no unchanged line of the base between them, which is where
//   `git merge` stops with a conflict (two changes to one line, to neighbouring lines, or an
//   insertion beside a changed line or at the same place as another);
// - `near`: within NEAR lines of each other, which merges but is worth a look;
// - `apart`: the same file, further apart.
//
// For each pull request it also says how many commits it is behind the base, whether GitHub finds
// it in conflict with the base now, and the pairs whose file the base changed since either branched
// off are marked: their line numbers are of different versions of the file, and may not line up.
//
// Hot files first, then the closest pairs, then by file. `--json` prints the same as data.
// `--verify` checks each pair against git: it fetches both heads and runs `git merge-tree` on them,
// and says whether git conflicts in that file (from a checkout of the repository).
//
// It exits 0 whatever it finds; 1 with `--fail-on-hot` when two pull requests change a hot file
// near or over each other; 2 when it can't read GitHub, the base is no branch, or an argument is
// wrong. A file deleted is the whole file; a file renamed with no change in it touches no line of
// its old path (git carries edits across a rename), and its new path is the whole file; a diff that
// GitHub gives without its text (a large one) is the whole file. The files API stops at 3,000 files
// a pull request: one that reaches it is said to.
//
// The data comes from `gh`: the list of open pull requests, each one's files from the paged API
// (`gh pr view --json files` stops at 100), whether it merges with the base from the pull
// request's own API, and its distance from the base from the compare API.
// No dependencies: plain Node.

import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/**
 * The hot files, each with where it is named: the six files of the conflicts Epic #1899's
 * re-merges hit (its merge-queue postmortem: design.md 9, the export lists 8, decorations.ts 5,
 * formatting.ts 4, widen.ts 3, main.ts 3), which #2134 splits, and the two more that #2238 names.
 * A pattern ending in `/` is every file under it, for the files #2134's splits make out of one; a
 * `*` is any one folder's name.
 */
export const HOT = [
  'docs/design.md', // postmortem, #2134
  'docs/design/', // #2134's split of it
  'packages/*/src/index.ts', // postmortem, #2134: the packages' export lists
  'plugins/*/src/index.ts', // the plugins' export lists, as the packages'
  'packages/editor/src/tracked/decorations.ts', // postmortem
  'packages/format/src/formatting.ts', // postmortem
  'packages/format/src/widen.ts', // postmortem, #2134, #2238
  'packages/format/src/widen/', // #2134's split of it
  'apps/desktop/src/main.ts', // postmortem
  'packages/format/src/track.ts', // #2238
  'packages/editor/src/blocks/edits.ts', // #2238
];

/** How many lines apart two changes may be and still be `near`. */
export const NEAR = 3;

/** The files API's limit of files a pull request. */
const FILES_LIMIT = 3000;

/**
 * Whether `path` is a hot file by `patterns`: a path, a folder (ending in `/`) and all under it,
 * or a path where `*` is one folder's name.
 * @param {string} path
 * @param {readonly string[]} patterns
 */
export function isHot(path, patterns = HOT) {
  return patterns.some((p) => {
    if (p.endsWith('/')) return path.startsWith(p);
    if (!p.includes('*')) return path === p;
    const parts = p.split('/');
    const names = path.split('/');
    return (
      parts.length === names.length && parts.every((part, i) => part === '*' || part === names[i])
    );
  });
}

/**
 * @typedef {{ from: number, to: number }} Span A change in the base file, between line
 *   boundaries: boundary k is between line k and line k + 1 (0 is the file's start). A change of
 *   lines a to b is `{ from: a - 1, to: b }`; lines inserted after line k are `{ from: k, to: k }`.
 * @typedef {{ spans: Span[], how: string }} Change What a pull request does to one path.
 * @typedef {{ filename: string, status?: string, previous_filename?: string, patch?: string }}
 *   PullFile One file of a pull request, as GitHub's files API gives it.
 * @typedef {{ number: number, title: string, branch: string, draft: boolean, url?: string,
 *   head: string, files: number, behind: number | null, conflicting: boolean | null,
 *   drifted: Set<string>, changes: Map<string, Change> }} Pull An open pull request: `behind`
 *   is how many commits the base has that it hasn't, `conflicting` whether GitHub finds it in
 *   conflict with the base now (null: not known yet), `drifted` the files the base changed since
 *   it branched off.
 * @typedef {{ number: number, branch: string, draft: boolean, title: string, how: string,
 *   lines: string[] }} Side One pull request of a pair.
 * @typedef {'overlap' | 'near' | 'apart'} Closeness
 * @typedef {{ file: string, hot: boolean, lines: Closeness, meet: string[], drift: boolean,
 *   a: Side, b: Side, git?: 'conflict' | 'clean' | 'not checked' }} Pair Two pull requests that
 *   change the same file.
 * @typedef {{ base: string, repo: string | null, json: boolean, failOnHot: boolean,
 *   verify: boolean, hot: string[] }} Args
 * @typedef {(args: string[]) => string} Gh Runs `gh` with `args` and gives what it prints.
 * @typedef {(args: string[]) => { status: number, out: string }} Git Runs `git` with `args`.
 */

/** A whole file. @type {Span} */
const WHOLE = { from: 0, to: Number.POSITIVE_INFINITY };

/**
 * What a diff changes in the base file, from its hunks' lines: each run of `-` lines, with the
 * `+` lines beside it, is the span of those lines; a run of `+` lines alone is the place it goes
 * in, as low as it could as well go, which is where git's merge puts it. Context lines are no
 * change. Null when the diff has no text to read.
 * @param {string | undefined | null} patch
 * @returns {Span[] | null}
 */
export function changedSpans(patch) {
  if (patch === undefined || patch === null) return null;
  /** @type {Span[]} */
  const spans = [];
  for (const hunk of hunksOf(patch)) {
    /** The base file's lines the hunk shows, by number. @type {Map<number, string>} */
    const base = new Map();
    let line = hunk.start;
    for (const { sign, text } of hunk.lines) {
      if (sign === '+') continue;
      base.set(line, text);
      line++;
    }
    line = hunk.start;
    for (let i = 0; i < hunk.lines.length;) {
      const sign = hunk.lines[i]?.sign;
      if (sign === ' ') {
        line++;
        i++;
        continue;
      }
      // A run of changed lines: its `-` lines, and the `+` lines among them.
      const from = line - 1;
      /** @type {string[]} */
      const added = [];
      let removed = 0;
      for (; i < hunk.lines.length && hunk.lines[i]?.sign !== ' '; i++) {
        const entry = hunk.lines[i];
        if (entry?.sign === '-') removed++;
        else if (entry) added.push(entry.text);
      }
      line += removed;
      spans.push(removed ? { from, to: line - 1 } : slide(from, added, base));
    }
  }
  return spans;
}

/**
 * Where git's merge puts lines inserted after base line `at`: as far down as they can as well go,
 * while the base line after them is their first, each time with the lines turned round by one.
 * A diff may show them higher (GitHub's does, by the lines' indents), but where git's merge
 * conflicts is where they go down to: #2168's entries in refusals.ts, shown after a `],`, conflict
 * with #2243's change of the line after the next `[`.
 * @param {number} at
 * @param {string[]} added
 * @param {Map<number, string>} base
 * @returns {Span}
 */
function slide(at, added, base) {
  let to = at;
  let lines = [...added];
  while (lines.length && base.get(to + 1) === lines[0]) {
    lines = [...lines.slice(1), base.get(to + 1) ?? ''];
    to++;
  }
  return { from: to, to };
}

/**
 * A patch's hunks: each one's first line of the base file and its lines, by sign.
 * @param {string} patch
 * @returns {{ start: number, lines: { sign: string, text: string }[] }[]}
 */
function hunksOf(patch) {
  /** @type {{ start: number, lines: { sign: string, text: string }[] }[]} */
  const hunks = [];
  for (const text of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(text);
    if (header) {
      // `-a,0`: no line of the base is in the hunk, and what it adds goes after line a.
      const start = Number(header[1]);
      hunks.push({ start: header[2] === '0' ? start + 1 : start, lines: [] });
      continue;
    }
    const sign = text[0];
    // `\ No newline at end of file` is no line.
    if (sign === '+' || sign === '-' || sign === ' ') {
      hunks.at(-1)?.lines.push({ sign, text: text.slice(1) });
    }
  }
  return hunks;
}

/**
 * How close two changes of one file come: `overlap` where they share a boundary (no unchanged
 * line between them, where git's merge conflicts), `near` within `near` lines, else `apart`; and
 * where, as the lines they take together.
 * @param {Span[]} a
 * @param {Span[]} b
 * @returns {{ lines: Closeness, meet: Span[] }}
 */
export function closeness(a, b, near = NEAR) {
  /** @type {Span[]} */
  const overlap = [];
  /** @type {Span[]} */
  const close = [];
  for (const x of a) {
    for (const y of b) {
      const gap = Math.max(x.from - y.to, y.from - x.to);
      const both = { from: Math.min(x.from, y.from), to: Math.max(x.to, y.to) };
      if (gap <= 0) overlap.push(both);
      else if (gap <= near) close.push(both);
    }
  }
  if (overlap.length) return { lines: 'overlap', meet: overlap };
  if (close.length) return { lines: 'near', meet: close };
  return { lines: 'apart', meet: [] };
}

/**
 * What a pull request changes, by path.
 * @param {PullFile[]} files
 * @returns {Map<string, Change>}
 */
export function changesOf(files) {
  /** @type {Map<string, Change>} */
  const changes = new Map();
  for (const file of files) {
    const read = changedSpans(file.patch);
    if (file.status === 'removed') {
      changes.set(file.filename, { spans: [WHOLE], how: 'deleted' });
    } else if (file.status === 'renamed' && file.previous_filename) {
      // The old path's lines are the base file's; git carries the other side's edits across the
      // rename, so a rename with no change in it touches none of them.
      changes.set(file.previous_filename, {
        spans: read ?? [],
        how: `renamed to ${file.filename}`,
      });
      changes.set(file.filename, { spans: [WHOLE], how: `renamed from ${file.previous_filename}` });
    } else if (file.status === 'added') {
      changes.set(file.filename, { spans: [WHOLE], how: 'added' });
    } else {
      changes.set(file.filename, {
        spans: read ?? [WHOLE],
        how: read ? 'changed' : 'changed (no diff text)',
      });
    }
  }
  return changes;
}

/**
 * A span as the lines of the base it takes: `12-40`, `12`, `after 12`, or `the whole file`.
 * @param {Span} s
 */
const spanText = (s) =>
  s.to === Number.POSITIVE_INFINITY
    ? 'the whole file'
    : s.from === s.to
      ? `after ${s.from}`
      : s.from + 1 === s.to
        ? `${s.to}`
        : `${s.from + 1}-${s.to}`;

/** The order of closeness, closest first. @type {Record<Closeness, number>} */
const RANK = { overlap: 0, near: 1, apart: 2 };

/**
 * Every pair of pull requests that change the same file, hot files first, then the closest, then
 * by file and by number.
 * @param {Pull[]} prs
 * @param {readonly string[]} hot
 * @returns {Pair[]}
 */
export function overlaps(prs, hot = HOT) {
  /** @type {Pair[]} */
  const pairs = [];
  const sorted = [...prs].sort((a, b) => a.number - b.number);
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      if (!a || !b) continue;
      for (const [path, x] of a.changes) {
        const y = b.changes.get(path);
        if (!y) continue;
        const { lines, meet } = closeness(x.spans, y.spans);
        pairs.push({
          file: path,
          hot: isHot(path, hot),
          lines,
          meet: meet.map(spanText),
          drift: a.drifted.has(path) || b.drifted.has(path),
          a: side(a, x),
          b: side(b, y),
        });
      }
    }
  }
  return pairs.sort(
    (p, q) =>
      Number(q.hot) - Number(p.hot) ||
      RANK[p.lines] - RANK[q.lines] ||
      p.file.localeCompare(q.file) ||
      p.a.number - q.a.number ||
      p.b.number - q.b.number,
  );
}

/**
 * @param {Pull} pr
 * @param {Change} change
 * @returns {Side}
 */
function side(pr, change) {
  return {
    number: pr.number,
    branch: pr.branch,
    draft: pr.draft,
    title: pr.title,
    how: change.how,
    lines: change.spans.length ? change.spans.map(spanText) : ['none'],
  };
}

/**
 * Text from GitHub, safe to print to a terminal: no control characters, so that no escape
 * sequence in a branch name, a title or a path reaches it.
 * @param {string} text
 */
// eslint-disable-next-line no-control-regex
export const printable = (text) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

/**
 * The pairs as lines for a person.
 * @param {Pair[]} pairs
 * @param {Pull[]} prs
 * @param {string} base
 */
export function report(pairs, prs, base) {
  /** @type {string[]} */
  const out = [];
  const hot = pairs.filter((p) => p.hot).length;
  const count = (/** @type {Closeness} */ kind) => pairs.filter((p) => p.lines === kind).length;
  out.push(
    `${prs.length} open pull ${prs.length === 1 ? 'request' : 'requests'} against ${printable(base)}; ` +
      `${pairs.length} ${pairs.length === 1 ? 'pair changes' : 'pairs change'} the same file ` +
      `(${hot} a hot file): ${count('overlap')} overlap, ${count('near')} near, ${count('apart')} apart.`,
  );
  out.push('');
  for (const pr of [...prs].sort((a, b) => a.number - b.number)) {
    const behind = pr.behind === null ? 'behind by ?' : `${pr.behind} behind`;
    const conflicting =
      pr.conflicting === null ? 'unknown' : pr.conflicting ? 'CONFLICTS' : 'merges';
    const many = pr.files >= FILES_LIMIT ? `, ${FILES_LIMIT}+ files: the API stops there` : '';
    out.push(
      `#${pr.number} ${printable(pr.branch)} (${pr.draft ? 'draft' : 'ready'}): ${behind} the base, ${conflicting} with it now${many}`,
    );
  }
  const who = (/** @type {Side} */ s) =>
    `#${s.number} ${printable(s.branch)} (${s.draft ? 'draft' : 'ready'})`;
  for (const p of pairs) {
    out.push('');
    const where =
      p.lines === 'overlap'
        ? `OVERLAP at ${p.meet.join(', ')}`
        : p.lines === 'near'
          ? `near (within ${NEAR} lines) at ${p.meet.join(', ')}`
          : 'apart';
    const drift = p.drift
      ? '; the base changed this file since one branched off: numbers may not line up'
      : '';
    const git = p.git ? `; git: ${p.git}` : '';
    out.push(`${p.hot ? 'HOT ' : ''}${printable(p.file)}: ${where}${drift}${git}`);
    for (const s of [p.a, p.b]) {
      out.push(`  ${who(s)}: ${printable(s.how)}, lines ${s.lines.join(', ')}`);
    }
  }
  return out.join('\n');
}

/**
 * JSON's value, of a type the caller says.
 * @param {string} text
 * @returns {unknown}
 */
const parseJson = (text) => JSON.parse(text);

/**
 * Waits `ms` milliseconds, holding the thread: the script asks one thing at a time.
 * @param {number} ms
 */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Reads the open pull requests against `base`, their files and their distance from the base,
 * through `gh`. Throws when the base is no branch.
 * @param {Gh} gh
 * @param {string} repo
 * @param {string} base
 * @returns {Pull[]}
 */
export function readPulls(gh, repo, base) {
  try {
    gh(['api', `repos/${repo}/branches/${encodeURIComponent(base)}`, '--jq', '.name']);
  } catch {
    throw new Error(`${base} is no branch of ${repo}`);
  }
  const list = gh([
    'pr',
    'list',
    '--repo',
    repo,
    '--base',
    base,
    '--state',
    'open',
    '--limit',
    '1000',
    '--json',
    'number,title,headRefName,headRefOid,isDraft,url',
  ]);
  const listed =
    /** @type {{ number: number, title: string, headRefName: string, headRefOid: string, isDraft: boolean, url: string }[]} */ (
      parseJson(list)
    );
  return listed.map((pr) => {
    // One JSON object a line, every page: `gh pr view --json files` stops at 100 files.
    const lines = gh([
      'api',
      '--paginate',
      `repos/${repo}/pulls/${pr.number}/files?per_page=100`,
      '--jq',
      '.[] | {filename, status, previous_filename, patch}',
    ]);
    const files = lines
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => /** @type {PullFile} */ (parseJson(line)));
    // What the base has that the head hasn't: how far behind, and which files changed meanwhile.
    const compare = /** @type {{ ahead_by?: number, files?: { filename: string }[] }} */ (
      parseJson(
        gh([
          'api',
          `repos/${repo}/compare/${pr.headRefOid}...${encodeURIComponent(base)}`,
          '--jq',
          '{ahead_by, files: [.files[]? | {filename}]}',
        ]),
      )
    );
    // The list's `mergeable` is UNKNOWN until GitHub works it out; asking for the one pull
    // request starts that, and says null while it works: asked again after a pause, twice.
    const ask = () =>
      /** @type {{ mergeable: boolean | null }} */ (
        parseJson(gh(['api', `repos/${repo}/pulls/${pr.number}`, '--jq', '{mergeable}']))
      );
    let one = ask();
    for (let tries = 0; one.mergeable === null && tries < 2; tries++) {
      pause(3000);
      one = ask();
    }
    return {
      number: pr.number,
      title: pr.title,
      branch: pr.headRefName,
      draft: pr.isDraft,
      url: pr.url,
      head: pr.headRefOid,
      files: files.length,
      behind: compare.ahead_by ?? null,
      conflicting: one.mergeable === null ? null : !one.mergeable,
      drifted: new Set((compare.files ?? []).map((f) => f.filename)),
      changes: changesOf(files),
    };
  });
}

/**
 * Asks git, for each pair, whether a merge of the two heads conflicts in its file: both heads are
 * fetched (`git fetch <remote> <sha>`, which writes no branch), and `git merge-tree` merges them in
 * memory, from the commit they share.
 * @param {Pair[]} pairs
 * @param {Pull[]} prs
 * @param {Git} git
 */
export function verify(pairs, prs, git, remote = 'origin') {
  const heads = new Map(prs.map((pr) => [pr.number, pr.head]));
  const fetched = new Set();
  /** @type {Map<string, Set<string>>} */
  const conflicts = new Map();
  for (const pair of pairs) {
    const a = heads.get(pair.a.number);
    const b = heads.get(pair.b.number);
    if (!a || !b) continue;
    for (const sha of [a, b]) {
      if (fetched.has(sha)) continue;
      git(['fetch', '--quiet', remote, sha]);
      fetched.add(sha);
    }
    const key = `${a} ${b}`;
    let files = conflicts.get(key);
    if (!files) {
      const merged = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', a, b]);
      // Exit 1 is a conflict: the tree's id, then the conflicted files, a line each.
      files = new Set(merged.status === 1 ? merged.out.split('\n').slice(1).filter(Boolean) : []);
      conflicts.set(key, files);
    }
    pair.git = files.has(pair.file) ? 'conflict' : 'clean';
  }
}

/**
 * @param {string[]} argv
 * @returns {Args}
 */
export function parseArgs(argv) {
  /** @type {Omit<Args, 'base'> & { base: string | null }} */
  const args = {
    base: null,
    repo: null,
    json: false,
    failOnHot: false,
    verify: false,
    hot: [...HOT],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--fail-on-hot') args.failOnHot = true;
    else if (arg === '--verify') args.verify = true;
    else if (arg === '--base' || arg === '--repo' || arg === '--hot') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      if (arg === '--hot') args.hot.push(value);
      else if (arg === '--base') args.base = value;
      else args.repo = value;
    } else throw new Error(`unknown argument: ${String(arg)}`);
  }
  const { base } = args;
  if (!base) throw new Error('--base <branch> is needed, such as --base epic/2199');
  return { ...args, base };
}

/**
 * Runs it: the text (or JSON) to print and the exit code.
 * @param {string[]} argv
 * @param {Gh} gh
 * @param {Git} [git]
 * @returns {{ text: string, code: number }}
 */
export function run(argv, gh, git) {
  const args = parseArgs(argv);
  const repo =
    args.repo ?? gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  const prs = readPulls(gh, repo, args.base);
  const pairs = overlaps(prs, args.hot);
  if (args.verify) {
    if (!git) throw new Error('--verify needs git');
    verify(pairs, prs, git);
  }
  const text = args.json
    ? JSON.stringify(
        {
          repo,
          base: args.base,
          pulls: prs.map(({ number, title, branch, draft, url, files, behind, conflicting }) => ({
            number,
            title,
            branch,
            draft,
            url,
            files,
            behind,
            conflicting,
          })),
          pairs,
        },
        null,
        2,
      )
    : report(pairs, prs, args.base);
  const code = args.failOnHot && pairs.some((p) => p.hot && p.lines !== 'apart') ? 1 : 0;
  return { text, code };
}

/** @type {Gh} */
const realGh = (args) =>
  execFileSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** @type {Git} */
const realGit = (args) => {
  try {
    return {
      status: 0,
      out: execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    };
  } catch (error) {
    const failed = /** @type {{ status?: number, stdout?: string }} */ (error);
    if (failed.status === 1 && typeof failed.stdout === 'string') {
      return { status: 1, out: failed.stdout };
    }
    throw error;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { text, code } = run(process.argv.slice(2), realGh, realGit);
    process.stdout.write(`${text}\n`);
    process.exit(code);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`pr-overlap: ${printable(message.split('\n')[0] ?? '')}\n`);
    process.exit(2);
  }
}
