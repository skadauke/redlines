#!/usr/bin/env node
// Which open pull requests change the same file (#2238): before a lane starts, it is told where
// another lane already works, and the hot files, where Epic #1899's conflicts were, come first.
//
//   node scripts/pr-overlap.mjs --base epic/2199 [--repo owner/name] [--json] [--fail-on-hot]
//                               [--hot <path>]…
//
// For each pair of open pull requests against the base that change the same file, it says which
// file, each one's branch (its lane), whether each is a draft, and whether the two change
// overlapping or neighbouring lines of the base file, from the hunks of their diffs, or only the
// same file. Hot files first, then pairs whose lines meet, then by file. `--json` prints the same
// as data. It exits 0 whatever it finds, and 1 with `--fail-on-hot` when two pull requests share a
// hot file; 2 when it can't read GitHub or its arguments.
//
// The lines are the base file's, as each diff says (the `-` side of its hunks). Two pull requests
// branched from different points of the base may number a line differently: the ranges are a
// guide, not a merge. A diff that GitHub gives without its text (a large one) counts as the whole
// file. A deleted file is the whole file; a renamed one is both its old and its new path.
//
// The data comes from `gh`: the list of open pull requests, and each one's files from the paged
// API (`gh pr view --json files` stops at 100). No dependencies: plain Node.

import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/**
 * The hot files: where Epic #1899's re-merges conflicted, or that most of its pull requests
 * touched (its postmortem, #2134 and #2208). A pattern ending in `/` is every file under it, for
 * the files the splits of #2134 make out of one; a `*` is any one folder's name.
 */
export const HOT = [
  'docs/design.md',
  'docs/design/',
  'docs/format.md',
  'docs/hardening.md',
  'AGENTS.md',
  'apps/desktop/src/main.ts',
  // The packages' export lists, a line beside the last one added.
  'packages/*/src/index.ts',
  'packages/format/src/track.ts',
  'packages/format/src/widen.ts',
  'packages/format/src/widen/',
  'packages/format/src/formatting.ts',
  'packages/editor/src/tracked/decorations.ts',
  'packages/editor/src/blocks/edits.ts',
  'packages/editor/src/blocks/keys.ts',
];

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
 * @typedef {{ from: number, to: number }} Range Lines of the base file, inclusive.
 * @typedef {{ ranges: Range[], how: string }} Change What a pull request does to one path.
 * @typedef {{ filename: string, status?: string, previous_filename?: string, patch?: string }}
 *   PullFile One file of a pull request, as GitHub's files API gives it.
 * @typedef {{ number: number, title: string, branch: string, draft: boolean, url?: string,
 *   files: number, changes: Map<string, Change> }} Pull An open pull request and its changes.
 * @typedef {{ number: number, branch: string, draft: boolean, title: string, how: string,
 *   lines: string[] }} Side One pull request of a pair.
 * @typedef {{ file: string, hot: boolean, lines: 'overlap' | 'same file', meet: string[],
 *   a: Side, b: Side }} Pair Two pull requests that change the same file.
 * @typedef {{ base: string, repo: string | null, json: boolean, failOnHot: boolean,
 *   hot: string[] }} Args
 * @typedef {(args: string[]) => string} Gh Runs `gh` with `args` and gives what it prints.
 */

/** A whole file, as a range of lines. @type {Range} */
const WHOLE = { from: 1, to: Number.POSITIVE_INFINITY };

/**
 * The lines of the base file that a diff's hunks change, each `{ from, to }`, inclusive. A hunk
 * that only adds lines takes the line it adds after (or line 1 at the file's start), so that two
 * additions at the same place meet. Null when the diff has no text to read.
 * @param {string | undefined} patch
 * @returns {Range[] | null}
 */
export function hunkRanges(patch) {
  if (patch === undefined || patch === null) return null;
  /** @type {Range[]} */
  const ranges = [];
  for (const match of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm)) {
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count === 0) ranges.push({ from: Math.max(start, 1), to: Math.max(start, 1) });
    else ranges.push({ from: start, to: start + count - 1 });
  }
  return ranges;
}

/**
 * The places two lists of ranges meet: overlapping, or next to each other (a line apart at most),
 * which is where git's merge conflicts too. Each is the span of the two ranges together.
 * @param {Range[]} a
 * @param {Range[]} b
 * @returns {Range[]}
 */
export function meeting(a, b) {
  /** @type {Range[]} */
  const met = [];
  for (const x of a) {
    for (const y of b) {
      if (x.from <= y.to + 1 && y.from <= x.to + 1) {
        met.push({ from: Math.min(x.from, y.from), to: Math.max(x.to, y.to) });
      }
    }
  }
  return met;
}

/**
 * What a pull request changes, by path: a deleted file is the whole file, a renamed one is its old
 * path (the base's lines) and its new one, and one whose diff GitHub left out is the whole file.
 * @param {PullFile[]} files
 * @returns {Map<string, Change>}
 */
export function changesOf(files) {
  /** @type {Map<string, Change>} */
  const changes = new Map();
  for (const file of files) {
    const read = hunkRanges(file.patch);
    if (file.status === 'removed') {
      changes.set(file.filename, { ranges: [WHOLE], how: 'deleted' });
    } else if (file.status === 'renamed' && file.previous_filename) {
      // The old path's lines are the base file's; the new path is a file the base doesn't have.
      changes.set(file.previous_filename, {
        ranges: read ?? [WHOLE],
        how: `renamed to ${file.filename}`,
      });
      changes.set(file.filename, {
        ranges: [WHOLE],
        how: `renamed from ${file.previous_filename}`,
      });
    } else if (file.status === 'added') {
      changes.set(file.filename, { ranges: [WHOLE], how: 'added' });
    } else {
      changes.set(file.filename, {
        ranges: read ?? [WHOLE],
        how: read ? 'changed' : 'changed (no diff text)',
      });
    }
  }
  return changes;
}

/** A range as words: `12-40`, `12`, or `the whole file`. @param {Range} r */
const spanText = (r) =>
  r.to === Number.POSITIVE_INFINITY
    ? 'the whole file'
    : r.from === r.to
      ? `${r.from}`
      : `${r.from}-${r.to}`;

/**
 * Every pair of pull requests that change the same file, hot files first, then those whose lines
 * meet, then by file and by number.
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
        const met = meeting(x.ranges, y.ranges);
        pairs.push({
          file: path,
          hot: isHot(path, hot),
          lines: met.length > 0 ? 'overlap' : 'same file',
          meet: met.map(spanText),
          a: side(a, x),
          b: side(b, y),
        });
      }
    }
  }
  return pairs.sort(
    (p, q) =>
      Number(q.hot) - Number(p.hot) ||
      Number(q.lines === 'overlap') - Number(p.lines === 'overlap') ||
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
    lines: change.ranges.map(spanText),
  };
}

/**
 * The pairs as lines for a person.
 * @param {Pair[]} pairs
 * @param {string} base
 * @param {number} count How many open pull requests were read.
 */
export function report(pairs, base, count) {
  /** @type {string[]} */
  const out = [];
  const hot = pairs.filter((p) => p.hot).length;
  out.push(
    `${count} open pull ${count === 1 ? 'request' : 'requests'} against ${base}; ` +
      `${pairs.length} ${pairs.length === 1 ? 'pair changes' : 'pairs change'} the same file, ` +
      `${hot} of them a hot file.`,
  );
  const who = (/** @type {Side} */ s) =>
    `#${s.number} ${s.branch} (${s.draft ? 'draft' : 'ready'})`;
  for (const p of pairs) {
    out.push('');
    out.push(
      `${p.hot ? 'HOT ' : ''}${p.file}: ${p.lines === 'overlap' ? `lines meet at ${p.meet.join(', ')}` : 'the same file, lines apart'}`,
    );
    for (const s of [p.a, p.b]) {
      out.push(`  ${who(s)}: ${s.how}, lines ${s.lines.join(', ')}`);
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
 * Reads the open pull requests against `base` and their files through `gh`.
 * @param {Gh} gh
 * @param {string} repo
 * @param {string} base
 * @returns {Pull[]}
 */
export function readPulls(gh, repo, base) {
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
    'number,title,headRefName,isDraft,url',
  ]);
  const listed =
    /** @type {{ number: number, title: string, headRefName: string, isDraft: boolean, url: string }[]} */ (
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
    return {
      number: pr.number,
      title: pr.title,
      branch: pr.headRefName,
      draft: pr.isDraft,
      url: pr.url,
      files: files.length,
      changes: changesOf(files),
    };
  });
}

/**
 * @param {string[]} argv
 * @returns {Args}
 */
export function parseArgs(argv) {
  /** @type {Omit<Args, 'base'> & { base: string | null }} */
  const args = { base: null, repo: null, json: false, failOnHot: false, hot: [...HOT] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--fail-on-hot') args.failOnHot = true;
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
 * @returns {{ text: string, code: number }}
 */
export function run(argv, gh) {
  const args = parseArgs(argv);
  const repo =
    args.repo ?? gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  const prs = readPulls(gh, repo, args.base);
  const pairs = overlaps(prs, args.hot);
  const text = args.json
    ? JSON.stringify(
        {
          repo,
          base: args.base,
          pulls: prs.map(({ number, title, branch, draft, url, files }) => ({
            number,
            title,
            branch,
            draft,
            url,
            files,
          })),
          pairs,
        },
        null,
        2,
      )
    : report(pairs, args.base, prs.length);
  const code = args.failOnHot && pairs.some((p) => p.hot) ? 1 : 0;
  return { text, code };
}

/** @type {Gh} */
const realGh = (args) =>
  execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { text, code } = run(process.argv.slice(2), realGh);
    process.stdout.write(`${text}\n`);
    process.exit(code);
  } catch (error) {
    process.stderr.write(`pr-overlap: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}
