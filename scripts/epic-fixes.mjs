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
// - a Fixes line in the final PR (the open or merged PR from `epic/<epic>` into main, or
//   `--final`) with no lane PR behind it;
// - an issue a lane PR fixes that the final PR leaves out.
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
 * The issues a body closes, by GitHub's closing keywords and an optional colon: `#N`,
 * `owner/name#N` of this repository, or a link to one of its issues. Sorted, without repeats.
 * @param {string} body @param {string} repo
 */
export function closedBy(body, repo) {
  const name = repo.replace(/[.\\/]/g, '\\$&');
  const ref = `(?:#|${name}#|https://github\\.com/${name}/(?:issues|pull)/)(\\d+)`;
  const keyword = new RegExp(
    `\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b:?[ \\t]+${ref}(?![\\w/])`,
    'gi',
  );
  /** @type {Set<number>} */
  const found = new Set();
  for (const match of proseOf(body).matchAll(keyword)) found.add(Number(match[1]));
  return [...found].sort((a, b) => a - b);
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
 * @typedef {{ number: number, body: string }} LanePr
 * @typedef {{ number: number, comment: { body: string, createdAt: string } | null }} IssueNote
 * @typedef {{ epic: number, lanePrs: LanePr[], labelled: number[],
 *   finalPr: { number: number, body: string } | null, notes: IssueNote[] }} Facts
 */

/** @param {Facts} facts @param {string} repo */
export function check(facts, repo) {
  /** @type {Map<number, number[]>} */
  const fixedBy = new Map();
  for (const pr of facts.lanePrs) {
    for (const issue of closedBy(pr.body, repo)) {
      fixedBy.set(issue, [...(fixedBy.get(issue) ?? []), pr.number]);
    }
  }
  const fixed = [...fixedBy.keys()].sort((a, b) => a - b);
  const inFinal = facts.finalPr ? closedBy(facts.finalPr.body, repo) : null;

  /** @type {string[]} */
  const problems = [];
  for (const issue of facts.labelled) {
    if (!fixedBy.has(issue)) {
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

  /** @type {string[]} */
  const toRead = [];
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
  return { fixed, fixedBy, inFinal, problems, toRead };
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

function token() {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return env;
  return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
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
        after: $after) { pageInfo { hasNextPage endCursor } nodes { number body state mergedAt } } } }`;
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const epic = /** @type {number} */ (args.epic);
  const [owner = '', name = ''] = args.repo.split('/');
  const lanePrs = await prs(owner, name, { base: `epic/${epic}` }, ['MERGED']);
  /** @type {{ number: number, body: string, mergedAt: string | null } | null} */
  let finalPr;
  if (args.final) {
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
        { owner, name, n: args.final },
      )
    );
    finalPr = data.repository.pullRequest;
  } else {
    const finals = await prs(owner, name, { base: 'main', head: `epic/${epic}` }, [
      'OPEN',
      'MERGED',
    ]);
    finalPr = finals.find((pr) => pr.state === 'OPEN') ?? finals[0] ?? null;
  }
  /** @type {Facts} */
  const facts = {
    epic,
    lanePrs,
    labelled: await labelled(owner, name, epic),
    finalPr,
    notes: [],
  };
  const first = check(facts, args.repo);
  facts.notes = await notes(owner, name, first.fixed, finalPr?.mergedAt ?? null);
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
