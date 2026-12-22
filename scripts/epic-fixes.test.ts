// The final PR's Fixes list (#1344): which issues lane PRs close, and what the check flags. No
// network; the cases are #930's and #1155's, cut down.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  check,
  closedBy,
  format,
  gather,
  laneCloses,
  laterIn,
  negatedIn,
  pastPinOf,
  quotedIn,
  notDone,
  parseArgs,
  pullRequestsAmong,
} from './epic-fixes.mjs';

const REPO = 'skadauke/redlines';

describe('closedBy', () => {
  it("reads GitHub's closing words, in any tense and case, as a footer or in prose", () => {
    const body = [
      'Fixes #370. #381 is already built; this fixes the two stale docs lines.',
      'closes #12, resolved: #13',
      `Fixed https://github.com/${REPO}/issues/14`,
      'Fixes #376',
      'Fixes #376',
    ].join('\n');
    expect(closedBy(body, REPO)).toEqual([12, 13, 14, 370, 376]);
  });

  it('reads this repository by name, in any case, and no other', () => {
    const body = 'Fixes skadauke/redlines#21\nCloses: Skadauke/Redlines#22\nFixes someone/else#23';
    expect(closedBy(body, REPO)).toEqual([21, 22]);
  });

  it('closes nothing in fenced code, inline code or an HTML comment', () => {
    const body = [
      'Fixes #31',
      '```md',
      'Fixes #32',
      '```',
      '~~~',
      'Closes #33',
      '~~~',
      'Write `Fixes #34` in the footer.',
      '<!-- Fixes #35 -->',
      'Resolves #36',
      // A marker in backticks opens no comment (#1255's body).
      'A resize writes the picture after `<!--sub id ![alt](src)-->` and `<!--`.',
      'Fixes #37',
    ].join('\n');
    expect(closedBy(body, REPO)).toEqual([31, 36, 37]);
  });

  it('closes nothing for Part of, Refs, other repositories or other words', () => {
    const body = [
      'Part of #1339. Refs #1155.',
      'Fixes someone/else#5',
      `Fixes https://github.com/someone/else/issues/6`,
      'Prefixes #7, fixed-on-epic #8',
      'Fixes #9a',
    ].join('\n');
    expect(closedBy(body, REPO)).toEqual([]);
  });
});

describe('a closing word after a negation (#1841)', () => {
  // #1702's own sentence: #401 stays open for two of Stephan's decisions.
  const sentence =
    'So this does **not** close #401: it stays open for the two decisions above, or can be ' +
    'closed with them as written here.\n\nFixes #1690\nRefs #401';

  it("closes nothing: #1702's sentence leaves #401 open", () => {
    expect(closedBy(sentence, REPO)).toEqual([1690]);
    expect(negatedIn(sentence, REPO)).toEqual([401]);
  });

  it('reads "not", "doesn\'t", "does not", "never" and "no longer", with emphasis between', () => {
    const body = [
      'This does not close #11.',
      "This doesn't fix #12, and this doesn’t resolve #13.",
      'It never closes #14; it no longer fixes #15.',
      'It does _not_ fix #16, and ~~not~~ resolves #17, and *__not__* closes: #18.',
      "It won't close #19 and isn't fixing #20 (no closing word).",
      'Not closing #21 either.',
      'Fixes #22. Notably closes #23, and nothing closes #24.',
    ].join('\n');
    expect(negatedIn(body, REPO)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19]);
    // "Notably" and "nothing" aren't negations of the word after them; "Not closing" is no
    // closing word.
    expect(closedBy(body, REPO)).toEqual([22, 23, 24]);
  });

  it('reads "cannot", "can\'t" and "without", an aside, a soft line break and a joined word', () => {
    const body = [
      'This cannot close #31, and it can not close #32, and it can’t fix #33.',
      'Merged without fixes #34, and without fixing #35 (no closing word).',
      'It does not, however, close #36. It does not (yet) close #37.',
      'It does not',
      'close #38.',
      '',
      'It does not close #39 or fix #40, nor resolve #41, and closes #42 later on.',
      '',
      'close #43 starts a paragraph after one that ends with not',
    ].join('\n');
    expect(negatedIn(body, REPO)).toEqual([31, 32, 33, 34, 36, 37, 38, 39, 40, 41]);
    expect(closedBy(body, REPO)).toEqual([42, 43]);
  });

  it('is a problem in the final PR, and in a lane PR one to read by hand (#2210)', () => {
    const facts = {
      epic: 1563,
      lanePrs: [
        { number: 1702, body: sentence },
        { number: 1703, body: 'Fixes #1691' },
      ],
      labelled: [],
      finalPr: { number: 1839, body: 'Fixes #1690\nFixes #1691\nThis does not close #1692.' },
      notes: [],
    };
    const result = check(facts, REPO);
    expect(result.fixed).toEqual([1690, 1691]);
    expect(result.problems).toEqual([
      'The final PR #1839 names #1692 after a negation, which GitHub reads as closing it: ' +
        'reword it.',
    ]);
    // Into the Epic's branch it closes nothing, on GitHub either: a note, not a problem.
    expect(result.toRead).toEqual([
      '#1702 names #401 after a negation, so it is left off the list: check by hand that it ' +
        "isn't done.",
    ]);
    expect(format(facts, result)).not.toContain('Fixes #401');
  });
});

describe('notDone', () => {
  it('quotes the sentence that says an issue is not done', () => {
    expect(notDone('The probe holds both. A dialect-aware generator is left.')).toBe(
      'A dialect-aware generator is left.',
    );
    expect(
      notDone('FX2 sweep. Still open (listed in docs/hardening.md). Same design question.'),
    ).toBe('Still open (listed in docs/hardening.md).');
    expect(notDone('Fixed in #1055, and the suite draws it.')).toBeNull();
    expect(notDone('Item 2 is no longer a silent refusal.')).toBeNull();
    // A long sentence is quoted up to where it says so.
    const long = `Item 2 (${'a pasted break, '.repeat(12)}) is the chain check's territory and is left.`;
    const quoted = notDone(long) ?? '';
    expect(quoted.startsWith('…')).toBe(true);
    expect(quoted.endsWith('territory and is left.')).toBe(true);
    expect(quoted.length).toBeLessThanOrEqual(161);
  });
});

describe('check', () => {
  const lanePrs = [
    { number: 1039, body: 'Fixes #370. The rest is docs.' },
    { number: 1055, body: 'Fixes #376\nFixes #396\n\nPart of #428' },
    { number: 1056, body: 'Refs #500' },
  ];

  it('makes the Fixes list from the lane PRs, and flags what the final PR and labels add', () => {
    const facts = {
      epic: 930,
      lanePrs,
      labelled: [370, 438],
      finalPr: { number: 1114, body: 'Fixes #370\nFixes #396\nFixes #808' },
      notes: [],
    };
    const result = check(facts, REPO);
    expect(result.fixed).toEqual([370, 376, 396]);
    expect(result.problems).toEqual([
      '#438 is labelled `fixed-on-epic`, but no lane PR merged into `epic/930` fixes it.',
      '#808: the final PR #1114 closes it, but no lane PR merged into the Epic fixes it.',
      '#376: lane PR #1055 fixes it, but the final PR #1114 leaves it out.',
    ]);
    const md = format(facts, result);
    expect(md).toContain('3 issues, fixed by 3 lane PRs merged into `epic/930`.');
    expect(md).toContain('The final PR, #1114, closes 3.');
    expect(md).toContain('Fixes #370\nFixes #376\nFixes #396\n');
  });

  it('says to read a fixed issue whose newest comment says it is not done', () => {
    const facts = {
      epic: 930,
      lanePrs,
      labelled: [],
      finalPr: null,
      notes: [
        {
          number: 396,
          comment: { body: 'FX2 sweep. Still open.', createdAt: '2026-11-17T03:12:04Z' },
        },
        { number: 376, comment: { body: 'Fixed.', createdAt: '2026-11-17T03:12:04Z' } },
        { number: 500, comment: { body: 'Still open.', createdAt: '2026-11-17T03:12:04Z' } },
      ],
    };
    const result = check(facts, REPO);
    expect(result.problems).toEqual([]);
    expect(result.toRead).toEqual([
      '#396 (fixed by #1055): its newest comment, of 2026-11-17, says "Still open."',
    ]);
    expect(format(facts, result)).toContain('There is no final PR yet.');
  });

  // #1417's own sentence: GitHub reads "Fixes: #1055" there as a closing word, and #1055 is a pull
  // request that merged in Epic #930 (#1534). Epic #1339's final PR left it out by hand.
  const prose = {
    number: 1417,
    body:
      'Merged lane PRs did say Fixes: #1055 has `Fixes #396` in its footer, while #1039 ' +
      '(`Fixes #370.`) says it in its first lines.\n\nFixes #1344',
  };

  it('leaves a number that is a pull request off the list, and names it (#1534)', () => {
    const facts = {
      epic: 1339,
      lanePrs: [{ number: 1039, body: 'Fixes #370.' }, prose],
      labelled: [],
      finalPr: { number: 1533, body: 'Fixes #370\nFixes #1344' },
      notes: [],
    };
    // Asked of no one, the prose closes #1055 and nothing says otherwise.
    expect(check(facts, REPO).fixed).toEqual([370, 1055, 1344]);
    const result = check({ ...facts, pulls: [1055] }, REPO);
    expect(result.fixed).toEqual([370, 1344]);
    expect(result.problems).toEqual([
      '#1055 is a pull request, not an issue: lane PR #1417 names it with a closing word, ' +
        'so it is not on the list.',
    ]);
    const md = format({ ...facts, pulls: [1055] }, result);
    expect(md).toContain('Fixes #370\nFixes #1344\n');
    expect(md).not.toContain('Fixes #1055');
    expect(md).toContain('#1055 is a pull request');
  });

  it('names a pull request that the final PR closes with the lane PR that names it, once', () => {
    const facts = {
      epic: 1339,
      lanePrs: [{ number: 1039, body: 'Fixes #370.' }, prose],
      labelled: [],
      finalPr: { number: 1533, body: 'Fixes #370\nFixes #1055\nFixes #1344' },
      notes: [],
      pulls: [1055],
    };
    const result = check(facts, REPO);
    expect(result.problems).toEqual([
      '#1055 is a pull request, not an issue: lane PR #1417 and the final PR #1533 name it ' +
        'with a closing word, so it is not on the list.',
    ]);
    expect(result.inFinal).toEqual([370, 1344]);
  });
});

describe('pullRequestsAmong', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('asks GitHub which numbers are pull requests, and takes a number that names nothing for none', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: { headers: Record<string, string> }) => {
      asked.push(url);
      expect(init.headers['authorization']).toBe('Bearer test-token');
      const number = Number(url.split('/').at(-1));
      if (number === 9999) return Promise.resolve(new Response('{}', { status: 404 }));
      // An issue that was deleted, or moved to another repository, answers 410.
      if (number === 9998) return Promise.resolve(new Response('{}', { status: 410 }));
      // GitHub sets `pull_request` on the issue of a pull request, and only there.
      const issue = number === 1055 ? { number, pull_request: { url: 'x' } } : { number };
      return Promise.resolve(new Response(JSON.stringify(issue)));
    });
    const found = await pullRequestsAmong(
      'skadauke',
      'redlines',
      [396, 1055, 9999, 9998, 370, 1039],
    );
    expect(found).toEqual([1055]);
    expect(asked).toHaveLength(6);
    expect(asked[1]).toBe('https://api.github.com/repos/skadauke/redlines/issues/1055');
  });

  it('stops on an answer that is neither a number nor none', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('limit', { status: 403 })));
    await expect(pullRequestsAmong('skadauke', 'redlines', [1])).rejects.toThrow(/403/);
  });
});

describe('arguments', () => {
  it('read the Epic and the final PR', () => {
    expect(parseArgs(['#930', '--final', '1114', '--repo', 'o/r'])).toEqual({
      epic: 930,
      final: 1114,
      repo: 'o/r',
    });
    expect(() => parseArgs([])).toThrow(/usage/);
  });
});

describe("the final PR the Epic's issue names (#2210)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const PINNED = 'c'.repeat(40);
  const mark = `<!-- epic-close {"step":"final-pr","final":2177,"pinned":"${PINNED}"} -->`;

  /** GitHub for Epic #1899: one lane PR, and #2177, from `coord/build-25`, named by the owner. */
  function github(more: Record<string, unknown> = {}) {
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: { body?: string }) => {
      const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
      if (url.includes('/compare/')) {
        asked.push('compare');
        return json({
          status: url.endsWith(`...${'e'.repeat(40)}?per_page=1`) ? 'diverged' : 'ahead',
        });
      }
      if (url.includes('/issues/')) {
        asked.push(`issue ${url.split('/').at(-1)}`);
        return json({ number: Number(url.split('/').at(-1)) });
      }
      // The pinned commit: the merge of #2169 into epic/1899.
      if (url.includes('/commits/')) {
        return json({ commit: { committer: { date: '2026-12-22T02:31:00Z' } } });
      }
      const { query, variables } = JSON.parse(init.body ?? '{}') as {
        query: string;
        variables: Record<string, unknown>;
      };
      const page = { pageInfo: { hasNextPage: false, endCursor: null } };
      if (query.includes('pullRequests(')) {
        asked.push(`prs ${String(variables['base'])} ${String(variables['head'])}`);
        const nodes =
          variables['base'] === 'epic/1899'
            ? [
                {
                  number: 2150,
                  body: 'Fixes #101, not "and closes #7"',
                  state: 'MERGED',
                  mergedAt: '2026-12-21T00:00:00Z',
                },
              ]
            : [];
        return json({ data: { repository: { pullRequests: { ...page, nodes } } } });
      }
      if (query.includes('issueOrPullRequest(number: $n)')) {
        asked.push('pr 2177');
        return json({
          data: {
            repository: {
              issueOrPullRequest: {
                number: 2177,
                url: 'https://github.com/skadauke/redlines/pull/2177',
                state: 'MERGED',
                baseRefName: 'main',
                headRefName: 'coord/build-25',
                headRefOid: 'd'.repeat(40),
                mergedAt: '2026-12-22T04:47:02Z',
                isCrossRepository: false,
                author: { login: 'skadauke' },
                body: 'Fixes #101',
                mergeCommit: { oid: 'f'.repeat(40), parents: { nodes: [{ oid: 'e'.repeat(40) }] } },
                ...more,
              },
            },
          },
        });
      }
      if (query.includes('issue(number')) {
        const nodes = [
          { body: mark, createdAt: '2026-12-22T05:00:00Z', authorAssociation: 'OWNER' },
        ];
        return json({
          data: { repository: { issue: { state: 'OPEN', comments: { ...page, nodes } } } },
        });
      }
      if (query.includes('milestones'))
        return json({ data: { repository: { milestones: { nodes: [] } } } });
      return json({ data: { repository: {} } });
    });
    return asked;
  }

  it('reads its Fixes list where the final PR from epic/<n> would be', async () => {
    const asked = github();
    const facts = await gather(1899, null, REPO);
    expect(facts.finalPr).toEqual({
      number: 2177,
      body: 'Fixes #101',
      mergedAt: '2026-12-22T04:47:02Z',
    });
    expect(check(facts, REPO)).toMatchObject({ fixed: [101], inFinal: [101], problems: [] });
    // A quoted number is asked of GitHub too, so that a quoted pull request is no note.
    expect(asked.filter((each) => each.startsWith('issue '))).toEqual(['issue 7', 'issue 101']);
    // The pin the comment records holds every lane PR merged before it.
    expect(facts.pastPin).toEqual([]);
    // It never looked for a pull request from epic/1899 into main.
    expect(asked.filter((each) => each.startsWith('prs'))).toEqual(['prs epic/1899 undefined']);
  });

  it("stops on a named pull request that doesn't count, and never reads it as none", async () => {
    github({ isCrossRepository: true });
    await expect(gather(1899, null, REPO)).rejects.toThrow(
      "Epic #1899's issue names #2177 as its final PR, which doesn't count: #2177 is from a fork",
    );
  });
});

describe("Epic #1899's Fixes list, read as its lane PRs were written (#2210)", () => {
  // #1919's own lines: examples of the parser it fixed, in quotes.
  const pr1919 = [
    '`scripts/epic-fixes.mjs` read "So this does **not** close #401" in #1702\'s body as a ' +
      'closing word.',
    '  - **What carries it on:** a bare closing verb joined by "or", "and" or "nor" ("does not ' +
      'close #5 or fix #6"). A conjugated one doesn\'t ("…and closes #7").',
    '  - also finds #1699\'s "It does not close #382." (#382 stays on the list through #1771).',
    '',
    'Fixes #1841',
  ].join('\n');
  const pr2053 =
    '2. **"Fixes #1926" not earned:** the footer now says **Part of #1926**.\n\nFixes #2050';
  const pr2068 =
    "**Left of #1850:** one green run of `image-resize.spec.ts` on GitHub's macOS runner (a " +
    '`journeys.yml` dispatch), in all four looks. Close #1850 after that run.\n\nFixes #2061';
  const pr1989 =
    '  - *Why it may matter for #1850:* the image-resize failures there were at 200%. It does ' +
    'not fix #1850 (below).\n\nFixes #1884';

  it('lists a quoted closing word to read by hand, never as a fix or a negation', () => {
    expect(laneCloses(pr1919, REPO)).toEqual([1841]);
    expect(quotedIn(pr1919, REPO)).toEqual([5, 6, 7, 382, 401]);
    expect(negatedIn(pr1919, REPO, true)).toEqual([]);
    expect(laneCloses(pr2053, REPO)).toEqual([2050]);
    expect(quotedIn(pr2053, REPO)).toEqual([1926]);
    // GitHub reads the quotes as closing: the final PR is read as GitHub reads it.
    expect(closedBy(pr2053, REPO)).toEqual([1926, 2050]);
    expect(closedBy(pr1919, REPO)).toContain(7);
  });

  it("lists the review's quoted cases (#2221): a quoted title, curly quotes, an inch mark", () => {
    for (const body of [
      'Fixes the bug "Fixes #12: caret jumps"',
      '"Fixes #12"',
      '“Fixes #12”',
      'A 5" screen. Fixes #12. See "x" too',
    ]) {
      expect(laneCloses(body, REPO)).toEqual([]);
      expect(quotedIn(body, REPO)).toEqual([12]);
    }
    // Not quotes: a blockquote, single quotes, a quote that never closes on its line.
    for (const body of ['> Fixes #12', "'Fixes #12'", '‘Fixes #12’', 'He said "this. Fixes #12']) {
      expect(laneCloses(body, REPO)).toEqual([12]);
    }
    // A note under "Read before the merge", and so `final-pr` counts it.
    const result = check(
      {
        epic: 1,
        lanePrs: [{ number: 10, body: 'Fixes the bug "Fixes #12: caret jumps"' }],
        labelled: [],
        finalPr: { number: 20, body: '' },
        notes: [],
      },
      REPO,
    );
    expect(result.problems).toEqual([]);
    expect(result.toRead).toEqual([
      '#10 names #12 with a closing word in quotes, as an example or a title, so it is left ' +
        'off the list: check by hand whether it fixes it.',
    ]);
  });

  it('takes "Close #N after that run" as closing nothing yet, and "Fixes #N when …" as a fix', () => {
    expect(laneCloses(pr2068, REPO)).toEqual([2061]);
    expect(laterIn(pr2068, REPO)).toEqual([1850]);
    for (const words of [
      'after that run',
      'until then',
      'as soon as it runs',
      'once that ran',
      'after #2177 merges',
      'once it is green',
    ]) {
      expect(laneCloses(`Close #9 ${words}.`, REPO)).toEqual([]);
      expect(laterIn(`Close #9 ${words}.`, REPO)).toEqual([9]);
    }
    // A real fix says what it fixes: these close (the review of #2221).
    for (const body of [
      'Fixes #12 when the list is empty',
      'Fixes #12 if a table cell holds a pipe',
      'Fixes #12 once and for all',
      'Fixes #12 after an undo',
      'Fixes #12 once the list is empty',
      'Fixes #12 after the first keystroke',
      'Fixes #9. After that, nothing.',
    ]) {
      expect(laneCloses(body, REPO)).toHaveLength(1);
    }
    // And one the final PR leaves out is a problem, as before.
    expect(
      check(
        {
          epic: 1,
          lanePrs: [{ number: 10, body: 'Fixes #12 when the list is empty' }],
          labelled: [],
          finalPr: { number: 20, body: '' },
          notes: [],
        },
        REPO,
      ).problems,
    ).toEqual(['#12: lane PR #10 fixes it, but the final PR #20 leaves it out.']);
  });

  /** #1899's lane PRs as they merged: #2148 and #2178 after the pin at 02:31 UTC. */
  const facts = () => ({
    epic: 1899,
    lanePrs: [
      { number: 1919, body: pr1919, mergedAt: '2026-12-20T21:39:29Z' },
      { number: 2053, body: pr2053, mergedAt: '2026-12-21T18:09:05Z' },
      { number: 2068, body: pr2068, mergedAt: '2026-12-21T17:55:18Z' },
      { number: 1989, body: pr1989, mergedAt: '2026-12-21T02:41:33Z' },
      { number: 2067, body: 'Fixes #2060', mergedAt: '2026-12-21T20:00:00Z' },
      { number: 2148, body: 'Fixes #2018', mergedAt: '2026-12-22T03:09:00Z' },
      { number: 2178, body: 'Fixes #2031', mergedAt: '2026-12-22T04:04:00Z' },
    ],
    labelled: [2018],
    finalPr: {
      number: 2177,
      body: 'Fixes #1841\nFixes #2050\nFixes #2061\nFixes #1884\nFixes #2060',
    },
    notes: [],
    pulls: [5, 6, 7],
    pastPin: [2148, 2178],
  });

  it('leaves out what merged after the pin, and lists it for the next Epic', () => {
    const result = check(facts(), REPO);
    expect(result.fixed).toEqual([1841, 1884, 2050, 2060, 2061]);
    expect(result.problems).toEqual([]);
    expect([...result.afterPin]).toEqual([
      [2018, [2148]],
      [2031, [2178]],
    ]);
    // #1919's quoted examples: #5, #6 and #7 are pull requests, and are no note.
    expect(result.toRead).toEqual([
      '#1919 names #382 with a closing word in quotes, as an example or a title, so it is left ' +
        'off the list: check by hand whether it fixes it.',
      '#1919 names #401 with a closing word in quotes, as an example or a title, so it is left ' +
        'off the list: check by hand whether it fixes it.',
      '#2053 names #1926 with a closing word in quotes, as an example or a title, so it is left ' +
        'off the list: check by hand whether it fixes it.',
      '#2068 says to close #1850 only once something else is done, so it is left off the list: ' +
        'check by hand whether it is.',
      '#1989 names #1850 after a negation, so it is left off the list: check by hand that it ' +
        "isn't done.",
    ]);
    const md = format(facts(), result);
    expect(md).toContain('### After the pin');
    expect(md).toContain('- #2018 (#2148)');
    expect(md).not.toContain('Fixes #2018');
  });

  it('still flags an issue fixed before the pin that the final PR leaves out, and one past it that it closes', () => {
    const left = facts();
    left.finalPr.body = 'Fixes #1841\nFixes #2050\nFixes #2061\nFixes #1884';
    expect(check(left, REPO).problems).toEqual([
      '#2060: lane PR #2067 fixes it, but the final PR #2177 leaves it out.',
    ]);
    const past = facts();
    past.finalPr.body += '\nFixes #2018';
    expect(check(past, REPO).problems).toEqual([
      '#2018: the final PR #2177 closes it, but no lane PR merged into the Epic fixes it.',
    ]);
    // Without a pin, every lane PR counts, as before.
    const plain = { ...facts(), pastPin: [] };
    expect(check(plain, REPO).problems).toEqual([
      '#2018: lane PR #2148 fixes it, but the final PR #2177 leaves it out.',
      '#2031: lane PR #2178 fixes it, but the final PR #2177 leaves it out.',
    ]);
  });
});

describe('the lane PRs past a pin, by ancestry (the review of #2221)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const PIN = 'c'.repeat(40);
  /** GitHub: the pin dated 02:31, and which merge commits it holds. */
  function github(holds: string[]) {
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
      if (url.endsWith(`/commits/${PIN}`)) {
        return json({ commit: { committer: { date: '2026-12-22T02:31:00Z' } } });
      }
      const merge = /compare\/([0-9a-f]+)\.\.\./.exec(url)?.[1] ?? '';
      asked.push(merge.slice(0, 1));
      return json({ status: holds.includes(merge) ? 'ahead' : 'diverged' });
    });
    return asked;
  }
  const lane = (number: number, mergedAt: string, sha: string) => ({
    number,
    body: `Fixes #${number - 100}`,
    mergedAt,
    mergeCommit: { oid: sha.repeat(40) },
  });

  it('asks only of the lane PRs merged after the pin was dated, and keeps those it holds', async () => {
    // A pin pushed onto the branch is dated before it landed: #301 merged in that window is in it.
    const asked = github(['d'.repeat(40)]);
    const past = await pastPinOf(
      'skadauke',
      'redlines',
      [
        lane(300, '2026-12-22T01:00:00Z', 'a'),
        lane(301, '2026-12-22T02:40:00Z', 'd'),
        lane(302, '2026-12-22T03:09:00Z', 'e'),
        { number: 303, body: 'Fixes #203', mergedAt: '2026-12-22T04:00:00Z' },
      ],
      PIN,
    );
    expect(past).toEqual([302]);
    expect(asked).toEqual(['d', 'e']);
    // So #301's issue, left out of the final PR, stays a problem.
    expect(
      check(
        {
          epic: 1,
          lanePrs: [lane(301, '2026-12-22T02:40:00Z', 'd'), lane(302, '2026-12-22T03:09:00Z', 'e')],
          labelled: [],
          finalPr: { number: 20, body: '' },
          notes: [],
          pastPin: past,
        },
        REPO,
      ).problems,
    ).toEqual(['#201: lane PR #301 fixes it, but the final PR #20 leaves it out.']);
  });
});
