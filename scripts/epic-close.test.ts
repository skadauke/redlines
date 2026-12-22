// @not-whole-tree: the scripts it imports list folders; it gives them none
// The closing check (#1858): one list of steps, each proving itself. No network: an Epic is a
// fixture, finished in every step, and each test takes one proof away.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LIST_END,
  LIST_START,
  LOOKS,
  SCHEMA_VERSION,
  STEPS,
  formatChecklist,
  formatProof,
  formatReport,
  allowanceFree,
  isInert,
  sizeCheckOf,
  ALLOWANCE_WARNING,
  journeysOf,
  recordRefusal,
  JOURNEYS_RUN,
  JOURNEYS_DIR,
  addedHole,
  heldChange,
  journeyKeys,
  missingJourney,
  changedWords,
  unknownSkip,
  LIST_ENV,
  judge,
  laneOfBranch,
  lanesInBody,
  lanesOf,
  leftOf,
  parseArgs,
  partOf,
  readProofs,
  scopeOf,
  stateOf,
  wake,
  withList,
} from './epic-close.mjs';
import type { Facts, Proof } from './epic-close.mjs';
import {
  blindFacts,
  heldToFinished,
  isBundled,
  laterAt,
  outsideJourneys,
  readCwds,
  readLedger,
  readWorktrees,
  SIGNING_STEPS,
  strays,
  unsignedIn,
  whyFailed,
} from './epic-close-facts.mjs';

const HEAD = 'a'.repeat(40);
const MERGE = 'b'.repeat(40);
const MERGED_AT = '2026-01-10T12:00:00Z';
const BUILT_AT = '2026-01-10T13:00:00Z';
const URL = 'https://github.com/o/r';

/** A proof as `--prove` writes it, seen after the test build. */
const proof = (step: string, more: Partial<Proof> = {}): Proof => ({
  step,
  at: '2026-01-10T15:00:00Z',
  url: `${URL}/issues/100#issuecomment-1`,
  link: `${URL}/issues/100#issuecomment-${step.length}`,
  ...more,
});

const issue = (number: number, more: Partial<Facts['milestone'] & object> | object = {}) => ({
  number,
  title: `Issue ${number}`,
  state: 'CLOSED' as 'OPEN' | 'CLOSED',
  url: `${URL}/issues/${number}`,
  labels: ['fixed-on-epic'],
  body: `Something.\n\nSize: M (#1824).`,
  ...more,
});

const pr = (number: number, body: string, more: object = {}) => ({
  number,
  title: `PR ${number}`,
  body,
  state: 'MERGED' as 'OPEN' | 'MERGED' | 'CLOSED',
  isDraft: false,
  headRefName: `e100-l2-topic${number}`,
  url: `${URL}/pull/${number}`,
  createdAt: '2026-01-09T10:00:00Z',
  updatedAt: '2026-01-09T11:00:00Z',
  mergedAt: '2026-01-09T11:00:00Z',
  labels: [],
  author: 'o',
  crossRepository: false,
  ...more,
});

/** An Epic in which every closing step is done, a day and a half after its merge. */
function finished(): Facts {
  return {
    epic: 100,
    repo: 'o/r',
    now: '2026-01-12T00:00:00Z',
    issue: {
      number: 100,
      title: 'Epic: a fixture',
      state: 'OPEN',
      url: `${URL}/issues/100`,
      labels: [],
      body: '| Lane | Issues |\n| --- | --- |\n| Scrolling | #101, #102 |\n| Tables, the format | #103 |',
    },
    records: [
      proof('sweep', { at: '2026-01-01T00:00:00Z' }),
      proof('docs', { link: `${URL}/pull/110` }),
      proof('matrix'),
      proof('quicklook', { sha: HEAD }),
      proof('look-review', { sha: HEAD }),
      proof('journeys', {
        sha: HEAD,
        looks: LOOKS,
        listed: 40,
        passed: 40,
        flaky: 0,
        failed: 0,
        skipped: 0,
        absent: 0,
        retries: 0,
        link: undefined,
      }),
      proof('walk'),
      proof('test-drive', { names: MERGE.slice(0, 7) }),
      proof('tidy'),
      proof('memory'),
      proof('findings'),
      proof('rules'),
      proof('scorecard'),
    ],
    milestone: {
      number: 7,
      title: 'Epic #100: a fixture',
      state: 'OPEN',
      url: `${URL}/milestone/7`,
      issues: [issue(101), issue(102), issue(103)],
    },
    prs: [pr(110, 'Fixes #101\nFixes #102'), pr(111, 'Fixes #103')],
    finalPr: {
      number: 120,
      url: `${URL}/pull/120`,
      state: 'MERGED',
      isDraft: false,
      headSha: HEAD,
      mergeSha: MERGE,
      mergedAt: MERGED_AT,
      checks: 'SUCCESS',
    },
    branchSha: null,
    fixes: { fixed: [101, 102, 103], problems: [], toRead: [] },
    fullCi: [{ state: 'success', url: `${URL}/actions/runs/1`, at: '2026-01-10T10:00:00Z' }],
    ciRuns: [],
    deepRuns: [
      {
        id: 2,
        status: 'completed',
        conclusion: 'success',
        createdAt: '2026-01-10T09:00:00Z',
        headSha: HEAD,
        url: `${URL}/actions/runs/2`,
        event: 'workflow_dispatch',
        jobs: [
          { name: 'plan', conclusion: 'success' },
          { name: 'deep (packages/a/src/walk.test.ts)', conclusion: 'success' },
          { name: 'deep (packages/b/src/real.test.ts)', conclusion: 'success' },
        ],
      },
    ],
    deepSuites: ['packages/a/src/walk.test.ts', 'packages/b/src/real.test.ts'],
    releaseRuns: [
      {
        id: 3,
        status: 'completed',
        conclusion: 'success',
        createdAt: BUILT_AT,
        headSha: MERGE,
        url: `${URL}/actions/runs/3`,
        event: 'workflow_dispatch',
        unsigned: [],
      },
    ],
    deployRuns: [
      {
        id: 4,
        status: 'completed',
        conclusion: 'success',
        createdAt: BUILT_AT,
        headSha: MERGE,
        url: `${URL}/actions/runs/4`,
        event: 'push',
      },
    ],
    mainRuns: [
      {
        id: 5,
        workflow: 'CI',
        event: 'push',
        headBranch: 'main',
        status: 'completed',
        conclusion: 'success',
        createdAt: '2026-01-10T12:01:00Z',
        startedAt: '2026-01-10T12:01:00Z',
        updatedAt: '2026-01-10T12:30:00Z',
        url: `${URL}/actions/runs/5`,
      },
    ],
    postmortem: {
      number: 130,
      url: `${URL}/issues/130`,
      state: 'OPEN',
      body: 'Epic #100 merged.\n\n## Scorecard: Epic #100\n\n<!-- epic-scorecard {"epic":100} -->\n',
      author: 'github-actions',
    },
    remoteBranches: ['main', 'pr-screenshots'],
    openHeads: [],
    budgets: [
      {
        file: 'apps/website-embed/size-budget.json',
        sha: HEAD,
        date: '2026-01-10T08:00:00Z',
        changed: [],
      },
    ],
    inert: {},
    local: {
      root: '/r',
      worktrees: [{ path: '/r', branch: 'main', head: MERGE, merged: false }],
      branches: [{ name: 'main', merged: true, own: false, date: MERGED_AT }],
      reviewRefs: 0,
      processes: [],
    },
    ledger: null,
    warnings: [],
  };
}

/** The steps that aren't done, with their state. */
const notDone = (facts: Facts) =>
  Object.fromEntries(
    Object.entries(judge(facts))
      .filter(([, verdict]) => verdict.state !== 'done')
      .map(([id, verdict]) => [id, verdict.state]),
  );

describe('the list', () => {
  it('has each step once, and every step it follows comes before it', () => {
    const ids = STEPS.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    STEPS.forEach((step, at) => {
      for (const first of step.after) expect(ids.indexOf(first)).toBeGreaterThanOrEqual(0);
      for (const first of step.after) expect(ids.indexOf(first)).toBeLessThan(at);
    });
  });

  it("covers the closing steps the Workflow doc and #1563's postmortem list", () => {
    const ids = STEPS.map((step) => step.id);
    for (const id of [
      'sweep',
      'scope',
      'docs',
      'matrix',
      'budgets',
      'final-pr',
      'full-ci',
      'deep',
      'journeys',
      'look-review',
      'test-build',
      'walk',
      'test-drive',
      'screenshots',
      'worktrees',
      'local-branches',
      'remote-branches',
      'processes',
      'memory',
      'postmortem',
      'main-green',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('prints the postmortem checklist with nothing ticked, between its marks', () => {
    const list = formatChecklist(100);
    expect(list.startsWith(LIST_START)).toBe(true);
    expect(list.endsWith(LIST_END)).toBe(true);
    expect(list).not.toContain('[x]');
    for (const step of STEPS) expect(list).toContain(`(\`${step.id}\`)`);
  });
});

describe('a finished Epic', () => {
  it('is done in every step, and its report ticks every box with its proof', () => {
    const facts = finished();
    expect(notDone(facts)).toEqual({});
    const report = formatReport(facts, judge(facts));
    expect(report).toContain(`${STEPS.length} of ${STEPS.length} steps are done`);
    expect(report).not.toContain('- [ ]');
    expect(report).toContain('all 40 journeys of the four looks passed at aaaaaaaaa');
    expect(report).toContain(`(${URL}/pull/110)`);
  });

  it('takes no tick without its proof: each step that only a person can judge', () => {
    for (const step of STEPS.filter((each) => each.kind === 'seen')) {
      const facts = finished();
      facts.records = facts.records.filter((record) => record.step !== step.id);
      const left = notDone(facts);
      expect(left[step.id], step.id).toBe('missing');
    }
  });

  it('takes no tick from a proof seen on other code', () => {
    const facts = finished();
    facts.records = facts.records.map((record) =>
      record.step === 'quicklook' ? { ...record, sha: 'c'.repeat(40) } : record,
    );
    expect(judge(facts)['quicklook']).toMatchObject({ state: 'missing' });
    expect(judge(facts)['quicklook']?.missing).toContain('seen at ccccccccc');
  });

  it('takes a proof seen at a commit after which only docs changed', () => {
    const facts = finished();
    const before = 'c'.repeat(40);
    facts.records = facts.records.map((record) =>
      record.step === 'quicklook' || record.step === 'journeys'
        ? { ...record, sha: before }
        : record,
    );
    facts.inert = { [before]: true };
    expect(notDone(facts)).toEqual({});
  });

  it('wants a walk and a page made after the test build, and a page that names it', () => {
    const early = finished();
    early.records = early.records.map((record) =>
      record.step === 'walk' ? { ...record, at: '2026-01-10T12:30:00Z' } : record,
    );
    expect(judge(early)['walk']?.missing).toContain('before the test build');
    const wrong = finished();
    wrong.records = wrong.records.map((record) =>
      record.step === 'test-drive' ? { ...record, names: 'ddddddd' } : record,
    );
    expect(judge(wrong)['test-drive']?.missing).toContain('names build ddddddd');
  });

  it('wants a docs PR, when the proof is one, to have merged', () => {
    const facts = finished();
    facts.prs.push(pr(112, 'Docs sweep', { state: 'OPEN' }));
    facts.records = facts.records.map((record) =>
      record.step === 'docs' ? { ...record, link: `${URL}/pull/112` } : record,
    );
    expect(judge(facts)['docs']?.missing).toBe("its pull request #112 isn't merged");
  });

  it('wants every deep suite to have passed on the finished code', () => {
    const facts = finished();
    facts.deepSuites = [...(facts.deepSuites ?? []), 'plugins/c/src/new.test.ts'];
    expect(judge(facts)['deep']?.missing).toContain("1 deep suite of 3 hasn't passed");
    expect(judge(facts)['deep']?.missing).toContain('plugins/c/src/new.test.ts');
    facts.deepRuns = [];
    expect(judge(facts)['deep']?.missing).toContain('gh workflow run deep.yml --ref epic/100');
  });

  it('takes a deep or full run of a commit before the head when only inert files changed', () => {
    const facts = finished();
    const before = 'c'.repeat(40);
    facts.deepRuns = (facts.deepRuns ?? []).map((run) => ({ ...run, headSha: before }));
    facts.fullCi = [];
    facts.ciRuns = [
      {
        id: 9,
        status: 'completed',
        conclusion: 'success',
        createdAt: '2026-01-10T09:00:00Z',
        headSha: before,
        url: `${URL}/actions/runs/9`,
        event: 'workflow_dispatch',
      },
    ];
    expect(notDone(facts)).toMatchObject({ deep: 'missing', 'full-ci': 'missing' });
    facts.inert = { [before]: true };
    expect(notDone(facts)).toEqual({});
    expect(judge(facts)['deep']?.proof).toContain('as good as aaaaaaaaa');
  });

  it('wants the journeys recorded in all four looks, none failing, on the finished code', () => {
    const three = finished();
    three.records = three.records.map((record) =>
      record.step === 'journeys' ? { ...record, looks: ['light', 'dark', 'light-200'] } : record,
    );
    expect(judge(three)['journeys']?.missing).toContain('left out dark-200');
    const failing = finished();
    failing.records = failing.records.map((record) =>
      record.step === 'journeys' ? { ...record, failed: 8 } : record,
    );
    expect(judge(failing)['journeys']?.missing).toContain('8 journeys failed');
  });

  it("names what is left on this machine: the Epic's worktrees, branches and processes", () => {
    const facts = finished();
    const local = facts.local!;
    local.worktrees.push({
      path: '/r/.claude/worktrees/e100-l2',
      branch: 'e100-l2-x',
      head: HEAD,
      merged: true,
    });
    local.branches.push({ name: 'e100-l3-y', merged: false, own: true, date: MERGED_AT });
    local.processes = [
      { pid: 42, command: '/usr/bin/node vitest', cwd: '/r/.claude/worktrees/gone' },
    ];
    const left = judge(facts);
    expect(left['worktrees']?.missing).toContain('1 worktree left');
    expect(left['processes']?.missing).toContain('42 node');
    // The branches are judged once the worktrees are gone.
    expect(left['local-branches']?.state).toBe('later');
    local.worktrees.pop();
    expect(judge(facts)['local-branches']?.missing).toContain(
      "1 with commits main doesn't have (e100-l3-y)",
    );
    facts.openHeads = ['e100-l3-y'];
    expect(judge(facts)['local-branches']?.state).toBe('done');
  });

  it('says "not seen" for this machine when it runs elsewhere', () => {
    const facts = finished();
    facts.local = null;
    // After the merge a step stands on its own: the clean-up's proof is still a proof.
    expect(notDone(facts)).toEqual({
      worktrees: 'unseen',
      'local-branches': 'later',
      processes: 'unseen',
    });
  });

  it("keeps the Epic's branch until main's 24 hours have passed, and a branch with an open PR", () => {
    const facts = finished();
    facts.remoteBranches = ['main', 'epic/100', 'e100-l2-kept'];
    facts.openHeads = ['e100-l2-kept'];
    expect(judge(facts)['remote-branches']?.missing).toBe(
      '`epic/100` is still on GitHub: delete it, last',
    );
    facts.now = '2026-01-11T00:00:00Z';
    facts.mainRuns = null;
    expect(judge(facts)['remote-branches']).toMatchObject({ state: 'waiting', waitsOn: 'time' });
    expect(judge(facts)['main-green']).toMatchObject({ state: 'waiting', waitsOn: 'time' });
    facts.remoteBranches = ['main', 'e100-l2-kept'];
    expect(judge(facts)['remote-branches']?.proof).toContain(
      '1 branch with an open pull request kept',
    );
  });

  it('wants main green for the 24 hours after the merge', () => {
    const facts = finished();
    facts.mainRuns?.push({
      ...facts.mainRuns[0]!,
      id: 6,
      conclusion: 'failure',
      url: `${URL}/actions/runs/6`,
    });
    expect(judge(facts)['main-green']?.missing).toContain('1 of 2 runs on main failed');
  });

  it('flags a pull request into the Epic from a fork or from someone else', () => {
    const facts = finished();
    facts.prs.push(pr(113, 'Fixes #101', { crossRepository: true, author: 'stranger' }));
    expect(judge(facts)['ours']?.missing).toContain('#113');
  });
});

describe('thin evidence ticks nothing (the review of #1917)', () => {
  const journeys = (more: Partial<Proof>) => {
    const facts = finished();
    facts.records = facts.records.map((record) =>
      record.step === 'journeys' ? { ...record, ...more } : record,
    );
    return judge(facts)['journeys'];
  };

  it('takes a journeys run only if it was held against the whole list and all of it passed', () => {
    // Recorded before the check counted the suite: no `listed`.
    expect(journeys({ listed: undefined })).toMatchObject({
      state: 'missing',
      missing: expect.stringContaining("wasn't held against the suite's list") as string,
    });
    // A `-g` run: most journeys absent.
    expect(journeys({ passed: 4, absent: 36 })?.missing).toContain(
      'of 40 journeys in the four looks, 4 passed, 36 didn',
    );
    expect(journeys({ passed: 0, skipped: 40 })?.state).toBe('missing');
    expect(journeys({ passed: 0 })?.state).toBe('missing');
    expect(journeys({ looks: ['light'] })?.missing).toContain('left out dark, light-200, dark-200');
    // A pass on a retry is no pass (#2210), and a proof that doesn't say its retries is none.
    expect(journeys({ passed: 38, flaky: 2 })?.missing).toContain(
      '2 journeys passed only on a retry, which is no pass',
    );
    expect(journeys({ retries: undefined })?.missing).toContain("doesn't say its retries");
    expect(
      journeys({
        passed: 39,
        flaky: 1,
        retried: [{ at: 'c.spec.ts:40', title: 'c.spec.ts › race', look: 'dark', passed: true }],
      })?.missing,
    ).toContain(
      '1 journey passed only on a retry, which is no pass: c.spec.ts:40 c.spec.ts › race in dark',
    );
    expect(journeys({ retries: 2 })).toMatchObject({
      state: 'done',
      proof: expect.stringContaining('each on its first try (retries 2)') as string,
    });
    expect(journeys({ passed: 38, failed: 2 })?.missing).toContain('2 journeys failed');
  });

  it("takes a journeys run's excused skips, and names each in its line (#2210)", () => {
    const one = {
      at: 'agents-list.spec.ts:232',
      title: 'agents-list.spec.ts › at 200% window zoom',
      reason: 'drawn in the 100% looks',
    };
    const excused = [
      { ...one, look: 'light-200' },
      { ...one, look: 'dark-200' },
    ];
    expect(journeys({ passed: 38, excused })).toEqual({
      state: 'done',
      proof:
        `all 40 journeys of the four looks passed at ${HEAD.slice(0, 9)}, but 2 skips by the ` +
        "test's own `test.skip`, passed in another look: agents-list.spec.ts:232 in light-200 " +
        '(drawn in the 100% looks); agents-list.spec.ts:232 in dark-200 (drawn in the 100% looks)',
      link: expect.any(String) as string,
    });
    // The skips are counted, not taken for passes: one more missing is a partial run.
    expect(journeys({ passed: 37, excused })?.missing).toContain('the recorded run is partial');
    // An excused skip says its test, look and reason, or the proof is none.
    for (const blank of [{ reason: '' }, { title: '' }]) {
      expect(journeys({ passed: 39, excused: [{ ...excused[0]!, ...blank }] })?.missing).toContain(
        'excuses a skip without its test, look or reason',
      );
    }
    // A proof that excuses one test in every look (stale, or edited by hand) is none: the test
    // passed nowhere.
    const everywhere = LOOKS.map((look) => ({ ...one, look }));
    expect(journeys({ passed: 36, excused: everywhere })?.missing).toContain(
      'excuses agents-list.spec.ts:232 (agents-list.spec.ts › at 200% window zoom) in every look',
    );
    // Two tests at one place (made in a loop) are two tests: each skipped in two looks is fine.
    const other = { ...one, title: 'agents-list.spec.ts › at 200% window zoom, dark' };
    expect(
      journeys({
        passed: 36,
        excused: [
          { ...one, look: 'light-200' },
          { ...one, look: 'dark-200' },
          { ...other, look: 'light' },
          { ...other, look: 'dark' },
        ],
      })?.state,
    ).toBe('done');
  });

  it('takes a test build only if it was signed, notarized and checked', () => {
    const facts = finished();
    facts.releaseRuns![0]!.unsigned = [
      'Notarize and staple the disk image',
      'Check the signatures',
    ];
    expect(judge(facts)['test-build']).toMatchObject({
      state: 'missing',
      missing: expect.stringContaining("these didn't run: Notarize and staple") as string,
    });
    // Nothing seen after a build that isn't one, either.
    expect(judge(facts)['walk']?.state).toBe('later');
    facts.releaseRuns![0]!.unsigned = null;
    expect(judge(facts)['test-build']?.state).toBe('unseen');
  });

  it('reads the signing steps from the run', () => {
    const steps = (skip: string[]) => [
      {
        steps: SIGNING_STEPS.map((name) => ({
          name,
          conclusion: skip.includes(name) ? 'skipped' : 'success',
        })),
      },
    ];
    expect(unsignedIn(steps([]))).toEqual([]);
    expect(unsignedIn(steps(['Staple the app']))).toEqual(['Staple the app']);
    expect(unsignedIn([{}])).toEqual(SIGNING_STEPS);
  });

  it("takes the postmortem only as the workflow's, with its scorecard's numbers", () => {
    const facts = finished();
    facts.postmortem = { ...facts.postmortem!, author: 'o' };
    expect(judge(facts)['postmortem']?.missing).toContain(
      "wasn't opened by the postmortem workflow",
    );
    facts.postmortem = { ...facts.postmortem, author: 'github-actions', body: '## Scorecard' };
    expect(judge(facts)['postmortem']?.missing).toContain('has no scorecard');
  });

  it('takes main as green only from finished runs, and at least one', () => {
    const facts = finished();
    facts.mainRuns = [];
    expect(judge(facts)['main-green']?.missing).toContain('no run on main finished');
    facts.mainRuns = [{ ...finished().mainRuns![0]!, status: 'in_progress', conclusion: null }];
    expect(judge(facts)['main-green']?.state).toBe('running');
  });

  it("judges nothing when GitHub didn't give the ground, and still prints the state", () => {
    const facts = blindFacts(
      100,
      parseArgs(['100', '--json']),
      new Date('2026-01-10T12:00:00Z'),
      whyFailed(new Error('401 Unauthorized: https://api.github.com/graphql')),
      null,
      null,
    );
    const verdicts = judge(facts);
    expect(new Set(Object.values(verdicts).map((verdict) => verdict.state))).toEqual(
      new Set(['unseen']),
    );
    const state = stateOf(facts, verdicts);
    expect(state).toMatchObject({ open: null, done: false, stepsDone: 0, generatedAt: facts.now });
    expect(state.warnings).toEqual(['401 Unauthorized: https://api.github.com/graphql']);
  });

  it('tells a spent rate limit from other failures', () => {
    expect(
      whyFailed(new Error('403 Forbidden: x\n{"message":"API rate limit exceeded"}')),
    ).toContain("GitHub's rate limit is spent");
    expect(whyFailed(new Error('403 Forbidden: x\nResource not accessible'))).toBe(
      '403 Forbidden: x',
    );
  });

  it('dates a proof by its last edit, so an old comment edited after the build is no earlier', () => {
    const [proof] = readProofs([
      {
        body: formatProof({ step: 'walk', link: 'https://x' }),
        createdAt: '2026-01-01T00:00:00Z',
        lastEditedAt: '2026-01-11T00:00:00Z',
        url: 'u',
        authorAssociation: 'OWNER',
      },
    ]);
    expect(proof?.at).toBe('2026-01-11T00:00:00Z');
  });

  it("pins the page's data: its version and its top-level keys", () => {
    const facts = finished();
    const state = stateOf(facts, judge(facts));
    expect(SCHEMA_VERSION).toBe(1);
    expect(Object.keys(state)).toEqual([
      'schemaVersion',
      'epic',
      'title',
      'url',
      'open',
      'repo',
      'branch',
      'generatedAt',
      'head',
      'done',
      'stepsDone',
      'stepsTotal',
      'milestone',
      'finalPr',
      'postmortem',
      'scope',
      'scopeCounts',
      'lanes',
      'steps',
      'lastFullRun',
      'needsStephan',
      'usage',
      'ledger',
      'warnings',
    ]);
  });
});

describe('an Epic under way', () => {
  /** An Epic at its opening: one lane PR open, nothing merged. */
  function opening(): Facts {
    const facts = finished();
    facts.now = '2026-01-09T12:00:00Z';
    facts.records = [];
    facts.milestone!.issues = [
      issue(101, { state: 'OPEN', labels: [] }),
      issue(102, { state: 'OPEN', labels: ['fixed-on-epic'] }),
      issue(103, { state: 'OPEN', labels: ['needs-stephan'] }),
    ];
    facts.prs = [pr(111, 'Fixes #101', { state: 'OPEN', isDraft: true })];
    facts.finalPr = null;
    facts.branchSha = HEAD;
    facts.releaseRuns = [];
    facts.deployRuns = [];
    facts.mainRuns = null;
    facts.postmortem = null;
    facts.remoteBranches = ['main', 'epic/100', 'e100-l2-topic111'];
    return facts;
  }

  it('ticks nothing out of order: the code still moves until the scope has landed', () => {
    const verdicts = judge(opening());
    // A full run and the budgets of the opening head (main's) are no proof of the Epic's code.
    expect(verdicts['full-ci']?.state).toBe('later');
    expect(verdicts['budgets']?.state).toBe('later');
    expect(verdicts['screenshots']?.state).toBe('later');
    expect(verdicts['scope']).toMatchObject({ state: 'running' });
    expect(verdicts['scope']?.missing).toContain('2 issues of 3 left: 0 in review, 1 in a lane');
    expect(verdicts['sweep']?.state).toBe('missing');
  });

  it('says when the scope waits on Stephan alone, and when nothing works on it', () => {
    const facts = opening();
    facts.prs = [];
    facts.milestone!.issues = [
      issue(102),
      issue(103, { state: 'OPEN', labels: ['needs-stephan'] }),
    ];
    expect(judge(facts)['scope']).toMatchObject({ state: 'waiting', waitsOn: 'stephan' });
    facts.milestone!.issues.push(issue(104, { state: 'OPEN', labels: [] }));
    expect(judge(facts)['scope']?.missing).toContain('no lane has pushed for 90 minutes: #104');
  });

  it("tells each issue's state: waiting, in a lane, in review, on the Epic, on main", () => {
    const facts = opening();
    facts.milestone!.issues.push(
      issue(104, { state: 'OPEN', labels: [] }),
      issue(105, { state: 'CLOSED', stateReason: 'COMPLETED', labels: [] }),
      issue(106, { state: 'CLOSED', stateReason: 'NOT_PLANNED', labels: [] }),
      issue(107, { state: 'OPEN', labels: [] }),
    );
    facts.prs.push(
      pr(112, 'Part of #104', { state: 'OPEN', isDraft: true }),
      pr(113, 'Fixes #107'),
    );
    facts.ledger = {
      dir: '/l',
      lanes: [],
      lanePrs: [],
      fixes: [],
      needsStephan: [],
      reviewed: [112],
      usage: null,
    };
    const states = Object.fromEntries(scopeOf(facts).map((row) => [row.number, row.state]));
    expect(states).toEqual({
      101: 'in a lane',
      // A label, or a close as done, is no proof: a merged lane PR that fixes it is.
      102: 'without a PR',
      103: 'waiting',
      104: 'in review',
      105: 'without a PR',
      106: 'closed',
      107: 'merged on the Epic',
    });
    expect(scopeOf(finished()).map((row) => row.state)).toEqual(['on main', 'on main', 'on main']);
  });

  it('reads the lanes from the ledger, with what each does now', () => {
    const facts = opening();
    facts.ledger = {
      dir: '/l',
      lanes: [
        { id: 'l2', name: 'Scrolling', model: 'fable' },
        { id: 'l3', name: 'Tables, the format', model: 'fable' },
        { id: 'l4', name: 'Paste' },
      ],
      lanePrs: [],
      fixes: [],
      needsStephan: [],
      reviewed: [],
      usage: null,
    };
    facts.local!.branches.push({
      name: 'e100-l3-x',
      merged: false,
      own: true,
      date: '2026-01-09T11:30:00+00:00',
    });
    facts.local!.branches.push({
      name: 'e100-l4-x',
      merged: false,
      own: false,
      date: '2026-01-09T11:59:00+00:00',
    });
    const lanes = lanesOf(facts, scopeOf(facts));
    expect(lanes.map((lane) => [lane.id, lane.issues, lane.now, lane.lastActive])).toEqual([
      ['l2', [101, 102], '#111 PR 111', '2026-01-09T11:00:00.000Z'],
      ['l3', [103], 'what is left waits on Stephan', '2026-01-09T11:30:00.000Z'],
      // A branch with no commits of its own has done nothing yet.
      ['l4', [], 'nothing yet', null],
    ]);
  });

  it('gives the Epic page its state as data', () => {
    const facts = opening();
    facts.ledger = {
      dir: '/l',
      lanes: [{ id: 'l2', name: 'Scrolling' }],
      lanePrs: ['L2 — #111 (draft) — a line'],
      fixes: [],
      needsStephan: ['#103 — which of the two?'],
      reviewed: [],
      usage: '41% of the week, 2026-01-09 11:00 UTC',
    };
    const state = stateOf(facts, judge(facts));
    expect(state).toMatchObject({
      epic: 100,
      open: true,
      done: false,
      head: HEAD,
      stepsTotal: STEPS.length,
      usage: '41% of the week, 2026-01-09 11:00 UTC',
      scopeCounts: { waiting: 1, 'in a lane': 1, 'merged on the Epic': 0, 'without a PR': 1 },
    });
    expect(state.needsStephan).toEqual([
      { key: '#103', issue: 103, step: null, text: 'which of the two?' },
    ]);
    expect(state.scope[0]).toMatchObject({
      number: 101,
      lane: 'Scrolling',
      size: 'M',
      risk: false,
    });
    expect(state.steps.find((step) => step.id === 'sweep')).toMatchObject({
      phaseTitle: 'When the Epic opens',
      kind: 'seen',
      state: 'missing',
    });
    expect(state.lastFullRun).toMatchObject({ sha: HEAD, state: 'success', ofHead: true });
    // The page's data is JSON as it is.
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it('wakes the coordinator for what nothing works on, and says what waits on Stephan once', () => {
    const facts = opening();
    const first = wake(facts, judge(facts), []);
    expect(first.idle).toEqual(['sweep']);
    expect(first.text).toContain('The opening sweep (`sweep`)');
    expect(first.text).toContain('#103: Issue 103');
    const again = wake(facts, judge(facts), first.said);
    expect(again.fresh).toEqual([]);
    expect(again.text).not.toContain('#103');
  });
});

describe('proofs', () => {
  it('are read back from the comment that holds them, from the owner alone', () => {
    const written = formatProof({
      step: 'walk',
      link: 'https://example.com/walk',
      note: 'every step -- but 3.6 --> tried',
    });
    expect(written).toContain(
      '**Closing step `walk` (The Test Drive walked in the built app): seen.**',
    );
    const comment = { body: written, createdAt: '2026-01-10T15:00:00Z', url: 'u' };
    expect(readProofs([{ ...comment, authorAssociation: 'OWNER' }])).toEqual([
      {
        step: 'walk',
        link: 'https://example.com/walk',
        note: 'every step -- but 3.6 --> tried',
        at: '2026-01-10T15:00:00Z',
        url: 'u',
      },
    ]);
    expect(readProofs([{ ...comment, authorAssociation: 'NONE' }])).toEqual([]);
    expect(readProofs([{ ...comment, authorAssociation: 'CONTRIBUTOR' }])).toEqual([]);
    const fake = {
      ...comment,
      body: '<!-- epic-close {"step":"no-such-step"} -->',
      authorAssociation: 'OWNER',
    };
    expect(readProofs([fake])).toEqual([]);
  });

  it("are a journeys run's numbers, held against the suite's own list", () => {
    // Playwright's JSON: a file's suite, a describe in it, specs with a test per look.
    const suite = (status: (look: string, n: number) => string, specs = 3) => ({
      suites: [
        {
          title: 'a.spec.ts',
          suites: [
            {
              title: 'typing',
              specs: Array.from({ length: specs }, (_, n) => ({
                title: `journey ${n}`,
                file: 'a.spec.ts',
                line: 10 + n,
                column: 3,
                tests: LOOKS.map((look) => ({ projectName: look, status: status(look, n) })),
              })),
            },
          ],
        },
      ],
      stats: { startTime: '2026-01-10T10:00:00Z' },
    });
    const list = suite(() => 'skipped');
    expect(
      journeysOf(
        suite(() => 'expected'),
        list,
      ),
    ).toEqual({
      looks: LOOKS,
      listed: 12,
      passed: 12,
      flaky: 0,
      failed: 0,
      skipped: 0,
      absent: 0,
      excused: [],
      refused: [],
      retried: [],
      retries: null,
      repeatEach: null,
      repeated: [],
      firstTry: true,
      startedAt: '2026-01-10T10:00:00Z',
    });
    // One journey flaky, one failed in the dark look.
    expect(
      journeysOf(
        suite((look, n) =>
          n === 0 ? 'flaky' : look === 'dark' && n === 1 ? 'unexpected' : 'expected',
        ),
        list,
      ),
    ).toMatchObject({ looks: [], passed: 7, flaky: 4, failed: 1 });
    // A `-g` run of one journey, or the light look alone: the rest is absent, its looks short.
    expect(
      journeysOf(
        suite(() => 'expected', 1),
        list,
      ),
    ).toMatchObject({
      looks: [],
      passed: 4,
      absent: 8,
    });
    const light = suite(() => 'expected');
    light.suites[0]!.suites[0]!.specs.forEach((spec) => {
      spec.tests = spec.tests.filter((test) => test.projectName === 'light');
    });
    expect(journeysOf(light, list)).toMatchObject({ looks: ['light'], passed: 3, absent: 9 });
    // A run with nothing passed has no look.
    expect(
      journeysOf(
        suite(() => 'skipped'),
        list,
      ),
    ).toMatchObject({ looks: [], skipped: 12 });
    expect(() => journeysOf({}, list)).toThrow("Playwright's JSON report");
  });

  describe('a skipped journey (#2210)', () => {
    type Note = { type: string; description?: string | null };
    type Ran = { status: string; notes?: Note[]; before?: Note[] };
    // One file with two journeys in the four looks; `at` says what each did in a look, and a
    // journey it leaves out is absent from the report.
    const report = (at: (look: string, n: number) => Ran | null) => ({
      suites: [
        {
          title: 'b.spec.ts',
          specs: [0, 1].map((n) => ({
            title: `journey ${n}`,
            file: 'b.spec.ts',
            line: 20 + n,
            column: 3,
            tests: LOOKS.flatMap((look) => {
              const ran = at(look, n);
              if (!ran) return [];
              return [
                {
                  projectName: look,
                  status: ran.status,
                  annotations: ran.before ?? [],
                  results: [{ annotations: ran.notes ?? [] }],
                },
              ];
            }),
          })),
        },
      ],
      stats: { startTime: '2026-01-10T10:00:00Z' },
    });
    const list = report(() => ({ status: 'skipped' }));
    const passed = { status: 'expected' };
    const zoomed = (look: string) => look.endsWith('-200');
    // Journey 1 skips itself in the given looks, as `skip` says; journey 0 passes everywhere.
    const skipping = (looks: (look: string) => boolean, skip: Ran) =>
      report((look, n) => (n === 1 && looks(look) ? skip : passed));
    const reasoned = {
      status: 'skipped',
      notes: [{ type: 'skip', description: 'At 200% the text column fills the window.' }],
    };

    it('is excused when its test skipped itself with a reason and passed in another look', () => {
      expect(journeysOf(skipping(zoomed, reasoned), list)).toEqual({
        looks: LOOKS,
        listed: 8,
        passed: 6,
        flaky: 0,
        failed: 0,
        skipped: 0,
        absent: 0,
        excused: [
          {
            at: 'b.spec.ts:21',
            title: 'b.spec.ts › journey 1',
            look: 'light-200',
            reason: 'At 200% the text column fills the window.',
          },
          {
            at: 'b.spec.ts:21',
            title: 'b.spec.ts › journey 1',
            look: 'dark-200',
            reason: 'At 200% the text column fills the window.',
          },
        ],
        refused: [],
        retried: [],
        retries: null,
        repeatEach: null,
        repeated: [],
        firstTry: true,
        startedAt: '2026-01-10T10:00:00Z',
      });
      // A skip made before the test ran is in the test's own annotations, and is read too; a pass
      // on a retry is none (#2210): the light look is short, and the 200% looks' passes excuse it.
      const before = report((look, n) =>
        n === 1 && look === 'dark'
          ? { status: 'skipped', before: [{ type: 'skip', description: 'no dark here' }] }
          : n === 1 && look === 'light'
            ? { status: 'flaky' }
            : passed,
      );
      expect(journeysOf(before, list)).toMatchObject({
        looks: ['dark', 'light-200', 'dark-200'],
        skipped: 0,
        flaky: 1,
        excused: [{ at: 'b.spec.ts:21', look: 'dark', reason: 'no dark here' }],
      });
    });

    it('is a partial run when the skip has no reason, or is a `test.fixme`', () => {
      for (const description of [undefined, null, '', '  ']) {
        expect(
          journeysOf(
            skipping(zoomed, { status: 'skipped', notes: [{ type: 'skip', description }] }),
            list,
          ),
        ).toMatchObject({
          looks: ['light', 'dark'],
          skipped: 2,
          excused: [],
          refused: [
            { at: 'b.spec.ts:21', look: 'light-200', why: 'skipped with no reason' },
            { at: 'b.spec.ts:21', look: 'dark-200', why: 'skipped with no reason' },
          ],
        });
      }
      // A `test.fixme`, with a reason or not, or a skip with none of its own (a `.only` elsewhere).
      const fixme = { status: 'skipped', notes: [{ type: 'fixme', description: 'later' }] };
      expect(journeysOf(skipping(zoomed, fixme), list)).toMatchObject({
        looks: ['light', 'dark'],
        skipped: 2,
        refused: [{ why: 'a `test.fixme`' }, { why: 'a `test.fixme`' }],
      });
      expect(journeysOf(skipping(zoomed, { status: 'skipped' }), list)).toMatchObject({
        skipped: 2,
        excused: [],
      });
    });

    it('is a partial run when the test passed in no other look', () => {
      // Skipped in all four looks, with its reason: never excused.
      expect(
        journeysOf(
          skipping(() => true, reasoned),
          list,
        ),
      ).toMatchObject({
        looks: [],
        passed: 4,
        skipped: 4,
        excused: [],
        refused: LOOKS.map((look) => ({
          at: 'b.spec.ts:21',
          look,
          why: 'passed in no other look',
        })),
      });
      // Skipped in two looks and failed in the others: it passed nowhere.
      const failedElsewhere = report((look, n) =>
        n === 1 ? (zoomed(look) ? reasoned : { status: 'unexpected' }) : passed,
      );
      expect(journeysOf(failedElsewhere, list)).toMatchObject({
        failed: 2,
        skipped: 2,
        excused: [],
      });
      // Skipped in two looks, absent from the others (a run of the 200% looks alone): the other
      // looks' journeys are absent, and the skips are not excused.
      const absentElsewhere = report((look, n) =>
        zoomed(look) ? (n === 1 ? reasoned : passed) : null,
      );
      expect(journeysOf(absentElsewhere, list)).toMatchObject({
        looks: [],
        absent: 4,
        skipped: 2,
        excused: [],
      });
    });

    it('counts a pass only in one of the four looks (the review of #2227)', () => {
      // Skipped in every look, and passed in a project of the report that is no look.
      const foreign = skipping(() => true, reasoned);
      const spec = foreign.suites[0]!.specs[1]!;
      spec.tests.push({
        projectName: 'chromium',
        status: 'expected',
        annotations: [],
        results: [{ annotations: [] }],
      });
      expect(journeysOf(foreign, list)).toMatchObject({ skipped: 4, excused: [] });
    });

    it('tells apart two tests at one place, made in a loop, by their titles', () => {
      // Two journeys at b.spec.ts:30: "zoomed" skips itself in the 200% looks and passes nowhere
      // else; "plain" passes in every look. The skips are not excused by the other's passes.
      const loop = (zoomedRan: (look: string) => Ran) => ({
        suites: [
          {
            title: 'b.spec.ts',
            specs: ['zoomed', 'plain'].map((title) => ({
              title,
              file: 'b.spec.ts',
              line: 30,
              column: 5,
              tests: LOOKS.map((look) => {
                const ran: Ran = title === 'zoomed' ? zoomedRan(look) : passed;
                return {
                  projectName: look,
                  status: ran.status,
                  annotations: [],
                  results: [{ annotations: ran.notes ?? [] }],
                };
              }),
            })),
          },
        ],
      });
      const loopList = loop(() => ({ status: 'skipped' }));
      const failedElsewhere = loop((look) => (zoomed(look) ? reasoned : { status: 'unexpected' }));
      expect(journeysOf(failedElsewhere, loopList)).toMatchObject({
        failed: 2,
        skipped: 2,
        excused: [],
        refused: [
          { at: 'b.spec.ts:30', look: 'light-200', why: 'passed in no other look' },
          { at: 'b.spec.ts:30', look: 'dark-200', why: 'passed in no other look' },
        ],
      });
      // Passed itself in the 100% looks: excused, under its own title.
      const passedElsewhere = loop((look) => (zoomed(look) ? reasoned : passed));
      expect(journeysOf(passedElsewhere, loopList)).toMatchObject({
        skipped: 0,
        excused: [
          { at: 'b.spec.ts:30', title: 'b.spec.ts › zoomed', look: 'light-200' },
          { at: 'b.spec.ts:30', title: 'b.spec.ts › zoomed', look: 'dark-200' },
        ],
      });
    });

    it('never excuses an absent journey (a grep, a file, a shard)', () => {
      const grep = report((look, n) => (n === 0 ? passed : null));
      expect(journeysOf(grep, list)).toMatchObject({
        looks: [],
        passed: 4,
        absent: 4,
        excused: [],
      });
    });

    it('is written in the proof and its line, each skip with its place, look and reason', () => {
      const ran = journeysOf(skipping(zoomed, reasoned), list);
      const body = formatProof({
        step: 'journeys',
        sha: 'a'.repeat(40),
        looks: ran.looks,
        listed: ran.listed,
        passed: ran.passed,
        failed: ran.failed,
        flaky: ran.flaky,
        skipped: ran.skipped,
        absent: ran.absent,
        excused: ran.excused,
      });
      expect(body).toContain(
        "6 passed, 0 failed; 2 skips by the test's own `test.skip`, passed in another look: " +
          'b.spec.ts:21 in light-200 (At 200% the text column fills the window.); ' +
          'b.spec.ts:21 in dark-200 (At 200% the text column fills the window.).',
      );
      const [read] = readProofs([
        { body, authorAssociation: 'OWNER', createdAt: '2026-01-10T11:00:00Z', url: 'u' },
      ]);
      expect(read?.excused).toEqual(ran.excused);
    });
  });

  it('are taken only for a step a person judges, and only as a link', () => {
    expect(parseArgs(['100', '--prove', 'walk', 'https://x/y', '--note', 'all'])).toMatchObject({
      epic: 100,
      mode: 'prove',
      step: 'walk',
      words: ['https://x/y'],
      note: 'all',
    });
    expect(() => parseArgs(['100', '--prove', 'full-ci', 'https://x'])).toThrow(
      'a step the script looks at for itself',
    );
    expect(() => parseArgs(['100', '--prove', 'walk', 'done'])).toThrow('takes a link');
    expect(() => parseArgs(['100', '--prove', 'nope', 'https://x'])).toThrow('no closing step');
    expect(() => parseArgs(['100', '--record', 'deep'])).toThrow('--record takes `journeys`');
    expect(parseArgs(['#100', '--hourly'])).toMatchObject({
      mode: 'hourly',
      write: true,
      close: true,
    });
  });
});

describe('the postmortem issue', () => {
  it('has its list written between the marks, and nothing else changed', () => {
    const facts = finished();
    const body = `Intro.\n\n${formatChecklist(100)}\n\n## Scorecard: Epic #100\n`;
    const written = withList(body, facts, judge(facts));
    expect(written.startsWith('Intro.\n\n')).toBe(true);
    expect(written.endsWith('\n\n## Scorecard: Epic #100\n')).toBe(true);
    expect(written).toContain('- [x] **The Test Drive walked in the built app** (`walk`)');
    expect(written).not.toContain('- [ ]');
    expect(withList(written, facts, judge(facts))).toBe(written);
  });

  it('gets the list above the scorecard when it was opened before the marks', () => {
    const facts = finished();
    const written = withList(
      '- [ ] **What went wrong**\n\n## Scorecard: Epic #100\n',
      facts,
      judge(facts),
    );
    expect(written.indexOf(LIST_START)).toBeLessThan(written.indexOf('## Scorecard'));
    expect(written.startsWith('- [ ] **What went wrong**')).toBe(true);
  });
});

describe('reading the Epic', () => {
  it("reads the scope table's lanes, and a branch's lane", () => {
    const lanes = lanesInBody(
      '| Lane | Issues |\n| --- | --- |\n| Process | #1858, #1897 |\n| Tables, the format | #1877, #1475 (rule: #1755) |\n| Clean-up | the slow clean-up |',
    );
    expect(Object.fromEntries(lanes)).toEqual({
      1858: 'Process',
      1897: 'Process',
      1877: 'Tables, the format',
      1475: 'Tables, the format',
      1755: 'Tables, the format',
    });
    expect(laneOfBranch('e1899-p1-epic-close', 1899)).toBe('p1');
    expect(laneOfBranch('claude/e1899-l14-3625a5', 1899)).toBe('l14');
    expect(laneOfBranch('e1563-l2-x', 1899)).toBeNull();
  });

  it('reads "Part of" and "Refs" as naming an issue, not closing it', () => {
    expect(partOf('Part of #1899. Refs #12, refs: #13\n`Part of #14`')).toEqual([12, 13, 1899]);
  });

  it('counts only bundled code as changing a budget, and only docs as inert', () => {
    expect(isBundled('packages/format/src/x.ts')).toBe(true);
    expect(isBundled('plugins/review/src/a.test.ts')).toBe(false);
    expect(isBundled('apps/website-embed/size-budget.json')).toBe(false);
    expect(isBundled('apps/desktop/src/main.ts')).toBe(false);
    expect(
      [
        'docs/format.md',
        'AGENTS.md',
        'website/app/page.tsx',
        'apps/embed-smoke/size-budget.json',
        'plugins/x/README.md',
      ].every(isInert),
    ).toBe(true);
    expect(
      ['apps/desktop/src/sample.md', 'integrations/skill/body.md', 'scripts/x.mjs'].some(isInert),
    ).toBe(false);
  });
});

describe('this machine', () => {
  it("reads git's worktrees and lsof's folders", () => {
    expect(
      readWorktrees(
        'worktree /r\nHEAD 1111\nbranch refs/heads/main\n\nworktree /r/.claude/worktrees/rv1\nHEAD 2222\ndetached\n',
      ),
    ).toEqual([
      { path: '/r', head: '1111', branch: 'main' },
      { path: '/r/.claude/worktrees/rv1', head: '2222', branch: null },
    ]);
    expect(readCwds('p10\nfcwd\nn/a/b\np11\nfcwd\nn/c\n')).toEqual([
      { pid: 10, cwd: '/a/b' },
      { pid: 11, cwd: '/c' },
    ]);
  });

  it("counts a process that runs from one of the Epic's worktrees, or from one that is gone", () => {
    const trees = '/r/.claude/worktrees';
    const cwds = [
      { pid: 1, cwd: `${trees}/e100-l2-x/apps/desktop` },
      { pid: 2, cwd: `${trees}/gone` },
      { pid: 3, cwd: `${trees}/other-work` },
      { pid: 4, cwd: '/somewhere/else' },
      { pid: 5, cwd: `${trees}/e100-p1` },
    ];
    const exists = (folder: string) => !folder.endsWith('/gone');
    expect(strays(cwds, '/r', 100, exists, new Set([5])).map((p) => p.pid)).toEqual([1, 2]);
  });

  it("finds the Epic's ledger by its number, and reads its lanes, reviews and questions", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'epic-close-'));
    const old = path.join(root, '.superpowers', 'sdd', '2026-01-01-epic-a');
    const dir = path.join(root, '.superpowers', 'sdd', '2026-01-09-epic-b');
    for (const folder of [old, path.join(dir, 'reviews')]) mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(old, 'epic.txt'), '99\n');
    writeFileSync(path.join(dir, 'epic.txt'), '100\n');
    writeFileSync(
      path.join(dir, 'lanes.json'),
      JSON.stringify([{ id: 'p1', name: 'Process', model: 'fable' }, { nonsense: true }]),
    );
    writeFileSync(path.join(dir, 'needs-stephan.md'), '#103 — which?\n\n');
    writeFileSync(path.join(dir, 'usage.txt'), '30%\n41%\n');
    for (const name of ['1903.md', '1903-r2.md', 'notes.md']) {
      writeFileSync(path.join(dir, 'reviews', name), '');
    }
    expect(readLedger(100, null, root)).toEqual({
      dir,
      lanes: [{ id: 'p1', name: 'Process', model: 'fable' }],
      lanePrs: [],
      fixes: [],
      needsStephan: ['#103 — which?'],
      reviewed: [1903],
      usage: '41%',
    });
    expect(readLedger(101, null, root)).toBeNull();
  });
});

describe('what is left', () => {
  it('is every step not done, in order', () => {
    const facts = finished();
    facts.records = facts.records.filter(
      (record) => record.step !== 'memory' && record.step !== 'sweep',
    );
    expect(leftOf(judge(facts)).map((step) => step.id)).toEqual(['sweep', 'memory']);
  });
});

describe('a final PR named on the Epic’s issue (#2210)', () => {
  /** A pinned build's final PR: merged from a branch of its own, bringing a commit of epic/100. */
  function pinned(): Facts {
    const facts = finished();
    facts.finalPr = {
      ...facts.finalPr!,
      number: 2177,
      url: `${URL}/pull/2177`,
      headRefName: 'coord/build-25',
      pinned: 'c'.repeat(40),
    };
    facts.finalNamed = { number: 2177, refused: null, url: `${URL}/issues/100#issuecomment-9` };
    return facts;
  }

  it('is judged as the final PR, its head and merge commit the finished code', () => {
    const facts = pinned();
    expect(notDone(facts)).toEqual({});
    const verdicts = judge(facts);
    expect(verdicts['final-pr']).toMatchObject({ state: 'done', link: `${URL}/pull/2177` });
    expect(verdicts['merged']?.proof).toContain('#2177 merged');
    expect(stateOf(facts, verdicts).finalPr).toMatchObject({
      number: 2177,
      named: true,
      pinned: 'c'.repeat(40),
    });
  });

  it("asks for runs on its own branch, where a pinned build's are dispatched", () => {
    const facts = pinned();
    facts.fullCi = [];
    facts.deepRuns = [];
    const verdicts = judge(facts);
    expect(verdicts['full-ci']?.missing).toContain('`gh workflow run ci.yml --ref coord/build-25`');
    expect(verdicts['deep']?.missing).toContain('--ref coord/build-25 -f fuzz=300');
    // The pull request from epic/<n> keeps its branch's name.
    const plain = finished();
    plain.fullCi = [];
    expect(judge(plain)['full-ci']?.missing).toContain('--ref epic/100');
  });

  it("says why a named pull request doesn't count, and judges nothing after it", () => {
    const facts = pinned();
    facts.finalPr = null;
    facts.finalNamed = {
      number: 2177,
      refused: '#2177 is from a fork, not from this repository',
      url: null,
    };
    facts.now = '2026-01-09T12:00:00Z';
    const verdicts = judge(facts);
    expect(verdicts['final-pr']).toEqual({
      state: 'missing',
      missing:
        "the Epic's issue names #2177 as the final PR, and it doesn't count: #2177 is from a " +
        'fork, not from this repository',
    });
    expect(verdicts['merged']?.state).toBe('later');
  });

  it('is the pull request from epic/<n> without a comment, as before', () => {
    const facts = finished();
    facts.finalPr = null;
    expect(judge(facts)['final-pr']?.missing).toContain(
      'there is no pull request from `epic/100` into main: open it as a draft (or, for a ' +
        'pinned build, name its own: `--final <PR>`)',
    );
  });

  it('is named with --final, and looked at first with --assume-final', () => {
    expect(parseArgs(['1899', '--final', '#2177', '--dry-run'])).toMatchObject({
      epic: 1899,
      mode: 'final',
      final: 2177,
      dryRun: true,
    });
    expect(parseArgs(['1899', '--assume-final', '2177'])).toMatchObject({
      mode: 'report',
      assumeFinal: 2177,
    });
    expect(() => parseArgs(['1899', '--final'])).toThrow("--final takes a pull request's number");
    expect(() => parseArgs(['1899', '--final', 'x'])).toThrow('takes a pull request');
    // A look never writes: --write, --close or --hourly with it want --dry-run.
    expect(() => parseArgs(['1899', '--assume-final', '2177', '--write'])).toThrow('--dry-run');
    expect(() => parseArgs(['1899', '--assume-final', '2177', '--hourly'])).toThrow('--dry-run');
    expect(parseArgs(['1899', '--assume-final', '2177', '--hourly', '--dry-run'])).toMatchObject({
      mode: 'hourly',
      assumeFinal: 2177,
    });
    expect(() => parseArgs(['1899', '--final', '2177', '--assume-final', '2177'])).toThrow(
      'only looks',
    );
  });
});

describe('the follow-ups of #2213 (Part of #2210)', () => {
  it('refuses --assume-final where nothing is judged, and --write or --close with --final', () => {
    for (const mode of [
      ['--prove', 'walk', 'https://x/y'],
      ['--waits', 'walk', 'the screen'],
      ['--record', 'journeys'],
    ]) {
      expect(() => parseArgs(['100', ...mode, '--assume-final', '2177'])).toThrow(
        'judges nothing: leave it out',
      );
    }
    expect(() => parseArgs(['100', '--final', '2177', '--write'])).toThrow(
      '--final only writes its comment',
    );
    expect(() => parseArgs(['100', '--final', '2177', '--close', '--dry-run'])).toThrow(
      '--final only writes its comment',
    );
  });

  it("asks for a pinned build's own branch to go at clean-up, before the Epic's", () => {
    const facts = finished();
    facts.finalPr = { ...facts.finalPr!, headRefName: 'coord/build-25', pinned: 'c'.repeat(40) };
    facts.remoteBranches = ['main', 'epic/100', 'coord/build-25'];
    expect(judge(facts)['remote-branches']?.missing).toBe(
      '`coord/build-25` and `epic/100` are still on GitHub: delete them, `epic/100` last',
    );
    // With `epic/100` gone already, nothing is left to go last (the review of #2218).
    facts.remoteBranches = ['main', 'coord/build-25'];
    expect(judge(facts)['remote-branches']?.missing).toBe(
      '`coord/build-25` is still on GitHub: delete it',
    );
    facts.remoteBranches = ['main'];
    expect(judge(facts)['remote-branches']?.proof).toBe(
      "no branch of the Epic's is left on GitHub, and `coord/build-25` and `epic/100` are gone",
    );
    facts.remoteBranches = ['main', 'coord/build-25'];
    facts.now = '2026-01-11T00:00:00Z';
    facts.mainRuns = null;
    expect(judge(facts)['remote-branches']).toMatchObject({
      state: 'waiting',
      missing: "`coord/build-25` stays until main's 24 hours have passed",
    });
  });

  it('judges a squash-merged final PR by the squash commit, and says so plainly', () => {
    const facts = finished();
    const squash = 'b'.repeat(40);
    facts.finalPr = {
      ...facts.finalPr!,
      number: 2177,
      url: `${URL}/pull/2177`,
      mergeSha: squash,
      headRefName: 'coord/build-25',
      pinned: 'c'.repeat(40),
    };
    const verdicts = judge(facts);
    expect(verdicts['merged']?.proof).toBe('#2177 merged on 2026-01-10 12:00 UTC, as bbbbbbbbb');
    expect(notDone(facts)).toEqual({});
  });
});

describe("Epic #1899's closing judges (#2210)", () => {
  // #1899: the budget set at c862c1423, then the revert of #2162 on top, in three bundled files.
  const files = [
    'packages/format/src/agent.ts',
    'packages/format/src/track.ts',
    'packages/format/src/widen.ts',
  ];
  const STATIC = `${URL}/actions/runs/9/job/7`;
  function reverted(): Facts {
    const facts = finished();
    facts.budgets = [
      {
        file: 'apps/website-embed/size-budget.json',
        sha: 'c'.repeat(40),
        date: '2026-01-10T08:00:00Z',
        changed: files,
      },
      {
        file: 'apps/embed-smoke/size-budget.json',
        sha: 'c'.repeat(40),
        date: '2026-01-10T08:00:00Z',
        changed: files,
      },
    ];
    facts.sizeCheck = {
      conclusion: 'success',
      url: STATIC,
      sha: HEAD,
      event: 'workflow_dispatch',
      runId: 9,
    };
    return facts;
  }

  it("ticks the budgets after bundled code changed when the final PR's CI / static job passed at the head", () => {
    expect(judge(reverted())['budgets']).toEqual({
      state: 'done',
      proof:
        'set at ccccccccc (2026-01-10 08:00 UTC), and after it 3 files of bundled code changed ' +
        '(the first: packages/format/src/agent.ts), and `CI / static` held every budget at ' +
        'aaaaaaaaa with no Epic allowance (workflow_dispatch run 9); a budget may sit up to one ' +
        'KB above what the code now measures',
      link: STATIC,
    });
  });

  it('wants the budgets set again when CI / static failed, is missing, or ran at another commit', () => {
    const want =
      '3 files of bundled code changed after apps/website-embed/size-budget.json was last set ' +
      '(ccccccccc): measure and set it again, or let `CI / static` pass at the finished code ' +
      "without the Epic's allowance (the final PR's own run, or a dispatch) (the first: " +
      'packages/format/src/agent.ts)';
    const failed = reverted();
    failed.sizeCheck = {
      conclusion: 'failure',
      url: STATIC,
      sha: HEAD,
      event: 'pull_request',
      runId: 9,
    };
    expect(judge(failed)['budgets']?.missing).toBe(want);
    // Another check passed, the whole rollup even, but no `static` job ran there.
    const absent = reverted();
    absent.sizeCheck = null;
    expect(absent.finalPr?.checks).toBe('SUCCESS');
    expect(judge(absent)['budgets']?.missing).toBe(want);
    const elsewhere = reverted();
    elsewhere.sizeCheck = {
      conclusion: 'success',
      url: STATIC,
      sha: 'c'.repeat(40),
      event: 'pull_request',
      runId: 9,
    };
    expect(judge(elsewhere)['budgets']?.missing).toBe(want);
    const skipped = reverted();
    skipped.sizeCheck = {
      conclusion: 'skipped',
      url: STATIC,
      sha: HEAD,
      event: 'pull_request',
      runId: 9,
    };
    expect(judge(skipped)['budgets']?.state).toBe('missing');
  });

  it('counts the notes the Fixes list leaves to read, and calls them that', () => {
    const facts = finished();
    facts.fixes = { fixed: [101, 102, 103], problems: [], toRead: ['a', 'b'] };
    expect(judge(facts)['final-pr']?.proof).toBe(
      '#120 closes 3 issues, each fixed by a lane PR; 2 to read before the merge ' +
        '(`node scripts/epic-fixes.mjs 100` lists them)',
    );
  });

  it('names a commit that set both budgets once', () => {
    const facts = reverted();
    facts.budgets!.forEach((budget) => (budget.changed = []));
    expect(judge(facts)['budgets']?.proof).toBe(
      'set at ccccccccc (2026-01-10 08:00 UTC), and no bundled code changed after',
    );
  });

  it("keeps the Epic's branch last while both stay", () => {
    const facts = finished();
    facts.finalPr = { ...facts.finalPr!, headRefName: 'coord/build-25', pinned: 'c'.repeat(40) };
    facts.remoteBranches = ['main', 'epic/100', 'coord/build-25'];
    facts.now = '2026-01-11T00:00:00Z';
    facts.mainRuns = null;
    expect(judge(facts)['remote-branches']?.missing).toBe(
      "`coord/build-25` and `epic/100` stay until main's 24 hours have passed; `epic/100` goes last",
    );
  });

  it("refuses a note or a wait whose code fence would hide the proof's mark", () => {
    expect(() =>
      parseArgs(['100', '--prove', 'walk', 'https://x/y', '--note', 'see\n```\nlog']),
    ).toThrow("--note's words can't hold a code fence line");
    expect(() => parseArgs(['100', '--waits', 'walk', '~~~\nthe screen'])).toThrow(
      "--waits's words can't hold a code fence line",
    );
    // Inline backticks are fine.
    expect(parseArgs(['100', '--prove', 'walk', 'https://x/y', '--note', 'ran `x`'])).toMatchObject(
      { note: 'ran `x`' },
    );
    expect(() => formatProof({ step: 'walk', link: 'https://x/y', note: 'a\n```\nb' })).toThrow(
      'hide its own mark',
    );
  });
});

describe('a journeys run with retries (#2210)', () => {
  // Playwright's JSON report as it writes it: the config's projects with their retries, and each
  // test's results, one per try, numbered by `retry`. "race" failed at first in the dark look and
  // passed on its retry (`flaky`); "steady" passed on its first try everywhere.
  const firstTry = { retry: 0, status: 'passed', annotations: [] };
  const report = (retries: number | undefined, raced: boolean) => ({
    config: {
      projects: LOOKS.map((name) => ({
        name,
        repeatEach: 1,
        ...(retries === undefined ? {} : { retries }),
      })),
    },
    suites: [
      {
        title: 'c.spec.ts',
        specs: ['race', 'steady'].map((title, n) => ({
          title,
          file: 'c.spec.ts',
          line: 40 + n,
          column: 3,
          tests: LOOKS.map((look) =>
            raced && title === 'race' && look === 'dark'
              ? {
                  projectName: look,
                  status: 'flaky',
                  annotations: [],
                  results: [
                    { retry: 0, status: 'failed', annotations: [] },
                    { retry: 1, status: 'passed', annotations: [] },
                  ],
                }
              : { projectName: look, status: 'expected', annotations: [], results: [firstTry] },
          ),
        })),
      },
    ],
    stats: { startTime: '2026-01-10T10:00:00Z' },
  });
  const list = {
    suites: [
      {
        title: 'c.spec.ts',
        specs: ['race', 'steady'].map((title, n) => ({
          title,
          file: 'c.spec.ts',
          line: 40 + n,
          column: 3,
          tests: LOOKS.map((look) => ({ projectName: look })),
        })),
      },
    ],
  };
  const race = { at: 'c.spec.ts:40', title: 'c.spec.ts › race', look: 'dark', passed: true };

  it('counts a pass on a retry as no pass, by name, and refuses a run with retries that used them', () => {
    const ran = journeysOf(report(2, true), list);
    expect(ran).toMatchObject({
      passed: 7,
      flaky: 1,
      retried: [race],
      retries: 2,
      firstTry: false,
      looks: ['light', 'light-200', 'dark-200'],
    });
    const refusal = recordRefusal(ran);
    expect(refusal).toContain('the run had retries 2');
    expect(refusal).toContain('c.spec.ts:40 c.spec.ts › race in dark');
    expect(refusal).toContain(JOURNEYS_RUN);
    // CI's one retry is a retries setting like any other.
    expect(recordRefusal(journeysOf(report(1, true), list))).toContain('the run had retries 1');
  });

  it('records a run with retries in which every test passed on its first try, and says so', () => {
    const ran = journeysOf(report(2, false), list);
    expect(ran).toMatchObject({ passed: 8, flaky: 0, retried: [], retries: 2, firstTry: true });
    expect(recordRefusal(ran)).toBeNull();
    const body = formatProof({
      step: 'journeys',
      sha: 'a'.repeat(40),
      looks: ran.looks,
      listed: ran.listed,
      passed: ran.passed,
      failed: ran.failed,
      flaky: ran.flaky,
      skipped: ran.skipped,
      absent: ran.absent,
      retries: ran.retries ?? 0,
    });
    expect(body).toContain(
      '8 passed, 0 failed; with retries 2, every journey passed on its first try.',
    );
  });

  it('records a run with no retries, and refuses a report that does not say its retries', () => {
    const ran = journeysOf(report(0, false), list);
    expect(ran).toMatchObject({ passed: 8, retries: 0, firstTry: true });
    expect(recordRefusal(ran)).toBeNull();
    expect(recordRefusal(journeysOf(report(undefined, false), list))).toContain(
      "doesn't say its retries setting",
    );
    // With no retries a test runs once: a `flaky` there (a report made by hand) is still no pass,
    // recorded by name, and the step stays open.
    const handMade = journeysOf(report(0, true), list);
    expect(recordRefusal(handMade)).toBeNull();
    expect(handMade.retried).toEqual([race]);
  });

  /**
   * A report of one spec, "race" at c.spec.ts:40, in the shape Playwright 1.65 writes (made with
   * `--repeat-each=2` and `--retries=1` on a scratch spec): `entries` are its tests, one per look
   * and repeat, each with its results by try.
   */
  type Entry = {
    look: string;
    status: string;
    tries: string[];
    notes?: { type: string; description?: string }[];
  };
  const raceReport = (entries: Entry[], config: { retries?: number; repeatEach?: number }) => ({
    config: { projects: LOOKS.map((name) => ({ name, ...config })) },
    suites: [
      {
        title: 'c.spec.ts',
        specs: [
          {
            title: 'race',
            file: 'c.spec.ts',
            line: 40,
            column: 3,
            tests: entries.map((entry) => ({
              projectName: entry.look,
              status: entry.status,
              annotations: entry.notes ?? [],
              results: entry.tries.map((status, retry) => ({ retry, status, annotations: [] })),
            })),
          },
        ],
      },
    ],
    stats: { startTime: '2026-01-10T10:00:00Z' },
  });
  const raceList = {
    suites: [
      {
        title: 'c.spec.ts',
        specs: [
          {
            title: 'race',
            file: 'c.spec.ts',
            line: 40,
            column: 3,
            tests: LOOKS.map((look) => ({ projectName: look })),
          },
        ],
      },
    ],
  };
  const passedIn = (look: string): Entry => ({ look, status: 'expected', tries: ['passed'] });

  it('refuses a run with repeats: a pass in one repeat never hides a failure in another', () => {
    // `--repeat-each=2`, as Playwright writes it: two tests for each look, and in dark the first
    // repeat failed and the second passed.
    const repeats = raceReport(
      LOOKS.flatMap((look) =>
        look === 'dark'
          ? [
              { look, status: 'unexpected', tries: ['failed'] },
              { look, status: 'expected', tries: ['passed'] },
            ]
          : [passedIn(look), passedIn(look)],
      ),
      { retries: 0, repeatEach: 2 },
    );
    const ran = journeysOf(repeats, raceList);
    // The worst of the two is counted: the failure.
    expect(ran).toMatchObject({ passed: 3, failed: 1, repeatEach: 2 });
    expect(ran.repeated).toHaveLength(4);
    expect(recordRefusal(ran)).toContain('the run had repeat-each 2');
    expect(recordRefusal(ran)).toContain('a pass in one repeat hides a failure in another');
    // The same test twice in a look with repeat-each 1 (a report put together by hand): refused.
    const twice = raceReport(
      [...LOOKS.map(passedIn), { look: 'dark', status: 'unexpected', tries: ['failed'] }],
      { retries: 0, repeatEach: 1 },
    );
    expect(journeysOf(twice, raceList)).toMatchObject({ passed: 3, failed: 1 });
    expect(recordRefusal(journeysOf(twice, raceList))).toContain(
      'the report has 1 test more than once in a look (c.spec.ts:40 c.spec.ts › race in dark)',
    );
    // A report that doesn't say its repeat-each: refused.
    const unsaid = raceReport(LOOKS.map(passedIn), { retries: 0 });
    expect(recordRefusal(journeysOf(unsaid, raceList))).toContain("doesn't say how many times");
    expect(
      recordRefusal(
        journeysOf(raceReport(LOOKS.map(passedIn), { retries: 0, repeatEach: 1 }), raceList),
      ),
    ).toBeNull();
  });

  it('counts an `expected` test that failed and then passed as no pass, by name', () => {
    // The outer status says `expected`, the tries say it failed first: no pass, at retries 0 too.
    const ran = journeysOf(
      raceReport(
        LOOKS.map((look) =>
          look === 'dark'
            ? { look, status: 'expected', tries: ['failed', 'passed'] }
            : passedIn(look),
        ),
        { retries: 0, repeatEach: 1 },
      ),
      raceList,
    );
    expect(ran).toMatchObject({
      passed: 3,
      flaky: 1,
      looks: ['light', 'light-200', 'dark-200'],
      retried: [{ at: 'c.spec.ts:40', title: 'c.spec.ts › race', look: 'dark', passed: true }],
    });
  });

  it('excuses no skip by a pass on a retry in another look', () => {
    // Skipped itself in the 200% looks; passed in light and dark only on a retry (its outer status
    // `expected`, its tries failed then passed).
    const ran = journeysOf(
      raceReport(
        LOOKS.map((look) =>
          look.endsWith('-200')
            ? {
                look,
                status: 'skipped',
                tries: ['skipped'],
                notes: [{ type: 'skip', description: 'drawn at 100%' }],
              }
            : { look, status: 'expected', tries: ['failed', 'passed'] },
        ),
        { retries: 1, repeatEach: 1 },
      ),
      raceList,
    );
    expect(ran).toMatchObject({ excused: [], skipped: 2, flaky: 2, passed: 0 });
    expect(ran.refused.map((skip) => skip.why)).toEqual([
      'passed in no other look',
      'passed in no other look',
    ]);
  });

  it('says a test that failed and then skipped itself on its retry ran more than once, not passed', () => {
    // Real: `flaky`, its tries failed and then skipped (a `test.skip` on the retry).
    const ran = journeysOf(
      raceReport(
        LOOKS.map((look) =>
          look === 'light-200'
            ? {
                look,
                status: 'flaky',
                tries: ['failed', 'skipped'],
                notes: [{ type: 'skip', description: 'only once' }],
              }
            : passedIn(look),
        ),
        { retries: 1, repeatEach: 1 },
      ),
      raceList,
    );
    const refusal = recordRefusal(ran) ?? '';
    expect(refusal).toContain(
      "1 journey ran more than once and didn't pass: c.spec.ts:40 c.spec.ts › race in light-200",
    );
    expect(refusal).not.toContain('passed only on a retry');
    // Nothing passed on a retry, so the refusal doesn't say a pass on a retry is no pass.
    expect(refusal).not.toContain('no pass');
    expect(refusal).toContain('Each test runs once: run them again with no retries');
  });

  it('refuses repeat-each above 1 on its own, with no test twice in a look', () => {
    // A report whose setting says 2 and that has each test once (one repeat of each kept): the
    // setting alone refuses it (the second look at #2253).
    const ran = journeysOf(
      raceReport(LOOKS.map(passedIn), { retries: 0, repeatEach: 2 }),
      raceList,
    );
    expect(ran.repeated).toEqual([]);
    expect(recordRefusal(ran)).toContain('the run had repeat-each 2: each test must run once');
  });

  it('asks for the run with no retries and CI unset', () => {
    expect(JOURNEYS_RUN).toBe('env -u CI JOURNEYS_PROJECTS=all pnpm journeys --retries=0');
    const config = readFileSync(
      path.join(import.meta.dirname, '../apps/desktop/journeys/playwright.config.ts'),
      'utf8',
    );
    // The config is why `CI` is unset: it gives one retry when `CI` is set.
    expect(config).toContain("retries: process.env['CI'] ? 1 : 0");
    const docs = readFileSync(path.join(import.meta.dirname, '../docs/epics.md'), 'utf8');
    expect(docs).toContain(JOURNEYS_RUN);
  });
});

describe("the size check read without the Epic's allowance (the second look at #2221)", () => {
  /** A `static` check run, and the CI run it belongs to. */
  const check = (suite: number, conclusion: string, startedAt: string) => ({
    name: 'static',
    conclusion,
    url: `${URL}/actions/runs/${suite}/job/1`,
    sha: HEAD,
    startedAt,
    suite,
  });
  const run = (suite: number, event: string, headBranch: string) => ({
    id: suite * 10,
    event,
    headBranch,
    suite,
  });
  // epic/100's head is the final PR's head: a push to the Epic and the PR into main, racing.
  const bases = { 'epic/100': ['main'], 'coord/build-25': ['main'], 'e100-l1-x': ['epic/100'] };

  it('never counts a push to epic/*, however new and whatever its result', () => {
    const pushPassedNewer = sizeCheckOf(
      [check(1, 'failure', '2026-01-10T10:00:00Z'), check(2, 'success', '2026-01-10T10:00:06Z')],
      [run(1, 'pull_request', 'epic/100'), run(2, 'push', 'epic/100')],
      bases,
    );
    expect(pushPassedNewer).toMatchObject({
      conclusion: 'failure',
      event: 'pull_request',
      runId: 10,
    });
    const prPassedPushFailedNewer = sizeCheckOf(
      [check(1, 'success', '2026-01-10T10:00:00Z'), check(2, 'failure', '2026-01-10T10:00:06Z')],
      [run(1, 'pull_request', 'epic/100'), run(2, 'push', 'epic/100')],
      bases,
    );
    expect(prPassedPushFailedNewer).toMatchObject({ conclusion: 'success', event: 'pull_request' });
    expect(
      sizeCheckOf(
        [check(2, 'success', '2026-01-10T10:00:06Z')],
        [run(2, 'push', 'epic/100')],
        bases,
      ),
    ).toBeNull();
  });

  it('counts a manual run without the allowance, and judges the budgets by it', () => {
    const manual = sizeCheckOf(
      [check(3, 'success', '2026-01-10T11:00:00Z')],
      [run(3, 'workflow_dispatch', 'coord/build-25')],
      bases,
    );
    expect(manual).toEqual({
      conclusion: 'success',
      url: `${URL}/actions/runs/3/job/1`,
      sha: HEAD,
      event: 'workflow_dispatch',
      runId: 30,
    });
    // A dispatch on epic/*, or of a branch with a pull request into epic/*, has the allowance.
    expect(
      sizeCheckOf([check(4, 'success', 'x')], [run(4, 'workflow_dispatch', 'epic/100')], bases),
    ).toBeNull();
    expect(
      sizeCheckOf([check(5, 'success', 'x')], [run(5, 'workflow_dispatch', 'e100-l1-x')], bases),
    ).toBeNull();
    // A pull request from a branch that went into epic/* may be that one: not counted.
    expect(
      sizeCheckOf([check(6, 'success', 'x')], [run(6, 'pull_request', 'e100-l1-x')], bases),
    ).toBeNull();
    // Another job, or a check of no CI run here, is none.
    expect(
      sizeCheckOf(
        [{ ...check(7, 'success', 'x'), name: 'test' }],
        [run(7, 'pull_request', 'epic/100')],
        bases,
      ),
    ).toBeNull();
    expect(sizeCheckOf([check(8, 'success', 'x')], [], bases)).toBeNull();
  });

  it('never counts a run that warned it was within the allowance, whatever its event (#2210)', () => {
    // A fork's pull request into epic/* at the same commit, or a final PR retargeted from epic/*:
    // its event and branch read as free, but its warning says it measured with the allowance.
    const warned = { ...check(9, 'success', '2026-01-10T12:00:00Z'), allowanceUsed: true };
    expect(sizeCheckOf([warned], [run(9, 'pull_request', 'coord/build-25')], bases)).toBeNull();
    // An older run without the warning is the one read.
    expect(
      sizeCheckOf(
        [check(3, 'success', '2026-01-10T11:00:00Z'), warned],
        [run(3, 'workflow_dispatch', 'coord/build-25'), run(9, 'pull_request', 'coord/build-25')],
        bases,
      ),
    ).toMatchObject({ runId: 30, event: 'workflow_dispatch' });
    // The words are the size steps' own: a change to them fails here first.
    // The string each size script prints as its warning (`console.log` of a `::warning`), not
    // the words anywhere in the file: a copy in a comment would keep this green.
    for (const script of ['embed-smoke', 'website-embed']) {
      const source = readFileSync(
        path.join(import.meta.dirname, `../apps/${script}/scripts/check-size.ts`),
        'utf8',
      );
      const printed = [...source.matchAll(/console\.log\(\s*`(::warning title=[^`]*)`/g)].map(
        (match) => match[1] ?? '',
      );
      expect(printed, script).toHaveLength(1);
      expect(printed[0], script).toContain(ALLOWANCE_WARNING);
    }
  });

  it("mirrors ci.yml's allowance: a change to the workflow's lines fails here first", () => {
    const ci = readFileSync(path.join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8');
    // The lines allowanceFree mirrors, word for word: change them, and change it with them.
    for (const line of [
      'epic=false',
      'if [ "$EVENT" = pull_request ]; then',
      '[[ "$BASE_REF" == epic/* ]] && epic=true',
      'elif [[ "$REF_NAME" == epic/* ]]; then',
      'elif [ "$EVENT" = workflow_dispatch ]; then',
      'if grep -q \'^epic/\' <<< "$bases"; then',
      "REDLINES_SIZE: ${{ needs.changes.outputs.epic == 'true' && 'epic' || '' }}",
    ]) {
      expect(ci).toContain(line);
    }
    const target = ci.slice(ci.indexOf('epic=false'), ci.indexOf('echo "epic=$epic"'));
    // Every line that sets the allowance, and only those: a new one wants a rule here.
    expect([...target.matchAll(/epic=true/g)]).toHaveLength(4);
    expect(allowanceFree({ event: 'pull_request', headBranch: 'epic/100', bases: ['main'] })).toBe(
      true,
    );
    expect(allowanceFree({ event: 'pull_request', headBranch: 'x', bases: ['epic/100'] })).toBe(
      false,
    );
    expect(allowanceFree({ event: 'push', headBranch: 'main', bases: [] })).toBe(false);
    expect(allowanceFree({ event: 'schedule', headBranch: 'main', bases: [] })).toBe(false);
  });
});

describe('a journeys run at a later commit of main that changed only the journeys (#2210)', () => {
  const LATER = 'd'.repeat(40);
  /** The finished Epic, with the journeys and the look review at LATER, and how LATER stands. */
  const at = (
    later: Partial<NonNullable<Facts['later']>[string]> | null,
    steps = ['journeys', 'look-review'],
  ) => {
    const facts = finished();
    facts.records = facts.records.map((record) =>
      steps.includes(record.step)
        ? {
            ...record,
            sha: LATER,
            // The recorder held the run to the merge's own journeys.
            ...(record.step === 'journeys'
              ? { finished: { sha: MERGE, listed: 38, skips: 2 } }
              : {}),
          }
        : record,
    );
    if (later) {
      facts.later = {
        [LATER]: {
          from: MERGE,
          ahead: true,
          onMain: true,
          outside: null,
          held: null,
          changed: ['tests/lists.spec.ts', 'src/journey.ts'],
          ...later,
        },
      };
    }
    return facts;
  };

  it('takes a run at a later commit of main when only the journeys changed since the merge', () => {
    const verdicts = judge(at({}));
    expect(verdicts['journeys']).toMatchObject({ state: 'done' });
    expect(verdicts['journeys']?.proof).toBe(
      `all 40 journeys of the four looks passed at ${LATER.slice(0, 9)}; the run is at ` +
        `${LATER.slice(0, 9)}, which differs from the finished code's merge (${MERGE.slice(0, 9)}) ` +
        "only in the journeys' folder (2 files changed in it since the merge: 1 spec, " +
        "src/journey.ts), lists all 38 of the finished code's journeys by title and look, and " +
        'skips only where its specs skip (2); their bodies, the harness and the scripts are the ' +
        "fix's own review's to read",
    );
    expect(verdicts['look-review']).toMatchObject({ state: 'done' });
    expect(verdicts['look-review']?.proof).toContain(
      `it was seen at the journeys' run, at ${LATER.slice(0, 9)}, which differs from the finished ` +
        `code's merge (${MERGE.slice(0, 9)})`,
    );
    expect(notDone(at({}))).toEqual({});
  });

  it('refuses it when an app file changed between the two, naming it', () => {
    const verdicts = judge(at({ outside: 'apps/desktop/src/main.ts' }));
    expect(verdicts['journeys']?.state).toBe('missing');
    expect(verdicts['journeys']?.missing).toContain(
      `between the merge ${MERGE.slice(0, 9)} and ${LATER.slice(0, 9)}, \`apps/desktop/src/main.ts\` ` +
        "changed, which is outside the journeys' folder (`apps/desktop/journeys/`)",
    );
    const review = judge(at({ outside: 'apps/desktop/src/main.ts' }));
    expect(review['look-review']?.state).not.toBe('done');
  });

  it('refuses a commit that is not on main, or not after the merge', () => {
    expect(judge(at({ onMain: false }))['journeys']?.missing).toContain(
      `${LATER.slice(0, 9)} isn't on main`,
    );
    expect(judge(at({ ahead: false }))['journeys']?.missing).toContain(
      `${LATER.slice(0, 9)} isn't after the merge into main`,
    );
    expect(judge(at({ onMain: false }))['look-review']?.state).not.toBe('done');
  });

  it('takes nothing without the comparison, or one with another merge, or before the merge', () => {
    for (const facts of [at(null), at({ from: 'e'.repeat(40) })]) {
      expect(judge(facts)['journeys']?.missing).toContain(
        `the recorded run is of ${LATER.slice(0, 9)}, and the finished code is ${HEAD.slice(0, 9)}: `,
      );
    }
    const open = at({});
    open.finalPr = { ...open.finalPr!, state: 'OPEN', mergeSha: null, mergedAt: null };
    expect(judge(open)['journeys']?.state).not.toBe('done');
  });

  it('keeps the other steps on the finished code: the Quick Look check takes no later commit', () => {
    const facts = at({});
    facts.records = facts.records.map((record) =>
      record.step === 'quicklook' ? { ...record, sha: LATER } : record,
    );
    expect(judge(facts)['quicklook']?.state).toBe('missing');
  });

  it('judges a run at the finished code as before, with no comparison', () => {
    const facts = finished();
    expect(facts.later).toBeUndefined();
    expect(judge(facts)['journeys']?.proof).toBe(
      `all 40 journeys of the four looks passed at ${HEAD.slice(0, 9)}`,
    );
  });

  it("finds the first file outside the journeys' folder, by either name of a rename", () => {
    const inside = `${JOURNEYS_DIR}tests/a.spec.ts`;
    expect(JOURNEYS_DIR).toBe('apps/desktop/journeys/');
    expect(outsideJourneys([{ filename: inside }])).toBeNull();
    expect(outsideJourneys([])).toBeNull();
    expect(outsideJourneys([{ filename: inside }, { filename: 'apps/desktop/src/main.ts' }])).toBe(
      'apps/desktop/src/main.ts',
    );
    expect(
      outsideJourneys([{ filename: inside, previous_filename: 'apps/desktop/src/sample.md' }]),
    ).toBe('apps/desktop/src/sample.md');
    // A folder whose name only starts the same is outside.
    expect(outsideJourneys([{ filename: 'apps/desktop/journeys-old/x.ts' }])).toBe(
      'apps/desktop/journeys-old/x.ts',
    );
    // 300 files is GitHub's most: one more might hide past them.
    expect(outsideJourneys(Array.from({ length: 300 }, () => ({ filename: inside })))).toContain(
      'GitHub lists 300 at most',
    );
  });

  // The review of #2264: inside the folder, a later commit could leave the journeys fewer.

  it('refuses a run the recorder did not hold to the merge, or held to another commit', () => {
    for (const finished of [undefined, { sha: 'e'.repeat(40), listed: 38 }]) {
      const facts = at({});
      facts.records = facts.records.map((record) =>
        record.step === 'journeys' ? { ...record, finished } : record,
      );
      expect(judge(facts)['journeys']?.missing).toContain(
        `the run wasn't held to the journeys the merge ${MERGE.slice(0, 9)} lists: record it again`,
      );
    }
  });

  it("refuses a change to the journeys' config or package, or a spec removed or renamed", () => {
    const missing = (held: string) => judge(at({ held }))['journeys']?.missing;
    expect(missing('`apps/desktop/journeys/playwright.config.ts` changed')).toContain(
      `between the merge ${MERGE.slice(0, 9)} and ${LATER.slice(0, 9)}, ` +
        "`apps/desktop/journeys/playwright.config.ts` changed: the finished code's journeys are held",
    );
    // Facts read before `held` was are no comparison of it.
    expect(judge(at({ held: undefined }))['journeys']?.state).toBe('missing');
    const spec = `${JOURNEYS_DIR}tests/lists.spec.ts`;
    expect(heldChange([{ filename: spec, status: 'modified' }])).toBeNull();
    expect(heldChange([{ filename: `${JOURNEYS_DIR}tests/new.spec.ts`, status: 'added' }])).toBe(
      null,
    );
    expect(heldChange([{ filename: spec, status: 'removed' }])).toBe(`\`${spec}\` was removed`);
    expect(
      heldChange([
        { filename: `${JOURNEYS_DIR}tests/b.spec.ts`, previous_filename: spec, status: 'renamed' },
      ]),
    ).toBe(`\`${spec}\` was renamed`);
    // The config's testMatch, grep, grepInvert, retries, repeatEach and projects; the package's
    // dependencies: any change to either.
    expect(
      heldChange([{ filename: `${JOURNEYS_DIR}playwright.config.ts`, status: 'modified' }]),
    ).toBe(`\`${JOURNEYS_DIR}playwright.config.ts\` changed`);
    expect(heldChange([{ filename: `${JOURNEYS_DIR}package.json`, status: 'modified' }])).toBe(
      `\`${JOURNEYS_DIR}package.json\` changed`,
    );
    // A harness file, or a baseline added for an added journey, is the folder's own to change.
    const picture = `${JOURNEYS_DIR}baselines/lists.spec.ts/a.png`;
    expect(
      heldChange([
        { filename: `${JOURNEYS_DIR}src/journey.ts`, status: 'modified' },
        { filename: picture, status: 'added' },
      ]),
    ).toBeNull();
    // A baseline changed, removed or renamed: the look review judged that picture.
    for (const status of ['modified', 'removed']) {
      expect(heldChange([{ filename: picture, status }])).toBe(
        `the baseline \`${picture}\` was ${status}`,
      );
    }
    expect(
      heldChange([
        {
          filename: `${JOURNEYS_DIR}baselines/b.png`,
          previous_filename: picture,
          status: 'renamed',
        },
      ]),
    ).toBe(`the baseline \`${picture}\` was renamed`);
  });

  it('lists the files the fix changed in the folder, the specs counted', () => {
    expect(changedWords(['tests/a.spec.ts'])).toBe('1 file changed in it since the merge: 1 spec');
    expect(
      changedWords([
        'src/journey.ts',
        ...['a', 'b', 'c', 'd', 'e'].map((n) => `tests/${n}.spec.ts`),
        'src/settle-lint.ts',
        'src/settle-lint.test.ts',
      ]),
    ).toBe(
      '8 files changed in it since the merge: 5 specs, src/journey.ts, src/settle-lint.ts, ' +
        'src/settle-lint.test.ts',
    );
    expect(changedWords(Array.from({ length: 7 }, (_, n) => `src/${n}.ts`))).toBe(
      '7 files changed in it since the merge: 7 other files',
    );
  });

  it('takes no skip the finished code did not make, by what Playwright reported', () => {
    const skip = { at: 'lists.spec.ts:40', title: 'x', look: 'dark-200', reason: 'drawn at 100%' };
    const merge = (text: string | null) => (file: string) =>
      file === 'lists.spec.ts' ? text : null;
    // The merge's spec has the reason (over two lines): the finished code's skip.
    expect(unknownSkip([skip], merge("test.skip(zoomed,\n  'drawn at 100%');"))).toBeNull();
    // However the later commit spells it, a reason the merge's spec lacks is a new skip.
    expect(unknownSkip([skip], merge("test.skip(zoomed, 'too slow');"))).toBe(skip);
    expect(unknownSkip([skip], merge(null))).toBe(skip);
    // A run recorded without the count is no later run.
    const facts = at({});
    facts.records = facts.records.map((record) =>
      record.step === 'journeys' ? { ...record, finished: { sha: MERGE, listed: 38 } } : record,
    );
    expect(judge(facts)['journeys']?.missing).toContain("the run wasn't held to the journeys");
  });

  it('lists the journeys with every variable the config narrows them by set', () => {
    const config = readFileSync(
      path.join(import.meta.dirname, '../apps/desktop/journeys/playwright.config.ts'),
      'utf8',
    );
    const read = new Set([...config.matchAll(/process\.env\['(\w+)'\]/g)].map(([, name]) => name!));
    // The port and the address only say where the page is served, which `--list` never asks.
    const served = ['JOURNEYS_PORT', 'JOURNEYS_BASE_URL'];
    expect([...read].filter((name) => !served.includes(name)).sort()).toEqual(
      Object.keys(LIST_ENV).sort(),
    );
    expect(LIST_ENV).toEqual({
      JOURNEYS_PROJECTS: 'all',
      JOURNEYS_LONG: '',
      JOURNEYS_OTHER_GREP: '',
      CI: '',
    });
  });

  /** A `--list` report: the specs' titles, each in the looks given. */
  const listOf = (specs: { file: string; titles: string[]; looks?: string[] }[]) => ({
    suites: specs.map(({ file, titles, looks = LOOKS }) => ({
      title: file,
      specs: titles.map((title, n) => ({
        title,
        file,
        line: 10 + n,
        column: 3,
        tests: looks.map((look) => ({ projectName: look })),
      })),
    })),
  });
  const finishedList = listOf([
    { file: 'a.spec.ts', titles: ['one', 'two'] },
    { file: 'b.spec.ts', titles: ['three'] },
  ]);

  it('finds a journey of the finished code that a later list lacks, whatever moved its line', () => {
    const finishedKeys = journeyKeys(finishedList);
    expect([...finishedKeys.values()].reduce((sum, n) => sum + n, 0)).toBe(12);
    // A fix that moves lines and adds a journey: none missing.
    const fixed = listOf([
      { file: 'a.spec.ts', titles: ['zero', 'one', 'two'] },
      { file: 'b.spec.ts', titles: ['three'] },
    ]);
    expect(missingJourney(finishedKeys, journeyKeys(fixed))).toBeNull();
    // A spec deleted.
    expect(
      missingJourney(
        finishedKeys,
        journeyKeys(listOf([{ file: 'a.spec.ts', titles: ['one', 'two'] }])),
      ),
    ).toBe('b.spec.ts › three in light');
    // `@long` added to a title: the config's grepInvert drops it from the list, and a renamed
    // title is another journey.
    expect(
      missingJourney(
        finishedKeys,
        journeyKeys(
          listOf([
            { file: 'a.spec.ts', titles: ['one'] },
            { file: 'b.spec.ts', titles: ['three'] },
          ]),
        ),
      ),
    ).toBe('a.spec.ts › two in light');
    // A narrower testMatch: a spec, or a look, is no longer listed.
    expect(
      missingJourney(
        finishedKeys,
        journeyKeys(
          listOf([
            { file: 'a.spec.ts', titles: ['one', 'two'] },
            { file: 'b.spec.ts', titles: ['three'], looks: ['light', 'dark'] },
          ]),
        ),
      ),
    ).toBe('b.spec.ts › three in light-200');
  });

  it('finds a skip, a fixme, an only or a `@long` that the folder adds since the merge', () => {
    const diff = (file: string, added: string) =>
      `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1,2 @@\n ` +
      `test('x', async () => {\n+${added}\n`;
    const spec = `${JOURNEYS_DIR}tests/lists.spec.ts`;
    expect(addedHole(diff(spec, "  test.skip(look === 'dark', 'not in dark');"))).toBe(
      `${spec} adds \`test.skip(look === 'dark', 'not in dark');\``,
    );
    expect(addedHole(diff(spec, "test('two @long', async () => {"))).toContain('@long');
    expect(addedHole(diff(spec, 'test.fixme();'))).toContain('test.fixme();');
    expect(addedHole(diff(`${JOURNEYS_DIR}src/journey.ts`, 'test.only(x);'))).toContain(
      'test.only(x);',
    );
    // The fix itself, and a vitest test of the harness's own: nothing.
    expect(addedHole(diff(spec, '  await j.settle();'))).toBeNull();
    expect(addedHole(diff(`${JOURNEYS_DIR}src/settle-lint.test.ts`, "it.skip('x');"))).toBeNull();
    // A line taken away is no hole.
    expect(addedHole(`+++ b/${spec}\n-  test.skip(true, 'gone');\n`)).toBeNull();
  });

  it("reads GitHub's comparisons, and counts one with no list of files as a file outside", async () => {
    const facts = at(null);
    /** The comparison of the merge with LATER answers `files` as given; main has LATER. */
    const gh = (files: unknown) => ({
      owner: 'o',
      name: 'r',
      fetch: (url: string) =>
        Promise.resolve({
          body: url.includes(`${MERGE}...${LATER}`)
            ? { status: 'ahead', files }
            : { status: 'ahead' },
        }),
    });
    const read = (files: unknown) =>
      laterAt(gh(files) as never, facts, MERGE, []).then((later) => later[LATER]);
    expect(
      await read([{ filename: `${JOURNEYS_DIR}tests/a.spec.ts`, status: 'modified' }]),
    ).toEqual({
      from: MERGE,
      ahead: true,
      onMain: true,
      outside: null,
      held: null,
      changed: ['tests/a.spec.ts'],
    });
    expect((await read(undefined))?.outside).toBe("GitHub's comparison, which listed no files");
    expect(
      (await read([{ filename: `${JOURNEYS_DIR}package.json`, status: 'modified' }]))?.held,
    ).toBe(`\`${JOURNEYS_DIR}package.json\` changed`);
    // A request that fails gives no entry, and a warning: the run isn't taken.
    const warnings: string[] = [];
    const failing = { owner: 'o', name: 'r', fetch: () => Promise.reject(new Error('502')) };
    expect(await laterAt(failing as never, facts, MERGE, warnings)).toEqual({});
    expect(warnings[0]).toContain('502');
  });

  it('takes the look review only at the commit the journeys recorded', () => {
    const facts = at({});
    const OTHER = 'f'.repeat(40);
    facts.records = facts.records.map((record) =>
      record.step === 'look-review' ? { ...record, sha: OTHER } : record,
    );
    facts.later = {
      ...facts.later,
      [OTHER]: { from: MERGE, ahead: true, onMain: true, outside: null, held: null },
    };
    expect(judge(facts)['journeys']?.state).toBe('done');
    expect(judge(facts)['look-review']?.missing).toContain(
      `a later commit counts only as the journeys' own, ${LATER.slice(0, 9)}`,
    );
  });

  describe('the recorder, on a throwaway repository', () => {
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd,
        encoding: 'utf8',
      }).trim();
    /** A repository with the journeys' folder, a list of one journey, and a fake Playwright. */
    const repo = () => {
      const top = mkdtempSync(path.join(tmpdir(), 'held-repo-'));
      const journeys = path.join(top, JOURNEYS_DIR);
      mkdirSync(path.join(journeys, 'tests'), { recursive: true });
      mkdirSync(path.join(journeys, 'node_modules/.bin'), { recursive: true });
      mkdirSync(path.join(top, 'docs'));
      writeFileSync(path.join(top, '.gitignore'), 'node_modules\n');
      writeFileSync(
        path.join(journeys, 'tests/a.spec.ts'),
        "test('one', () => {\n  test.skip(zoomed, 'drawn at 100%');\n});\n",
      );
      // The list is the merge's own: the fake Playwright prints the list.json of the folder it
      // runs in, and fails when asked to.
      writeFileSync(
        path.join(journeys, 'list.json'),
        JSON.stringify({
          suites: [
            {
              title: 'a.spec.ts',
              specs: [
                {
                  title: 'one',
                  file: 'a.spec.ts',
                  line: 1,
                  column: 1,
                  tests: [{ projectName: 'light' }],
                },
              ],
            },
          ],
        }),
      );
      const bin = path.join(journeys, 'node_modules/.bin/playwright');
      writeFileSync(bin, '#!/bin/sh\n[ -n "$FAKE_LIST_FAILS" ] && exit 1\ncat list.json\n');
      chmodSync(bin, 0o755);
      git(top, 'init', '-q');
      git(top, 'add', '.');
      git(top, 'commit', '-q', '-m', 'merge');
      return { top, journeys, merge: git(top, 'rev-parse', 'HEAD') };
    };
    const commit = (top: string, file: string, text: string) => {
      writeFileSync(path.join(top, file), text);
      git(top, 'add', '.');
      git(top, 'commit', '-q', '-m', file);
      return git(top, 'rev-parse', 'HEAD');
    };
    const list = (journeys: string) =>
      JSON.parse(readFileSync(path.join(journeys, 'list.json'), 'utf8')) as unknown;
    const scratches = () =>
      readdirSync(tmpdir()).filter((name) => name.startsWith('journeys-finished-')).length;
    const skip = {
      at: 'a.spec.ts:1',
      title: 'a.spec.ts › one',
      look: 'dark-200',
      reason: 'drawn at 100%',
    };

    it('holds a fix inside the folder, and leaves no scratch folder', () => {
      const { top, journeys, merge } = repo();
      const before = scratches();
      const later = commit(
        top,
        `${JOURNEYS_DIR}tests/a.spec.ts`,
        "test('one', () => {\n  await settle();\n  test.skip(zoomed, 'drawn at 100%');\n});\n",
      );
      expect(heldToFinished(top, merge, later, list(journeys), [skip])).toEqual({
        sha: merge,
        listed: 1,
        skips: 1,
      });
      expect(scratches()).toBe(before);
      // A commit before the merge has nothing later to hold.
      expect(heldToFinished(top, later, merge, list(journeys), [])).toBeNull();
      rmSync(top, { recursive: true, force: true });
    });

    it('throws for a file outside the folder, a failed list or a new skip, and cleans up', () => {
      const { top, journeys, merge } = repo();
      const before = scratches();
      const docs = commit(top, 'docs/a.md', 'x\n');
      expect(() => heldToFinished(top, merge, docs, list(journeys), [])).toThrow(
        "`docs/a.md` changed since the merge, outside the journeys' folder",
      );
      const { top: top2, journeys: journeys2, merge: merge2 } = repo();
      const fix = commit(top2, `${JOURNEYS_DIR}tests/b.ts`, 'x\n');
      process.env['FAKE_LIST_FAILS'] = '1';
      try {
        expect(() => heldToFinished(top2, merge2, fix, list(journeys2), [])).toThrow(
          `\`playwright test --list\` failed at the merge ${merge2.slice(0, 9)}`,
        );
      } finally {
        delete process.env['FAKE_LIST_FAILS'];
      }
      expect(() =>
        heldToFinished(top2, merge2, fix, list(journeys2), [{ ...skip, reason: 'too slow' }]),
      ).toThrow("which the finished code's spec");
      expect(scratches()).toBe(before);
      rmSync(top, { recursive: true, force: true });
      rmSync(top2, { recursive: true, force: true });
    });
  });
});
