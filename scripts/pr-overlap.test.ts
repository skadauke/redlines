// @whole-tree: reads pr-overlap-fixtures/, which no trigger reruns
// Which open pull requests change the same file (#2238), from canned `gh` and `git` output:
// nothing here reads GitHub. The real patches are three pull requests' diffs of two files, as
// GitHub's files API gave them on 2026-12-22, with their three lines of context (#2168, #2243 and
// #2244); `git merge-tree` of their heads conflicted in refusals.ts for #2168 and #2243 only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  changedSpans,
  changesOf,
  closeness,
  isHot,
  parseArgs,
  printable,
  run,
} from './pr-overlap.mjs';

type File = { filename: string; status: string; previous_filename?: string; patch?: string };
type Fake = {
  number: number;
  branch: string;
  draft?: boolean;
  files: File[];
  behind?: number;
  drifted?: string[];
  mergeable?: string;
  title?: string;
};

const real = JSON.parse(
  readFileSync(new URL('./pr-overlap-fixtures/patches.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const patchOf = (pr: number, file: string) => real[String(pr)]?.[file] ?? '';

/** A patch of one changed line at each of `lines`, with three lines of context, as GitHub's are. */
const patch = (...lines: number[]) =>
  lines
    .map((at) => {
      const start = Math.max(1, at - 3);
      const before = Array.from({ length: at - start }, (_, i) => ` line ${start + i}`);
      const after = [1, 2, 3].map((i) => ` line ${at + i}`);
      const count = before.length + 1 + after.length;
      return [
        `@@ -${start},${count} +${start},${count} @@`,
        ...before,
        `-line ${at}`,
        `+line ${at}, changed`,
        ...after,
      ].join('\n');
    })
    .join('\n');

/** A `gh` that answers the branch, the list, each pull request's files and its compare. */
function fakeGh(pulls: Fake[], pageSize = 100, base = 'epic/2199') {
  const asked: string[][] = [];
  const gh = (args: string[]) => {
    asked.push(args);
    if (args[0] === 'pr' && args[1] === 'list') {
      return JSON.stringify(
        pulls.map((p) => ({
          number: p.number,
          title: p.title ?? `PR ${p.number}`,
          headRefName: p.branch,
          headRefOid: `sha${p.number}`,
          isDraft: p.draft ?? true,
          url: `https://github.com/o/r/pull/${p.number}`,
        })),
      );
    }
    const path = args[0] === 'api' ? (args.find((a) => a.startsWith('repos/')) ?? '') : '';
    if (/\/branches\//.test(path)) {
      if (path.endsWith(`/branches/${encodeURIComponent(base)}`)) return `${base}\n`;
      throw new Error('gh: Branch not found (HTTP 404)');
    }
    const compare = /\/compare\/sha(\d+)\.\.\./.exec(path);
    if (compare) {
      const pr = pulls.find((p) => p.number === Number(compare[1]))!;
      return JSON.stringify({
        ahead_by: pr.behind ?? 0,
        files: (pr.drifted ?? []).map((filename) => ({ filename })),
      });
    }
    const one = /\/pulls\/(\d+)$/.exec(path);
    if (one) {
      const pr = pulls.find((p) => p.number === Number(one[1]))!;
      return JSON.stringify({
        mergeable: pr.mergeable === undefined ? true : pr.mergeable === 'MERGEABLE',
      });
    }
    const files = /pulls\/(\d+)\/files/.exec(path);
    if (files) {
      expect(args).toContain('--paginate');
      const all = pulls.find((p) => p.number === Number(files[1]))!.files;
      // `--paginate --jq '.[] | …'` prints one object a line, page after page.
      const pages: string[] = [];
      for (let i = 0; i < all.length; i += pageSize) {
        pages.push(
          all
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

type Side = { number: number; branch: string; draft: boolean; how: string; lines: string[] };
const json = (out: { text: string }) =>
  JSON.parse(out.text) as {
    pulls: { number: number; files: number; behind: number; conflicting: boolean }[];
    pairs: {
      file: string;
      hot: boolean;
      lines: string;
      meet: string[];
      drift: boolean;
      git?: string;
      a: Side;
      b: Side;
    }[];
  };

describe('the lines a diff changes', () => {
  it('reads the changed lines, not the context around them', () => {
    // GitHub's header says 91-101; the lines changed are 94-98.
    expect(changedSpans(patchOf(2243, 'format-blocks.ts'))).toEqual([{ from: 93, to: 98 }]);
    // An insertion after line 102, with 100-102 and 103-105 as its context.
    expect(changedSpans(patchOf(2244, 'format-blocks.ts'))).toEqual([{ from: 102, to: 102 }]);
    expect(changedSpans(patch(40))).toEqual([{ from: 39, to: 40 }]);
    expect(changedSpans('@@ -7,0 +8,2 @@\n+a\n+b')).toEqual([{ from: 7, to: 7 }]);
    expect(changedSpans('@@ -0,0 +1,2 @@\n+a\n+b')).toEqual([{ from: 0, to: 0 }]);
    expect(changedSpans(undefined)).toBeNull();
  });

  it('puts an insertion as low as it could as well go, where git’s merge puts it', () => {
    // #2168 adds whole `[ … ],` entries after a `],`: they could as well go after the next `[`,
    // where #2243 changes the line after it, and git conflicts there.
    expect(changedSpans(patchOf(2168, 'refusals.ts'))).toEqual([{ from: 690, to: 690 }]);
    expect(changedSpans('@@ -1,4 +1,5 @@\n a\n+b\n b\n c\n d')).toEqual([{ from: 2, to: 2 }]);
  });

  it('calls two changes overlapping only where no unchanged line is between them', () => {
    const at = (from: number, to: number) => [{ from, to }];
    // Lines 11-12 and line 12; lines 11-12 and line 13, neighbours; an insertion after 12.
    expect(closeness(at(10, 12), at(11, 12)).lines).toBe('overlap');
    expect(closeness(at(10, 12), at(12, 13)).lines).toBe('overlap');
    expect(closeness(at(10, 12), at(12, 12)).lines).toBe('overlap');
    // One line between them: git merges it; it is near.
    expect(closeness(at(10, 12), at(13, 14)).lines).toBe('near');
    expect(closeness(at(10, 12), at(13, 14)).meet).toEqual([{ from: 10, to: 14 }]);
    expect(closeness(at(10, 12), at(15, 16)).lines).toBe('near');
    expect(closeness(at(10, 12), at(16, 17)).lines).toBe('apart');
  });

  it('agrees with git on the real patches', () => {
    const lines = (a: number, b: number, file: string) =>
      closeness(changedSpans(patchOf(a, file))!, changedSpans(patchOf(b, file))!).lines;
    // The one pair git conflicts on, and two it merges that the header spans called overlapping.
    expect(lines(2168, 2243, 'refusals.ts')).toBe('overlap');
    expect(lines(2243, 2244, 'refusals.ts')).toBe('apart');
    expect(lines(2243, 2244, 'format-blocks.ts')).toBe('apart');
    // Two changes five lines apart, each with three lines of context: their hunks' headers meet.
    expect(closeness(changedSpans(patch(20))!, changedSpans(patch(26))!).lines).toBe('apart');
  });

  it('knows the hot files, and every file under a split one', () => {
    expect(isHot('docs/design.md')).toBe(true);
    expect(isHot('docs/design/tables.md')).toBe(true);
    expect(isHot('packages/format/src/widen/quote.ts')).toBe(true);
    expect(isHot('packages/format/src/widen.test.ts')).toBe(false);
    // Every package's and plugin's export list, and only at that depth.
    expect(isHot('packages/collab/src/index.ts')).toBe(true);
    expect(isHot('plugins/review/src/index.ts')).toBe(true);
    expect(isHot('packages/format/src/sub/index.ts')).toBe(false);
    // Changed by many, but where no re-merge conflicted.
    expect(isHot('docs/format.md')).toBe(false);
  });
});

describe('what a pull request changes', () => {
  it('is a deleted file whole, a renamed one by its changes at its old path', () => {
    const changes = changesOf([
      { filename: 'gone.ts', status: 'removed', patch: '@@ -1,3 +0,0 @@\n-a\n-b\n-c' },
      {
        filename: 'new-name.ts',
        previous_filename: 'old-name.ts',
        status: 'renamed',
        patch: patch(5),
      },
      { filename: 'moved.ts', previous_filename: 'was.ts', status: 'renamed' },
      { filename: 'big.ts', status: 'modified' },
    ]);
    expect(changes.get('gone.ts')?.how).toBe('deleted');
    expect(changes.get('gone.ts')?.spans[0]?.to).toBe(Number.POSITIVE_INFINITY);
    expect(changes.get('old-name.ts')).toEqual({
      spans: [{ from: 4, to: 5 }],
      how: 'renamed to new-name.ts',
    });
    expect(changes.get('new-name.ts')?.how).toBe('renamed from old-name.ts');
    // A rename alone changes no line: git carries the other side's edits to the new path.
    expect(changes.get('was.ts')?.spans).toEqual([]);
    expect(changes.get('big.ts')?.how).toBe('changed (no diff text)');
  });
});

describe('the pairs', () => {
  const pulls: Fake[] = [
    {
      number: 11,
      branch: 'e2199-m1-quote',
      behind: 56,
      drifted: ['packages/format/src/widen.ts'],
      mergeable: 'CONFLICTING',
      files: [
        { filename: 'packages/format/src/widen.ts', status: 'modified', patch: patch(100, 103) },
        { filename: 'plugins/find/src/find.ts', status: 'modified', patch: patch(5) },
        { filename: 'docs/old.md', status: 'removed', patch: '@@ -1,2 +0,0 @@\n-a\n-b' },
        { filename: 'docs/format.md', status: 'modified', patch: patch(40) },
      ],
    },
    {
      number: 12,
      branch: 'e2199-m2-table',
      draft: false,
      files: [
        { filename: 'packages/format/src/widen.ts', status: 'modified', patch: patch(104) },
        { filename: 'plugins/find/src/find.ts', status: 'modified', patch: patch(300) },
        { filename: 'docs/old.md', status: 'modified', patch: patch(2) },
        { filename: 'docs/format.md', status: 'modified', patch: patch(42) },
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
          patch: patch(8),
        },
      ],
    },
  ];

  it('lists each pair on the same file, hot first, then the closest', () => {
    const { gh } = fakeGh(pulls);
    const out = run(['--base', 'epic/2199', '--repo', 'o/r', '--json'], gh);
    expect(out.code).toBe(0);
    const pairs = json(out).pairs.map((p) => [p.file, p.a.number, p.b.number, p.hot, p.lines]);
    expect(pairs).toEqual([
      ['packages/format/src/widen.ts', 11, 12, true, 'overlap'],
      ['docs/old.md', 11, 12, false, 'overlap'],
      ['docs/format.md', 11, 12, false, 'near'],
      ['plugins/find/src/find.ts', 11, 13, false, 'near'],
      ['plugins/find/src/find.ts', 11, 12, false, 'apart'],
      ['plugins/find/src/find.ts', 12, 13, false, 'apart'],
    ]);
    const [widen, old] = json(out).pairs;
    expect(widen?.meet).toEqual(['103-104']);
    expect(widen?.a).toMatchObject({ branch: 'e2199-m1-quote', lines: ['100', '103'] });
    expect(widen?.b).toMatchObject({ branch: 'e2199-m2-table', draft: false, lines: ['104'] });
    // The base changed widen.ts since #11 branched off: its numbers may not line up.
    expect(widen?.drift).toBe(true);
    expect(old?.drift).toBe(false);
    // A deleted file meets every change to it.
    expect(old?.a.how).toBe('deleted');
    expect(old?.meet).toEqual(['the whole file']);
    expect(json(out).pulls[0]).toMatchObject({ number: 11, behind: 56, conflicting: true });
  });

  it('says it in words, and fails on a hot file only where the lines come near', () => {
    const { gh } = fakeGh(pulls);
    const out = run(['--base', 'epic/2199', '--repo', 'o/r'], gh);
    expect(out.code).toBe(0);
    expect(out.text.split('\n').slice(0, 10)).toEqual([
      '3 open pull requests against epic/2199; 6 pairs change the same file (1 a hot file): 2 overlap, 2 near, 2 apart.',
      '',
      '#11 e2199-m1-quote (draft): 56 behind the base, CONFLICTS with it now',
      '#12 e2199-m2-table (ready): 0 behind the base, merges with it now',
      '#13 e2199-m3-rename (draft): 0 behind the base, merges with it now',
      '',
      'HOT packages/format/src/widen.ts: OVERLAP at 103-104; the base changed this file since one branched off: numbers may not line up',
      '  #11 e2199-m1-quote (draft): changed, lines 100, 103',
      '  #12 e2199-m2-table (ready): changed, lines 104',
      '',
    ]);
    expect(out.text).toContain(
      'plugins/find/src/find.ts: near (within 3 lines) at 5-8\n  #11 e2199-m1-quote (draft): changed, lines 5\n  #13 e2199-m3-rename (draft): renamed to plugins/find/src/search.ts, lines 8',
    );
    expect(run(['--base', 'epic/2199', '--repo', 'o/r', '--fail-on-hot'], gh).code).toBe(1);
    // A hot file both change, far apart: no failure.
    const apart = fakeGh([
      {
        number: 1,
        branch: 'a',
        files: [{ filename: 'docs/design.md', status: 'modified', patch: patch(10) }],
      },
      {
        number: 2,
        branch: 'b',
        files: [{ filename: 'docs/design.md', status: 'modified', patch: patch(900) }],
      },
    ]);
    expect(run(['--base', 'epic/2199', '--repo', 'o/r', '--fail-on-hot'], apart.gh).code).toBe(0);
  });

  it('prints no control character from GitHub', () => {
    const { gh } = fakeGh([
      {
        number: 1,
        branch: 'ev\u001b]0;PWNED\u0007il\u001b[2J',
        files: [{ filename: 'a\u001b[31m.ts', status: 'modified', patch: patch(3) }],
      },
      {
        number: 2,
        branch: 'b',
        files: [{ filename: 'a\u001b[31m.ts', status: 'modified', patch: patch(3) }],
      },
    ]);
    const text = run(['--base', 'epic/2199', '--repo', 'o/r'], gh).text;
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
    expect(text).toContain('#1 ev?]0;PWNED?il?[2J (draft)');
    expect(printable('a\u009bb\nc')).toBe('a?b?c');
  });

  it('stops on a base that is no branch', () => {
    const { gh } = fakeGh(pulls);
    expect(() => run(['--base', 'epic/none', '--repo', 'o/r'], gh)).toThrow(
      'epic/none is no branch of o/r',
    );
  });

  it('reads all of a pull request with 300 files, from the paged API', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      filename: `packages/x/src/f${i}.ts`,
      status: 'modified',
      patch: patch(1),
    }));
    const { gh, asked } = fakeGh([
      { number: 21, branch: 'e2199-m4-big', files: many },
      {
        number: 22,
        branch: 'e2199-m5-small',
        files: [{ filename: 'packages/x/src/f299.ts', status: 'modified', patch: patch(1) }],
      },
    ]);
    const out = json(run(['--base', 'epic/2199', '--repo', 'o/r', '--json'], gh));
    expect(out.pulls.find((p) => p.number === 21)?.files).toBe(300);
    expect(out.pairs.map((p) => p.file)).toEqual(['packages/x/src/f299.ts']);
    // Never `gh pr view --json files`, which stops at 100.
    expect(asked.some((a) => a[0] === 'pr' && a[1] === 'view')).toBe(false);
  });

  it('asks git with --verify, and says where a merge of the two heads conflicts', () => {
    const { gh } = fakeGh(pulls);
    const asked: string[][] = [];
    const git = (args: string[]) => {
      asked.push(args);
      if (args[0] === 'fetch') return { status: 0, out: '' };
      const [a, b] = args.slice(-2);
      // #11 and #12 conflict in widen.ts only; every other merge is clean.
      if (a === 'sha11' && b === 'sha12') {
        return { status: 1, out: 'tree\npackages/format/src/widen.ts\n' };
      }
      return { status: 0, out: 'tree\n' };
    };
    const out = json(run(['--base', 'epic/2199', '--repo', 'o/r', '--json', '--verify'], gh, git));
    expect(out.pairs.map((p) => [p.file, p.a.number, p.b.number, p.git])).toEqual([
      ['packages/format/src/widen.ts', 11, 12, 'conflict'],
      ['docs/old.md', 11, 12, 'clean'],
      ['docs/format.md', 11, 12, 'clean'],
      ['plugins/find/src/find.ts', 11, 13, 'clean'],
      ['plugins/find/src/find.ts', 11, 12, 'clean'],
      ['plugins/find/src/find.ts', 12, 13, 'clean'],
    ]);
    // Each head fetched once, and each pair of heads merged once.
    expect(asked.filter((a) => a[0] === 'fetch')).toHaveLength(3);
    expect(asked.filter((a) => a[0] === 'merge-tree')).toHaveLength(3);
  });

  it('asks for a base, and takes more hot files', () => {
    expect(() => parseArgs([])).toThrow('--base');
    expect(() => parseArgs(['--base'])).toThrow('needs a value');
    expect(parseArgs(['--base', 'main', '--hot', 'x.ts']).hot).toContain('x.ts');
    expect(parseArgs(['--base', 'main', '--verify']).verify).toBe(true);
  });
});
