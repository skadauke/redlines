// The scorecard's arithmetic and Markdown, fed a fixture Epic (epic-scorecard.fixture.json): no
// network. The fixture's numbers are worked out by hand in the comments below.
import { describe, expect, it, vi } from 'vitest';
import {
  byModel,
  formatMainCheck,
  formatScorecard,
  jobRuns,
  MAIN_CHECK,
  modelOf,
  num,
  parseArgs,
  prRuns,
  previousEpic,
  rate,
  readSummary,
  leadTimes,
  mergedFinal,
  milestoneIssues,
  openAt,
  sizeIn,
  sizeOf,
  spread,
  summarize,
  time,
  toPr,
} from './epic-scorecard.mjs';
import fixture from './epic-scorecard.fixture.json' with { type: 'json' };
import { formatFinal } from './epic-final.mjs';

type Facts = Parameters<typeof summarize>[0];
const facts = fixture as Facts;

describe('the runs counted', () => {
  it("are the CI workflow's pull_request runs on a PR's branch while it was open", () => {
    // 6 came after #1501 merged, 7 is a push, 8 is another workflow, 9 a dispatch.
    expect(prRuns(facts.runs, [...facts.prs, ...facts.lanePrs]).map((r) => r.id)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it("read jobs for the PRs' runs, the Epic's branch, and dispatched and macOS workflows", () => {
    const ids = jobRuns(facts.runs, [...facts.prs, ...facts.lanePrs], 1500).map((r) => r.id);
    expect(ids).toEqual([1, 2, 3, 4, 5, 7, 9]);
  });
});

describe('summarize', () => {
  const s = summarize(facts);

  it('counts the merges and the pace', () => {
    expect(s.prsMerged).toBe(2);
    expect(s.firstMerge).toBe('2026-01-01T11:00:00Z');
    expect(s.lastMerge).toBe('2026-01-01T13:00:00Z');
    expect(s.hours).toBe(2);
    expect(s.prsPerHour).toBe(1);
    expect(s.lanePrsToMain).toBe(1);
  });

  it('divides CI time by every PR, and leaves cancelled runs out of the failure rate', () => {
    expect(s.ciRuns).toBe(5);
    // 20 + 10 + 15 + 30 + 15 minutes of runs, over three PRs.
    expect(s.ciWallMinutesPerPr).toBe(30);
    // Jobs of the PRs' runs: 10 + 0 (skipped) + 20 + 10 minutes, over three PRs.
    expect(s.ciRunnerMinutesPerPr).toBeCloseTo(40 / 3);
    expect([s.ciFailed, s.ciJudged, s.ciCancelled]).toEqual([1, 4, 1]);
  });

  it('counts macOS jobs that ran, wherever they ran, and not skipped ones', () => {
    // The Quick Look job of run 4 (queued 4, ran 10) and the dispatched journeys (10 and 30).
    expect(s.mac).toEqual({ jobs: 2, waited: 14, run: 40 });
  });

  it('counts send-backs by PR and by event', () => {
    expect([s.sentBackPrs, s.sendBacks]).toEqual([1, 2]);
  });

  it("reads main's 24 hours once they have passed", () => {
    expect(s.mainAfter?.done).toBe(true);
    expect(s.mainAfter?.counts).toEqual({ success: 2, failure: 1, in_progress: 1 });
    expect(s.mainAfter?.failures.map((r) => r.id)).toEqual([21]);
  });

  it("says when main's 24 hours haven't passed", () => {
    const early = summarize({ ...facts, now: '2026-01-02T12:00:00.000Z', mainRuns: null });
    expect(early.mainAfter).toMatchObject({ done: false, until: '2026-01-03T00:00:00.000Z' });
  });

  it("has no numbers where GitHub couldn't tell", () => {
    const bare = summarize({ ...facts, jobs: null, prs: [], lanePrs: [], finalPr: null });
    expect([bare.hours, bare.prsPerHour, bare.ciWallMinutesPerPr]).toEqual([null, null, null]);
    expect([bare.ciRunnerMinutesPerPr, bare.mac, bare.mainAfter]).toEqual([null, null, null]);
  });
});

describe('formatting', () => {
  it('writes numbers, times and rates, and n/a for none', () => {
    expect([num(30), num(40 / 3), num(null), num(Number.NaN)]).toEqual([
      '30',
      '13.3',
      'n/a',
      'n/a',
    ]);
    expect(time('2026-01-01T11:00:00Z')).toBe('2026-01-01 11:00 UTC');
    expect(time(null)).toBe('n/a');
    expect([rate(1, 4), rate(0, 0)]).toEqual(['1 of 4 (25%)', 'n/a']);
  });

  it('puts two Epics side by side, with n/a where the earlier one has nothing', () => {
    const previous = summarize({
      ...facts,
      epic: 1400,
      milestone: null,
      jobs: null,
      finalPr: null,
      foundByReview: null,
    });
    const md = formatScorecard(summarize(facts), previous, 'o/r');
    expect(md).toContain('| | Epic #1500 | Epic #1400 |');
    expect(md).toContain("| PRs merged into the Epic's branch | 2 | 2 |");
    expect(md).toContain('| PRs per hour | 1 | 1 |');
    expect(md).toContain(
      '| Failure rate (failed of passed and failed) | 1 of 4 (25%) | 1 of 4 (25%) |',
    );
    expect(md).toContain('| macOS minutes waited (queued to started) | 14 | n/a |');
    expect(md).toContain('| Milestone, open | 2 | n/a |');
    expect(md).toContain('| Filed during the Epic, `found-by:review` | 3 | n/a |');
    expect(md).toContain(
      '| Runs on main, 24 hours after | 1 failure, 1 in_progress, 2 success | n/a |',
    );
    expect(md).toContain('| Weekly usage | _the coordinator fills this in_ |');
    expect(md).toContain('- [CI 21](https://github.com/o/r/actions/runs/21): failure');
    expect(md).toContain('https://github.com/o/r/pull/1510');
  });

  it('carries its numbers for the next Epic to compare against', () => {
    const s = summarize(facts);
    const md = formatScorecard(s, null, 'o/r');
    expect(md).not.toContain('Epic #1400');
    const back = readSummary(`${md}\n\nA comment the coordinator added -- with dashes.`);
    expect(back).toEqual(JSON.parse(JSON.stringify(s)));
    expect(readSummary('no scorecard here')).toBeNull();
  });
});

describe("the lanes' model", () => {
  it("is the Claude model its commits' Co-Authored-By lines name most", () => {
    const opus = 'Fix\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';
    const sonnet = 'Fix\n\nco-authored-by: Claude Sonnet 5.5 <noreply@anthropic.com>';
    expect(modelOf([opus, 'Merge origin/epic/1500', sonnet, opus])).toBe('Opus 5.5');
    expect(modelOf(['Merge origin/epic/1500', 'Co-Authored-By: Ada <ada@example.com>'])).toBeNull();
  });

  it('sorts the PRs and their send-backs by model', () => {
    const pr = (model: string | null, sendBacks: number) => ({
      ...facts.prs[0]!,
      model,
      sendBacks,
    });
    expect(byModel([pr('Opus 5.5', 2), pr('Opus 5.5', 0), pr(null, 1)])).toEqual({
      'Opus 5.5': { prs: 2, sentBackPrs: 1, sendBacks: 2 },
      unknown: { prs: 1, sentBackPrs: 1, sendBacks: 1 },
    });
  });

  it("puts one Epic's models beside another's, and n/a for a scorecard without them", () => {
    const prs = facts.prs.map((pr, i) => ({ ...pr, model: i ? 'Sonnet 5.5' : 'Opus 5.5' }));
    const s = summarize({ ...facts, prs, lanePrs: [] });
    const old = { ...summarize(facts), epic: 1400, byModel: undefined };
    const md = formatScorecard(s, old, 'o/r');
    expect(md).toContain("| PRs by the lanes' model | Opus 5.5: 1; Sonnet 5.5: 1 | n/a |");
    expect(md).toContain(
      '| Sent back, by model | Opus 5.5: 1 of 1 (100%); Sonnet 5.5: 0 of 1 (0%) | n/a |',
    );
  });
});

describe('send-backs', () => {
  const node = (items: { __typename: string; createdAt: string; label?: { name: string } }[]) => ({
    number: 1,
    headRefName: 'e1500-a-one',
    createdAt: '2026-01-01T10:00:00Z',
    mergedAt: '2026-01-01T18:00:00Z',
    url: 'https://github.com/o/r/pull/1',
    timelineItems: { nodes: items },
    commits: { nodes: [{ commit: { message: 'x\n\nCo-Authored-By: Claude Opus 5.5 <a@b>' } }] },
  });
  const draft = (at: string) => ({ __typename: 'ConvertToDraftEvent', createdAt: at });
  const label = (at: string, name = 'sent-back') => ({
    __typename: 'LabeledEvent',
    createdAt: at,
    label: { name },
  });

  it('count a draft and a sent-back label, and the model', () => {
    const pr = toPr(node([draft('2026-01-01T11:00:00Z'), label('2026-01-01T14:00:00Z')]));
    expect(pr).toMatchObject({ number: 1, sendBacks: 2, model: 'Opus 5.5' });
  });

  it('count a label and a draft within 30 minutes once, and a quick relabel once', () => {
    const together = [label('2026-01-01T11:00:00Z'), draft('2026-01-01T11:20:00Z')];
    expect(toPr(node(together)).sendBacks).toBe(1);
    const relabel = [label('2026-01-01T11:00:00Z'), label('2026-01-01T11:05:00Z')];
    expect(toPr(node(relabel)).sendBacks).toBe(1);
  });

  it('leave other labels out', () => {
    expect(toPr(node([label('2026-01-01T11:00:00Z', 'journeys')])).sendBacks).toBe(0);
  });
});

describe("main's 24 hours", () => {
  const final = facts.finalPr!;
  const runs = facts.mainRuns!;

  it('waits until the day has passed', () => {
    expect(formatMainCheck(1500, final, runs, '2026-01-02T23:59:00.000Z')).toBeNull();
  });

  it('lists every run, and says main went red, when, and when it was green again', () => {
    const md = formatMainCheck(1500, final, runs, facts.now, 'o/r') ?? '';
    expect(md.startsWith(MAIN_CHECK)).toBe(true);
    expect(md).toContain(
      '**Main went red.** 1 of 4 runs on main failed in the 24 hours after #1510 merged ' +
        '(2026-01-02 00:00 UTC to 2026-01-03 00:00 UTC): CI at 2026-01-02 02:23 UTC, ' +
        'still red at the end of the day.',
    );
    expect(md).toContain(
      '| 2026-01-02 02:23 UTC | [CI](https://github.com/o/r/actions/runs/21) | schedule | **failure** |',
    );
    expect(md).toContain('| in_progress |');
    // The runs, oldest first.
    expect(md.indexOf('runs/20)')).toBeLessThan(md.indexOf('runs/21)'));

    const later = { ...runs[0]!, id: 24, createdAt: '2026-01-02T05:53:00Z' };
    expect(formatMainCheck(1500, final, [...runs, later], facts.now)).toContain(
      'CI at 2026-01-02 02:23 UTC, green again at 2026-01-02 05:53 UTC (3.5 hours).',
    );
  });

  it('says plainly when main stayed green', () => {
    const green = runs.filter((run) => run.conclusion !== 'failure');
    expect(formatMainCheck(1500, final, green, facts.now)).toContain(
      '**Main stayed green.** None of the 3 runs on main failed in the 24 hours after #1510 ' +
        'merged (2026-01-02 00:00 UTC to 2026-01-03 00:00 UTC), though 1 had not finished when ' +
        'this was written.',
    );
    expect(formatMainCheck(1500, final, [], facts.now)).toContain('**No runs on main**');
    // The open issues around the Epic (#1856), known only once the hour after the merge passed.
    expect(formatMainCheck(1500, final, [], facts.now, 'o/r', { before: 70, after: 58 })).toContain(
      "**Open issues:** 58 an hour after #1510 merged, against 70 just before the Epic's issue was filed (#1856).",
    );
  });
});

describe('arguments', () => {
  it('reads the Epic and the previous one', () => {
    expect(parseArgs(['1339', '--previous', 'auto', '--repo', 'o/r'])).toEqual({
      epic: 1339,
      previous: 'auto',
      repo: 'o/r',
      mainCheck: false,
      model: null,
    });
    expect(parseArgs(['1155', '--main-check']).mainCheck).toBe(true);
    expect(parseArgs(['1155', '--model', 'Sonnet 5.5']).model).toBe('Sonnet 5.5');
    expect(parseArgs(['#1155', '--previous', '#930']).previous).toBe(930);
    expect(() => parseArgs(['--previous', 'auto'])).toThrow(/usage/);
  });

  it('picks the highest closed Epic milestone below this one', () => {
    const milestones = [
      { number: 930, state: 'CLOSED' },
      { number: 1155, state: 'CLOSED' },
      { number: 1339, state: 'OPEN' },
      { number: 1400, state: 'CLOSED' },
    ];
    expect(previousEpic(milestones, 1339)).toBe(1155);
    expect(previousEpic(milestones, 900)).toBeNull();
  });
});

describe('sizes and lead time (#1824)', () => {
  it("reads an issue's last Size line: S, M, L or XL, and R for a risk to the format", () => {
    expect(sizeOf('Text.\n\nSize: S (#1824).')).toEqual({ size: 'S', risk: false });
    expect(sizeOf('Size: L,R (#1824).')).toEqual({ size: 'L', risk: true });
    expect(sizeOf('Size: L, R (#1824).')).toEqual({ size: 'L', risk: true });
    expect(sizeOf('**Size:** M. Read docs/hardening.md first.')).toEqual({
      size: 'M',
      risk: false,
    });
    expect(sizeOf('Size: XL')).toEqual({ size: 'XL', risk: false });
    expect(sizeOf('Size: M\n\nResized later.\nSize: S')).toEqual({ size: 'S', risk: false });
    expect(sizeOf('No size here. The size: of a cell.')).toBeNull();
  });

  it('takes the median and the 90th percentile, by nearest rank', () => {
    expect(spread([])).toBeNull();
    expect(spread([3])).toEqual({ n: 1, median: 3, p90: 3 });
    expect(spread([4, 1, 3, 2])).toEqual({ n: 4, median: 2.5, p90: 4 });
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual({ n: 10, median: 5.5, p90: 9 });
  });

  // The Epic's issue is filed at 08:00. #1601 was filed before it, #1602 at 10:00, after it.
  const sized: Facts = {
    ...facts,
    repo: 'o/r',
    epicStart: '2026-01-01T08:00:00Z',
    prs: [
      { ...facts.prs[0]!, body: 'Fixes #1601\nFixes #1603', mergedAt: '2026-01-01T11:00:00Z' },
      { ...facts.prs[1]!, body: 'Fixes #1601\nPart of #1604', mergedAt: '2026-01-01T13:00:00Z' },
    ],
    issues: [
      { number: 1601, createdAt: '2025-12-30T00:00:00Z', body: 'Size: L, R (#1824).' },
      { number: 1602, createdAt: '2026-01-01T10:00:00Z', body: 'Size: S' },
      { number: 1603, createdAt: '2026-01-01T10:00:00Z', body: 'No line.' },
      { number: 1604, createdAt: '2026-01-01T09:00:00Z', body: 'Size: M' },
    ],
  };

  it("is from the Epic's start, or the issue's filing if later, to its last PR's merge", () => {
    expect(leadTimes(sized)).toEqual([
      // Its two PRs merged at 11:00 and 13:00: five hours from the Epic's start.
      { number: 1601, hours: 5, early: false, size: 'L', risk: true, source: 'body', prs: 2 },
      // Filed at 10:00, fixed at 11:00. #1602 no PR fixes, and #1604's PR is only "Part of" it.
      { number: 1603, hours: 1, early: false, size: 'unsized', risk: false, source: null, prs: 1 },
    ]);
  });

  it('is shown by size, with R apart, and by the PRs an issue took', () => {
    const s = summarize(sized);
    expect(s.leadTime).toMatchObject({
      all: { n: 2, median: 3, p90: 5 },
      bySize: { S: null, M: null, L: { n: 1, median: 5, p90: 5 }, XL: null },
      risk: { n: 1, median: 5, p90: 5 },
      onePr: { n: 1, median: 1, p90: 1 },
      morePrs: { n: 1, median: 5, p90: 5 },
      sources: { body: 1, comment: 0, none: 1 },
      early: 0,
    });
    const md = formatScorecard(s, summarize(facts), 'o/r');
    expect(md).toContain("### Lead time, filed or the Epic's start to fixed on its branch (#1824)");
    expect(md).toContain(
      '| Every fixed issue (how many: median, 90th percentile) | 2: 3 h, p90 – | n/a |',
    );
    // A 90th percentile of fewer than five issues is a dash.
    expect(md).toContain('| Size L | 1: 5 h, p90 – | n/a |');
    expect(md).toContain('| Size S | none | n/a |');
    expect(md).toContain('| No size given | 1: 1 h, p90 – | n/a |');
    expect(md).toContain("| With R, a risk to the format's soundness | 1: 5 h, p90 – | n/a |");
    expect(md).toContain(
      '| Where the size came from: the body, a comment by us, none | 1, 0, 1 | n/a |',
    );
    expect(md).toContain('| Fixed before the Epic began, counted as 0 h | 0 | n/a |');
  });

  it("reads a size from our comments, the newest winning, and never from a stranger's", () => {
    const owner = (body: string) => ({ body, authorAssociation: 'OWNER' });
    const sweep =
      '**Backlog sweep, 2026-12-01 (after Epic #1563): ready for a lane.** Size M (under a day). Plan: …';
    expect(sizeOf(sweep)).toEqual({ size: 'M', risk: false });
    expect(sizeOf('The size budget, and a Size limit')).toBeNull();
    expect(sizeIn('No line.', [owner(sweep)])).toEqual({
      size: 'M',
      risk: false,
      source: 'comment',
    });
    expect(sizeIn('Size: L', [owner('Thanks!')])).toEqual({
      size: 'L',
      risk: false,
      source: 'body',
    });
    // A newer comment resizes it; a stranger's comment never does.
    expect(
      sizeIn('Size: L', [
        owner('Size: S (#1824).'),
        { body: 'Size: XL', authorAssociation: 'NONE' },
        { body: 'Size: XL', authorAssociation: 'CONTRIBUTOR' },
      ]),
    ).toEqual({ size: 'S', risk: false, source: 'comment' });
    expect(
      sizeIn('No line.', [{ body: 'Size: S', authorAssociation: 'COLLABORATOR' }])?.source,
    ).toBe('comment');
  });

  it('counts a fix merged before the Epic began apart, and has nothing to measure without a start', () => {
    const early: Facts = {
      ...sized,
      prs: [{ ...sized.prs[0]!, body: 'Fixes #1603', mergedAt: '2026-01-01T07:00:00Z' }],
      issues: [{ number: 1603, createdAt: '2025-12-01T00:00:00Z', body: '', comments: [] }],
    };
    expect(leadTimes(early)[0]).toMatchObject({ hours: 0, early: true });
    expect(summarize(early).leadTime?.early).toBe(1);
    expect(summarize({ ...sized, epicStart: null }).leadTime).toBeNull();
  });
});

describe('open issues before and after (#1856)', () => {
  it('are shown beside the previous Epic, and n/a where they were not counted', () => {
    const s = summarize({ ...facts, openBefore: 70, openAfter: 58 });
    // An earlier scorecard recorded neither: its column says n/a.
    const old = readSummary(formatScorecard(summarize(facts), null, 'o/r'));
    const before = { ...old!, epic: 1400 };
    delete before.openBefore;
    delete before.openAfter;
    delete before.leadTime;
    const md = formatScorecard(s, before, 'o/r');
    expect(md).toContain("| Open issues, just before the Epic's issue was filed | 70 | n/a |");
    expect(md).toContain('| Open issues, an hour after the final merge | 58 | n/a |');
    expect(md).toContain('| Every fixed issue (how many: median, 90th percentile) | n/a | n/a |');
  });
});

describe('what it reads from GitHub (#1944)', () => {
  /** A GraphQL stub that answers each call with the next of `answers`, or throws one. */
  const stub = (answers: unknown[]) => {
    const calls: Record<string, unknown>[] = [];
    return {
      calls,
      gh: {
        owner: 'o',
        name: 'r',
        graphql: (_query: string, variables: Record<string, unknown>) => {
          calls.push(variables);
          const next = answers.shift();
          return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
        },
      },
    };
  };
  const page = (numbers: number[], next: string | null) => ({
    repository: {
      milestone: {
        issues: {
          pageInfo: { hasNextPage: next !== null, endCursor: next },
          nodes: numbers.map((number) => ({
            number,
            createdAt: '2026-01-01T00:00:00Z',
            body: '',
            comments: { nodes: [{ body: 'Size: S', authorAssociation: 'OWNER' }] },
          })),
        },
      },
    },
  });

  it("reads every page of a milestone's issues, with their comments", async () => {
    const { gh, calls } = stub([page([1, 2], 'c1'), page([3], null)]);
    const issues = await milestoneIssues(gh, 4);
    expect(issues.map((issue) => issue.number)).toEqual([1, 2, 3]);
    expect(issues[0]?.comments).toEqual([{ body: 'Size: S', authorAssociation: 'OWNER' }]);
    expect(calls.map((call) => call['after'])).toEqual([null, 'c1']);
  });

  it("fails on a milestone that isn't there or a GraphQL error, never reads as none", async () => {
    await expect(
      milestoneIssues(stub([{ repository: { milestone: null } }]).gh as never, 4),
    ).rejects.toThrow("milestone 4 isn't there");
    await expect(
      milestoneIssues(stub([new Error('[{"message":"x"}]')]).gh as never, 4),
    ).rejects.toThrow('x');
  });

  it('counts the issues open at a moment: open now, or closed after it, filed before it', async () => {
    const queries: string[] = [];
    const gh = {
      owner: 'o',
      name: 'r',
      count: (q: string) => {
        queries.push(q);
        return Promise.resolve(q.includes('is:open') ? 50 : 24);
      },
    };
    expect(await openAt(gh as never, '2026-01-01T00:00:00Z')).toBe(74);
    expect(queries).toEqual([
      'repo:o/r is:issue created:<2026-01-01T00:00:00Z is:open',
      'repo:o/r is:issue created:<2026-01-01T00:00:00Z closed:>2026-01-01T00:00:00Z',
    ]);
    const failing = { ...gh, count: () => Promise.reject(new Error('403 rate limit')) };
    await expect(openAt(failing as never, '2026-01-01T00:00:00Z')).rejects.toThrow('403');
  });
});

describe("the final PR the Epic's issue names (#2210)", () => {
  const PINNED = 'c'.repeat(40);
  const HEAD = 'd'.repeat(40);
  const BEFORE = 'e'.repeat(40);
  /** #2177: merged into main from `coord/build-25`, named on the Epic's issue by its owner. */
  const gh = (more: Record<string, unknown> = {}) => ({
    owner: 'o',
    name: 'r',
    graphql: (query: string) =>
      Promise.resolve(
        query.includes('issueOrPullRequest')
          ? {
              repository: {
                issueOrPullRequest: {
                  number: 2177,
                  url: 'https://github.com/o/r/pull/2177',
                  state: 'MERGED',
                  baseRefName: 'main',
                  headRefName: 'coord/build-25',
                  headRefOid: HEAD,
                  mergedAt: '2026-12-22T04:47:02Z',
                  isCrossRepository: false,
                  author: { login: 'o' },
                  mergeCommit: { oid: 'f'.repeat(40), parents: { nodes: [{ oid: BEFORE }] } },
                  ...more,
                },
              },
            }
          : {
              repository: {
                issue: {
                  state: 'OPEN',
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        body: formatFinal(1899, 2177, PINNED),
                        createdAt: '2026-12-22T05:00:00Z',
                        authorAssociation: 'OWNER',
                      },
                    ],
                  },
                },
              },
            },
      ),
    fetch: (url: string) =>
      Promise.resolve({ body: { status: url.includes(`...${BEFORE}`) ? 'diverged' : 'ahead' } }),
  });

  it('fills the table "The final PR" from it, though its head is no epic/ branch', async () => {
    const finalPr = await mergedFinal(gh() as never, 1899);
    expect(finalPr).toEqual({
      number: 2177,
      url: 'https://github.com/o/r/pull/2177',
      mergedAt: '2026-12-22T04:47:02Z',
    });
    const md = formatScorecard({ ...summarize(facts), finalPr }, null, 'o/r');
    expect(md).toContain('| Epic to main | #2177 |');
    expect(md).toContain('The final PR: https://github.com/o/r/pull/2177.');
  });

  it("has none while it is open, or when it doesn't count", async () => {
    expect(await mergedFinal(gh({ state: 'OPEN', mergedAt: null }) as never, 1899)).toBeNull();
    const said = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await mergedFinal(gh({ isCrossRepository: true }) as never, 1899)).toBeNull();
      expect(String(said.mock.calls[0]?.[0])).toContain('#2177 is from a fork');
    } finally {
      said.mockRestore();
    }
  });
});
