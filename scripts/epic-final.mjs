#!/usr/bin/env node
// An Epic's final pull request when it doesn't come from `epic/<n>` (#2210). Epic #1899's build
// was pinned at one commit of its branch with a revert on top, and #2177 merged that from
// `coord/build-25`: the closing check, the scorecard, the Fixes list and the postmortem workflow
// all looked for a pull request from `epic/1899`, and saw none.
//
// Such a pull request is named on the Epic's issue, in a comment of the repository owner's that
// `epic-close.mjs <n> --final <PR>` writes (in the same machine-readable style as `--prove`):
//
//   **The final pull request of Epic #<n> is #<PR>** …
//   <!-- epic-close {"step":"final-pr","final":<PR>,"pinned":"<sha>"} -->
//
// The newest such comment wins. A named pull request counts only if it goes into main, is open or
// merged (not closed unmerged), is from this repository (not a fork), was opened by the
// repository's owner, and brings a commit of `epic/<n>`: the pinned commit, the newest commit the
// two branches share, recorded when the comment is written (the branch is deleted at clean-up).
// Otherwise it is refused, with the reason. Without such a comment, the final PR is the one from
// `epic/<n>`, as it always was.
//
//   node scripts/epic-final.mjs <epic>              the named final PR and whether it counts
//   node scripts/epic-final.mjs --naming <PR>       the open Epics that name <PR> as their final
//                                                   PR, one number a line (the postmortem workflow)
//
// No dependencies: plain Node 24, and the token from GITHUB_TOKEN, GH_TOKEN or `gh auth token`.
// Nothing here imports the other Epic scripts (they import this), so a client is passed in: any
// object with `owner`, `name`, `graphql(query, variables)` and `fetch(path)` (epic-scorecard's
// GitHub class is one).

import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** The closing step a final PR's comment is filed under. */
export const FINAL_STEP = 'final-pr';
/** The mark of a closing check's comment (`epic-close.mjs`'s PROOF_START). */
const MARK = '<!-- epic-close ';

/**
 * @typedef {{ owner: string, name: string,
 *   graphql: (query: string, variables: Record<string, unknown>) => Promise<unknown>,
 *   fetch: (path: string) => Promise<{ body: unknown }> }} Client
 * @typedef {{ body: string, createdAt: string, lastEditedAt?: string | null, url?: string,
 *   authorAssociation: string }} Comment
 * @typedef {{ number: number, pinned: string | null, at: string, url: string | null }} Named
 * @typedef {{ number: number, url: string, state: 'OPEN' | 'MERGED' | 'CLOSED', isDraft: boolean,
 *   baseRefName: string, headRefName: string, headSha: string, mergeSha: string | null,
 *   mergedAt: string | null, crossRepository: boolean, author: string, body: string,
 *   checks: string | null, mainBefore: string | null }} NamedPr
 * `mainBefore`: main as the pull request found it: its merge commit's first parent once merged,
 * else the base's tip.
 * @typedef {{ pinned: string | null, onEpic: boolean | null, inHead: boolean,
 *   onMainBefore: boolean }} Holds
 * `onEpic` is null when `epic/<n>` is no longer on GitHub to ask (deleted at clean-up).
 * @typedef {{ pr: NamedPr | null, pinned: string | null, refused: string | null,
 *   behind?: number | null }} Judged
 * `behind`: when the pinned commit was just found, how many commits of `epic/<n>` came after it
 * that the pull request doesn't have.
 */

/**
 * The data of a comment's own machine line, `<!-- epic-close {…} -->`, or null: the last line
 * that is that mark alone, outside fenced code. A mark quoted (`> <!-- …`), indented or inside a
 * code block is someone else's text the owner shows, and is not read.
 * @param {string} body
 */
export function machineLine(body) {
  /** @type {string | null} */
  let found = null;
  /** @type {string | null} */
  let fence = null;
  for (const line of body.split(/\r?\n/)) {
    const opens = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      // Only a bare fence closes one: "```js" inside a block is text, as on GitHub.
      const closes = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (closes && closes[0] === fence[0] && closes.length >= fence.length) fence = null;
      continue;
    }
    if (opens) {
      fence = opens;
      continue;
    }
    const end = line.trimEnd();
    if (line.startsWith(MARK) && end.endsWith(' -->')) {
      found = end.slice(MARK.length, -' -->'.length);
    }
  }
  return found;
}

/**
 * The newest final PR the repository owner names among an Epic issue's comments, or null. Only
 * the owner's comments count: anyone can write one that looks the same. A comment's time is its
 * last edit, if any.
 * @param {Comment[]} comments @returns {Named | null}
 */
export function namedFinalIn(comments) {
  /** @type {Named | null} */
  let newest = null;
  for (const comment of comments) {
    if (comment.authorAssociation !== 'OWNER') continue;
    const line = machineLine(comment.body);
    if (line === null) continue;
    /** @type {{ step?: unknown, final?: unknown, pinned?: unknown }} */
    let data;
    try {
      const raw = /** @type {unknown} */ (JSON.parse(line));
      if (!raw || typeof raw !== 'object') continue;
      data = raw;
    } catch {
      continue;
    }
    if (data.step !== FINAL_STEP) continue;
    if (typeof data.final !== 'number' || !Number.isInteger(data.final) || data.final < 1) {
      continue;
    }
    const pinned =
      typeof data.pinned === 'string' && /^[0-9a-f]{40}$/.test(data.pinned) ? data.pinned : null;
    const when = [comment.createdAt, comment.lastEditedAt ?? ''].sort().at(-1) ?? '';
    if (!newest || when >= newest.at) {
      newest = { number: data.final, pinned, at: when, url: comment.url ?? null };
    }
  }
  return newest;
}

/**
 * The comment that names an Epic's final PR: words for a person, and the data in an HTML comment
 * in the style of `epic-close.mjs`'s proofs.
 * @param {number} epic @param {number} number @param {string} pinned
 */
export function formatFinal(epic, number, pinned) {
  const data = JSON.stringify({ step: FINAL_STEP, final: number, pinned })
    .replaceAll('--', '-\\u002d')
    .replaceAll('>', '\\u003e');
  return [
    `**The final pull request of Epic #${epic} is #${number}**, which merges \`epic/${epic}\` ` +
      `as pinned at ${pinned.slice(0, 9)}. The closing check, the scorecard, the Fixes list and ` +
      `the postmortem read it in place of a pull request from \`epic/${epic}\` (#2210).`,
    '',
    `${MARK}${data} -->`,
    '',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  ].join('\n');
}

/**
 * Why a named pull request isn't the Epic's final PR, in plain words, or null when it is. Without
 * `holds`, only the pull request itself is judged (before any comparison is asked for).
 * @param {Pick<NamedPr, 'number' | 'state' | 'baseRefName' | 'crossRepository' | 'author'>} pr
 * @param {number} epic @param {string} owner @param {Holds | null} holds
 */
export function refusalOf(pr, epic, owner, holds) {
  const branch = `\`epic/${epic}\``;
  if (pr.baseRefName !== 'main') return `#${pr.number} goes into \`${pr.baseRefName}\`, not main`;
  if (pr.state === 'CLOSED') return `#${pr.number} was closed without merging`;
  if (pr.crossRepository) return `#${pr.number} is from a fork, not from this repository`;
  if (pr.author !== owner) {
    return `#${pr.number} was opened by ${pr.author || 'nobody known'}, not by the repository's owner`;
  }
  if (!holds) return null;
  if (!holds.pinned) {
    return `${branch} isn't on GitHub, so the commit of it that #${pr.number} brings can't be found`;
  }
  const pinned = holds.pinned.slice(0, 9);
  if (holds.onEpic === false) return `${pinned}, the commit it was named with, isn't on ${branch}`;
  if (!holds.inHead) return `#${pr.number}'s head doesn't hold ${pinned}, the commit of ${branch}`;
  if (holds.onMainBefore) {
    return `#${pr.number} brings no commit of ${branch}: ${pinned} was on main before it`;
  }
  return null;
}

/** Whether `ancestor` is `descendant` or before it. @param {unknown} compared */
const holdsIt = (compared) => {
  const status = /** @type {{ status?: string }} */ (compared).status;
  return status === 'ahead' || status === 'identical';
};

/** @param {unknown} error */
const notFound = (error) => /^404\b/.test(error instanceof Error ? error.message : String(error));

/**
 * @typedef {{ number: number, url: string, state: NamedPr['state'], isDraft: boolean,
 *   baseRefName: string, headRefName: string, headRefOid?: string, baseRefOid?: string | null,
 *   mergedAt?: string | null, isCrossRepository: boolean, body?: string | null,
 *   author?: { login: string } | null,
 *   mergeCommit?: { oid: string, parents?: { nodes: { oid: string }[] } } | null,
 *   commits?: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] } }} ApiPr
 * @typedef {{ pageInfo: { hasNextPage: boolean, endCursor: string | null },
 *   nodes: Comment[] }} CommentPage
 */

/**
 * A pull request as the checks read it, or null when there is none of that number.
 * @param {Client} gh @param {number} number @returns {Promise<NamedPr | null>}
 */
export async function pullRequest(gh, number) {
  const query = `query($owner: String!, $name: String!, $n: Int!) {
    repository(owner: $owner, name: $name) { issueOrPullRequest(number: $n) {
      ... on PullRequest { number url state isDraft baseRefName headRefName headRefOid baseRefOid
        mergedAt isCrossRepository body author { login }
        mergeCommit { oid parents(first: 1) { nodes { oid } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } } }`;
  const data = /** @type {{ repository?: { issueOrPullRequest?: ApiPr | null } } | null} */ (
    await gh.graphql(query, { owner: gh.owner, name: gh.name, n: number })
  );
  const node = data?.repository?.issueOrPullRequest;
  if (!node || typeof node.headRefOid !== 'string') return null;
  return {
    number: node.number,
    url: node.url,
    state: node.state,
    isDraft: node.isDraft,
    baseRefName: node.baseRefName,
    headRefName: node.headRefName,
    headSha: node.headRefOid,
    mergeSha: node.mergeCommit?.oid ?? null,
    mergedAt: node.mergedAt ?? null,
    crossRepository: node.isCrossRepository,
    author: node.author?.login ?? '',
    body: node.body ?? '',
    checks: node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
    mainBefore:
      node.state === 'MERGED'
        ? (node.mergeCommit?.parents?.nodes?.[0]?.oid ?? null)
        : (node.baseRefOid ?? null),
  };
}

/**
 * A named pull request, judged: whether it is the Epic's final PR, and the commit of `epic/<n>`
 * it brings. `pinned` is the commit recorded when it was named; without one, it is the newest
 * commit `epic/<n>` and the pull request's head share (one comparison). Up to three comparisons.
 * @param {Client} gh @param {number} epic @param {number} number @param {string | null} pinned
 * @returns {Promise<Judged>}
 */
export async function judgeNamed(gh, epic, number, pinned) {
  const pr = await pullRequest(gh, number);
  if (!pr)
    return { pr: null, pinned, refused: `#${number} isn't a pull request of this repository` };
  const api = `/repos/${gh.owner}/${gh.name}/compare`;
  const branch = `epic/${epic}`;
  const before = refusalOf(pr, epic, gh.owner, null);
  if (before) return { pr, pinned, refused: before };
  /** @type {Holds} */
  const holds = { pinned, onEpic: null, inHead: false, onMainBefore: false };
  /** @type {number | null} */
  let behind = null;
  if (!pinned) {
    try {
      const { body } = await gh.fetch(`${api}/${branch}...${pr.headSha}?per_page=1`);
      const compared = /** @type {{ merge_base_commit?: { sha?: string }, behind_by?: number }} */ (
        body
      );
      holds.pinned = compared.merge_base_commit?.sha ?? null;
      behind = typeof compared.behind_by === 'number' ? compared.behind_by : null;
      holds.onEpic = true;
      holds.inHead = true;
    } catch (error) {
      if (!notFound(error)) throw error;
    }
  } else {
    try {
      holds.onEpic = holdsIt((await gh.fetch(`${api}/${pinned}...${branch}?per_page=1`)).body);
    } catch (error) {
      if (!notFound(error)) throw error;
    }
    try {
      holds.inHead = holdsIt((await gh.fetch(`${api}/${pinned}...${pr.headSha}?per_page=1`)).body);
    } catch (error) {
      if (!notFound(error)) throw error;
    }
  }
  if (holds.pinned && holds.onEpic !== false && holds.inHead && pr.mainBefore) {
    holds.onMainBefore = holdsIt(
      (await gh.fetch(`${api}/${holds.pinned}...${pr.mainBefore}?per_page=1`)).body,
    );
  }
  return { pr, pinned: holds.pinned, refused: refusalOf(pr, epic, gh.owner, holds), behind };
}

/**
 * The comments of an Epic's issue, and whether it is open; null when there is no such issue.
 * @param {Client} gh @param {number} epic
 * @returns {Promise<{ open: boolean, comments: Comment[] } | null>}
 */
export async function issueComments(gh, epic) {
  const query = `query($owner: String!, $name: String!, $n: Int!, $after: String) {
    repository(owner: $owner, name: $name) { issue(number: $n) { state
      comments(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
        nodes { body createdAt lastEditedAt url authorAssociation } } } } }`;
  /** @type {Comment[]} */
  const comments = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    const data =
      /** @type {{ repository?: { issue?: { state: string, comments: CommentPage } | null } }} */ (
        await gh.graphql(query, { owner: gh.owner, name: gh.name, n: epic, after })
      );
    const node = data?.repository?.issue;
    if (!node) return null;
    comments.push(...node.comments.nodes);
    if (!node.comments.pageInfo.hasNextPage) return { open: node.state === 'OPEN', comments };
    after = node.comments.pageInfo.endCursor;
  }
}

/**
 * The final PR named on an Epic's issue, judged; null when none is named (then it is the pull
 * request from `epic/<n>`, as before).
 * @param {Client} gh @param {number} epic @param {Comment[] | null} [comments] the issue's, if read
 * @returns {Promise<(Judged & { named: Named }) | null>}
 */
export async function namedFinal(gh, epic, comments = null) {
  const all = comments ?? (await issueComments(gh, epic))?.comments ?? [];
  const named = namedFinalIn(all);
  if (!named) return null;
  return { named, ...(await judgeNamed(gh, epic, named.number, named.pinned)) };
}

/**
 * The open Epics whose issue names `number` as their final PR, and for which it counts. An Epic is
 * found by its milestone, titled `Epic #<n>…`.
 * @param {Client} gh @param {number} number @returns {Promise<number[]>}
 */
export async function epicsNaming(gh, number) {
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
    milestones(first: 100, states: [OPEN], orderBy: { field: NUMBER, direction: DESC }) {
      nodes { title } } } }`;
  const data = /** @type {{ repository: { milestones: { nodes: { title: string }[] } } }} */ (
    await gh.graphql(query, { owner: gh.owner, name: gh.name })
  );
  const epics = data.repository.milestones.nodes
    .map((m) => Number(/^Epic #(\d+)\b/.exec(m.title)?.[1]))
    .filter((n) => Number.isInteger(n) && n > 0);
  /** @type {number[]} */
  const out = [];
  for (const epic of [...new Set(epics)]) {
    const issue = await issueComments(gh, epic);
    if (!issue?.open || namedFinalIn(issue.comments)?.number !== number) continue;
    const judged = await namedFinal(gh, epic, issue.comments);
    if (judged && !judged.refused) out.push(epic);
  }
  return out;
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ epic: number | null, naming: number | null, repo: string }} */
  const args = {
    epic: null,
    naming: null,
    repo: process.env['GITHUB_REPOSITORY'] || 'skadauke/redlines',
  };
  const usage = 'usage: epic-final.mjs <epic> | --naming <PR> [--repo owner/name]';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--naming') args.naming = Number((argv[++i] ?? '').replace(/^#/, ''));
    else if (arg === '--repo') args.repo = argv[++i] ?? '';
    else if (/^#?\d+$/.test(arg)) args.epic = Number(arg.replace(/^#/, ''));
    else throw new Error(usage);
  }
  if (args.naming !== null && !(Number.isInteger(args.naming) && args.naming > 0)) {
    throw new Error(`--naming takes a pull request's number\n${usage}`);
  }
  if ((args.epic === null) === (args.naming === null)) throw new Error(usage);
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { GitHub } = await import('./epic-scorecard.mjs');
  const gh = new GitHub(args.repo);
  if (args.naming !== null) {
    for (const epic of await epicsNaming(gh, args.naming)) process.stdout.write(`${epic}\n`);
    return;
  }
  const epic = /** @type {number} */ (args.epic);
  const judged = await namedFinal(gh, epic);
  if (!judged) {
    process.stdout.write(
      `Epic #${epic}'s issue names no final PR: it is the one from epic/${epic}\n`,
    );
  } else if (judged.refused) {
    process.stdout.write(
      `Epic #${epic} names #${judged.named.number}, refused: ${judged.refused}\n`,
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `Epic #${epic}'s final PR is #${judged.named.number}, which brings ` +
        `${judged.pinned?.slice(0, 9)} of epic/${epic}\n`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
