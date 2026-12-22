// What the closing check (`epic-close.mjs`, #1858) reads and writes: GitHub, the Mac it runs on,
// and the coordinator's ledger of the Epic. The list of steps and every judgment are in
// `epic-close.mjs`, which needs none of this to be tested.
//
// Reading costs about 25 requests a run, of the 5000 an hour a person's token has.

import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  STEPS,
  isInert,
  JOURNEYS_DIR,
  addedHole,
  heldChange,
  journeyKeys,
  LIST_ENV,
  unknownSkip,
  missingJourney,
  formatProof,
  formatReport,
  journeysOf,
  recordRefusal,
  leftOf,
  readProofs,
  stateOf,
  step,
  sizeCheckOf,
  ALLOWANCE_WARNING,
  wake,
  withList,
} from './epic-close.mjs';
import { formatFinal, judgeNamed, namedFinalIn } from './epic-final.mjs';
import { check, gather as gatherFixes } from './epic-fixes.mjs';
import { GitHub, runsIn } from './epic-scorecard.mjs';

/**
 * @typedef {import('./epic-close.mjs').Facts} Facts
 * @typedef {import('./epic-close.mjs').Verdict} Verdict
 * @typedef {import('./epic-close.mjs').Issue} Issue
 * @typedef {import('./epic-close.mjs').LanePr} LanePr
 * @typedef {import('./epic-close.mjs').WorkflowRun} WorkflowRun
 * @typedef {import('./epic-close.mjs').Local} Local
 * @typedef {import('./epic-close.mjs').Ledger} Ledger
 * @typedef {import('./epic-close.mjs').Budget} Budget
 * @typedef {ReturnType<typeof import('./epic-close.mjs').parseArgs>} Args
 */

const HOUR = 3_600_000;

/** The size budgets the Epic's sweep sets to what it measures. */
const BUDGETS = ['apps/website-embed/size-budget.json', 'apps/embed-smoke/size-budget.json'];

/**
 * Whether a changed file is code a bundle holds: a package or a plugin, or an embed's own source,
 * and not a test, a document or a budget.
 * @param {string} file
 */
export function isBundled(file) {
  if (!/^(packages|plugins)\/|^apps\/(website-embed|embed-smoke)\//.test(file)) return false;
  return !/\.test\.tsx?$|\.md$|(^|\/)size-budget\.json$|\/fixtures?\//.test(file);
}

// ---------------------------------------------------------------------------------------------
// This machine

/**
 * A command's output, or null when it fails.
 * @param {string} command @param {string[]} args @param {string} [cwd]
 * @param {Record<string, string>} [env] added to this process's
 */
function run(command, args, cwd, env) {
  try {
    return execFileSync(command, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/**
 * `git worktree list --porcelain`, read.
 * @param {string} text @returns {{ path: string, branch: string | null, head: string }[]}
 */
export function readWorktrees(text) {
  return text
    .split(/\n\n+/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => ({
      path: /^worktree (.+)$/m.exec(block)?.[1] ?? '',
      head: /^HEAD ([0-9a-f]+)$/m.exec(block)?.[1] ?? '',
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null,
    }))
    .filter((tree) => tree.path);
}

/**
 * The processes whose working folder `lsof -a -d cwd -Fpn` printed.
 * @param {string} text @returns {{ pid: number, cwd: string }[]}
 */
export function readCwds(text) {
  /** @type {{ pid: number, cwd: string }[]} */
  const out = [];
  let pid = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid) out.push({ pid, cwd: line.slice(1) });
  }
  return out;
}

/**
 * The processes that run from one of the Epic's worktrees, or from a worktree folder that is
 * gone: test workers, dev servers and sessions left behind.
 * @param {{ pid: number, cwd: string }[]} cwds @param {string} root the main checkout
 * @param {number} epic @param {(folder: string) => boolean} exists @param {Set<number>} own
 */
export function strays(cwds, root, epic, exists, own) {
  const trees = `${root}/.claude/worktrees/`;
  const named = new RegExp(`^e${epic}-`, 'i');
  return cwds.filter(({ pid, cwd }) => {
    if (own.has(pid) || !cwd.startsWith(trees)) return false;
    const name = cwd.slice(trees.length).split('/')[0] ?? '';
    return named.test(name) || !exists(trees + name);
  });
}

/** This process and its parents, which the check doesn't count. */
function ownPids() {
  /** @type {Set<number>} */
  const own = new Set([process.pid]);
  const table = run('ps', ['-axo', 'pid=,ppid=']) ?? '';
  /** @type {Map<number, number>} */
  const parent = new Map();
  for (const line of table.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid !== undefined) parent.set(pid, ppid);
  }
  for (let pid = parent.get(process.pid); pid && pid > 1 && !own.has(pid); pid = parent.get(pid)) {
    own.add(pid);
  }
  return own;
}

/**
 * What this machine holds of the Epic: worktrees, branches, reviewers' refs and processes. Null
 * where there is no checkout.
 * @param {number} epic @returns {Local | null}
 */
export function lookHere(epic) {
  // The checkout this script is in, wherever it is run from.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const common = run(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    here,
  )?.trim();
  if (!common) return null;
  const root = path.dirname(common);
  const git = (/** @type {string[]} */ ...args) => run('git', args, root);
  const hasMain = git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main') !== null;
  const mergedInto = (/** @type {string} */ sha) =>
    hasMain && git('merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main') !== null;
  const worktrees = readWorktrees(git('worktree', 'list', '--porcelain') ?? '').map((tree, at) => ({
    ...tree,
    merged: at > 0 && mergedInto(tree.head),
  }));
  const merged = new Set(
    hasMain
      ? (
          git(
            'for-each-ref',
            '--merged',
            'refs/remotes/origin/main',
            '--format=%(refname:short)',
            'refs/heads',
          ) ?? ''
        )
          .split('\n')
          .filter(Boolean)
      : [],
  );
  // A branch has work of its own when it has commits the Epic's branch doesn't: a lane's fresh
  // branch, at the Epic's tip, has done nothing yet, whatever its commit's date.
  const epicRef = `refs/remotes/origin/epic/${epic}`;
  const hasEpic = git('rev-parse', '--verify', '--quiet', epicRef) !== null;
  const own = new Set(
    (
      git(
        'for-each-ref',
        ...(hasEpic ? ['--no-merged', epicRef] : []),
        '--format=%(refname:short)',
        'refs/heads',
      ) ?? ''
    )
      .split('\n')
      .filter(Boolean),
  );
  const branches = (
    git('for-each-ref', '--format=%(refname:short)%09%(committerdate:iso-strict)', 'refs/heads') ??
    ''
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name = '', date = ''] = line.split('\t');
      return { name, date, merged: merged.has(name), own: own.has(name) };
    });
  const reviewRefs = (git('for-each-ref', '--format=%(refname)', 'refs/rv') ?? '')
    .split('\n')
    .filter(Boolean).length;
  const cwds = run('lsof', ['-a', '-d', 'cwd', '-Fpn']);
  const commands = new Map(
    (run('ps', ['-axo', 'pid=,command=']) ?? '').split('\n').map((line) => {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      return /** @type {[number, string]} */ ([Number(match?.[1]), match?.[2] ?? '']);
    }),
  );
  return {
    root,
    worktrees,
    branches,
    reviewRefs,
    processes:
      cwds === null
        ? null
        : strays(readCwds(cwds), root, epic, existsSync, ownPids()).map(({ pid, cwd }) => ({
            pid,
            cwd,
            command: commands.get(pid) ?? '',
          })),
  };
}

/** A file's lines that hold something, or none. @param {string} file */
function lines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * The coordinator's ledger of the Epic: the folder given, else the one under the main checkout's
 * `.superpowers/sdd/` whose `epic.txt` holds the Epic's number. Null when there is none.
 * @param {number} epic @param {string | null} given @param {string | null} root
 * @returns {Ledger | null}
 */
export function readLedger(epic, given, root) {
  let dir = given;
  if (!dir && root) {
    const home = path.join(root, '.superpowers', 'sdd');
    const found = existsSync(home)
      ? readdirSync(home)
          .sort()
          .reverse()
          .find((name) => lines(path.join(home, name, 'epic.txt'))[0] === String(epic))
      : undefined;
    dir = found ? path.join(home, found) : null;
  }
  if (!dir || !existsSync(dir)) return null;
  /** @type {Ledger['lanes']} */
  let lanes = [];
  try {
    const raw = /** @type {unknown} */ (
      JSON.parse(readFileSync(path.join(dir, 'lanes.json'), 'utf8'))
    );
    if (Array.isArray(raw)) {
      /** @type {{ id?: unknown, name?: unknown, model?: unknown }[]} */
      const rows = raw;
      lanes = rows.flatMap((lane) =>
        typeof lane?.id === 'string' && typeof lane?.name === 'string'
          ? [
              {
                id: lane.id,
                name: lane.name,
                model: typeof lane.model === 'string' ? lane.model : undefined,
              },
            ]
          : [],
      );
    }
  } catch {
    // No lanes.json: the lanes are those the pull requests' branches name.
  }
  const reviews = path.join(dir, 'reviews');
  const reviewed = existsSync(reviews)
    ? [
        ...new Set(
          readdirSync(reviews).flatMap((name) => /^(\d+)(?:-r\d+)?\.md$/.exec(name)?.[1] ?? []),
        ),
      ].map(Number)
    : [];
  return {
    dir,
    lanes,
    lanePrs: lines(path.join(dir, 'lanes.md')),
    fixes: lines(path.join(dir, 'fixes.md')),
    needsStephan: lines(path.join(dir, 'needs-stephan.md')),
    reviewed,
    usage: lines(path.join(dir, 'usage.txt')).at(-1) ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// GitHub

/**
 * @typedef {{ id: number, status: string, conclusion: string | null, created_at: string,
 *   head_sha: string, html_url: string, event: string }} ApiRun
 */

/** @param {ApiRun} run @returns {WorkflowRun} */
const toRun = (run) => ({
  id: run.id,
  status: run.status,
  conclusion: run.conclusion,
  createdAt: run.created_at,
  headSha: run.head_sha,
  url: run.html_url,
  event: run.event,
});

/**
 * A workflow's newest runs, newest first.
 * @param {GitHub} gh @param {string} workflow @param {string} query
 */
async function runsOf(gh, workflow, query) {
  const { body } = await gh.fetch(
    `/repos/${gh.owner}/${gh.name}/actions/workflows/${workflow}/runs?per_page=100&${query}`,
  );
  return /** @type {{ workflow_runs: ApiRun[] }} */ (body).workflow_runs.map(toRun);
}

/** @param {GitHub} gh @param {string} prefix @returns {Promise<{ name: string, sha: string }[]>} */
async function branchesNamed(gh, prefix) {
  const refs = await gh.pages(
    `/repos/${gh.owner}/${gh.name}/git/matching-refs/heads/${prefix}?per_page=100`,
    (body) => /** @type {{ ref: string, object: { sha: string } }[]} */ (body),
  );
  return refs.map((ref) => ({ name: ref.ref.replace(/^refs\/heads\//, ''), sha: ref.object.sha }));
}

const ISSUE_FIELDS = 'number title state stateReason url body labels(first: 30) { nodes { name } }';

/**
 * @typedef {{ number: number, title: string, state: 'OPEN' | 'CLOSED', url: string, body: string,
 *   stateReason?: string | null, labels: { nodes: { name: string }[] },
 *   sizeNotes?: { nodes: { body: string, authorAssociation: string }[] } }} ApiIssue
 * `sizeNotes`: an issue's newest comments, where a backlog sweep writes its size (#1824).
 */

/** @param {ApiIssue} issue @returns {Issue} */
const toIssue = (issue) => ({
  number: issue.number,
  title: issue.title,
  state: issue.state,
  url: issue.url,
  body: issue.body,
  stateReason: issue.stateReason ?? null,
  labels: issue.labels.nodes.map((label) => label.name),
  ...(issue.sizeNotes ? { comments: issue.sizeNotes.nodes } : {}),
});

/**
 * The Epic's issue and the proofs among its comments.
 * @param {GitHub} gh @param {number} epic
 */
async function epicIssue(gh, epic) {
  const query = `query($owner: String!, $name: String!, $n: Int!, $after: String) {
    repository(owner: $owner, name: $name) { issue(number: $n) { ${ISSUE_FIELDS}
      comments(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
        nodes { body createdAt lastEditedAt url authorAssociation } } } } }`;
  /** @type {{ body: string, createdAt: string, lastEditedAt: string | null, url: string,
   *   authorAssociation: string }[]} */
  const comments = [];
  /** @type {Issue | null} */
  let issue = null;
  /** @type {string | null} */
  let after = null;
  for (;;) {
    /** @type {{ repository: { issue: (ApiIssue & { comments: { pageInfo: { hasNextPage: boolean,
     *   endCursor: string | null }, nodes: typeof comments } }) | null } }} */
    const data = /** @type {any} */ (
      await gh.graphql(query, { owner: gh.owner, name: gh.name, n: epic, after })
    );
    const node = data.repository.issue;
    if (!node) return { issue: null, records: [], comments };
    issue ??= toIssue(node);
    comments.push(...node.comments.nodes);
    if (!node.comments.pageInfo.hasNextPage) break;
    after = node.comments.pageInfo.endCursor;
  }
  return { issue, records: readProofs(comments), comments };
}

/**
 * The Epic's milestone, the one titled `Epic #<n>…`, with every issue in it.
 * @param {GitHub} gh @param {number} epic @returns {Promise<Facts['milestone']>}
 */
async function milestoneOf(gh, epic) {
  const list = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
    milestones(first: 100, states: [OPEN, CLOSED], orderBy: { field: NUMBER, direction: DESC }) {
      nodes { number title state url } } } }`;
  /** @type {{ repository: { milestones: { nodes: { number: number, title: string,
   *   state: 'OPEN' | 'CLOSED', url: string }[] } } }} */
  const found = /** @type {any} */ (await gh.graphql(list, { owner: gh.owner, name: gh.name }));
  const milestone = found.repository.milestones.nodes.find((m) =>
    new RegExp(`^Epic #${epic}\\b`).test(m.title),
  );
  if (!milestone) return null;
  const query = `query($owner: String!, $name: String!, $m: Int!, $after: String) {
    repository(owner: $owner, name: $name) { milestone(number: $m) {
      issues(first: 50, after: $after) { pageInfo { hasNextPage endCursor }
        nodes { ${ISSUE_FIELDS} sizeNotes: comments(last: 50) { nodes { body authorAssociation } } }
        } } } }`;
  /** @type {Issue[]} */
  const issues = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    /** @type {{ repository: { milestone: { issues: { pageInfo: { hasNextPage: boolean,
     *   endCursor: string | null }, nodes: ApiIssue[] } } } }} */
    const data = /** @type {any} */ (
      await gh.graphql(query, { owner: gh.owner, name: gh.name, m: milestone.number, after })
    );
    const page = data.repository.milestone.issues;
    issues.push(...page.nodes.map(toIssue));
    if (!page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  return { ...milestone, issues };
}

/**
 * Every pull request into the Epic's branch, whatever its state.
 * @param {GitHub} gh @param {number} epic @returns {Promise<LanePr[]>}
 */
async function lanePrs(gh, epic) {
  const query = `query($owner: String!, $name: String!, $base: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequests(baseRefName: $base, first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { number title body state isDraft headRefName url createdAt updatedAt mergedAt
          isCrossRepository author { login } labels(first: 20) { nodes { name } } } } } }`;
  /** @type {LanePr[]} */
  const out = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    /** @type {{ repository: { pullRequests: { pageInfo: { hasNextPage: boolean,
     *   endCursor: string | null }, nodes: (Omit<LanePr, 'labels' | 'author' | 'crossRepository'> &
     *   { isCrossRepository: boolean, author: { login: string } | null,
     *     labels: { nodes: { name: string }[] } })[] } } }} */
    const data = /** @type {any} */ (
      await gh.graphql(query, { owner: gh.owner, name: gh.name, base: `epic/${epic}`, after })
    );
    const page = data.repository.pullRequests;
    for (const node of page.nodes) {
      const { isCrossRepository, author, labels, ...rest } = node;
      out.push({
        ...rest,
        crossRepository: isCrossRepository,
        author: author?.login ?? '',
        labels: labels.nodes.map((label) => label.name),
      });
    }
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

/**
 * The pull request from the Epic's branch into main: the open one, else the newest merged.
 * @param {GitHub} gh @param {number} epic @returns {Promise<Facts['finalPr']>}
 */
async function finalPrOf(gh, epic) {
  const query = `query($owner: String!, $name: String!, $head: String!) {
    repository(owner: $owner, name: $name) {
      pullRequests(baseRefName: "main", headRefName: $head, states: [OPEN, MERGED], first: 10,
        orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes { number url state isDraft headRefOid mergedAt isCrossRepository
          mergeCommit { oid }
          commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } } }`;
  /** @type {{ repository: { pullRequests: { nodes: { number: number, url: string,
   *   state: 'OPEN' | 'MERGED', isDraft: boolean, headRefOid: string, mergedAt: string | null,
   *   isCrossRepository: boolean, mergeCommit: { oid: string } | null,
   *   commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] } }[] } } }} */
  const data = /** @type {any} */ (
    await gh.graphql(query, { owner: gh.owner, name: gh.name, head: `epic/${epic}` })
  );
  // A fork's branch can be called `epic/<n>` too: only this repository's own is the final PR.
  const ours = data.repository.pullRequests.nodes.filter((pr) => !pr.isCrossRepository);
  const pr = ours.find((candidate) => candidate.state === 'OPEN') ?? ours[0];
  if (!pr) return null;
  return {
    number: pr.number,
    url: pr.url,
    state: pr.state,
    isDraft: pr.isDraft,
    headSha: pr.headRefOid,
    mergeSha: pr.mergeCommit?.oid ?? null,
    mergedAt: pr.mergedAt,
    checks: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
  };
}

/**
 * The final PR: the one the Epic's issue names (#2210; `assume` stands in for the comment, for a
 * look before it is written), judged, else the pull request from `epic/<n>`.
 * @param {GitHub} gh @param {number} epic
 * @param {{ body: string, createdAt: string, lastEditedAt?: string | null, url: string,
 *   authorAssociation: string }[]} comments the Epic issue's
 * @param {number | null} [assume]
 * @returns {Promise<{ finalPr: Facts['finalPr'], finalNamed: Facts['finalNamed'] }>}
 */
async function finalFor(gh, epic, comments, assume = null) {
  const named = assume ? { number: assume, pinned: null, url: null } : namedFinalIn(comments);
  if (!named) return { finalPr: await finalPrOf(gh, epic), finalNamed: null };
  const judged = await judgeNamed(gh, epic, named.number, named.pinned);
  const finalNamed = { number: named.number, refused: judged.refused, url: named.url };
  const pr = judged.pr;
  if (judged.refused || !pr || pr.state === 'CLOSED') return { finalPr: null, finalNamed };
  return {
    finalPr: {
      number: pr.number,
      url: pr.url,
      state: pr.state,
      isDraft: pr.isDraft,
      headSha: pr.headSha,
      mergeSha: pr.mergeSha,
      mergedAt: pr.mergedAt,
      checks: pr.checks,
      headRefName: pr.headRefName,
      pinned: judged.pinned,
    },
    finalNamed,
  };
}

/**
 * A warning when the pinned commit is behind `epic/<n>`'s tip: the pull request leaves out that
 * many of the Epic's commits, which is a pinned build's way, or the wrong pull request. Null when
 * it holds the tip. The comment is written either way.
 * @param {number} epic @param {number} number @param {{ pinned: string | null, behind?: number | null }} judged
 */
export function behindWords(epic, number, judged) {
  if (!judged.behind) return null;
  const n = judged.behind;
  return (
    `Note: ${n} commit${n === 1 ? '' : 's'} of \`epic/${epic}\` after ` +
    `${judged.pinned?.slice(0, 9)} ${n === 1 ? "isn't" : "aren't"} in #${number}: ` +
    'right for a pinned build, wrong if another pull request was meant'
  );
}

/**
 * `--final <PR>`: names the Epic's final PR in a comment on its issue, once GitHub says it counts:
 * into main, open or merged, from this repository, by its owner, and bringing a commit of
 * `epic/<n>`, which the comment records (the branch goes at clean-up).
 * @param {Args} args
 */
export async function nameFinal(args) {
  const epic = /** @type {number} */ (args.epic);
  const number = /** @type {number} */ (args.final);
  const gh = new GitHub(args.repo);
  const judged = await judgeNamed(gh, epic, number, null);
  if (judged.refused || !judged.pinned) {
    throw new Error(`#${number} can't be Epic #${epic}'s final PR: ${judged.refused}`);
  }
  const behind = behindWords(epic, number, judged);
  if (behind) process.stderr.write(`${behind}\n`);
  await comment(gh, epic, formatFinal(epic, number, judged.pinned), args.dryRun);
}

/**
 * `Postmortem: Epic #<n>`, the issue the postmortem workflow opens.
 * @param {GitHub} gh @param {number} epic @returns {Promise<Facts['postmortem']>}
 */
async function postmortemOf(gh, epic) {
  const title = `Postmortem: Epic #${epic}`;
  const query = `query($q: String!) { search(query: $q, type: ISSUE, first: 10) {
    nodes { ... on Issue { number title url state body authorAssociation author { login } } } } }`;
  const q = `repo:${gh.owner}/${gh.name} is:issue in:title "${title}"`;
  /** @type {{ search: { nodes: { number: number, title: string, url: string,
   *   state: 'OPEN' | 'CLOSED', body: string, authorAssociation: string,
   *   author: { login: string } | null }[] } }} */
  const data = /** @type {any} */ (await gh.graphql(query, { q }));
  // The workflow's own issue, or the owner's: a stranger's issue of that title is none.
  const issue = data.search.nodes.find(
    (node) =>
      node.title === title &&
      (node.author?.login === 'github-actions' || node.authorAssociation === 'OWNER'),
  );
  return issue
    ? {
        number: issue.number,
        url: issue.url,
        state: issue.state,
        body: issue.body,
        author: issue.author?.login ?? null,
      }
    : null;
}

/**
 * When each size budget was last set, and the bundled code that changed after.
 * @param {GitHub} gh @param {string} head @returns {Promise<Budget[]>}
 */
async function budgetsAt(gh, head) {
  /** @type {Budget[]} */
  const out = [];
  for (const file of BUDGETS) {
    const { body } = await gh.fetch(
      `/repos/${gh.owner}/${gh.name}/commits?per_page=1&sha=${head}&path=${encodeURIComponent(file)}`,
    );
    const commit = /** @type {{ sha: string, commit: { committer: { date: string } } }[]} */ (
      body
    )[0];
    if (!commit) continue;
    /** @type {string[] | null} */
    let changed = [];
    if (commit.sha !== head) {
      const compared = await gh.fetch(
        `/repos/${gh.owner}/${gh.name}/compare/${commit.sha}...${head}?per_page=1`,
      );
      const files = /** @type {{ files?: { filename: string }[] }} */ (compared.body).files ?? [];
      // GitHub lists at most 300 files: past that, what changed can't be told.
      changed = files.length >= 300 ? null : files.map((f) => f.filename).filter(isBundled);
    }
    out.push({ file, sha: commit.sha, date: commit.commit.committer.date, changed });
  }
  return out;
}

/**
 * The CI workflow's `static` job at a commit, by its name: it runs both size steps, with no Epic
 * allowance on a pull request into main (#2210). The newest of GitHub Actions' runs of it; null
 * when none ran there.
 * @param {GitHub} gh @param {string} head
 * @returns {Promise<Facts['sizeCheck']>}
 */
async function sizeCheckAt(gh, head) {
  const api = `/repos/${gh.owner}/${gh.name}`;
  const { body } = await gh.fetch(
    `${api}/commits/${head}/check-runs?check_name=static&filter=all&per_page=100`,
  );
  /** @type {{ check_runs: { id: number, name: string, conclusion: string | null,
   *   html_url: string, head_sha: string, started_at: string | null,
   *   app: { slug: string } | null, check_suite: { id: number } }[] }} */
  const found = /** @type {any} */ (body);
  const checks = [];
  for (const each of found.check_runs.filter((one) => one.app?.slug === 'github-actions')) {
    // A passing run that measured a bundle over its budget says so in a warning (check-size.ts):
    // it had the Epic's allowance, whatever its event says.
    const notes =
      each.conclusion === 'success'
        ? await gh.pages(
            `${api}/check-runs/${each.id}/annotations?per_page=100`,
            (page) => /** @type {{ message: string | null }[]} */ (page),
          )
        : [];
    checks.push({
      name: each.name,
      conclusion: each.conclusion,
      url: each.html_url,
      sha: each.head_sha,
      startedAt: each.started_at,
      suite: each.check_suite.id,
      allowanceUsed: notes.some((note) => (note.message ?? '').includes(ALLOWANCE_WARNING)),
    });
  }
  // The CI workflow's runs at the head: their event and branch say whether they had the allowance.
  const listed = await gh.fetch(
    `${api}/actions/workflows/ci.yml/runs?head_sha=${head}&per_page=100`,
  );
  /** @type {{ workflow_runs: { id: number, event: string, head_branch: string,
   *   check_suite_id: number }[] }} */
  const ci = /** @type {any} */ (listed.body);
  const runs = ci.workflow_runs.map((run) => ({
    id: run.id,
    event: run.event,
    headBranch: run.head_branch ?? '',
    suite: run.check_suite_id,
  }));
  /** @type {Record<string, string[]>} */
  const bases = {};
  for (const branch of new Set(runs.map((run) => run.headBranch))) {
    const pulls = await gh.pages(
      `${api}/pulls?state=all&head=${gh.owner}:${encodeURIComponent(branch)}&per_page=100`,
      (page) => /** @type {{ base: { ref: string } }[]} */ (page),
    );
    bases[branch] = pulls.map((pr) => pr.base.ref);
  }
  return sizeCheckOf(checks, runs, bases);
}

/**
 * The suites the depth run takes at a commit: every test file that reads `REDLINES_FUZZ` or
 * calls `fuzzCount`, as `deep.yml` lists them. Null when the commit isn't in this checkout.
 * @param {string | null} root @param {string} sha
 */
function deepSuitesAt(root, sha) {
  if (!root || run('git', ['cat-file', '-e', `${sha}^{commit}`], root) === null) return null;
  const found = run(
    'git',
    ['grep', '-lE', 'REDLINES_FUZZ|fuzzCount', sha, '--', 'packages', 'apps', 'plugins'],
    root,
  );
  if (found === null) return null;
  return found
    .split('\n')
    .map((line) => line.slice(sha.length + 1))
    .filter((file) => file.endsWith('.test.ts') && !file.includes('node_modules/'))
    .sort();
}

/**
 * The commits a run or a proof was at, other than the head: those `inertSince` asks about.
 * @param {Facts} facts
 */
function candidates(facts) {
  const head = facts.finalPr?.headSha ?? facts.branchSha;
  const shas = [
    facts.finalPr?.pinned ?? '',
    ...(facts.deepRuns ?? []).map((run) => run.headSha),
    ...(facts.ciRuns ?? []).filter((run) => run.conclusion === 'success').map((run) => run.headSha),
    ...facts.records.map((record) => record.sha ?? ''),
  ];
  return [...new Set(shas)].filter((sha) => sha && sha !== head).slice(0, 12);
}

/**
 * Which of `shas` are before `head` with only inert files changed after them (`isInert`): a run
 * there tested the code the head has. One comparison each.
 * @param {GitHub} gh @param {string} head @param {string[]} shas @param {string[]} warnings
 * @returns {Promise<Record<string, boolean>>}
 */
async function inertSince(gh, head, shas, warnings) {
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const sha of shas) {
    try {
      const { body } = await gh.fetch(`/repos/${gh.owner}/${gh.name}/compare/${sha}...${head}`);
      const compared = /** @type {{ status: string, files?: { filename: string }[] }} */ (body);
      // A comparison without its list of files shows nothing of what changed: not inert.
      const files = Array.isArray(compared.files) ? compared.files : null;
      out[sha] =
        !!files &&
        compared.status === 'ahead' &&
        files.length < 300 &&
        files.every((f) => isInert(f.filename));
    } catch (error) {
      warnings.push(
        `the comparison of ${sha.slice(0, 9)} with the head: ${String(error).split('\n')[0]}`,
      );
      out[sha] = false;
    }
  }
  return out;
}

/**
 * How the commits of the newest journeys and look-review proofs stand to the final PR's merge into
 * main, for those that aren't the finished code (`laterOf` in epic-close.mjs, #2210). Two
 * comparisons each: the merge with the commit (after it, and the files between), and the commit
 * with main (main has it). A comparison that fails, or lists 300 files (GitHub's most, so the rest
 * can't be seen), counts as a file outside.
 * @param {GitHub} gh @param {Facts} facts @param {string} merge @param {string[]} warnings
 * @returns {Promise<Record<string, import('./epic-close.mjs').Later>>}
 */
export async function laterAt(gh, facts, merge, warnings) {
  const head = facts.finalPr?.headSha ?? facts.branchSha;
  /** @type {Set<string>} */
  const shas = new Set();
  for (const id of ['journeys', 'look-review']) {
    const newest = facts.records
      .filter((record) => record.step === id)
      .sort((a, b) => a.at.localeCompare(b.at))
      .at(-1);
    const sha = newest?.sha;
    if (sha && sha !== head && sha !== merge && facts.inert[sha] !== true) shas.add(sha);
  }
  /** @type {Record<string, import('./epic-close.mjs').Later>} */
  const out = {};
  for (const sha of shas) {
    try {
      const after = /** @type {{ status: string, files?: CompareFile[] }} */ (
        (await gh.fetch(`/repos/${gh.owner}/${gh.name}/compare/${merge}...${sha}`)).body
      );
      const onMain = /** @type {{ status: string }} */ (
        (await gh.fetch(`/repos/${gh.owner}/${gh.name}/compare/${sha}...main?per_page=1`)).body
      );
      // A comparison without its list of files shows nothing of what changed: a file outside.
      const files = Array.isArray(after.files) ? after.files : null;
      out[sha] = {
        from: merge,
        ahead: after.status === 'ahead',
        onMain: onMain.status === 'ahead' || onMain.status === 'identical',
        outside: files ? outsideJourneys(files) : "GitHub's comparison, which listed no files",
        held: files ? heldChange(files) : null,
        changed: (files ?? [])
          .filter((file) => file.filename.startsWith(JOURNEYS_DIR))
          .map((file) => file.filename.slice(JOURNEYS_DIR.length)),
      };
    } catch (error) {
      warnings.push(
        `the comparison of ${sha.slice(0, 9)} with main: ${String(error).split('\n')[0]}`,
      );
    }
  }
  return out;
}

/**
 * @typedef {{ filename: string, previous_filename?: string, status?: string }} CompareFile
 */

/**
 * The first file of a comparison that isn't under the journeys' folder, by either of a rename's
 * names, or null when there is none. GitHub lists at most 300 files: a list that long may hide one.
 * @param {CompareFile[]} files @returns {string | null}
 */
export function outsideJourneys(files) {
  for (const file of files) {
    for (const name of [file.filename, file.previous_filename]) {
      if (name !== undefined && !name.startsWith(JOURNEYS_DIR)) return name;
    }
  }
  return files.length >= 300 ? `${files.length} files or more (GitHub lists 300 at most)` : null;
}

/**
 * One line for a failed request, with a rate limit told apart from the rest.
 * @param {unknown} error
 */
export function whyFailed(error) {
  const text = error instanceof Error ? error.message : String(error);
  const first = text.split('\n')[0] ?? text;
  if (/^(?:403|429)\b/.test(first) && /rate limit/i.test(text)) {
    return `GitHub's rate limit is spent (${first}); the next hour's run reads it again`;
  }
  return first;
}

/**
 * The facts when the ground couldn't be read: nothing but why, so that every step is "not seen".
 * @param {number} epic @param {Args} args @param {Date} now @param {string} why
 * @param {Facts['local']} local @param {Facts['ledger']} ledger @returns {Facts}
 */
export function blindFacts(epic, args, now, why, local, ledger) {
  return {
    epic,
    repo: args.repo,
    now: now.toISOString(),
    issue: null,
    records: [],
    milestone: null,
    prs: [],
    finalPr: null,
    branchSha: null,
    fixes: null,
    fullCi: null,
    ciRuns: null,
    deepRuns: null,
    deepSuites: null,
    releaseRuns: null,
    deployRuns: null,
    mainRuns: null,
    postmortem: null,
    remoteBranches: null,
    openHeads: null,
    budgets: null,
    inert: {},
    local,
    ledger,
    warnings: [],
    blind: why,
  };
}

/** The steps of release.yml that sign, notarize and check a build; skipped without the secrets. */
export const SIGNING_STEPS = [
  'Sign the Quick Look extension',
  'Bundle, sign and notarize the app',
  'Staple the app',
  'Sign the disk image',
  'Notarize and staple the disk image',
  'Check the signatures',
];

/**
 * The signing steps of a run that didn't succeed: none for a signed, notarized build.
 * @param {{ steps?: { name: string, conclusion: string | null }[] }[]} jobs
 */
export function unsignedIn(jobs) {
  const steps = jobs.flatMap((job) => job.steps ?? []);
  return SIGNING_STEPS.filter(
    (name) => !steps.some((each) => each.name === name && each.conclusion === 'success'),
  );
}

/**
 * Everything the check judges by. A part GitHub doesn't give is null, with a line in `warnings`,
 * and its step says "not seen".
 * @param {number} epic @param {Args} args @returns {Promise<Facts>}
 */
export async function gather(epic, args) {
  const gh = new GitHub(args.repo);
  const now = new Date();
  /** @type {string[]} */
  const warnings = [];
  /**
   * @template T @param {string} what @param {() => Promise<T>} read @returns {Promise<T | null>}
   */
  const attempt = async (what, read) => {
    try {
      return await read();
    } catch (error) {
      warnings.push(`${what}: ${whyFailed(error)}`);
      return null;
    }
  };

  const local = args.local ? lookHere(epic) : null;
  const ledger = readLedger(epic, args.ledger, local?.root ?? null);

  // These four are the check's ground: without them it judges nothing, and every step is "not
  // seen". The state is still printed, so the page shows when it was last read and why not.
  /** @type {Awaited<ReturnType<typeof epicIssue>>} */
  let ground;
  /** @type {Facts['milestone']} */
  let milestone;
  /** @type {Facts['prs']} */
  let prs;
  /** @type {Facts['finalPr']} */
  let finalPr;
  /** @type {Facts['finalNamed']} */
  let finalNamed;
  try {
    ground = await epicIssue(gh, epic);
    milestone = await milestoneOf(gh, epic);
    prs = await lanePrs(gh, epic);
    ({ finalPr, finalNamed } = await finalFor(gh, epic, ground.comments, args.assumeFinal));
  } catch (error) {
    return blindFacts(epic, args, now, whyFailed(error), local, ledger);
  }
  const { issue, records } = ground;

  const named = await attempt('branches', async () => [
    ...(await branchesNamed(gh, `epic/${epic}`)),
    ...(await branchesNamed(gh, `e${epic}-`)),
    ...(await branchesNamed(gh, `claude/e${epic}-`)),
    ...(await branchesNamed(gh, 'screenshots/')),
    // A named final PR's own branch (#2210), which the clean-up deletes too.
    ...(finalPr?.pinned && finalPr.headRefName && !finalPr.headRefName.startsWith(`epic/${epic}`)
      ? (await branchesNamed(gh, finalPr.headRefName)).filter(
          (branch) => branch.name === finalPr.headRefName,
        )
      : []),
  ]);
  const branchSha = named?.find((branch) => branch.name === `epic/${epic}`)?.sha ?? null;
  const head = finalPr?.headSha ?? branchSha;
  const merged = finalPr?.mergedAt ?? null;
  const since = merged ? `created=${encodeURIComponent(`>=${merged}`)}&` : '';
  // Runs are dispatched on the Epic's branch, and on a named final PR's own (a pinned build's).
  const branches = [
    `epic/${epic}`,
    ...(finalPr?.pinned && finalPr.headRefName && finalPr.headRefName !== `epic/${epic}`
      ? [finalPr.headRefName]
      : []),
  ];
  /** @param {string} workflow @param {string} query */
  const runsOn = async (workflow, query) =>
    (
      await Promise.all(
        branches.map((branch) =>
          runsOf(gh, workflow, `${query}branch=${encodeURIComponent(branch)}`),
        ),
      )
    )
      .flat()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /** @type {Facts} */
  const facts = {
    epic,
    repo: args.repo,
    now: now.toISOString(),
    issue,
    records,
    milestone,
    prs,
    finalPr,
    finalNamed,
    branchSha,
    fixes: finalPr
      ? await attempt('the Fixes list', async () => {
          const result = check(
            await gatherFixes(epic, finalPr.number, args.repo, finalPr.pinned ?? null),
            args.repo,
          );
          return { fixed: result.fixed, problems: result.problems, toRead: result.toRead };
        })
      : null,
    fullCi: head
      ? await attempt('the ci-full status', async () => {
          const { body } = await gh.fetch(
            `/repos/${gh.owner}/${gh.name}/commits/${head}/statuses?per_page=100`,
          );
          /** @type {{ context: string, state: string, target_url: string, created_at: string }[]} */
          const statuses = /** @type {any} */ (body);
          return statuses
            .filter((status) => status.context === 'ci-full')
            .map((status) => ({
              state: status.state,
              url: status.target_url,
              at: status.created_at,
            }));
        })
      : [],
    ciRuns: await attempt('the dispatched CI runs', () =>
      runsOn('ci.yml', 'event=workflow_dispatch&'),
    ),
    deepRuns: head
      ? await attempt('the deep runs', async () => {
          // Dispatched on the Epic's branch: at its head, or at a commit before it (`inert`).
          const runs = await runsOn('deep.yml', '');
          return Promise.all(
            runs.map(async (deep) => ({
              ...deep,
              jobs: await gh.pages(
                `/repos/${gh.owner}/${gh.name}/actions/runs/${deep.id}/jobs?per_page=100`,
                (body) =>
                  /** @type {{ jobs: { name: string, conclusion: string | null }[] }} */ (
                    body
                  ).jobs.map((job) => ({ name: job.name, conclusion: job.conclusion })),
              ),
            })),
          );
        })
      : [],
    deepSuites: head ? deepSuitesAt(local?.root ?? null, head) : null,
    releaseRuns: merged
      ? await attempt('the test builds', async () => {
          const runs = await runsOf(
            gh,
            'release.yml',
            `${since}event=workflow_dispatch&branch=main`,
          );
          // A dispatch without the secrets passes unsigned: what signed it is in its steps.
          return Promise.all(
            runs.map(async (run) =>
              run.conclusion !== 'success'
                ? run
                : {
                    ...run,
                    unsigned: await attempt(`the steps of ${run.url}`, async () =>
                      unsignedIn(
                        await gh.pages(
                          `/repos/${gh.owner}/${gh.name}/actions/runs/${run.id}/jobs?per_page=100`,
                          (body) =>
                            /** @type {{ jobs: { steps?: { name: string,
                             *   conclusion: string | null }[] }[] }} */ (body).jobs,
                        ),
                      ),
                    ),
                  },
            ),
          );
        })
      : [],
    deployRuns: merged
      ? await attempt('the deploys', () => runsOf(gh, 'deploy-website.yml', `${since}branch=main`))
      : [],
    mainRuns: null,
    postmortem: await attempt('the postmortem issue', () => postmortemOf(gh, epic)),
    remoteBranches: named?.map((branch) => branch.name) ?? null,
    openHeads: await attempt('the open pull requests', async () =>
      (
        await gh.pages(
          `/repos/${gh.owner}/${gh.name}/pulls?state=open&per_page=100`,
          (body) =>
            /** @type {{ head: { ref: string, repo: { full_name: string } | null } }[]} */ (body),
        )
      )
        .filter((pr) => pr.head.repo?.full_name === `${gh.owner}/${gh.name}`)
        .map((pr) => pr.head.ref),
    ),
    inert: {},
    budgets: head ? await attempt('the size budgets', () => budgetsAt(gh, head)) : null,
    sizeCheck: head ? await attempt('the size check', () => sizeCheckAt(gh, head)) : null,
    local,
    ledger,
    warnings,
  };
  if (head) facts.inert = await inertSince(gh, head, candidates(facts), warnings);
  const merge = facts.finalPr?.mergeSha;
  if (merge) facts.later = await laterAt(gh, facts, merge, warnings);
  if (merged) {
    const until = new Date(Date.parse(merged) + 24 * HOUR).toISOString();
    if (until <= facts.now) {
      const iso = (/** @type {string} */ at) => at.slice(0, 19) + 'Z';
      facts.mainRuns = await attempt("main's 24 hours", () =>
        runsIn(gh, iso(merged), iso(until), 'main'),
      );
    }
  }
  return facts;
}

// ---------------------------------------------------------------------------------------------
// Writing: proofs, the postmortem's list, the close. Each prints what it sends; `--dry-run` sends
// nothing.

/** @param {GitHub} gh @param {number} issue @param {string} body @param {boolean} dry */
async function comment(gh, issue, body, dry) {
  if (dry) {
    process.stdout.write(`Would comment on #${issue}:\n\n${body}\n`);
    return;
  }
  const sent = await gh.fetch(`/repos/${gh.owner}/${gh.name}/issues/${issue}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
  process.stdout.write(`${/** @type {{ html_url: string }} */ (sent.body).html_url}\n`);
}

/**
 * Whether a link into this repository leads somewhere: an issue, a pull request, a comment, a
 * run or a file. Any other link is taken as it is.
 * @param {GitHub} gh @param {string} link
 */
async function leads(gh, link) {
  const base = `https://github.com/${gh.owner}/${gh.name}/`;
  if (!link.toLowerCase().startsWith(base.toLowerCase())) return;
  const rest = link.slice(base.length);
  const api = `/repos/${gh.owner}/${gh.name}`;
  const comment = /#issuecomment-(\d+)/.exec(rest)?.[1];
  const number = /^(?:issues|pull)\/(\d+)/.exec(rest)?.[1];
  const runId = /^actions\/runs\/(\d+)/.exec(rest)?.[1];
  const blob = /^(?:blob|tree)\/([^/]+)\/([^?#]+)/.exec(rest);
  /** @type {string | null} */
  let url = null;
  if (comment) url = `${api}/issues/comments/${comment}`;
  else if (number) url = `${api}/issues/${number}`;
  else if (runId) url = `${api}/actions/runs/${runId}`;
  else if (blob) url = `${api}/contents/${blob[2]}?ref=${encodeURIComponent(blob[1] ?? '')}`;
  if (!url) return;
  try {
    await gh.fetch(url);
  } catch {
    throw new Error(`${link} leads nowhere: GitHub has nothing there`);
  }
}

/**
 * For a run at a later commit of main (#2210): hold it to the finished code's own journeys, or
 * throw why it isn't. The merge's journeys are listed from the merge's own files (`git archive`
 * of that commit into a scratch folder, with this checkout's installed packages, which the later
 * commit can't change without changing the lockfile, outside the folder), so nothing the later
 * commit holds changes that list. The run's list must have every journey of it, in every look;
 * the folder's changes since the merge may add no skip and no `@long`, and may change neither the
 * journeys' config nor their package, nor remove or rename a spec.
 * @param {string} top this checkout @param {string} merge the final PR's merge commit
 * @param {string} sha this checkout's commit @param {unknown} list its own `--list`
 * @param {import('./epic-close.mjs').Excused[]} excused the run's excused skips, each of which
 *   the merge's own spec must make (`unknownSkip`)
 * @returns {{ sha: string, listed: number, skips: number } | null} null: the commit isn't after
 *   the merge
 */
export function heldToFinished(top, merge, sha, list, excused) {
  if (run('git', ['cat-file', '-e', `${merge}^{commit}`], top) === null) {
    throw new Error(`this checkout doesn't have the merge ${merge.slice(0, 9)}: fetch main`);
  }
  // A commit not after the merge (the Epic's own, before it merged) is judged as the finished
  // code or not by the check itself (`isHead`); there is nothing later to hold.
  if (run('git', ['merge-base', '--is-ancestor', merge, sha], top) === null) return null;
  const names = run('git', ['diff', '--name-status', '-M', merge, sha], top) ?? '';
  const files = names
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [code = '', first = '', second] = line.split('\t');
      const status = code.startsWith('R') ? 'renamed' : code === 'D' ? 'removed' : 'modified';
      return second
        ? { status, filename: second, previous_filename: first }
        : { status, filename: first };
    });
  const outside = outsideJourneys(files);
  if (outside) {
    throw new Error(`\`${outside}\` changed since the merge, outside the journeys' folder`);
  }
  const held = heldChange(files);
  if (held) throw new Error(`since the merge, ${held}: the finished code's journeys are held`);
  const hole = addedHole(run('git', ['diff', merge, sha, '--', JOURNEYS_DIR], top) ?? '');
  if (hole) throw new Error(`since the merge, ${hole}: a later run excuses no new skip`);
  const scratch = mkdtempSync(path.join(tmpdir(), 'journeys-finished-'));
  try {
    const tar = path.join(scratch, 'merge.tar');
    const tree = path.join(scratch, 'tree');
    if (run('git', ['archive', '-o', tar, merge], top) === null) {
      throw new Error(`\`git archive ${merge.slice(0, 9)}\` failed`);
    }
    execFileSync('mkdir', [tree]);
    execFileSync('tar', ['-xf', tar, '-C', tree]);
    const journeys = path.join(tree, JOURNEYS_DIR);
    symlinkSync(path.join(top, JOURNEYS_DIR, 'node_modules'), path.join(journeys, 'node_modules'));
    const listed = run(
      path.join(journeys, 'node_modules/.bin/playwright'),
      ['test', '--list', '--reporter=json'],
      journeys,
      LIST_ENV,
    );
    if (!listed)
      throw new Error(`\`playwright test --list\` failed at the merge ${merge.slice(0, 9)}`);
    const finished = journeyKeys(/** @type {unknown} */ (JSON.parse(listed)));
    const count = [...finished.values()].reduce((sum, n) => sum + n, 0);
    if (!count) throw new Error(`the merge ${merge.slice(0, 9)} lists no journeys`);
    const gone = missingJourney(finished, journeyKeys(list));
    if (gone) {
      throw new Error(
        `the run's list lacks "${gone}", a journey of the finished code (${merge.slice(0, 9)}): ` +
          'a later run has all its journeys',
      );
    }
    const unknown = unknownSkip(excused, (file) => {
      const spec = path.join(journeys, 'tests', file);
      return existsSync(spec) ? readFileSync(spec, 'utf8') : null;
    });
    if (unknown) {
      throw new Error(
        `the run skips ${unknown.at} in ${unknown.look} ("${unknown.reason}"), which the finished ` +
          `code's spec (${merge.slice(0, 9)}) doesn't: a later run skips only where it did`,
      );
    }
    return { sha: merge, listed: count, skips: excused.length };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * `--prove`, `--waits` and `--record`: one comment on the Epic's issue.
 * @param {Args} args
 */
export async function prove(args) {
  const epic = /** @type {number} */ (args.epic);
  const gh = new GitHub(args.repo);
  const which = step(args.step ?? '');
  if (args.mode === 'waits') {
    const body = formatProof({ step: which.id, waits: 'stephan', needs: args.words.join(' ') });
    await comment(gh, epic, body, args.dryRun);
    return;
  }
  if (args.mode === 'record') {
    // The report of the journeys' own JSON reporter, and the commit of the checkout it ran in.
    const top = run('git', ['rev-parse', '--show-toplevel'])?.trim();
    if (!top) throw new Error('run this in the checkout the journeys ran in');
    const journeys = path.join(top, 'apps/desktop/journeys');
    const file = path.resolve(args.report ?? path.join(journeys, 'test-results/results.json'));
    // The report of this checkout's run, not a file from anywhere.
    if (!file.startsWith(journeys + path.sep)) {
      throw new Error(`${file} isn't a report of this checkout's journeys (${journeys})`);
    }
    if (!existsSync(file)) throw new Error(`no report at ${file}: run the journeys first`);
    const sha = run('git', ['rev-parse', 'HEAD'], top)?.trim();
    if (!sha) throw new Error(`${top} is in no checkout, so the run is of no commit`);
    const dirty = (run('git', ['status', '--porcelain', '--untracked-files=no'], top) ?? '').trim();
    if (dirty) {
      throw new Error(
        `the checkout has uncommitted changes, so the run isn't of ${sha.slice(0, 9)}:\n${dirty}`,
      );
    }
    // The suite's own list at this commit, in every look: what a whole run must have passed.
    const list = run(
      'pnpm',
      ['exec', 'playwright', 'test', '--list', '--reporter=json'],
      journeys,
      LIST_ENV,
    );
    if (!list) throw new Error(`\`playwright test --list\` failed in ${journeys}`);
    const ran = journeysOf(
      /** @type {unknown} */ (JSON.parse(readFileSync(file, 'utf8'))),
      /** @type {unknown} */ (JSON.parse(list)),
    );
    if (!ran.listed) throw new Error(`the suite lists no journeys in ${journeys}`);
    const refusal = recordRefusal(ran);
    if (refusal) throw new Error(refusal);
    // A run at a later commit of main than the merge is held to the merge's own journeys.
    const final = (await finalFor(gh, epic, (await epicIssue(gh, epic)).comments)).finalPr;
    const finished =
      final?.mergeSha && sha !== final.mergeSha && sha !== final.headSha
        ? heldToFinished(
            top,
            final.mergeSha,
            sha,
            /** @type {unknown} */ (JSON.parse(list)),
            ran.excused,
          )
        : null;
    const committed = run('git', ['show', '-s', '--format=%cI', sha], top)?.trim() ?? '';
    if (ran.startedAt && committed && Date.parse(ran.startedAt) < Date.parse(committed)) {
      throw new Error(
        `the report is of a run that started ${ran.startedAt}, before ${sha.slice(0, 9)} was ` +
          `committed (${committed}): run the journeys on this commit`,
      );
    }
    const body = formatProof({
      step: 'journeys',
      sha,
      looks: ran.looks,
      listed: ran.listed,
      passed: ran.passed,
      failed: ran.failed,
      flaky: ran.flaky,
      skipped: ran.skipped,
      absent: ran.absent,
      retries: ran.retries ?? 0,
      ...(ran.retried.length ? { retried: ran.retried } : {}),
      ...(ran.excused.length ? { excused: ran.excused } : {}),
      ...(finished ? { finished } : {}),
    });
    await comment(gh, epic, body, args.dryRun);
    return;
  }
  const link = args.words[0] ?? '';
  await leads(gh, link);
  /** @type {Omit<import('./epic-close.mjs').Proof, 'at' | 'url'>} */
  const proof = { step: which.id, link };
  const note = args.note ?? args.words.slice(1).join(' ');
  if (note) proof.note = note;
  if (which.onHead) {
    // A step on the finished code is seen at a commit, which the one who saw it says: `--sha`, or
    // the clean checkout this runs in. Never the Epic's head for them: what was seen two days ago
    // isn't seen on today's code.
    let sha = args.sha;
    if (!sha) {
      const top = run('git', ['rev-parse', '--show-toplevel'])?.trim();
      sha = (top ? run('git', ['rev-parse', 'HEAD'], top)?.trim() : null) ?? null;
      const dirty = top
        ? (run('git', ['status', '--porcelain', '--untracked-files=no'], top) ?? '').trim()
        : '';
      if (!sha || dirty) {
        throw new Error(
          `say which commit ${which.id} was seen on: \`--sha <commit>\`, or run this in the clean ` +
            'checkout it was seen in',
        );
      }
    }
    const seenOn = sha;
    const found = await gh.fetch(`/repos/${gh.owner}/${gh.name}/commits/${seenOn}`).catch(() => {
      throw new Error(`GitHub has no commit ${seenOn.slice(0, 9)}: push it, or give \`--sha\``);
    });
    proof.sha = /** @type {{ sha: string }} */ (found.body).sha;
  }
  if (args.file) {
    // The Test Drive page's source names its build by the commit in the build tag.
    const page = readFileSync(args.file, 'utf8');
    const merged = (await finalFor(gh, epic, (await epicIssue(gh, epic)).comments)).finalPr
      ?.mergedAt;
    const builds = merged
      ? await runsOf(
          gh,
          'release.yml',
          `created=${encodeURIComponent(`>=${merged}`)}&event=workflow_dispatch&branch=main`,
        )
      : [];
    // The build the `test-build` step takes: passed, and signed, notarized and checked.
    let build = null;
    for (const candidate of builds.filter((each) => each.conclusion === 'success')) {
      const jobs = await gh.pages(
        `/repos/${gh.owner}/${gh.name}/actions/runs/${candidate.id}/jobs?per_page=100`,
        (body) =>
          /** @type {{ jobs: { steps?: { name: string, conclusion: string | null }[] }[] }} */ (
            body
          ).jobs,
      );
      if (!unsignedIn(jobs).length) {
        build = candidate;
        break;
      }
    }
    if (!build) {
      throw new Error('there is no signed test build since the merge for the page to name');
    }
    const sha = build.headSha.slice(0, 7);
    if (!page.includes(sha)) {
      throw new Error(`${args.file} doesn't name the test build, ${sha} (${build.url})`);
    }
    proof.names = sha;
  }
  await comment(gh, epic, formatProof(proof), args.dryRun);
}

/**
 * `--write`: the postmortem issue's list, with what is proved ticked.
 * @param {Facts} facts @param {Record<string, Verdict>} verdicts @param {Args} args
 */
export async function write(facts, verdicts, args) {
  if (!facts.postmortem) {
    process.stderr.write(
      `There is no \`Postmortem: Epic #${facts.epic}\` yet, so no list to tick: the workflow ` +
        'opens it when the final PR merges.\n',
    );
    return;
  }
  const body = withList(facts.postmortem.body, facts, verdicts);
  if (body === facts.postmortem.body) return;
  if (args.dryRun) {
    process.stdout.write(`Would write the list in #${facts.postmortem.number}:\n\n${body}\n`);
    return;
  }
  const gh = new GitHub(args.repo);
  await gh.fetch(`/repos/${gh.owner}/${gh.name}/issues/${facts.postmortem.number}`, {
    method: 'PATCH',
    body: JSON.stringify({ body }),
  });
  process.stderr.write(`The list in #${facts.postmortem.number} is written.\n`);
}

/**
 * `--close`: when every step is done, and only then, the Epic's issue gets the list with its
 * proofs and is closed, with its milestone and its postmortem.
 * @param {Facts} facts @param {Record<string, Verdict>} verdicts @param {Args} args
 */
export async function close(facts, verdicts, args) {
  const left = leftOf(verdicts);
  if (left.length) {
    process.stderr.write(
      `Epic #${facts.epic} stays open: ${left.length} of ${STEPS.length} steps aren't done.\n`,
    );
    return;
  }
  const gh = new GitHub(args.repo);
  const api = `/repos/${gh.owner}/${gh.name}`;
  /** @type {[string, string, Record<string, unknown>][]} */
  const sends = [];
  if (facts.issue?.state === 'OPEN') {
    sends.push([
      `close #${facts.epic}`,
      `${api}/issues/${facts.epic}`,
      { state: 'closed', state_reason: 'completed' },
    ]);
  }
  if (facts.milestone?.state === 'OPEN') {
    sends.push([
      `close the milestone "${facts.milestone.title}"`,
      `${api}/milestones/${facts.milestone.number}`,
      { state: 'closed' },
    ]);
  }
  if (facts.postmortem?.state === 'OPEN') {
    sends.push([
      `close the postmortem #${facts.postmortem.number}`,
      `${api}/issues/${facts.postmortem.number}`,
      { state: 'closed', state_reason: 'completed' },
    ]);
  }
  if (!sends.length) return;
  if (facts.issue?.state === 'OPEN') {
    const body =
      formatReport(facts, verdicts) +
      '\nClosed by `scripts/epic-close.mjs`, which closes an Epic only when every step is done.\n\n' +
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)';
    await comment(gh, facts.epic, body, args.dryRun);
  }
  for (const [what, url, body] of sends) {
    if (args.dryRun) process.stdout.write(`Would ${what}.\n`);
    else {
      await gh.fetch(url, { method: 'PATCH', body: JSON.stringify(body) });
      process.stderr.write(`Did ${what}.\n`);
    }
  }
}

/**
 * `--hourly`: the page's data goes into the ledger (`epic-close.json`), and what is printed is
 * for the session the run wakes: what is missing with nothing working on it, and, once, what
 * waits on Stephan (`epic-close-said.json` remembers what was said). When there is either, it is
 * also appended to `epic-close-wake.md`, which the coordinator watches.
 * @param {Facts} facts @param {Record<string, Verdict>} verdicts @param {Args} args
 */
export function hourly(facts, verdicts, args) {
  const dir = facts.ledger?.dir ?? null;
  const saidFile = dir ? path.join(dir, 'epic-close-said.json') : null;
  /** @type {string[]} */
  let said = [];
  if (saidFile && existsSync(saidFile)) {
    try {
      const raw = /** @type {unknown} */ (JSON.parse(readFileSync(saidFile, 'utf8')));
      if (Array.isArray(raw)) said = raw.filter((key) => typeof key === 'string');
    } catch {
      // An unreadable file: everything is said again, once.
    }
  }
  const woke = wake(facts, verdicts, said);
  let text = woke.text;
  if (dir && !args.dryRun) {
    writeFileSync(
      path.join(dir, 'epic-close.json'),
      JSON.stringify(stateOf(facts, verdicts), null, 2) + '\n',
    );
    writeFileSync(
      path.join(dir, 'epic-close-said.json'),
      JSON.stringify([...new Set([...said, ...woke.said])]) + '\n',
    );
    text += `\nThe Epic page's data: ${path.join(dir, 'epic-close.json')}\n`;
    // The coordinator's watcher wakes when this file grows: only for a step nothing works on, or
    // for what Stephan is asked for the first time.
    if (woke.idle.length || woke.fresh.length) {
      appendFileSync(path.join(dir, 'epic-close-wake.md'), `\n## ${facts.now}\n\n${woke.text}`);
      text += `Woken: ${path.join(dir, 'epic-close-wake.md')}\n`;
    }
  } else if (!dir) {
    text +=
      "\nNo ledger of this Epic was found (--ledger <folder>): the page's data wasn't written, " +
      'and what waits on Stephan is said every time.\n';
  }
  return text;
}
