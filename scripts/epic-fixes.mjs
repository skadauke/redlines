#!/usr/bin/env node
// The issues an Epic's final PR closes, made from the lane PRs that fixed them (#1344). #930's
// final PR closed three issues that weren't done, from a Fixes list typed by hand.
//
//   node scripts/epic-fixes.mjs <epic> [--final <pr>] [--repo <owner/name>]
//
// It reads every PR merged into `epic/<epic>` and the issues each one closes by GitHub's own
// words (`Fixes #N`, `Closes #N`, `Resolves #N` and their other tenses; "Part of #N" and "Refs #N"
// close nothing). It prints those issues as the final PR's Fixes lines, then the problems:
// - an issue in the Epic's milestone labelled `fixed-on-epic` that no merged lane PR fixes;
// - a Fixes line in the final PR (`--final`, else the one the Epic's issue names, #2210, else the
//   open or merged PR from `epic/<epic>` into main) with no lane PR behind it;
// - an issue a lane PR fixes that the final PR leaves out;
// - a number that a closing word names and that is a pull request, not an issue (#1534): prose
//   such as "did say Fixes: #1055" reads as a closing word to GitHub as well. It asks GitHub which
//   of the numbers are pull requests, and leaves them off the list;
// - a closing word right after a negation, as in "does **not** close #401" (#1841): it closes
//   nothing here, but GitHub reads it as closing, so a lane PR's is checked by hand and the final
//   PR's is reworded.
// And, to read before the merge: each fixed issue whose newest comment says it isn't done ("still
// open", "not started", "is left", …), which is how #930's three were found afterwards.
//
// What it doesn't see:
// - a lane PR reverted after it merged still counts as fixing its issues;
// - a lane PR merged straight into main isn't read (its issues closed when it merged);
// - an issue finished by PRs that only name it in a title, or say "Part of", isn't fixed here;
// - the read list looks only at each issue's newest comment, and only for a few phrases.
//
// It exits 1 when there is a problem. No dependencies: plain Node 24, and the token from
// GITHUB_TOKEN, GH_TOKEN or `gh auth token`.

import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { namedFinal } from './epic-final.mjs';

// ---------------------------------------------------------------------------------------------
// Reading bodies: no network, so the tests feed them strings.

/**
 * A body's prose: without fenced code, inline code and HTML comments, where an example of a
 * closing word closes nothing.
 * @param {string} body
 */
export function proseOf(body) {
  // Code first: a body that writes `<!--sub id …-->` in backticks opens no comment.
  return body
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm, ' ')
    .replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

/**
 * A negation right before a closing word, at the end of the text before it in its paragraph, with
 * Markdown's emphasis taken out (#1841): "does not", "does **not**", "doesn't", "cannot", "can't",
 * "never", "no longer", "without". An aside may stand between, in commas or brackets ("does not,
 * however, close", "does not (yet) close"), and so may a soft line break.
 */
const NEGATION =
  /(?:\bnot|\bcannot|\bnever|\bno longer|\bwithout|n['’]t)(?:\s*(?:,[^,\n]{1,40},|\([^()\n]{1,40}\)))?\s*$/i;

/**
 * A quoted example in a lane PR's prose, on one line: `"does not close #5"`, `**"Fixes #1926" not
 * earned**` (#2210). A lane PR quotes the words it is about; it doesn't close by them.
 */
const QUOTED = /"[^"\n]{0,200}"|“[^”\n]{0,200}”/g;

/**
 * A closing word that waits for something: "Close #1850 after that run", "… once #2177 merges"
 * (#2210). Narrow on purpose: "Fixes #12 when the list is empty", "… if a cell holds a pipe",
 * "… after an undo" or "… once the list is empty" says what a real fix fixes. `after` and `once`
 * wait only on something named: "that", "this", "it" or a number.
 */
const CONDITION = /^[\s,]*(?:until|as soon as|(?:after|once) (?:that|this|it|#\d+))\b/i;

/** What joins a second closing word, a bare verb, to a negated first: "does not close #5 or fix #6". */
const JOINED = /^\s*,?\s*(?:or|and|nor)\s*$/i;

/**
 * Every number a body names with GitHub's closing keywords and an optional colon (`#N`,
 * `owner/name#N` of this repository, or a link to one of its issues), whether a negation
 * comes right before the keyword, and whether a condition comes right after it. A lane PR's body
 * (`lane`) is read as a person writes it: a closing word in quotes is an example, `quoted`, to be
 * read by hand (#2210). The final PR's is read as GitHub reads it, quotes and all, since GitHub
 * closes by it.
 * @param {string} body @param {string} repo @param {boolean} [lane]
 * @returns {{ number: number, negated: boolean, conditional: boolean, quoted: boolean }[]}
 */
function closingWords(body, repo, lane = false) {
  const name = repo.replace(/[.\\/]/g, '\\$&');
  const ref = `(?:#|${name}#|https://github\\.com/${name}/(?:issues|pull)/)(\\d+)`;
  const keyword = new RegExp(
    `\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b:?[ \\t]+${ref}(?![\\w/])`,
    'gi',
  );
  const prose = proseOf(body);
  const quotes = lane
    ? [...prose.matchAll(QUOTED)].map((m) => [m.index, m.index + m[0].length])
    : [];
  /** @type {{ number: number, negated: boolean, conditional: boolean, quoted: boolean }[]} */
  const out = [];
  let previousEnd = -1;
  /** @type {boolean} */
  let previousNegated = false;
  for (const match of prose.matchAll(keyword)) {
    // The paragraph so far: a soft line break doesn't end a sentence, a blank line does.
    const start = prose.lastIndexOf('\n\n', match.index);
    const before = prose.slice(start < 0 ? 0 : start + 2, match.index).replace(/[*_~]/g, '');
    // Only the bare verb carries the negation on: "does not close #5 or fix #6", while "and
    // closes #7" says it does.
    /** @type {boolean} */
    const joined =
      previousNegated &&
      /^(?:close|fix|resolve)\b/i.test(match[0]) &&
      previousEnd >= 0 &&
      JOINED.test(prose.slice(previousEnd, match.index).replace(/[*_~]/g, ''));
    /** @type {boolean} */
    const negated = joined || NEGATION.test(before);
    const after = prose.slice(match.index + match[0].length, match.index + match[0].length + 40);
    const quoted = quotes.some(([from = 0, to = 0]) => match.index > from && match.index < to);
    out.push({
      number: Number(match[1]),
      negated,
      conditional: lane && CONDITION.test(after),
      quoted,
    });
    previousEnd = match.index + match[0].length;
    previousNegated = negated;
  }
  return out;
}

/**
 * The issues a body closes: those it names with a closing word, but not right after a negation.
 * GitHub's own parser would close an issue in "does **not** close #401" too, which is why the
 * script must not copy it into the final PR (#1841). Sorted, without repeats.
 * @param {string} body @param {string} repo
 */
export function closedBy(body, repo) {
  const found = closingWords(body, repo)
    .filter((word) => !word.negated)
    .map((word) => word.number);
  return [...new Set(found)].sort((a, b) => a - b);
}

/**
 * The issues a lane PR closes (#2210): as `closedBy`, but a quoted closing word is an example and
 * one that waits for something ("Close #1850 after that run") closes nothing yet; both are read by
 * hand (`quotedIn`, `laterIn`). Sorted, without repeats.
 * @param {string} body @param {string} repo
 */
export function laneCloses(body, repo) {
  const found = closingWords(body, repo, true)
    .filter((word) => !word.negated && !word.conditional && !word.quoted)
    .map((word) => word.number);
  return [...new Set(found)].sort((a, b) => a - b);
}

/**
 * The issues a lane PR names with a closing word that waits for something, and closes nowhere
 * else in it (#2210). Sorted, without repeats.
 * @param {string} body @param {string} repo
 */
export function laterIn(body, repo) {
  const closes = new Set(laneCloses(body, repo));
  const found = closingWords(body, repo, true)
    .filter((word) => word.conditional && !word.negated && !word.quoted && !closes.has(word.number))
    .map((word) => word.number);
  return [...new Set(found)].sort((a, b) => a - b);
}

/**
 * The issues a lane PR names with a closing word in quotes, and closes nowhere else in it (#2210):
 * an example, or a quoted title, which a person reads. Sorted, without repeats.
 * @param {string} body @param {string} repo
 */
export function quotedIn(body, repo) {
  const closes = new Set(laneCloses(body, repo));
  const found = closingWords(body, repo, true)
    .filter((word) => word.quoted && !closes.has(word.number))
    .map((word) => word.number);
  return [...new Set(found)].sort((a, b) => a - b);
}

/**
 * The issues a body names with a closing word right after a negation, and closes nowhere else in
 * it (#1841). Sorted, without repeats. `lane`: read as a lane PR's (`laneCloses`).
 * @param {string} body @param {string} repo @param {boolean} [lane]
 */
export function negatedIn(body, repo, lane = false) {
  const closes = new Set(lane ? laneCloses(body, repo) : closedBy(body, repo));
  const found = closingWords(body, repo, lane)
    .filter((word) => word.negated && !word.quoted && !closes.has(word.number))
    .map((word) => word.number);
  return [...new Set(found)].sort((a, b) => a - b);
}

/** Words in a comment that say the issue isn't done. */
const NOT_DONE =
  /\b(still open|still there|still fails|not started|not done|not fixed|not yet|is left|are left|left open|remains? open|partly)\b/i;

/**
 * The words of a comment that say its issue isn't done, or null.
 * @param {string} body
 */
export function notDone(body) {
  const match = NOT_DONE.exec(body);
  if (!match) return null;
  // The sentence it is in: from after the last full stop (or line break) before it to the next.
  const head = body.slice(0, match.index);
  const ends = [...head.matchAll(/[.!?](?=\s)|\n/g)];
  const start = (ends.at(-1)?.index ?? -1) + 1;
  const tail = /[.!?](?=\s|$)|\n/.exec(body.slice(match.index + match[0].length));
  const end = tail ? match.index + match[0].length + tail.index + 1 : body.length;
  const sentence = body.slice(start, end).trim();
  if (sentence.length <= 160) return sentence;
  // A long sentence is cut to its end, where the words that matched are.
  const to = end - start;
  const from = Math.max(0, match.index - start - 100);
  return `…${body.slice(start + from, start + Math.min(to, from + 159)).trim()}`;
}

/**
 * @typedef {{ number: number, body: string, mergedAt?: string | null,
 *   mergeCommit?: { oid: string } | null }} LanePr
 * @typedef {{ number: number, comment: { body: string, createdAt: string } | null }} IssueNote
 * @typedef {{ epic: number, lanePrs: LanePr[], labelled: number[],
 *   finalPr: { number: number, body: string } | null, notes: IssueNote[], pulls?: number[],
 *   pastPin?: number[] }} Facts
 * `pastPin`: for a named final PR (#2210), the lane PRs merged into `epic/<n>` that its pinned
 * commit doesn't hold: their issues belong to the next Epic.
 * `pulls` are the numbers, among those that the lane PRs and the final PR name with a closing
 * word, that GitHub says are pull requests (#1534); none, when it wasn't asked.
 */

/** "a", "a and b", "a, b and c". @param {string[]} items */
function joined(items) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** @param {Facts} facts @param {string} repo */
export function check(facts, repo) {
  const pulls = new Set(facts.pulls ?? []);
  /** @type {Map<number, number[]>} */
  const fixedBy = new Map();
  /** The pull requests that a closing word names, by whose body: they close nothing (#1534).
   * @type {Map<number, string[]>} */
  const pullNamedBy = new Map();
  /** @param {number} number @param {string} who */
  const namedPull = (number, who) =>
    pullNamedBy.set(number, [...(pullNamedBy.get(number) ?? []), who]);
  /** Issues fixed only by lane PRs merged after a named final PR's pin (#2210): the next Epic's.
   * @type {Map<number, number[]>} */
  const afterPin = new Map();
  const after = new Set(facts.pastPin ?? []);
  /** @param {LanePr} pr */
  const pastPin = (pr) => after.has(pr.number);
  const inPin = facts.lanePrs.filter((pr) => !pastPin(pr));
  for (const pr of facts.lanePrs) {
    const past = pastPin(pr);
    for (const issue of laneCloses(pr.body, repo)) {
      if (pulls.has(issue)) namedPull(issue, `lane PR #${pr.number}`);
      else if (past) afterPin.set(issue, [...(afterPin.get(issue) ?? []), pr.number]);
      else fixedBy.set(issue, [...(fixedBy.get(issue) ?? []), pr.number]);
    }
  }
  for (const issue of fixedBy.keys()) afterPin.delete(issue);
  const fixed = [...fixedBy.keys()].sort((a, b) => a - b);
  const closing = facts.finalPr ? closedBy(facts.finalPr.body, repo) : null;
  for (const issue of closing ?? []) {
    if (pulls.has(issue)) namedPull(issue, `the final PR #${facts.finalPr?.number}`);
  }
  const inFinal = closing ? closing.filter((issue) => !pulls.has(issue)) : null;

  /** @type {string[]} */
  const problems = [];
  for (const [number, who] of [...pullNamedBy].sort(([a], [b]) => a - b)) {
    problems.push(
      `#${number} is a pull request, not an issue: ${joined(who)} ` +
        `${who.length > 1 ? 'name' : 'names'} it with a closing word, so it is not on the list.`,
    );
  }
  /** @type {string[]} */
  const toRead = [];
  // "Does not close #N" and "Close #N after that run" close nothing here, nor on GitHub (into the
  // Epic's branch): read by hand, not a problem of the list (#1841, #2210).
  for (const pr of inPin) {
    for (const issue of negatedIn(pr.body, repo, true)) {
      if (fixedBy.has(issue)) continue;
      toRead.push(
        `#${pr.number} names #${issue} after a negation, so it is left off the list: check by ` +
          "hand that it isn't done.",
      );
    }
    for (const issue of quotedIn(pr.body, repo)) {
      if (fixedBy.has(issue) || pulls.has(issue)) continue;
      toRead.push(
        `#${pr.number} names #${issue} with a closing word in quotes, as an example or a title, ` +
          'so it is left off the list: check by hand whether it fixes it.',
      );
    }
    for (const issue of laterIn(pr.body, repo)) {
      if (fixedBy.has(issue)) continue;
      toRead.push(
        `#${pr.number} says to close #${issue} only once something else is done, so it is left ` +
          'off the list: check by hand whether it is.',
      );
    }
  }
  for (const issue of facts.finalPr ? negatedIn(facts.finalPr.body, repo) : []) {
    problems.push(
      `The final PR #${facts.finalPr?.number} names #${issue} after a negation, which GitHub ` +
        'reads as closing it: reword it.',
    );
  }
  for (const issue of facts.labelled) {
    if (!fixedBy.has(issue) && !afterPin.has(issue)) {
      problems.push(
        `#${issue} is labelled \`fixed-on-epic\`, but no lane PR merged into ` +
          `\`epic/${facts.epic}\` fixes it.`,
      );
    }
  }
  if (facts.finalPr && inFinal) {
    for (const issue of inFinal) {
      if (!fixedBy.has(issue)) {
        problems.push(
          `#${issue}: the final PR #${facts.finalPr.number} closes it, but no lane ` +
            'PR merged into the Epic fixes it.',
        );
      }
    }
    for (const issue of fixed) {
      if (!inFinal.includes(issue)) {
        problems.push(
          `#${issue}: lane PR ${fixedBy
            .get(issue)
            ?.map((n) => `#${n}`)
            .join(', ')} ` + `fixes it, but the final PR #${facts.finalPr.number} leaves it out.`,
        );
      }
    }
  }

  for (const note of facts.notes) {
    if (!fixedBy.has(note.number) || !note.comment) continue;
    const words = notDone(note.comment.body);
    if (words) {
      toRead.push(
        `#${note.number} (fixed by ${fixedBy
          .get(note.number)
          ?.map((n) => `#${n}`)
          .join(', ')}): ` +
          `its newest comment, of ${note.comment.createdAt.slice(0, 10)}, says "${words}"`,
      );
    }
  }
  return { fixed, fixedBy, inFinal, problems, toRead, afterPin };
}

/** @param {Facts} facts @param {ReturnType<typeof check>} result */
export function format(facts, result) {
  const lines = [
    `## The Fixes list for Epic #${facts.epic}'s final PR`,
    '',
    `${result.fixed.length} issues, fixed by ${facts.lanePrs.length} lane PRs merged into ` +
      `\`epic/${facts.epic}\`.` +
      (facts.finalPr
        ? ` The final PR, #${facts.finalPr.number}, closes ${result.inFinal?.length ?? 0}.`
        : ' There is no final PR yet.'),
    '',
    ...result.fixed.map((issue) => `Fixes #${issue}`),
    '',
    ...(result.afterPin.size
      ? [
          '### After the pin',
          '',
          `Fixed by lane PRs merged into \`epic/${facts.epic}\` after the final PR's pinned ` +
            "commit: not in it, and left for the next Epic's final PR.",
          '',
          ...[...result.afterPin]
            .sort(([a], [b]) => a - b)
            .map(([issue, prs]) => `- #${issue} (${prs.map((n) => `#${n}`).join(', ')})`),
          '',
        ]
      : []),
    '### Problems',
    '',
    ...(result.problems.length ? result.problems.map((p) => `- ${p}`) : ['None.']),
    '',
    '### Read before the merge',
    '',
    ...(result.toRead.length
      ? result.toRead.map((r) => `- ${r}`)
      : ['No fixed issue has a newest comment that says it is not done.']),
  ];
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// GitHub

/** @type {string | undefined} */
let cachedToken;

function token() {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return env;
  cachedToken ??= execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  return cachedToken;
}

/**
 * Which of `numbers` are pull requests: GitHub sets `pull_request` on the issue of a pull request
 * (#1534). A number that names nothing (404), or an issue that was deleted or moved to another
 * repository (410), is none. Twenty requests at a time.
 * @param {string} owner @param {string} name @param {number[]} numbers @returns {Promise<number[]>}
 */
export async function pullRequestsAmong(owner, name, numbers) {
  /** @type {number[]} */
  const out = [];
  for (let i = 0; i < numbers.length; i += 20) {
    const batch = numbers.slice(i, i + 20);
    const answers = await Promise.all(
      batch.map(async (number) => {
        const res = await globalThis.fetch(
          `https://api.github.com/repos/${owner}/${name}/issues/${number}`,
          {
            headers: {
              authorization: `Bearer ${token()}`,
              accept: 'application/vnd.github+json',
              'user-agent': 'epic-fixes',
            },
          },
        );
        if (res.status === 404 || res.status === 410) return false;
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}\n${await res.text()}`);
        const issue = /** @type {{ pull_request?: unknown }} */ (await res.json());
        return issue.pull_request !== undefined;
      }),
    );
    batch.forEach((number, at) => {
      if (answers[at]) out.push(number);
    });
  }
  return out.sort((a, b) => a - b);
}

/** @param {string} query @param {Record<string, unknown>} variables @returns {Promise<unknown>} */
async function graphql(query, variables) {
  const res = await globalThis.fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token()}`,
      'content-type': 'application/json',
      'user-agent': 'epic-fixes',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}\n${await res.text()}`);
  const result = /** @type {{ data?: unknown, errors?: unknown }} */ (await res.json());
  if (result.errors) throw new Error(JSON.stringify(result.errors));
  return result.data;
}

/**
 * A client for epic-final.mjs: GraphQL, and REST for the comparisons it asks for.
 * @param {string} owner @param {string} name
 * @returns {import('./epic-final.mjs').Client}
 */
function client(owner, name) {
  return {
    owner,
    name,
    graphql,
    fetch: async (path) => {
      const res = await globalThis.fetch(`https://api.github.com${path}`, {
        headers: {
          authorization: `Bearer ${token()}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'epic-fixes',
        },
      });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}\n${await res.text()}`);
      return { body: /** @type {unknown} */ (await res.json()) };
    },
  };
}

/**
 * When a commit was made (its committer's date): for a merge into the Epic's branch, when it
 * merged. @param {string} owner @param {string} name @param {string} sha
 */
async function committedAt(owner, name, sha) {
  const { body } = await client(owner, name).fetch(`/repos/${owner}/${name}/commits/${sha}`);
  return /** @type {{ commit: { committer: { date: string } } }} */ (body).commit.committer.date;
}

/**
 * The lane PRs that a pinned commit doesn't hold (#2210). Those merged before the pin was made
 * are in it; each merged after is asked of GitHub, since a pin pushed or rebased onto the Epic's
 * branch is dated before it landed: its merge commit is in the pin when comparing it with the pin
 * finds the pin ahead or the same. One without a merge commit is taken as in the pin, so that its
 * issue, if the final PR leaves it out, is a problem rather than hidden.
 * @param {string} owner @param {string} name @param {LanePr[]} lanePrs @param {string} pinned
 * @returns {Promise<number[]>}
 */
export async function pastPinOf(owner, name, lanePrs, pinned) {
  const at = await committedAt(owner, name, pinned);
  const gh = client(owner, name);
  /** @type {number[]} */
  const out = [];
  for (const pr of lanePrs) {
    const merge = pr.mergeCommit?.oid;
    if (!pr.mergedAt || pr.mergedAt <= at || !merge) continue;
    const { body } = await gh.fetch(
      `/repos/${owner}/${name}/compare/${merge}...${pinned}?per_page=1`,
    );
    const status = /** @type {{ status?: string }} */ (body).status;
    if (status !== 'ahead' && status !== 'identical') out.push(pr.number);
  }
  return out.sort((a, b) => a - b);
}

/**
 * @typedef {{ pageInfo: { hasNextPage: boolean, endCursor: string | null },
 *   nodes: { number: number, body: string, state: string, mergedAt: string | null }[] }} PrPage
 */

/**
 * PRs by base and head (and state), every page.
 * @param {string} owner @param {string} name @param {{ base: string, head?: string }} refs
 * @param {string[]} states
 */
async function prs(owner, name, refs, states) {
  const query = `query($owner: String!, $name: String!, $base: String!, $head: String,
    $states: [PullRequestState!], $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequests(baseRefName: $base, headRefName: $head, states: $states, first: 100,
        after: $after) { pageInfo { hasNextPage endCursor } nodes { number body state mergedAt mergeCommit { oid } } } } }`;
  /** @type {PrPage['nodes']} */
  const out = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    const variables = { owner, name, base: refs.base, head: refs.head, states, after };
    const data = /** @type {{ repository: { pullRequests: PrPage } }} */ (
      await graphql(query, variables)
    );
    out.push(...data.repository.pullRequests.nodes);
    if (!data.repository.pullRequests.pageInfo.hasNextPage) return out;
    after = data.repository.pullRequests.pageInfo.endCursor;
  }
}

/**
 * The issues of the Epic's milestone labelled `fixed-on-epic`.
 * @param {string} owner @param {string} name @param {number} epic @returns {Promise<number[]>}
 */
async function labelled(owner, name, epic) {
  const query = `query($owner: String!, $name: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      milestones(first: 100, states: [OPEN, CLOSED], orderBy: { field: NUMBER, direction: DESC }) {
        nodes { title issues(first: 100, after: $after, labels: ["fixed-on-epic"]) {
          pageInfo { hasNextPage endCursor } nodes { number } } } } } }`;
  /** @type {number[]} */
  const out = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    /**
     * @type {{ repository: { milestones: { nodes: { title: string, issues: {
     *   pageInfo: { hasNextPage: boolean, endCursor: string | null },
     *   nodes: { number: number }[] } }[] } } }}
     */
    const data = /** @type {any} */ (await graphql(query, { owner, name, after }));
    const milestone = data.repository.milestones.nodes.find((m) =>
      new RegExp(`^Epic #${epic}\\b`).test(m.title),
    );
    if (!milestone) return out;
    out.push(...milestone.issues.nodes.map((n) => n.number));
    if (!milestone.issues.pageInfo.hasNextPage) return out.sort((a, b) => a - b);
    after = milestone.issues.pageInfo.endCursor;
  }
}

/**
 * Each issue's newest comment from before `until` (the final PR's merge, so that an Epic that has
 * merged is read as it stood then), 50 issues a request.
 * @param {string} owner @param {string} name @param {number[]} numbers @param {string | null} until
 * @returns {Promise<IssueNote[]>}
 */
async function notes(owner, name, numbers, until) {
  /** @type {IssueNote[]} */
  const out = [];
  for (let i = 0; i < numbers.length; i += 50) {
    const batch = numbers.slice(i, i + 50);
    const fields = batch
      .map(
        (n) => `i${n}: issueOrPullRequest(number: ${n}) { ... on Issue { number
        comments(last: 20) { nodes { body createdAt } } } }`,
      )
      .join('\n');
    const query = `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) { ${fields} } }`;
    /** @type {{ repository: Record<string, { number?: number, comments?: { nodes: { body: string, createdAt: string }[] } } | null> }} */
    const data = /** @type {any} */ (await graphql(query, { owner, name }));
    for (const issue of Object.values(data.repository)) {
      if (!issue?.number) continue;
      const before = (issue.comments?.nodes ?? []).filter((c) => !until || c.createdAt < until);
      out.push({ number: issue.number, comment: before.at(-1) ?? null });
    }
  }
  return out;
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ epic: number | null, final: number | null, repo: string }} */
  const args = {
    epic: null,
    final: null,
    repo: process.env.GITHUB_REPOSITORY || 'skadauke/redlines',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--final') args.final = Number((argv[++i] ?? '').replace(/^#/, ''));
    else if (arg === '--repo') args.repo = argv[++i] ?? '';
    else args.epic = Number(arg.replace(/^#/, ''));
  }
  if (!args.epic || !Number.isInteger(args.epic)) {
    throw new Error('usage: epic-fixes.mjs <epic> [--final <pr>] [--repo owner/name]');
  }
  if (args.final !== null && !Number.isInteger(args.final)) throw new Error('--final takes a PR');
  return args;
}

/**
 * What GitHub says of an Epic's Fixes list: its lane PRs, its final PR, the issues labelled
 * `fixed-on-epic`, the numbers that are pull requests and each fixed issue's newest comment.
 * The closing check (`epic-close.mjs`) reads it too.
 * `pinned`: a named final PR's pinned commit (#2210), when `final` is given; with no `final`, the
 * one the Epic's issue records. Lane PRs merged after it aren't in the final PR.
 * @param {number} epic @param {number | null} final @param {string} repo
 * @param {string | null} [pinned] @returns {Promise<Facts>}
 */
export async function gather(epic, final, repo, pinned = null) {
  const [owner = '', name = ''] = repo.split('/');
  const lanePrs = await prs(owner, name, { base: `epic/${epic}` }, ['MERGED']);
  /** @type {{ number: number, body: string, mergedAt: string | null } | null} */
  let finalPr;
  /** @type {Awaited<ReturnType<typeof namedFinal>>} */
  let namedOnIssue;
  if (final) {
    /** @typedef {{ number: number, body: string, mergedAt: string | null }} FinalPr */
    const data = /** @type {{ repository: { pullRequest: FinalPr } }} */ (
      await graphql(
        `
          query ($owner: String!, $name: String!, $n: Int!) {
            repository(owner: $owner, name: $name) {
              pullRequest(number: $n) {
                number
                body
                mergedAt
              }
            }
          }
        `,
        { owner, name, n: final },
      )
    );
    finalPr = data.repository.pullRequest;
  } else if ((namedOnIssue = await namedFinal(client(owner, name), epic))) {
    // A final PR the Epic's issue names (#2210): one that doesn't count is an error, not none.
    const { pr, refused } = namedOnIssue;
    if (refused || !pr) {
      throw new Error(
        `Epic #${epic}'s issue names #${namedOnIssue.named.number} as its final PR, which ` +
          `doesn't count: ${refused}`,
      );
    }
    finalPr = { number: pr.number, body: pr.body, mergedAt: pr.mergedAt };
    pinned = namedOnIssue.pinned;
  } else {
    const finals = await prs(owner, name, { base: 'main', head: `epic/${epic}` }, [
      'OPEN',
      'MERGED',
    ]);
    finalPr = finals.find((pr) => pr.state === 'OPEN') ?? finals[0] ?? null;
  }
  // Every number a closing word names, asked of GitHub: a pull request is not an issue (#1534).
  // A quoted one too: a pull request quoted as an example is no note to read (#2210).
  const named = new Set(
    lanePrs.flatMap((pr) => [...laneCloses(pr.body, repo), ...quotedIn(pr.body, repo)]),
  );
  for (const issue of finalPr ? closedBy(finalPr.body, repo) : []) named.add(issue);
  /** @type {Facts} */
  const facts = {
    epic,
    lanePrs,
    labelled: await labelled(owner, name, epic),
    finalPr,
    notes: [],
    pastPin: pinned ? await pastPinOf(owner, name, lanePrs, pinned) : [],
    pulls: await pullRequestsAmong(
      owner,
      name,
      [...named].sort((a, b) => a - b),
    ),
  };
  const first = check(facts, repo);
  facts.notes = await notes(owner, name, first.fixed, finalPr?.mergedAt ?? null);
  return facts;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const facts = await gather(/** @type {number} */ (args.epic), args.final, args.repo);
  const result = check(facts, args.repo);
  process.stdout.write(format(facts, result));
  if (result.problems.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
