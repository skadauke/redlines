// Which open pull requests change the same file (#2238), from canned `gh` output: nothing here
// reads GitHub.
import { describe, expect, it } from 'vitest';
import { changesOf, hunkRanges, isHot, meeting, parseArgs, run } from './pr-overlap.mjs';

type File = { filename: string; status: string; previous_filename?: string; patch?: string };

/** A patch with one hunk per `[start, count]` of the base file. */
const patch = (...hunks: [number, number][]) =>
  hunks.map(([start, count]) => `@@ -${start},${count} +${start},${count} @@ x\n-a\n+b`).join('\n');

/** A `gh` that answers the list and each pull request's files, and records what it was asked. */
function fakeGh(
  pulls: { number: number; branch: string; draft?: boolean; files: File[] }[],
  pageSize = 100,
) {
  const asked: string[][] = [];
  const gh = (args: string[]) => {
    asked.push(args);
    if (args[0] === 'pr' && args[1] === 'list') {
      return JSON.stringify(
        pulls.map((p) => ({
          number: p.number,
          title: `PR ${p.number}`,
          headRefName: p.branch,
          isDraft: p.draft ?? true,
          url: `https://github.com/o/r/pull/${p.number}`,
        })),
      );
    }
    if (args[0] === 'api') {
      const number = Number(/pulls\/(\d+)\/files/.exec(args[2] ?? '')?.[1]);
      expect(args).toContain('--paginate');
      const files = pulls.find((p) => p.number === number)!.files;
      // `--paginate --jq '.[] | …'` prints one object a line, page after page.
      const pages: string[] = [];
      for (let i = 0; i < files.length; i += pageSize) {
        pages.push(
          files
            .slice(i, i + pageSize)
            .map((f) => JSON.stringify(f))
            .join('\n'),
        );
      }
      return pages.join('\n') + '\n';
    }
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  return { gh, asked };
}

const json = (out: { text: string }) =>
  JSON.parse(out.text) as {
    pulls: { number: number; files: number }[];
    pairs: {
      file: string;
      hot: boolean;
      lines: string;
      meet: string[];
      a: { number: number; branch: string; draft: boolean; how: string; lines: string[] };
      b: { number: number; branch: string; draft: boolean; how: string; lines: string[] };
    }[];
  };

describe('the hunks', () => {
  it('reads the base side of each hunk, and an addition as the line it follows', () => {
    expect(
      hunkRanges('@@ -10,3 +10,4 @@ f\n x\n@@ -40 +41 @@\n-a\n+b\n@@ -0,0 +1,2 @@\n+n'),
    ).toEqual([
      { from: 10, to: 12 },
      { from: 40, to: 40 },
      { from: 1, to: 1 },
    ]);
    expect(hunkRanges('@@ -7,0 +8,2 @@\n+a\n+b')).toEqual([{ from: 7, to: 7 }]);
    expect(hunkRanges(undefined)).toBeNull();
  });

  it('meets where ranges overlap or touch, and not a line further', () => {
    expect(meeting([{ from: 10, to: 12 }], [{ from: 12, to: 20 }])).toEqual([{ from: 10, to: 20 }]);
    expect(meeting([{ from: 10, to: 12 }], [{ from: 13, to: 20 }])).toEqual([{ from: 10, to: 20 }]);
    expect(meeting([{ from: 10, to: 12 }], [{ from: 14, to: 20 }])).toEqual([]);
  });

  it('knows the hot files, and every file under a split one', () => {
    expect(isHot('docs/design.md')).toBe(true);
    expect(isHot('docs/design/tables.md')).toBe(true);
    expect(isHot('packages/format/src/widen/quote.ts')).toBe(true);
    expect(isHot('packages/format/src/widen.test.ts')).toBe(false);
    // Every package's export list, and only at that depth.
    expect(isHot('packages/collab/src/index.ts')).toBe(true);
    expect(isHot('packages/format/src/sub/index.ts')).toBe(false);
  });
});

describe('what a pull request changes', () => {
  it('is a deleted file whole, a renamed one by both paths, and a diff with no text whole', () => {
    const changes = changesOf([
      { filename: 'gone.ts', status: 'removed', patch: '@@ -1,3 +0,0 @@\n-a\n-b\n-c' },
      {
        filename: 'new-name.ts',
        previous_filename: 'old-name.ts',
        status: 'renamed',
        patch: patch([5, 2]),
      },
      { filename: 'big.ts', status: 'modified' },
    ]);
    expect(changes.get('gone.ts')?.how).toBe('deleted');
    expect(changes.get('gone.ts')?.ranges[0]?.to).toBe(Number.POSITIVE_INFINITY);
    expect(changes.get('old-name.ts')).toEqual({
      ranges: [{ from: 5, to: 6 }],
      how: 'renamed to new-name.ts',
    });
    expect(changes.get('new-name.ts')?.how).toBe('renamed from old-name.ts');
    expect(changes.get('big.ts')?.how).toBe('changed (no diff text)');
  });
});

describe('the pairs', () => {
  const pulls = [
    {
      number: 11,
      branch: 'e2199-m1-quote',
      files: [
        { filename: 'packages/format/src/widen.ts', status: 'modified', patch: patch([100, 10]) },
        { filename: 'plugins/find/src/find.ts', status: 'modified', patch: patch([5, 2]) },
        { filename: 'docs/old.md', status: 'removed', patch: '@@ -1,2 +0,0 @@\n-a\n-b' },
      ],
    },
    {
      number: 12,
      branch: 'e2199-m2-table',
      draft: false,
      files: [
        { filename: 'packages/format/src/widen.ts', status: 'modified', patch: patch([105, 3]) },
        { filename: 'plugins/find/src/find.ts', status: 'modified', patch: patch([300, 4]) },
        { filename: 'docs/old.md', status: 'modified', patch: patch([2, 1]) },
      ],
    },
    {
      number: 13,
      branch: 'e2199-m3-rename',
      files: [
        {
          filename: 'plugins/find/src/search.ts',
          previous_filename: 'plugins/find/src/find.ts',
          status: 'renamed',
          patch: patch([400, 1]),
        },
      ],
    },
  ];

  it('lists each pair on the same file, hot first, with lanes, drafts and whether lines meet', () => {
    const { gh } = fakeGh(pulls);
    const out = run(['--base', 'epic/2199', '--repo', 'o/r', '--json'], gh);
    expect(out.code).toBe(0);
    const pairs = json(out).pairs.map((p) => [p.file, p.a.number, p.b.number, p.hot, p.lines]);
    expect(pairs).toEqual([
      ['packages/format/src/widen.ts', 11, 12, true, 'overlap'],
      ['docs/old.md', 11, 12, false, 'overlap'],
      ['plugins/find/src/find.ts', 11, 12, false, 'same file'],
      ['plugins/find/src/find.ts', 11, 13, false, 'same file'],
      ['plugins/find/src/find.ts', 12, 13, false, 'same file'],
    ]);
    const [widen, old] = json(out).pairs;
    expect(widen?.meet).toEqual(['100-109']);
    expect(widen?.a).toMatchObject({ branch: 'e2199-m1-quote', draft: true, lines: ['100-109'] });
    expect(widen?.b).toMatchObject({ branch: 'e2199-m2-table', draft: false, lines: ['105-107'] });
    // A deleted file meets every change to it.
    expect(old?.a.how).toBe('deleted');
    expect(old?.meet).toEqual(['the whole file']);
  });

  it('says it in words, and fails on a hot file only when asked', () => {
    const { gh } = fakeGh(pulls);
    const out = run(['--base', 'epic/2199', '--repo', 'o/r'], gh);
    expect(out.code).toBe(0);
    expect(out.text.split('\n').slice(0, 5)).toEqual([
      '3 open pull requests against epic/2199; 5 pairs change the same file, 1 of them a hot file.',
      '',
      'HOT packages/format/src/widen.ts: lines meet at 100-109',
      '  #11 e2199-m1-quote (draft): changed, lines 100-109',
      '  #12 e2199-m2-table (ready): changed, lines 105-107',
    ]);
    expect(out.text).toContain(
      'plugins/find/src/find.ts: the same file, lines apart\n  #11 e2199-m1-quote (draft): changed, lines 5-6\n  #13 e2199-m3-rename (draft): renamed to plugins/find/src/search.ts, lines 400',
    );
    expect(run(['--base', 'epic/2199', '--repo', 'o/r', '--fail-on-hot'], gh).code).toBe(1);
    const cold = fakeGh(pulls.slice(1));
    expect(run(['--base', 'epic/2199', '--repo', 'o/r', '--fail-on-hot'], cold.gh).code).toBe(0);
  });

  it('reads all of a pull request with 300 files, from the paged API', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      filename: `packages/x/src/f${i}.ts`,
      status: 'modified',
      patch: patch([1, 1]),
    }));
    const { gh, asked } = fakeGh([
      { number: 21, branch: 'e2199-m4-big', files: many },
      {
        number: 22,
        branch: 'e2199-m5-small',
        files: [{ filename: 'packages/x/src/f299.ts', status: 'modified', patch: patch([1, 1]) }],
      },
    ]);
    const out = json(run(['--base', 'epic/2199', '--repo', 'o/r', '--json'], gh));
    expect(out.pulls.find((p) => p.number === 21)?.files).toBe(300);
    expect(out.pairs.map((p) => p.file)).toEqual(['packages/x/src/f299.ts']);
    // Never `gh pr view --json files`, which stops at 100.
    expect(asked.some((a) => a[0] === 'pr' && a[1] === 'view')).toBe(false);
  });

  it('asks for a base, and takes more hot files', () => {
    expect(() => parseArgs([])).toThrow('--base');
    expect(() => parseArgs(['--base'])).toThrow('needs a value');
    expect(parseArgs(['--base', 'main', '--hot', 'x.ts']).hot).toContain('x.ts');
  });
});
