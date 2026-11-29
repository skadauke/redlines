#!/usr/bin/env node
// An Epic's scorecard, as Markdown: volume and pace, CI, review, issues and the final PR, read
// from GitHub. `.github/workflows/epic-postmortem.yml` runs it when an Epic's branch merges into
// main, and puts what it prints in the Epic's postmortem issue.
//
//   node scripts/epic-scorecard.mjs <epic> [--previous <epic>|auto] [--repo <owner/name>]
//
// `<epic>` is the Epic's issue number; its branch is `epic/<epic>`, which may be deleted (the
// pull requests keep their base's name). `--previous` adds a column for an earlier Epic; `auto`
// picks the highest-numbered closed milestone titled `Epic #…` below this one. The token is
// GITHUB_TOKEN or GH_TOKEN, else `gh auth token`. No dependencies: plain Node 24.
//
// Where GitHub can't tell, the scorecard says "n/a". Weekly usage isn't on GitHub at all, so its
// line is left for the coordinator.

import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {{ number: number, headRefName: string, createdAt: string, mergedAt: string,
 *   url: string, sendBacks: number }} Pr
 * @typedef {{ id: number, workflow: string, event: string, headBranch: string, status: string,
 *   conclusion: string | null, createdAt: string, startedAt: string, updatedAt: string,
 *   url: string }} Run
 * @typedef {{ runId: number, name: string, labels: string[], conclusion: string | null,
 *   createdAt: string, startedAt: string | null, completedAt: string | null }} Job
 * @typedef {{ title: string, state: string, open: number, closed: number }} Milestone
 * @typedef {{ epic: number, now: string, milestone: Milestone | null, prs: Pr[], lanePrs: Pr[],
 *   runs: Run[], jobs: Job[] | null, foundByReview: number | null,
 *   foundByDeepRun: number | null, finalPr: { number: number, url: string, mergedAt: string } | null,
 *   mainRuns: Run[] | null }} Facts
 */

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Conclusions that count as a failed run. */
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
/** Conclusions that leave a run out of the failure rate: it neither passed nor failed. */
const NOT_JUDGED = new Set(['cancelled', 'skipped', 'neutral', 'action_required', 'stale']);

// ---------------------------------------------------------------------------------------------
// Arithmetic: facts in, numbers out. No network, so the tests feed it fixtures.

/** @param {string} a @param {string} b */
const span = (a, b) => Date.parse(b) - Date.parse(a);

/**
 * The CI runs of the Epic's pull requests: `pull_request` runs of the CI workflow on a PR's head
 * branch, made while it was open. GitHub empties a run's `pull_requests` once the branch is
 * deleted, so the branch's name is the link.
 * @param {Run[]} runs @param {Pr[]} prs
 */
export function prRuns(runs, prs) {
  /** @type {Map<string, Pr[]>} */
  const byHead = new Map();
  for (const pr of prs) byHead.set(pr.headRefName, [...(byHead.get(pr.headRefName) ?? []), pr]);
  return runs.filter(
    (run) =>
      run.workflow === 'CI' &&
      run.event === 'pull_request' &&
      (byHead.get(run.headBranch) ?? []).some(
        (pr) => run.createdAt >= pr.createdAt && run.createdAt <= pr.mergedAt,
      ),
  );
}

/**
 * The runs whose jobs are read for the macOS minutes: the Epic's pull requests' CI, pushes to its
 * branch, and every dispatched, scheduled, Journeys or Release run in its window.
 * @param {Run[]} runs @param {Pr[]} prs @param {number} epic
 */
export function jobRuns(runs, prs, epic) {
  const ours = new Set(prRuns(runs, prs).map((run) => run.id));
  return runs.filter(
    (run) =>
      ours.has(run.id) ||
      (run.event === 'push' && run.headBranch === `epic/${epic}`) ||
      run.event === 'workflow_dispatch' ||
      run.event === 'schedule' ||
      run.workflow === 'Journeys' ||
      run.workflow === 'Release',
  );
}

/** @param {Job} job */
const isMac = (job) => job.labels.some((label) => /^macos/i.test(label));

/**
 * How main fared in the 24 hours after the final PR merged: not yet, or its runs' conclusions.
 * @param {{ mergedAt: string } | null} finalPr @param {Run[] | null} mainRuns @param {string} now
 */
export function mainAfterOf(finalPr, mainRuns, now) {
  if (!finalPr) return null;
  const until = new Date(Date.parse(finalPr.mergedAt) + 24 * HOUR).toISOString();
  if (now < until || !mainRuns) return { done: false, until, counts: {}, failures: [] };
  /** @type {Record<string, number>} */
  const counts = {};
  for (const run of mainRuns) {
    const key = run.status === 'completed' ? (run.conclusion ?? 'unknown') : run.status;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const failures = mainRuns.filter((run) => FAILED.has(run.conclusion ?? ''));
  return { done: true, until, counts, failures };
}

/** @param {Facts} facts */
export function summarize(facts) {
  const merges = facts.prs.map((pr) => pr.mergedAt).sort();
  const firstMerge = merges[0] ?? null;
  const lastMerge = merges.at(-1) ?? null;
  const hours = firstMerge && lastMerge ? span(firstMerge, lastMerge) / HOUR : null;
  const all = [...facts.prs, ...facts.lanePrs];

  const runs = prRuns(facts.runs, all);
  const completed = runs.filter((run) => run.status === 'completed');
  const judged = completed.filter((run) => !NOT_JUDGED.has(run.conclusion ?? ''));
  const failed = judged.filter((run) => FAILED.has(run.conclusion ?? ''));
  const wall = completed.reduce((sum, run) => sum + span(run.startedAt, run.updatedAt), 0);

  /** @type {number | null} */
  let runner = null;
  /** @type {{ jobs: number, waited: number, run: number } | null} */
  let mac = null;
  if (facts.jobs) {
    const ids = new Set(runs.map((run) => run.id));
    const ran = facts.jobs.filter((job) => job.startedAt && job.completedAt);
    runner = ran
      .filter((job) => ids.has(job.runId))
      .reduce((sum, job) => sum + span(job.startedAt ?? '', job.completedAt ?? ''), 0);
    const macs = ran.filter((job) => isMac(job) && job.conclusion !== 'skipped');
    mac = {
      jobs: macs.length,
      waited: macs.reduce((sum, job) => sum + span(job.createdAt, job.startedAt ?? ''), 0),
      run: macs.reduce((sum, job) => sum + span(job.startedAt ?? '', job.completedAt ?? ''), 0),
    };
  }

  return {
    epic: facts.epic,
    milestone: facts.milestone,
    prsMerged: facts.prs.length,
    firstMerge,
    lastMerge,
    hours,
    prsPerHour: hours ? facts.prs.length / hours : null,
    lanePrsToMain: facts.lanePrs.length,
    ciRuns: runs.length,
    ciWallMinutesPerPr: all.length ? wall / MINUTE / all.length : null,
    ciRunnerMinutesPerPr: runner !== null && all.length ? runner / MINUTE / all.length : null,
    ciFailed: failed.length,
    ciJudged: judged.length,
    ciCancelled: completed.filter((run) => run.conclusion === 'cancelled').length,
    mac: mac && { jobs: mac.jobs, waited: mac.waited / MINUTE, run: mac.run / MINUTE },
    sentBackPrs: all.filter((pr) => pr.sendBacks > 0).length,
    sendBacks: all.reduce((sum, pr) => sum + pr.sendBacks, 0),
    foundByReview: facts.foundByReview,
    foundByDeepRun: facts.foundByDeepRun,
    finalPr: facts.finalPr,
    mainAfter: mainAfterOf(facts.finalPr, facts.mainRuns, facts.now),
  };
}

// ---------------------------------------------------------------------------------------------
// Formatting

const NA = 'n/a';

/** @param {number | null | undefined} n @param {number} [digits] */
export function num(n, digits = 1) {
  if (n === null || n === undefined || !Number.isFinite(n)) return NA;
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

/** @param {string | null | undefined} iso */
export function time(iso) {
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : NA;
}

/** @param {number} part @param {number} whole */
export function rate(part, whole) {
  return whole ? `${part} of ${whole} (${((part / whole) * 100).toFixed(0)}%)` : NA;
}

/** @typedef {ReturnType<typeof summarize> & { reused?: boolean }} Summary */

/** @param {Summary} s */
function mainAfterCell(s) {
  const after = s.mainAfter;
  if (!after) return NA;
  if (!after.done) return `not yet: the window ends ${time(after.until)}`;
  const counts = Object.entries(after.counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([conclusion, n]) => `${n} ${conclusion}`);
  return counts.length ? counts.join(', ') : 'no runs';
}

/** @type {[string, [string, (s: Summary) => string][]][]} */
const SECTIONS = [
  [
    'Volume and pace',
    [
      ["PRs merged into the Epic's branch", (s) => String(s.prsMerged)],
      ['First merge', (s) => time(s.firstMerge)],
      ['Last merge', (s) => time(s.lastMerge)],
      ['Hours, first merge to last', (s) => num(s.hours)],
      ['PRs per hour', (s) => num(s.prsPerHour)],
      ['Lane PRs merged into main (`e<n>-*`)', (s) => String(s.lanePrsToMain)],
    ],
  ],
  [
    'CI',
    [
      ["CI runs for the Epic's PRs", (s) => String(s.ciRuns)],
      ['CI minutes per PR (wall clock of its runs)', (s) => num(s.ciWallMinutesPerPr)],
      ['Runner minutes per PR (its jobs, every attempt)', (s) => num(s.ciRunnerMinutesPerPr)],
      ['Failure rate (failed of passed and failed)', (s) => rate(s.ciFailed, s.ciJudged)],
      ['Cancelled runs (left out of the rate)', (s) => String(s.ciCancelled)],
      ['macOS jobs that ran', (s) => (s.mac ? String(s.mac.jobs) : NA)],
      ['macOS minutes waited (queued to started)', (s) => num(s.mac?.waited)],
      ['macOS minutes run', (s) => num(s.mac?.run)],
    ],
  ],
  [
    'Review',
    [
      ['PRs sent back (made a draft again after being ready)', (s) => String(s.sentBackPrs)],
      ['Send-backs (`convert_to_draft` events)', (s) => String(s.sendBacks)],
    ],
  ],
  [
    'Issues',
    [
      ['Filed during the Epic, `found-by:review`', (s) => num(s.foundByReview)],
      ['Filed during the Epic, `found-by:deep-run`', (s) => num(s.foundByDeepRun)],
      ['Milestone, closed', (s) => num(s.milestone?.closed)],
      ['Milestone, open', (s) => num(s.milestone?.open)],
    ],
  ],
  [
    'The final PR',
    [
      ['Epic to main', (s) => (s.finalPr ? `#${s.finalPr.number}` : NA)],
      ['Merged', (s) => time(s.finalPr?.mergedAt)],
      ['Runs on main, 24 hours after', mainAfterCell],
    ],
  ],
  ['Usage', [['Weekly usage', () => '_the coordinator fills this in_']]],
];

/** @param {string} cell */
const escape = (cell) => cell.replaceAll('|', '\\|');

/**
 * The scorecard as Markdown, with a second column when a previous Epic's summary is given.
 * @param {Summary} current @param {Summary | null} [previous] @param {string} [repo]
 */
export function formatScorecard(current, previous = null, repo = 'skadauke/redlines') {
  const columns = previous ? [current, previous] : [current];
  const lines = [`## Scorecard: Epic #${current.epic}`, ''];
  if (previous) lines.push(`Against Epic #${previous.epic}.`, '');
  const head = `| | ${columns.map((s) => `Epic #${s.epic}`).join(' | ')} |`;
  const rule = `|---|${columns.map(() => '---:').join('|')}|`;
  for (const [title, rows] of SECTIONS) {
    lines.push(`### ${title}`, '', head, rule);
    for (const [label, cell] of rows) {
      lines.push(`| ${escape(label)} | ${columns.map((s) => escape(cell(s))).join(' | ')} |`);
    }
    lines.push('');
  }

  const failures = current.mainAfter?.failures ?? [];
  if (failures.length) {
    lines.push('Runs that failed on main in the 24 hours after the merge:', '');
    for (const run of failures)
      lines.push(`- [${run.workflow} ${run.id}](${run.url}): ${run.conclusion}`);
    lines.push('');
  }
  if (current.finalPr) {
    const from = current.finalPr.mergedAt;
    lines.push(
      `The final PR: https://github.com/${repo}/pull/${current.finalPr.number}. Runs on main after ` +
        `it: https://github.com/${repo}/actions?query=branch%3Amain+created%3A%3E%3D${from.slice(0, 10)}.`,
      '',
    );
  }
  lines.push(
    'Notes:',
    '',
    "- CI counts the `CI` workflow's `pull_request` runs on each PR's head branch while it was open. " +
      "Minutes per PR divide by every PR merged into the Epic's branch and every lane PR into main.",
    '- Send-backs are approximated by drafts: a review that sent a PR back without making it a draft ' +
      "isn't seen. Those recorded only in the coordinator's ledger (`.superpowers/sdd/*/fixes.md`, " +
      "which isn't in the repository) aren't counted.",
    "- macOS minutes read the jobs of the Epic's PR runs, pushes to its branch, and the dispatched, " +
      'scheduled, Journeys and Release runs in its window. "n/a" means GitHub ran out of requests ' +
      'before they were all read.',
    "- Issues filed during the Epic are those created between its first and last merge. An Epic's " +
      'milestone is the one whose title starts `Epic #<n>`.',
  );
  if (previous?.reused) {
    lines.push(
      `- Epic #${previous.epic}'s column is the one its postmortem issue recorded, with main's ` +
        '24 hours read again.',
    );
  }
  // The numbers, for the next Epic's scorecard to compare against without reading them again
  // (GitHub gives a workflow's token 1000 requests an hour, about what one Epic takes).
  const data = JSON.stringify({ ...current, reused: undefined }).replaceAll('--', '-\\u002d');
  lines.push('', `${SUMMARY_START}${data} -->`);
  return lines.join('\n') + '\n';
}

const SUMMARY_START = '<!-- epic-scorecard ';

/**
 * The summary a scorecard carries at its end, or null.
 * @param {string} markdown @returns {Summary | null}
 */
export function readSummary(markdown) {
  const at = markdown.lastIndexOf(SUMMARY_START);
  if (at < 0) return null;
  const end = markdown.indexOf(' -->', at);
  if (end < 0) return null;
  try {
    const parsed = /** @type {unknown} */ (
      JSON.parse(markdown.slice(at + SUMMARY_START.length, end))
    );
    return /** @type {Summary} */ (parsed);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// GitHub

/**
 * What GitHub sends, as far as the scorecard reads it.
 * @typedef {{ id: number, name: string, event: string, head_branch: string, status: string,
 *   conclusion: string | null, created_at: string, run_started_at?: string, updated_at: string,
 *   html_url: string }} ApiRun
 * @typedef {{ name: string, labels?: string[], conclusion: string | null, created_at: string,
 *   started_at: string | null, completed_at: string | null }} ApiJob
 * @typedef {{ number: number, headRefName: string, createdAt: string, mergedAt: string,
 *   url: string, timelineItems: { nodes: { __typename: string }[] } }} ApiPr
 * @typedef {{ pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: ApiPr[] }} PrPage
 * @typedef {{ title: string, state: string, open: { totalCount: number },
 *   closed: { totalCount: number } }} ApiMilestone
 * @typedef {{ title: string, body: string, comments: { nodes: { body: string }[] } }} ApiIssue
 */

/** @returns {string} */
function token() {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return env;
  return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
}

/** Keep this many requests in hand; below it, the jobs aren't read and macOS says "n/a". */
const RESERVE = 60;

/** @param {number} ms */
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

class GitHub {
  /** @param {string} repo */
  constructor(repo) {
    const [owner, name] = repo.split('/');
    if (!owner || !name) throw new Error(`--repo must be owner/name, not ${repo}`);
    this.owner = owner;
    this.name = name;
    this.auth = `Bearer ${token()}`;
    this.remaining = Infinity;
  }

  /** @param {string} url @param {RequestInit} [init] @returns {Promise<{ body: unknown, link: string }>} */
  async fetch(url, init = {}) {
    const full = url.startsWith('https://') ? url : `https://api.github.com${url}`;
    for (let attempt = 0; ; attempt++) {
      const res = await globalThis.fetch(full, {
        ...init,
        headers: {
          authorization: this.auth,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'epic-scorecard',
        },
      });
      // GraphQL has a budget of its own; the REST one is what the jobs spend.
      const left = res.headers.get('x-ratelimit-remaining');
      if (left !== null && !url.endsWith('/graphql')) this.remaining = Number(left);
      if (res.status >= 500 && attempt < 2) continue;
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${full}\n${await res.text()}`);
      return {
        body: /** @type {unknown} */ (await res.json()),
        link: res.headers.get('link') ?? '',
      };
    }
  }

  /**
   * Every page of a REST listing.
   * @template T @param {string} path @param {(body: unknown) => T[]} items @returns {Promise<T[]>}
   */
  async pages(path, items) {
    /** @type {T[]} */
    const out = [];
    /** @type {string | undefined} */
    let url = path;
    while (url) {
      const { body, link } = await this.fetch(url);
      out.push(...items(body));
      url = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1];
    }
    return out;
  }

  /** @param {string} query @param {Record<string, unknown>} variables @returns {Promise<unknown>} */
  async graphql(query, variables) {
    const { body } = await this.fetch('/graphql', {
      method: 'POST',
      body: JSON.stringify({ query, variables }),
    });
    const result = /** @type {{ data?: unknown, errors?: unknown }} */ (body);
    if (result.errors) throw new Error(JSON.stringify(result.errors));
    return result.data;
  }

  /** @param {string} q */
  async count(q) {
    const query = 'query($q: String!) { search(query: $q, type: ISSUE) { issueCount } }';
    const data = /** @type {{ search: { issueCount: number } }} */ (
      await this.graphql(query, { q })
    );
    return data.search.issueCount;
  }
}

// A filtered timeline's totalCount counts every item, so the events themselves are counted.
const PR_FIELDS = `number headRefName createdAt mergedAt url
  timelineItems(itemTypes: [CONVERT_TO_DRAFT_EVENT], first: 100) { nodes { __typename } }`;

/** @param {ApiPr} node @returns {Pr} */
const toPr = (node) => ({
  number: node.number,
  headRefName: node.headRefName,
  createdAt: node.createdAt,
  mergedAt: node.mergedAt,
  url: node.url,
  sendBacks: node.timelineItems.nodes.filter((item) => item.__typename === 'ConvertToDraftEvent')
    .length,
});

/** @param {ApiRun} run @returns {Run} */
const toRun = (run) => ({
  id: run.id,
  workflow: run.name,
  event: run.event,
  headBranch: run.head_branch,
  status: run.status,
  conclusion: run.conclusion,
  createdAt: run.created_at,
  startedAt: run.run_started_at ?? run.created_at,
  updatedAt: run.updated_at,
  url: run.html_url,
});

/**
 * Merged pull requests by base (and head), newest first, until `stop` says enough.
 * @param {GitHub} gh @param {{ base: string, head?: string }} refs
 * @param {(pr: ApiPr) => boolean} [stop] @returns {Promise<Pr[]>}
 */
async function mergedPrs(gh, refs, stop = () => false) {
  const query = `query($owner: String!, $name: String!, $base: String!, $head: String, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequests(baseRefName: $base, headRefName: $head, states: MERGED, first: 100, after: $after,
        orderBy: { field: CREATED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor } nodes { ${PR_FIELDS} } } } }`;
  /** @type {Pr[]} */
  const out = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    const variables = { owner: gh.owner, name: gh.name, base: refs.base, head: refs.head, after };
    const data = /** @type {{ repository: { pullRequests: PrPage } }} */ (
      await gh.graphql(query, variables)
    );
    const page = data.repository.pullRequests;
    for (const node of page.nodes) {
      if (stop(node)) return out;
      out.push(toPr(node));
    }
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

/**
 * Every workflow run made in [from, to], halving the window where GitHub's 1000-result cap bites.
 * @param {GitHub} gh @param {string} from @param {string} to @param {string} [branch]
 * @returns {Promise<Run[]>}
 */
async function runsIn(gh, from, to, branch) {
  const base = `/repos/${gh.owner}/${gh.name}/actions/runs?per_page=100&created=${from}..${to}`;
  const path = branch ? `${base}&branch=${encodeURIComponent(branch)}` : base;
  const { body } = await gh.fetch(`${path}&page=1`);
  const total = /** @type {{ total_count: number }} */ (body).total_count;
  if (total > 1000) {
    const mid = Math.floor((Date.parse(from) + Date.parse(to)) / 2000) * 1000;
    return [
      ...(await runsIn(gh, from, iso(mid), branch)),
      ...(await runsIn(gh, iso(mid + 1000), to, branch)),
    ];
  }
  const runs = await gh.pages(
    path,
    (b) => /** @type {{ workflow_runs: ApiRun[] }} */ (b).workflow_runs,
  );
  return runs.map(toRun);
}

/**
 * The jobs of these runs, every attempt, eight at a time; null when the requests run short.
 * @param {GitHub} gh @param {Run[]} runs @returns {Promise<Job[] | null>}
 */
async function jobsOf(gh, runs) {
  /** @type {Job[]} */
  const out = [];
  const queue = [...runs];
  let short = false;
  const worker = async () => {
    for (let run = queue.shift(); run && !short; run = queue.shift()) {
      if (gh.remaining < RESERVE) {
        short = true;
        return;
      }
      const runId = run.id;
      const jobs = await gh.pages(
        `/repos/${gh.owner}/${gh.name}/actions/runs/${runId}/jobs?filter=all&per_page=100`,
        (b) => /** @type {{ jobs: ApiJob[] }} */ (b).jobs,
      );
      for (const job of jobs) {
        out.push({
          runId,
          name: job.name,
          labels: job.labels ?? [],
          conclusion: job.conclusion,
          createdAt: job.created_at,
          startedAt: job.started_at,
          completedAt: job.completed_at,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return short ? null : out;
}

/**
 * The milestones titled `Epic #<n>…`, with their Epic's number.
 * @param {GitHub} gh @returns {Promise<(Milestone & { number: number })[]>}
 */
async function epicMilestones(gh) {
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
    milestones(first: 100, states: [OPEN, CLOSED], orderBy: { field: NUMBER, direction: DESC }) {
      nodes { title state open: issues(states: OPEN) { totalCount }
        closed: issues(states: CLOSED) { totalCount } } } } }`;
  const data = /** @type {{ repository: { milestones: { nodes: ApiMilestone[] } } }} */ (
    await gh.graphql(query, { owner: gh.owner, name: gh.name })
  );
  return data.repository.milestones.nodes.flatMap((m) => {
    const match = /^Epic #(\d+)\b/.exec(m.title);
    if (!match) return [];
    const { title, state } = m;
    return [
      {
        number: Number(match[1]),
        title,
        state,
        open: m.open.totalCount,
        closed: m.closed.totalCount,
      },
    ];
  });
}

/** @param {GitHub} gh @param {number} epic @param {Date} now @returns {Promise<Facts>} */
async function collect(gh, epic, now) {
  const repo = `repo:${gh.owner}/${gh.name}`;
  const found = (await epicMilestones(gh)).find((m) => m.number === epic);
  const milestone = found
    ? { title: found.title, state: found.state, open: found.open, closed: found.closed }
    : null;

  const prs = await mergedPrs(gh, { base: `epic/${epic}` });
  const [final] = await mergedPrs(gh, { base: 'main', head: `epic/${epic}` });
  const finalPr = final ? { number: final.number, url: final.url, mergedAt: final.mergedAt } : null;

  const nowIso = iso(now.getTime());
  const windowStart = prs.map((pr) => pr.createdAt).sort()[0] ?? finalPr?.mergedAt ?? nowIso;
  const windowEnd = finalPr?.mergedAt ?? nowIso;
  const lookBack = iso(Date.parse(windowStart) - 3 * 24 * HOUR);
  const lanePrs = (await mergedPrs(gh, { base: 'main' }, (pr) => pr.createdAt < lookBack)).filter(
    (pr) => pr.headRefName.startsWith(`e${epic}-`),
  );

  const runs = await runsIn(gh, windowStart, windowEnd);
  const jobs = await jobsOf(gh, jobRuns(runs, [...prs, ...lanePrs], epic));

  const merges = prs.map((pr) => pr.mergedAt).sort();
  const [first, last] = [merges[0], merges.at(-1)];
  const filed = first && last ? `created:${first}..${last}` : null;
  const foundBy = async (/** @type {string} */ label) =>
    filed ? await gh.count(`${repo} is:issue label:${label} ${filed}`) : null;

  /** @type {Run[] | null} */
  let mainRuns = null;
  if (finalPr) {
    const until = iso(Date.parse(finalPr.mergedAt) + 24 * HOUR);
    if (until <= nowIso) mainRuns = await runsIn(gh, finalPr.mergedAt, until, 'main');
  }

  return {
    epic,
    now: now.toISOString(),
    milestone,
    prs,
    lanePrs,
    runs,
    jobs,
    foundByReview: await foundBy('found-by:review'),
    foundByDeepRun: await foundBy('found-by:deep-run'),
    finalPr,
    mainRuns,
  };
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ epic: number | null, previous: number | 'auto' | null, repo: string }} */
  const args = {
    epic: null,
    previous: null,
    repo: process.env.GITHUB_REPOSITORY || 'skadauke/redlines',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--previous') {
      const value = argv[++i] ?? '';
      args.previous = value === 'auto' ? 'auto' : Number(value.replace(/^#/, ''));
    } else if (arg === '--repo') args.repo = argv[++i] ?? '';
    else args.epic = Number(arg.replace(/^#/, ''));
  }
  if (!args.epic || !Number.isInteger(args.epic)) {
    throw new Error(
      'usage: epic-scorecard.mjs <epic> [--previous <epic>|auto] [--repo owner/name]',
    );
  }
  if (args.previous !== null && args.previous !== 'auto' && !Number.isInteger(args.previous)) {
    throw new Error('--previous takes an Epic number or auto');
  }
  return args;
}

/**
 * The previous Epic for `auto`: the highest-numbered closed `Epic #…` milestone below this one.
 * @param {{ number: number, state: string }[]} milestones @param {number} epic
 */
export function previousEpic(milestones, epic) {
  const before = milestones.filter((m) => m.state === 'CLOSED' && m.number < epic);
  return before.length ? Math.max(...before.map((m) => m.number)) : null;
}

/**
 * An earlier Epic's summary from its postmortem issue (`Postmortem: Epic #<n>`), with main's 24
 * hours read again when the issue was opened before they had passed; null when there is none.
 * @param {GitHub} gh @param {number} epic @param {Date} now @returns {Promise<Summary | null>}
 */
async function recorded(gh, epic, now) {
  const title = `Postmortem: Epic #${epic}`;
  const query = `query($q: String!) { search(query: $q, type: ISSUE, first: 10) {
    nodes { ... on Issue { title body comments(last: 20) { nodes { body } } } } } }`;
  const q = `repo:${gh.owner}/${gh.name} is:issue in:title "${title}"`;
  const data = /** @type {{ search: { nodes: ApiIssue[] } }} */ (await gh.graphql(query, { q }));
  const issue = data.search.nodes.find((node) => node.title === title);
  if (!issue) return null;
  // A dispatched run adds its scorecard as a comment; the newest one wins.
  const bodies = [issue.body, ...issue.comments.nodes.map((c) => c.body)].reverse();
  const summary = bodies.map(readSummary).find((s) => s !== null);
  if (!summary) return null;
  if (summary.finalPr && !summary.mainAfter?.done) {
    const from = summary.finalPr.mergedAt;
    const until = iso(Date.parse(from) + 24 * HOUR);
    const runs = until <= iso(now.getTime()) ? await runsIn(gh, from, until, 'main') : null;
    summary.mainAfter = mainAfterOf(summary.finalPr, runs, now.toISOString());
  }
  return { ...summary, reused: true };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const gh = new GitHub(args.repo);
  const now = new Date();
  const epic = /** @type {number} */ (args.epic);
  const previous =
    args.previous === 'auto' ? previousEpic(await epicMilestones(gh), epic) : args.previous;
  const current = summarize(await collect(gh, epic, now));
  const before = previous
    ? ((await recorded(gh, previous, now)) ?? summarize(await collect(gh, previous, now)))
    : null;
  process.stdout.write(formatScorecard(current, before, args.repo));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
