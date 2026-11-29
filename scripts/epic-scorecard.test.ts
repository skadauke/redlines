// The scorecard's arithmetic and Markdown, fed a fixture Epic (epic-scorecard.fixture.json): no
// network. The fixture's numbers are worked out by hand in the comments below.
import { describe, expect, it } from 'vitest';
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
  summarize,
  time,
  toPr,
} from './epic-scorecard.mjs';
import fixture from './epic-scorecard.fixture.json' with { type: 'json' };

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
