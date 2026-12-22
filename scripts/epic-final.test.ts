// @not-whole-tree: the scripts it imports list folders; it gives them none
// A final PR named on the Epic's issue (#2210): Epic #1899's #2177 merged a pinned build from
// `coord/build-25`, not from `epic/1899`. No network: GitHub is a stub that answers by query.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FINAL_STEP,
  epicsNaming,
  formatFinal,
  judgeNamed,
  machineLine,
  namedFinal,
  namedFinalIn,
  parseArgs,
  refusalOf,
} from './epic-final.mjs';
import { formatProof, readProofs } from './epic-close.mjs';
import { behindWords } from './epic-close-facts.mjs';

const PINNED = 'c'.repeat(40);
const HEAD = 'd'.repeat(40);
const BEFORE = 'e'.repeat(40);
const MERGE = 'f'.repeat(40);

const ownerSays = (body: string, createdAt = '2026-12-22T05:00:00Z') => ({
  body,
  createdAt,
  lastEditedAt: null,
  url: `https://github.com/o/r/issues/100#issuecomment-${createdAt.length}`,
  authorAssociation: 'OWNER',
});

/** #2177 as GitHub gives it: merged into main from `coord/build-25`, by the owner. */
const pullRequest = (more: Record<string, unknown> = {}) => ({
  number: 2177,
  url: 'https://github.com/o/r/pull/2177',
  state: 'MERGED',
  isDraft: false,
  baseRefName: 'main',
  headRefName: 'coord/build-25',
  headRefOid: HEAD,
  baseRefOid: 'a'.repeat(40),
  mergedAt: '2026-12-22T04:47:02Z',
  isCrossRepository: false,
  body: 'Fixes #101\nFixes #102',
  author: { login: 'o' },
  mergeCommit: { oid: MERGE, parents: { nodes: [{ oid: BEFORE }] } },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
  ...more,
});

/**
 * A GitHub that answers GraphQL by what the query asks for, and the comparisons by `compare`:
 * `base...head` to a status (a merge base for `epic/<n>...head`), or 404 when it is missing.
 */
function stub(opts: {
  pr?: Record<string, unknown> | null;
  comments?: ReturnType<typeof ownerSays>[];
  compare?: Record<string, string>;
  issues?: Record<number, { state: string; comments: ReturnType<typeof ownerSays>[] }>;
  milestones?: string[];
  behind?: number;
}) {
  const asked: string[] = [];
  const gh = {
    owner: 'o',
    name: 'r',
    graphql: (query: string, variables: Record<string, unknown>) => {
      if (query.includes('issueOrPullRequest')) {
        asked.push(`pr ${String(variables['n'])}`);
        return Promise.resolve({
          repository: { issueOrPullRequest: opts.pr === undefined ? pullRequest() : opts.pr },
        });
      }
      if (query.includes('milestones')) {
        asked.push('milestones');
        const nodes = (opts.milestones ?? []).map((title) => ({ title }));
        return Promise.resolve({ repository: { milestones: { nodes } } });
      }
      if (query.includes('issue(number')) {
        const n = Number(variables['n']);
        asked.push(`issue ${n}`);
        const found = opts.issues?.[n] ?? { state: 'OPEN', comments: opts.comments ?? [] };
        return Promise.resolve({
          repository: {
            issue: {
              state: found.state,
              comments: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: found.comments,
              },
            },
          },
        });
      }
      return Promise.reject(new Error(`unexpected query ${query}`));
    },
    fetch: (url: string) => {
      const pair = /\/compare\/(.+)\?/.exec(url)?.[1] ?? '';
      asked.push(`compare ${pair}`);
      const status = opts.compare?.[pair];
      if (status === undefined) return Promise.reject(new Error(`404 Not Found: ${url}`));
      if (pair.startsWith('epic/')) {
        return Promise.resolve({
          body: {
            status: 'diverged',
            merge_base_commit: { sha: status },
            ...(opts.behind === undefined ? {} : { behind_by: opts.behind }),
          },
        });
      }
      return Promise.resolve({ body: { status } });
    },
  };
  return { gh, asked };
}

/** The comparisons of #2177: pinned on `epic/100`, in its head, and not on main before it. */
const HOLDS = {
  [`epic/100...${HEAD}`]: PINNED,
  [`${PINNED}...epic/100`]: 'ahead',
  [`${PINNED}...${HEAD}`]: 'ahead',
  [`${PINNED}...${BEFORE}`]: 'diverged',
};

describe('the comment that names a final PR', () => {
  it('is written in the style of a proof, and read back: the newest of the owner’s wins', () => {
    const body = formatFinal(100, 2177, PINNED);
    expect(body).toContain('**The final pull request of Epic #100 is #2177**');
    expect(body).toContain(
      `<!-- epic-close {"step":"${FINAL_STEP}","final":2177,"pinned":"${PINNED}"} -->`,
    );
    expect(
      body.trimEnd().endsWith('🤖 Generated with [Claude Code](https://claude.com/claude-code)'),
    ).toBe(true);
    const older = ownerSays(formatFinal(100, 2100, PINNED), '2026-12-21T00:00:00Z');
    expect(namedFinalIn([older, ownerSays(body)])).toMatchObject({ number: 2177, pinned: PINNED });
    expect(namedFinalIn([ownerSays(body), older])).toMatchObject({ number: 2177 });
  });

  it('is read only from the owner, only for this step, and never from a mangled mark', () => {
    const body = formatFinal(100, 2177, PINNED);
    expect(namedFinalIn([{ ...ownerSays(body), authorAssociation: 'CONTRIBUTOR' }])).toBeNull();
    expect(namedFinalIn([ownerSays('<!-- epic-close {"step":"walk","link":"x"} -->')])).toBeNull();
    expect(
      namedFinalIn([ownerSays('<!-- epic-close {"step":"final-pr","final":"2177"} -->')]),
    ).toBeNull();
    expect(namedFinalIn([ownerSays('<!-- epic-close {"step":"final-pr", -->')])).toBeNull();
    // A line the owner writes by hand names it without the pinned commit, which is then found.
    expect(
      namedFinalIn([ownerSays('<!-- epic-close {"step":"final-pr","final":2177} -->')]),
    ).toMatchObject({
      number: 2177,
      pinned: null,
    });
  });

  it('is no proof of a step that a person sees: the closing list reads it as its own', () => {
    // `final-pr` is a step the script looks at: the comment's record changes no verdict.
    const [record] = readProofs([ownerSays(formatFinal(100, 2177, PINNED))]);
    expect(record).toMatchObject({ step: 'final-pr', final: 2177 });
  });
});

describe('a named pull request', () => {
  it('counts when it merged into main from here, by the owner, bringing a commit of epic/<n>', async () => {
    const { gh, asked } = stub({ compare: HOLDS });
    const judged = await judgeNamed(gh, 100, 2177, null);
    expect(judged.refused).toBeNull();
    expect(judged.pinned).toBe(PINNED);
    expect(judged.pr).toMatchObject({ headSha: HEAD, mergeSha: MERGE, mainBefore: BEFORE });
    // Named without a pinned commit: one comparison finds it, one more says main lacked it.
    expect(asked).toEqual([
      'pr 2177',
      `compare epic/100...${HEAD}`,
      `compare ${PINNED}...${BEFORE}`,
    ]);
    // With the commit recorded, it is asked of the branch, the head and main.
    const again = stub({ compare: HOLDS });
    expect((await judgeNamed(again.gh, 100, 2177, PINNED)).refused).toBeNull();
    expect(again.asked).toHaveLength(4);
  });

  it('counts while it is open, against the tip of main it would merge into', async () => {
    const { gh, asked } = stub({
      pr: pullRequest({ state: 'OPEN', mergedAt: null, mergeCommit: null }),
      compare: { ...HOLDS, [`${PINNED}...${'a'.repeat(40)}`]: 'diverged' },
    });
    expect((await judgeNamed(gh, 100, 2177, null)).refused).toBeNull();
    expect(asked.at(-1)).toBe(`compare ${PINNED}...${'a'.repeat(40)}`);
  });

  it('counts after epic/<n> is deleted, by the commit recorded when it was named', async () => {
    const rest: Record<string, string> = { ...HOLDS };
    delete rest[`${PINNED}...epic/100`];
    const { gh } = stub({ compare: rest });
    expect((await judgeNamed(gh, 100, 2177, PINNED)).refused).toBeNull();
  });

  it.each([
    ['not into main', { baseRefName: 'epic/100' }, '#2177 goes into `epic/100`, not main'],
    ['closed unmerged', { state: 'CLOSED', mergedAt: null }, '#2177 was closed without merging'],
    ['from a fork', { isCrossRepository: true }, '#2177 is from a fork, not from this repository'],
    [
      "someone else's",
      { author: { login: 'stranger' } },
      "#2177 was opened by stranger, not by the repository's owner",
    ],
  ])('is refused when %s, with the reason, before anything is compared', async (_, more, why) => {
    const { gh, asked } = stub({ pr: pullRequest(more), compare: HOLDS });
    expect((await judgeNamed(gh, 100, 2177, null)).refused).toBe(why);
    expect(asked).toEqual(['pr 2177']);
  });

  it("is refused when it isn't a pull request", async () => {
    const { gh } = stub({ pr: { number: 2177 } });
    expect((await judgeNamed(gh, 100, 2177, null)).refused).toBe(
      "#2177 isn't a pull request of this repository",
    );
  });

  it('is refused when it holds no commit of epic/<n>, or only one main had already', async () => {
    // The branch is gone and nothing was recorded: there is no commit to look for.
    const gone = stub({ compare: {} });
    expect((await judgeNamed(gone.gh, 100, 2177, null)).refused).toBe(
      "`epic/100` isn't on GitHub, so the commit of it that #2177 brings can't be found",
    );
    // The recorded commit isn't on the branch.
    const other = stub({ compare: { ...HOLDS, [`${PINNED}...epic/100`]: 'diverged' } });
    expect((await judgeNamed(other.gh, 100, 2177, PINNED)).refused).toBe(
      "ccccccccc, the commit it was named with, isn't on `epic/100`",
    );
    // The head doesn't hold it.
    const head = stub({ compare: { ...HOLDS, [`${PINNED}...${HEAD}`]: 'diverged' } });
    expect((await judgeNamed(head.gh, 100, 2177, PINNED)).refused).toBe(
      "#2177's head doesn't hold ccccccccc, the commit of `epic/100`",
    );
    // A branch cut from main shares main's commits with the Epic's: it brings none of its own.
    const main = stub({ compare: { ...HOLDS, [`${PINNED}...${BEFORE}`]: 'ahead' } });
    expect((await judgeNamed(main.gh, 100, 2177, null)).refused).toBe(
      '#2177 brings no commit of `epic/100`: ccccccccc was on main before it',
    );
  });

  it('is judged as a whole by refusalOf, the first reason winning', () => {
    const pr = {
      number: 7,
      state: 'MERGED' as const,
      baseRefName: 'main',
      crossRepository: true,
      author: 'x',
    };
    expect(refusalOf(pr, 100, 'o', null)).toBe('#7 is from a fork, not from this repository');
    expect(refusalOf({ ...pr, crossRepository: false, author: 'o' }, 100, 'o', null)).toBeNull();
  });
});

describe('the final PR an Epic names', () => {
  it('is none without a comment: the one from epic/<n>, as before', async () => {
    const { gh, asked } = stub({ comments: [ownerSays('Looks good.')] });
    expect(await namedFinal(gh, 100)).toBeNull();
    expect(asked).toEqual(['issue 100']);
  });

  it('is the named one, judged, with the comment that named it', async () => {
    const { gh } = stub({ comments: [ownerSays(formatFinal(100, 2177, PINNED))], compare: HOLDS });
    const judged = await namedFinal(gh, 100);
    expect(judged?.named.number).toBe(2177);
    expect(judged?.refused).toBeNull();
    expect(judged?.pr?.body).toBe('Fixes #101\nFixes #102');
  });

  it('opens the postmortem only for an open Epic that names it, and where it counts', async () => {
    const named = [ownerSays(formatFinal(100, 2177, PINNED))];
    const { gh } = stub({
      milestones: [
        'Epic #100: a fixture',
        'Epic #90: closed issue',
        'Epic #80: another',
        'Backlog',
      ],
      issues: {
        100: { state: 'OPEN', comments: named },
        90: { state: 'CLOSED', comments: [ownerSays(formatFinal(90, 2177, PINNED))] },
        80: { state: 'OPEN', comments: [ownerSays(formatFinal(80, 2000, PINNED))] },
      },
      compare: HOLDS,
    });
    expect(await epicsNaming(gh, 2177)).toEqual([100]);
    expect(await epicsNaming(gh, 3000)).toEqual([]);
    const refused = stub({
      milestones: ['Epic #100: a fixture'],
      issues: { 100: { state: 'OPEN', comments: named } },
      pr: pullRequest({ isCrossRepository: true }),
    });
    expect(await epicsNaming(refused.gh, 2177)).toEqual([]);
  });

  it('takes an Epic or --naming <PR>, one of the two', () => {
    expect(parseArgs(['#1899', '--repo', 'o/r'])).toEqual({
      epic: 1899,
      naming: null,
      repo: 'o/r',
    });
    expect(parseArgs(['--naming', '2177'])).toMatchObject({ epic: null, naming: 2177 });
    expect(() => parseArgs([])).toThrow('usage');
    expect(() => parseArgs(['1899', '--naming', '2177'])).toThrow('usage');
    expect(() => parseArgs(['--naming', 'x'])).toThrow("--naming takes a pull request's number");
  });
});

describe('the postmortem workflow', () => {
  const file = readFileSync(
    path.join(import.meta.dirname, '../.github/workflows/epic-postmortem.yml'),
    'utf8',
  );
  const job = file.slice(file.indexOf('  postmortem:'), file.indexOf('  main-check:'));

  it("runs on a merge into main from this repository's own branches, and an Epic's", () => {
    expect(job).toContain("startsWith(github.event.pull_request.head.ref, 'epic/') ||");
    expect(job).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(job).toContain('node scripts/epic-final.mjs --naming "$PR"');
  });

  it('passes branch names and titles to its shell through env:, never into run:', () => {
    const runs = [...job.matchAll(/run: \|\n((?: {10}.*\n|\n)+)/g)].map((m) => m[1] ?? '');
    expect(runs.length).toBeGreaterThan(2);
    for (const script of runs) expect(script).not.toContain('${{');
  });
});

describe('the follow-ups of #2213 (Part of #2210)', () => {
  const mine = formatFinal(100, 2177, PINNED);
  const theirs = '<!-- epic-close {"step":"final-pr","final":666,"pinned":"' + PINNED + '"} -->';

  it("reads only the comment's own mark: never one quoted, indented or in a code block", () => {
    for (const body of [
      `Someone wrote:\n\n> ${theirs}`,
      `Look:\n\n\`\`\`\n${theirs}\n\`\`\``,
      `Look:\n\n~~~md\n${theirs}\n~~~\n`,
      `Look:\n\n    ${theirs}`,
      `Inline: ${theirs}`,
    ]) {
      expect(machineLine(body)).toBeNull();
      expect(namedFinalIn([ownerSays(body)])).toBeNull();
    }
    // Its own line after a quoted one: its own wins, the quote is never read.
    expect(namedFinalIn([ownerSays(`> ${theirs}\n\n${mine}`)])?.number).toBe(2177);
    expect(namedFinalIn([ownerSays(`${mine}\n\n\`\`\`\n${theirs}\n\`\`\`\n`)])?.number).toBe(2177);
    // A line with an info string closes no fence, as on GitHub (the review of #2218).
    expect(machineLine(`\`\`\`\nx\n\`\`\`js\n${theirs}\n`)).toBeNull();
    // A closed fence lets the mark after it be read; CRLF line ends too.
    expect(machineLine(`\`\`\`\nx\n\`\`\`\r\n${theirs}\r\n`)).toContain('"final":666');
  });

  it('reads proofs the same way', () => {
    const proof = formatProof({ step: 'walk', link: 'https://x/y' });
    const quoted = proof.replace('<!-- epic-close', '> <!-- epic-close');
    expect(readProofs([ownerSays(proof)])).toHaveLength(1);
    expect(readProofs([ownerSays(quoted)])).toEqual([]);
    expect(readProofs([ownerSays('```\n' + proof + '\n```')])).toEqual([]);
  });

  it('says how far the pinned commit is behind epic/<n>, and only then', async () => {
    const { gh } = stub({ compare: HOLDS });
    const plain = await judgeNamed(gh, 100, 2177, null);
    expect(plain.behind).toBeNull();
    expect(behindWords(100, 2177, plain)).toBeNull();
    const ahead = stub({ compare: HOLDS, behind: 3 });
    const judged = await judgeNamed(ahead.gh, 100, 2177, null);
    expect(judged).toMatchObject({ refused: null, behind: 3 });
    expect(behindWords(100, 2177, judged)).toBe(
      "Note: 3 commits of `epic/100` after ccccccccc aren't in #2177: right for a pinned build, " +
        'wrong if another pull request was meant',
    );
    expect(behindWords(100, 2177, { ...judged, behind: 1 })).toContain(
      "1 commit of `epic/100` after ccccccccc isn't",
    );
  });

  it('counts a squash-merged final PR, by its head and the squash commit main got', async () => {
    // A squash makes one commit on main whose parent is main before it; the head keeps the pin.
    const squash = 'b'.repeat(40);
    const { gh } = stub({
      pr: pullRequest({ mergeCommit: { oid: squash, parents: { nodes: [{ oid: BEFORE }] } } }),
      compare: HOLDS,
    });
    const judged = await judgeNamed(gh, 100, 2177, PINNED);
    expect(judged.refused).toBeNull();
    expect(judged.pr).toMatchObject({ headSha: HEAD, mergeSha: squash, mainBefore: BEFORE });
    // Squashed onto a main that already had the pin: it brings nothing of the Epic, said plainly.
    const stale = stub({
      pr: pullRequest({ mergeCommit: { oid: squash, parents: { nodes: [{ oid: BEFORE }] } } }),
      compare: { ...HOLDS, [`${PINNED}...${BEFORE}`]: 'ahead' },
    });
    expect((await judgeNamed(stale.gh, 100, 2177, PINNED)).refused).toBe(
      '#2177 brings no commit of `epic/100`: ccccccccc was on main before it',
    );
  });
});

describe("the workflow's Which Epic step, run", () => {
  const file = readFileSync(
    path.join(import.meta.dirname, '../.github/workflows/epic-postmortem.yml'),
    'utf8',
  );
  const from = file.indexOf('      - name: Which Epic');
  const script = (/run: \|\n((?: {10}.*\n|\n)+)/.exec(file.slice(from))?.[1] ?? '')
    .split('\n')
    .map((line) => line.slice(10))
    .join('\n');

  /** The step under GitHub's default shell (`bash -e`, no pipefail), with `node` stubbed. */
  const run = (node: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'which-epic-'));
    writeFileSync(path.join(dir, 'node'), `#!/bin/sh\n${node}\n`);
    chmodSync(path.join(dir, 'node'), 0o755);
    const output = path.join(dir, 'output');
    writeFileSync(output, '');
    const done = spawnSync('bash', ['-e', '-c', script], {
      env: {
        PATH: `${dir}:${process.env['PATH'] ?? ''}`,
        INPUT: '',
        HEAD: 'coord/build-25',
        PR: '2177',
        GITHUB_OUTPUT: output,
      },
      encoding: 'utf8',
    });
    return { status: done.status, output: readFileSync(output, 'utf8') };
  };

  it('fails when the script fails, as on a rate limit, and never reads that as no Epic', () => {
    expect(script).toContain('node scripts/epic-final.mjs --naming "$PR"');
    expect(run('echo "403 rate limit" >&2; exit 1')).toEqual({ status: 1, output: '' });
  });

  it('takes the Epic the script names, or none, and passes', () => {
    expect(run('echo 1899')).toEqual({ status: 0, output: 'n=1899\n' });
    expect(run('exit 0')).toEqual({ status: 0, output: 'n=\n' });
  });
});
