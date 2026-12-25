#!/usr/bin/env node
// An Epic's scorecard, as Markdown: volume and pace, CI, review, issues (with the repository's
// open issues before and after the Epic, #1856), lead time by each issue's `Size:` line (#1824)
// and the final PR, read from GitHub. `.github/workflows/epic-postmortem.yml` runs it when an Epic's branch merges into
// main, and puts what it prints in the Epic's postmortem issue.
//
//   node scripts/epic-scorecard.mjs <epic> [--previous <epic>|auto] [--repo <owner/name>]
//   node scripts/epic-scorecard.mjs <epic> --main-check [--repo <owner/name>]
//
// The lanes' model is read from each PR's `Co-Authored-By: Claude <model>` lines. `--model <name>`
// says it for every PR of the Epic instead, for an Epic whose lines named the wrong one (#1155's
// Sonnet lanes signed about half their commits as Opus).
//
// `<epic>` is the Epic's issue number; its branch is `epic/<epic>`, which may be deleted (the
// pull requests keep their base's name). Its final PR is the one from `epic/<epic>` into main,
// unless the Epic's issue names another (`epic-close.mjs <epic> --final <PR>`, #2210), as a
// pinned build's is. `--previous` adds a column for an earlier Epic; `auto`
// picks the highest-numbered closed milestone titled `Epic #…` below this one. The token is
// GITHUB_TOKEN or GH_TOKEN, else `gh auth token`. No dependencies: plain Node 24.
//
// `--main-check` prints the 24-hour check instead: every run on main in the day after the Epic
// merged, and whether main stayed green; nothing until that day has passed. It also gives the open
// issues an hour after the merge, which the scorecard, written at the merge, can't. The
// workflow's hourly run adds it to the postmortem issue.
//
// Where GitHub can't tell, the scorecard says "n/a". Weekly usage isn't on GitHub at all, so its
// line is left for the coordinator.

import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { namedFinal } from './epic-final.mjs';
import { laneCloses } from './epic-fixes.mjs';

/**
 * @typedef {{ number: number, headRefName: string, createdAt: string, mergedAt: string,
 *   url: string, sendBacks: number, model?: string | null, body?: string }} Pr
 * @typedef {{ id: number, workflow: string, event: string, headBranch: string, status: string,
 *   conclusion: string | null, createdAt: string, startedAt: string, updatedAt: string,
 *   url: string }} Run
 * @typedef {{ runId: number, name: string, labels: string[], conclusion: string | null,
 *   createdAt: string, startedAt: string | null, completedAt: string | null }} Job
 * @typedef {{ title: string, state: string, open: number, closed: number }} Milestone
 * @typedef {{ number: number, createdAt: string, body: string,
 *   comments?: { body: string, authorAssociation: string }[] }} ScopeIssue
 * @typedef {{ epic: number, now: string, milestone: Milestone | null, prs: Pr[], lanePrs: Pr[],
 *   runs: Run[], jobs: Job[] | null, foundByReview: number | null,
 *   foundByDeepRun: number | null, finalPr: { number: number, url: string, mergedAt: string } | null,
 *   mainRuns: Run[] | null, epicStart?: string | null, issues?: ScopeIssue[] | null,
 *   openBefore?: number | null, openAfter?: number | null, repo?: string }} Facts
 * `epicStart` is when the Epic's issue was filed; `issues` are its milestone's; `openBefore` and
 * `openAfter` are the repository's open issues just before the Epic's issue was filed and an hour
 * after its final PR merged (#1856), null where they couldn't be counted or the hour hasn't come.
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

/**
 * The model that wrote a PR: the one its commits' `Co-Authored-By: Claude <model>` trailers name
 * most often, or null when none does.
 * @param {string[]} messages
 */
export function modelOf(messages) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const message of messages) {
    for (const match of message.matchAll(/^Co-Authored-By:\s*Claude\s+([^<\n]+?)\s*</gim)) {
      const model = match[1] ?? '';
      counts.set(model, (counts.get(model) ?? 0) + 1);
    }
  }
  let best = null;
  let most = 0;
  for (const [model, n] of counts) if (n > most) [best, most] = [model, n];
  return best;
}

/**
 * PRs and send-backs by the lanes' model, so that one Epic's models can be set beside another's.
 * @param {Pr[]} prs
 */
export function byModel(prs) {
  /** @type {Record<string, { prs: number, sentBackPrs: number, sendBacks: number }>} */
  const out = {};
  for (const pr of prs) {
    const model = pr.model ?? 'unknown';
    const row = (out[model] ??= { prs: 0, sentBackPrs: 0, sendBacks: 0 });
    row.prs += 1;
    if (pr.sendBacks > 0) row.sentBackPrs += 1;
    row.sendBacks += pr.sendBacks;
  }
  return out;
}

/**
 * The last size a text gives (#1824), or null: a `Size: M` line (`Size: L,R` with the risk to
 * the format), or a backlog sweep's "Size M (under a day)" in a sentence.
 * @param {string} text @returns {{ size: 'S' | 'M' | 'L' | 'XL', risk: boolean } | null}
 */
export function sizeOf(text) {
  const found = [
    ...text.matchAll(/^[ \t]*\**Size:?\**:?[ \t]*(XL|[SML])\b(?:[ \t]*,[ \t]*(R)\b)?/gim),
    ...text.matchAll(/\bSize[ \t]+(XL|[SML])(?:[ \t]*,[ \t]*(R))?[ \t]*\(/g),
  ].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const last = found.at(-1);
  if (!last) return null;
  const size = /** @type {'S' | 'M' | 'L' | 'XL'} */ ((last[1] ?? '').toUpperCase());
  return { size, risk: last[2] !== undefined };
}

/** Who may size an issue: the owner and collaborators, never a stranger's comment. */
const SIZERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * An issue's size: the newest one its body or a comment by the owner or a collaborator gives,
 * and where it came from. Comments are oldest first, as GitHub gives them.
 * @param {string} body @param {{ body: string, authorAssociation: string }[]} [comments]
 * @returns {{ size: 'S' | 'M' | 'L' | 'XL', risk: boolean, source: 'body' | 'comment' } | null}
 */
export function sizeIn(body, comments = []) {
  const inBody = sizeOf(body);
  /** @type {ReturnType<typeof sizeIn>} */
  let found = inBody && { ...inBody, source: 'body' };
  for (const comment of comments) {
    if (!SIZERS.has(comment.authorAssociation)) continue;
    const inComment = sizeOf(comment.body);
    if (inComment) found = { ...inComment, source: 'comment' };
  }
  return found;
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

/** The sizes of #1824, and issues with no `Size:` line. */
export const SIZES = /** @type {const} */ (['S', 'M', 'L', 'XL', 'unsized']);

/**
 * How many, the median and the 90th percentile (nearest rank) of some hours; null for none.
 * @param {number[]} hours @returns {{ n: number, median: number, p90: number } | null}
 */
export function spread(hours) {
  if (!hours.length) return null;
  const sorted = [...hours].sort((a, b) => a - b);
  const rank = (/** @type {number} */ q) =>
    sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? 0;
  const mid = sorted.length / 2;
  const median =
    sorted.length % 2
      ? (sorted[Math.floor(mid)] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return { n: sorted.length, median, p90: rank(0.9) };
}

/**
 * Each issue of the Epic's milestone that a lane PR fixes, with its lead time (#1824): the hours
 * from the Epic's start, or the issue's filing if later, to the last merge into the Epic's branch
 * of a PR that closes it; its size and risk from its `Size:` line, and how many PRs it took.
 * @param {Facts} facts
 * @returns {{ number: number, hours: number, early: boolean, size: typeof SIZES[number],
 *   risk: boolean, source: 'body' | 'comment' | null, prs: number }[]}
 */
export function leadTimes(facts) {
  const repo = facts.repo ?? 'skadauke/redlines';
  /** @type {Map<number, string[]>} */
  const merges = new Map();
  for (const pr of facts.prs) {
    for (const issue of laneCloses(pr.body ?? '', repo)) {
      merges.set(issue, [...(merges.get(issue) ?? []), pr.mergedAt]);
    }
  }
  return (facts.issues ?? []).flatMap((issue) => {
    const at = merges.get(issue.number);
    if (!at) return [];
    const start = [issue.createdAt, facts.epicStart ?? issue.createdAt].sort().at(-1) ?? '';
    const last = [...at].sort().at(-1) ?? start;
    const size = sizeIn(issue.body, issue.comments);
    const hours = span(start, last) / HOUR;
    return [
      {
        number: issue.number,
        // A fix merged before the Epic began is counted as 0 h, and counted apart.
        hours: Math.max(0, hours),
        early: hours < 0,
        size: size?.size ?? 'unsized',
        risk: size?.risk ?? false,
        source: size?.source ?? null,
        prs: at.length,
      },
    ];
  });
}

/**
 * Lead time by size, with the R flag apart, and by the number of PRs an issue took; null when
 * the milestone's issues weren't read.
 * @param {Facts} facts
 */
export function leadTimeOf(facts) {
  // Without the Epic's start there is nothing to measure from.
  if (!facts.issues || !facts.epicStart) return null;
  const rows = leadTimes(facts);
  const hours = (/** @type {typeof rows} */ some) => spread(some.map((row) => row.hours));
  return {
    all: hours(rows),
    bySize: Object.fromEntries(
      SIZES.map((size) => [size, hours(rows.filter((row) => row.size === size))]),
    ),
    risk: hours(rows.filter((row) => row.risk)),
    onePr: hours(rows.filter((row) => row.prs === 1)),
    morePrs: hours(rows.filter((row) => row.prs > 1)),
    sources: {
      body: rows.filter((row) => row.source === 'body').length,
      comment: rows.filter((row) => row.source === 'comment').length,
      none: rows.filter((row) => row.source === null).length,
    },
    early: rows.filter((row) => row.early).length,
  };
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
    byModel: byModel(all),
    foundByReview: facts.foundByReview,
    foundByDeepRun: facts.foundByDeepRun,
    finalPr: facts.finalPr,
    mainAfter: mainAfterOf(facts.finalPr, facts.mainRuns, facts.now),
    openBefore: facts.openBefore ?? null,
    openAfter: facts.openAfter ?? null,
    leadTime: leadTimeOf(facts),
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

/**
 * A summary, as summarize makes it or as an earlier scorecard recorded it (before #1342, without
 * the models).
 * @typedef {Omit<ReturnType<typeof summarize>, 'byModel' | 'openBefore' | 'openAfter' | 'leadTime'> &
 *   Partial<Pick<ReturnType<typeof summarize>, 'byModel' | 'openBefore' | 'openAfter' | 'leadTime'>> &
 *   { reused?: boolean }} Summary
 * The fields an Epic's scorecard recorded only from #1824 and #1856 on are optional.
 */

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

/**
 * One cell for every model, "Opus 5.5: 60; Sonnet 5.5: 3"; n/a for a scorecard from before
 * the models were read.
 * @param {Summary} s @param {(row: { prs: number, sentBackPrs: number, sendBacks: number }) => string} cell
 */
function modelCell(s, cell) {
  const rows = Object.entries(s.byModel ?? {});
  if (!rows.length) return NA;
  return rows
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([model, row]) => `${model}: ${cell(row)}`)
    .join('; ');
}

/** The fewest issues a 90th percentile is shown for. */
const MIN_P90 = 5;

/**
 * "12: 4.1 h, p90 13.9 h", for a spread of hours; n/a for none, "none" for an empty group.
 * @param {Summary} s @param {(lead: NonNullable<Summary['leadTime']>) => ReturnType<typeof spread>} pick
 */
function leadCell(s, pick) {
  if (!s.leadTime) return NA;
  const got = pick(s.leadTime);
  if (!got) return 'none';
  // A 90th percentile of fewer than five says nothing.
  return `${got.n}: ${num(got.median)} h, p90 ${got.n >= MIN_P90 ? `${num(got.p90)} h` : '–'}`;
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
      ['PRs sent back (made a draft again, or labelled `sent-back`)', (s) => String(s.sentBackPrs)],
      ['Send-backs (drafts and `sent-back` labels)', (s) => String(s.sendBacks)],
      ["PRs by the lanes' model", (s) => modelCell(s, (row) => String(row.prs))],
      ['Sent back, by model', (s) => modelCell(s, (row) => rate(row.sentBackPrs, row.prs))],
    ],
  ],
  [
    'Issues',
    [
      ['Filed during the Epic, `found-by:review`', (s) => num(s.foundByReview)],
      ['Filed during the Epic, `found-by:deep-run`', (s) => num(s.foundByDeepRun)],
      ['Milestone, closed', (s) => num(s.milestone?.closed)],
      ['Milestone, open', (s) => num(s.milestone?.open)],
      ["Open issues, just before the Epic's issue was filed", (s) => num(s.openBefore)],
      ['Open issues, an hour after the final merge', (s) => num(s.openAfter)],
    ],
  ],
  [
    "Lead time, filed or the Epic's start to fixed on its branch (#1824)",
    [
      ['Every fixed issue (how many: median, 90th percentile)', (s) => leadCell(s, (l) => l.all)],
      ...SIZES.map(
        (size) =>
          /** @type {[string, (s: Summary) => string]} */ ([
            size === 'unsized' ? 'No size given' : `Size ${size}`,
            (s) => leadCell(s, (l) => l.bySize[size] ?? null),
          ]),
      ),
      ["With R, a risk to the format's soundness", (s) => leadCell(s, (l) => l.risk)],
      ['Fixed by one PR', (s) => leadCell(s, (l) => l.onePr)],
      ['Fixed by two PRs or more', (s) => leadCell(s, (l) => l.morePrs)],
      [
        'Where the size came from: the body, a comment by us, none',
        (s) => {
          const sources = s.leadTime?.sources;
          return sources ? `${sources.body}, ${sources.comment}, ${sources.none}` : NA;
        },
      ],
      [
        'Fixed before the Epic began, counted as 0 h',
        (s) => (s.leadTime?.early === undefined ? NA : num(s.leadTime.early)),
      ],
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
    '- Send-backs count a PR made a draft again, and each time it was labelled `sent-back`; ' +
      'those within 30 minutes of the one before are one send-back. A ' +
      'review that sent a PR back while it was still a draft is seen only through the label: put it ' +
      "on the PR with the findings. The model is the one its commits' `Co-Authored-By` lines name.",
    "- macOS minutes read the jobs of the Epic's PR runs, pushes to its branch, and the dispatched, " +
      'scheduled, Journeys and Release runs in its window. "n/a" means GitHub ran out of requests ' +
      'before they were all read.',
    "- Issues filed during the Epic are those created between its first and last merge. An Epic's " +
      'milestone is the one whose title starts `Epic #<n>`.',
    '- Open issues are counted as they stood at that moment: filed before it, and open or closed after it. ' +
      'They are a target, not a gate: a bug that was found is filed, whatever the count (#1856).',
    "- Lead time is from the Epic's issue being filed, or the issue's own filing if later, to the last " +
      "merge into the Epic's branch of a PR that closes it; every PR into the branch counts, whoever " +
      'opened it. The size is the newest `Size:` line, or a backlog sweep\'s "Size M (…)", in the ' +
      "issue's body or a comment by the owner or a collaborator, never a stranger's (S, M, L or XL, " +
      'and R for a risk to the format), #1824. A 90th percentile is shown from five issues up.',
    '- The PR bodies and the open counts are read as they are when the scorecard is written: the ' +
      "postmortem's copy is fixed at the merge, and a later run can differ by a PR's edited body, " +
      'or an issue reopened, moved or deleted since.',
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

/** The mark of the 24-hour check's comment, so that the hourly run makes it only once. */
export const MAIN_CHECK = '<!-- epic-main-check -->';

/**
 * When a failed run's workflow next passed on main, within the runs given.
 * @param {Run} failed @param {Run[]} runs
 */
function greenAgain(failed, runs) {
  const next = runs.find(
    (run) =>
      run.workflow === failed.workflow &&
      run.createdAt > failed.createdAt &&
      run.conclusion === 'success',
  );
  if (!next) return 'still red at the end of the day';
  return `green again at ${time(next.createdAt)} (${num(span(failed.createdAt, next.createdAt) / HOUR)} hours)`;
}

/**
 * The 24-hour check, as a comment for the postmortem: every run on main in the day after the
 * final PR merged, and whether main stayed green. Null until that day has passed.
 * @param {number} epic @param {{ number: number, mergedAt: string }} finalPr
 * @param {Run[]} runs @param {string} now @param {string} [repo]
 * @param {{ before: number | null, after: number | null } | null} [open] The open issues around
 *   the Epic (#1856), which the scorecard can't have: it is written when the Epic merges.
 */
export function formatMainCheck(epic, finalPr, runs, now, repo = 'skadauke/redlines', open = null) {
  const after = mainAfterOf(finalPr, runs, now);
  if (!after?.done) return null;
  const sorted = [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const failed = sorted.filter((run) => FAILED.has(run.conclusion ?? ''));
  const running = sorted.filter((run) => run.status !== 'completed');
  const window = `${time(finalPr.mergedAt)} to ${time(after.until)}`;
  /** @type {string} */
  let verdict;
  if (failed.length) {
    verdict =
      `**Main went red.** ${failed.length} of ${sorted.length} runs on main failed in the 24 hours ` +
      `after #${finalPr.number} merged (${window}): ` +
      failed
        .map((run) => `${run.workflow} at ${time(run.createdAt)}, ${greenAgain(run, sorted)}`)
        .join('; ') +
      '. Find what turned it red, and file what is still open.';
  } else if (!sorted.length) {
    verdict = `**No runs on main** in the 24 hours after #${finalPr.number} merged (${window}).`;
  } else {
    verdict =
      `**Main stayed green.** None of the ${sorted.length} runs on main failed in the 24 hours ` +
      `after #${finalPr.number} merged (${window})` +
      (running.length ? `, though ${running.length} had not finished when this was written` : '') +
      '.';
  }
  const lines = [
    MAIN_CHECK,
    `### Main, 24 hours after Epic #${epic} merged`,
    '',
    verdict,
    '',
    '| Created | Workflow | Event | Conclusion |',
    '|---|---|---|---|',
    ...sorted.map((run) => {
      const outcome = run.status === 'completed' ? (run.conclusion ?? 'unknown') : run.status;
      const mark = FAILED.has(run.conclusion ?? '') ? `**${outcome}**` : outcome;
      return `| ${time(run.createdAt)} | [${escape(run.workflow)}](${run.url}) | ${run.event} | ${mark} |`;
    }),
    '',
    `Every run: https://github.com/${repo}/actions?query=branch%3Amain+created%3A${finalPr.mergedAt.slice(0, 19)}..${after.until.slice(0, 19)}.`,
  ];
  if (open) {
    lines.push(
      '',
      `**Open issues:** ${num(open.after)} an hour after #${finalPr.number} merged, against ` +
        `${num(open.before)} just before the Epic's issue was filed (#1856). The scorecard above ` +
        'was written before that hour had passed.',
    );
  }
  return lines.join('\n') + '\n';
}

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
 *   url: string, body?: string, timelineItems: { nodes: { __typename: string, createdAt?: string,
 *     label?: { name: string } }[] },
 *   commits: { nodes: { commit: { message: string } }[] } }} ApiPr
 * @typedef {{ pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: ApiPr[] }} PrPage
 * @typedef {{ number: number, title: string, state: string, open: { totalCount: number },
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

export class GitHub {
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
const PR_FIELDS = `number headRefName createdAt mergedAt url body
  timelineItems(itemTypes: [CONVERT_TO_DRAFT_EVENT, LABELED_EVENT], first: 100) {
    nodes { __typename ... on ConvertToDraftEvent { createdAt }
      ... on LabeledEvent { createdAt label { name } } } }
  commits(first: 50) { nodes { commit { message } } }`;

/** The label the coordinator puts on a PR it sends back, which the scorecard counts. */
export const SENT_BACK = 'sent-back';

/** Send-back events this close together are one send-back: a label and a draft, or a relabel. */
const SAME_SEND_BACK = 30 * MINUTE;

/**
 * How many times a PR was sent back: each draft conversion and each `sent-back` label, with those
 * within 30 minutes of the one before counted once.
 * @param {ApiPr['timelineItems']['nodes']} items
 */
export function sendBacksOf(items) {
  const times = items
    .filter(
      (item) =>
        item.__typename === 'ConvertToDraftEvent' ||
        (item.__typename === 'LabeledEvent' && item.label?.name === SENT_BACK),
    )
    .map((item) => Date.parse(item.createdAt ?? ''))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  let count = 0;
  let last = -Infinity;
  for (const time of times) {
    if (time - last > SAME_SEND_BACK) count += 1;
    last = time;
  }
  return count;
}

/** @param {ApiPr} node @returns {Pr} */
export const toPr = (node) => ({
  number: node.number,
  headRefName: node.headRefName,
  createdAt: node.createdAt,
  mergedAt: node.mergedAt,
  url: node.url,
  sendBacks: sendBacksOf(node.timelineItems.nodes),
  model: modelOf(node.commits.nodes.map((c) => c.commit.message)),
  body: node.body ?? '',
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
 * The Epic's merged final PR: the one its issue names (#2210), else the newest merged from
 * `epic/<n>`; null while none has merged, or when the named one doesn't count (said on stderr).
 * @param {Pick<GitHub, 'owner' | 'name' | 'graphql' | 'fetch'>} gh @param {number} epic
 * @returns {Promise<{ number: number, url: string, mergedAt: string } | null>}
 */
export async function mergedFinal(gh, epic) {
  const judged = await namedFinal(gh, epic);
  if (judged) {
    if (judged.refused) {
      process.stderr.write(
        `Epic #${epic}'s issue names #${judged.named.number} as its final PR, which doesn't ` +
          `count: ${judged.refused}\n`,
      );
      return null;
    }
    const pr = judged.pr;
    return pr?.state === 'MERGED' && pr.mergedAt
      ? { number: pr.number, url: pr.url, mergedAt: pr.mergedAt }
      : null;
  }
  const [final] = await mergedPrs(/** @type {GitHub} */ (gh), {
    base: 'main',
    head: `epic/${epic}`,
  });
  return final ? { number: final.number, url: final.url, mergedAt: final.mergedAt } : null;
}

/**
 * Every workflow run made in [from, to], halving the window where GitHub's 1000-result cap bites.
 * @param {GitHub} gh @param {string} from @param {string} to @param {string} [branch]
 * @returns {Promise<Run[]>}
 */
export async function runsIn(gh, from, to, branch) {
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
 * @param {GitHub} gh @returns {Promise<(Milestone & { number: number, id: number })[]>}
 */
async function epicMilestones(gh) {
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
    milestones(first: 100, states: [OPEN, CLOSED], orderBy: { field: NUMBER, direction: DESC }) {
      nodes { number title state open: issues(states: OPEN) { totalCount }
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
        id: m.number,
        title,
        state,
        open: m.open.totalCount,
        closed: m.closed.totalCount,
      },
    ];
  });
}

/**
 * Every issue of a milestone, by GitHub's own number for it.
 * @param {Pick<GitHub, 'graphql' | 'owner' | 'name'>} gh @param {number} id
 * @returns {Promise<ScopeIssue[]>}
 */
export async function milestoneIssues(gh, id) {
  const query = `query($owner: String!, $name: String!, $m: Int!, $after: String) {
    repository(owner: $owner, name: $name) { milestone(number: $m) {
      issues(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
        nodes { number createdAt body
          comments(last: 50) { nodes { body authorAssociation } } } } } } }`;
  /** @type {ScopeIssue[]} */
  const out = [];
  /** @type {string | null} */
  let after = null;
  for (;;) {
    /** @type {{ repository: { milestone: { issues: { pageInfo: { hasNextPage: boolean,
     *   endCursor: string | null }, nodes: (Omit<ScopeIssue, 'comments'> &
     *   { comments: { nodes: { body: string, authorAssociation: string }[] } })[] } } | null } }} */
    const data = /** @type {any} */ (
      await gh.graphql(query, { owner: gh.owner, name: gh.name, m: id, after })
    );
    const page = data.repository.milestone?.issues;
    // A milestone that isn't there is no milestone of no issues: the rows must say n/a.
    if (!page) throw new Error(`milestone ${id} isn't there`);
    out.push(...page.nodes.map((node) => ({ ...node, comments: node.comments.nodes })));
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

/**
 * The repository's issues that were open at `at`: filed before it, and open now or closed after
 * it (#1856). Pull requests aren't counted.
 * @param {Pick<GitHub, 'count' | 'owner' | 'name'>} gh @param {string} at
 */
export async function openAt(gh, at) {
  const repo = `repo:${gh.owner}/${gh.name} is:issue created:<${at}`;
  return (await gh.count(`${repo} is:open`)) + (await gh.count(`${repo} closed:>${at}`));
}

/**
 * When the Epic's issue was filed, and the open issues just before it and an hour after the
 * final PR merged (null until that hour has passed).
 * @param {GitHub} gh @param {number} epic @param {string | null} mergedAt @param {Date} now
 */
async function openCounts(gh, epic, mergedAt, now) {
  const filedAt = /** @type {{ repository: { issue: { createdAt: string } | null } }} */ (
    await gh.graphql(
      `query($owner: String!, $name: String!, $n: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $n) { createdAt } } }`,
      { owner: gh.owner, name: gh.name, n: epic },
    )
  ).repository.issue?.createdAt;
  const epicStart = filedAt ? iso(Date.parse(filedAt)) : null;
  const hourAfter = mergedAt ? iso(Date.parse(mergedAt) + HOUR) : null;
  return {
    epicStart,
    openBefore: epicStart ? await openAt(gh, epicStart) : null,
    openAfter: hourAfter && hourAfter <= iso(now.getTime()) ? await openAt(gh, hourAfter) : null,
  };
}

/** @param {GitHub} gh @param {number} epic @param {Date} now @returns {Promise<Facts>} */
async function collect(gh, epic, now) {
  const repo = `repo:${gh.owner}/${gh.name}`;
  const found = (await epicMilestones(gh)).find((m) => m.number === epic);
  const milestone = found
    ? { title: found.title, state: found.state, open: found.open, closed: found.closed }
    : null;

  const prs = await mergedPrs(gh, { base: `epic/${epic}` });
  const finalPr = await mergedFinal(gh, epic);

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

  // The Epic's own issue: its filing starts the lead times and is the moment of the first count.
  const counts = await openCounts(gh, epic, finalPr?.mergedAt ?? null, now);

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
    repo: `${gh.owner}/${gh.name}`,
    ...counts,
    issues: found ? await milestoneIssues(gh, found.id) : null,
  };
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /**
   * @type {{ epic: number | null, previous: number | 'auto' | null, repo: string,
   *   mainCheck: boolean, model: string | null }}
   */
  const args = {
    epic: null,
    previous: null,
    repo: process.env.GITHUB_REPOSITORY || 'skadauke/redlines',
    mainCheck: false,
    model: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--previous') {
      const value = argv[++i] ?? '';
      args.previous = value === 'auto' ? 'auto' : Number(value.replace(/^#/, ''));
    } else if (arg === '--repo') args.repo = argv[++i] ?? '';
    else if (arg === '--main-check') args.mainCheck = true;
    else if (arg === '--model') args.model = argv[++i] || null;
    else args.epic = Number(arg.replace(/^#/, ''));
  }
  if (!args.epic || !Number.isInteger(args.epic)) {
    throw new Error(
      'usage: epic-scorecard.mjs <epic> [--previous <epic>|auto | --main-check] [--repo owner/name]',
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
  if (args.mainCheck) {
    const final = await mergedFinal(gh, epic);
    if (!final) {
      process.stderr.write(`Epic #${epic}'s final PR hasn't merged into main\n`);
      return;
    }
    const until = iso(Date.parse(final.mergedAt) + 24 * HOUR);
    if (until > iso(now.getTime())) {
      process.stderr.write(`main's 24 hours after #${final.number} end at ${time(until)}\n`);
      return;
    }
    const runs = await runsIn(gh, final.mergedAt, until, 'main');
    const counts = await openCounts(gh, epic, final.mergedAt, now);
    const open = { before: counts.openBefore, after: counts.openAfter };
    process.stdout.write(
      formatMainCheck(epic, final, runs, now.toISOString(), args.repo, open) ?? '',
    );
    return;
  }
  const previous =
    args.previous === 'auto' ? previousEpic(await epicMilestones(gh), epic) : args.previous;
  const facts = await collect(gh, epic, now);
  if (args.model) {
    for (const pr of [...facts.prs, ...facts.lanePrs]) pr.model = args.model;
  }
  const current = summarize(facts);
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
