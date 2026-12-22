// @whole-tree: every test file, and the two workflows that run these
// The tests that hold the whole tree run on every change (#2195). A test that finds the files it
// holds by listing the repository's folders (every style source, every journey spec, every
// workflow) depends on files it doesn't import, so a thin run's `vitest --changed`, which follows
// imports, never picks it for a change to one of them: #2217 added the journeys' settle lint and
// #2242 a journey that broke it, each green alone, and the Epic's branch went red unseen. Such a
// test starts with a `// @whole-tree` line, and CI runs every file with that line on every pull
// request and every push to main or an Epic's branch: `ci.yml` in its thin runs, and
// `whole-tree.yml` for the changes `ci.yml` leaves out (docs, the website, Markdown). A test that
// lists only folders of its own making says so: `// @not-whole-tree: <why>`. This test fails when a
// test that lists folders has neither line, so nobody has to remember the list.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../vitest.config.ts';

const ROOT = path.join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

/** How CI finds the tests: the same words in both workflows. */
const FIND = "git grep -l -E '^// @whole-tree(:|$)' -- '*.test.ts'";
const TAG = /^\/\/ @whole-tree(:|$)/m;
const NOT = /^\/\/ @not-whole-tree: *(.*)$/m;
/** A call that lists a folder: `readdirSync`, `readdir`, `opendirSync`, `globSync`, `ls-files`. */
const LISTS = /\breaddirSync\(|\breaddir\(|\bopendirSync\(|\bglobSync\(|['"]ls-files['"]/;

const tests = execFileSync('git', ['ls-files', '*.test.ts'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

/** Each file read once: whether it lists folders itself, and what it imports by a relative path. */
const files = new Map<string, { lists: boolean; imports: string[] }>();
function fileOf(file: string) {
  let known = files.get(file);
  if (!known) {
    const text = existsSync(path.join(ROOT, file)) ? read(file) : '';
    const imports = [...text.matchAll(/from '(\.{1,2}\/[^']+)'/g)].map(([, spec]) => {
      const target = path.normalize(path.join(path.dirname(file), spec!));
      return /\.(ts|mjs|js)$/.test(target) ? target : `${target}.ts`;
    });
    known = { lists: LISTS.test(text), imports: imports.filter((f) => !f.endsWith('.test.ts')) };
    files.set(file, known);
  }
  return known;
}

/** Whether a file, or a file it imports by a relative path (other tests apart), lists folders. */
function listsFolders(file: string, seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const { lists, imports } = fileOf(file);
  return lists || imports.some((target) => listsFolders(target, seen));
}

/** Whether vitest's own `include` takes the file. */
const included = (file: string) =>
  (config.test?.include ?? []).some((glob) => path.matchesGlob(file, glob));

describe('the tests that hold the whole tree (#2195)', () => {
  it('marks every test that lists folders, by itself or through what it imports', () => {
    const unmarked = tests.filter((file) => {
      const text = read(file);
      return !TAG.test(text) && !NOT.test(text) && listsFolders(file);
    });
    expect(unmarked, 'start each with `// @whole-tree`, or `// @not-whole-tree: <why>`').toEqual(
      [],
    );
  });

  it('marks each once, with a reason for leaving it out, and only test files vitest runs', () => {
    for (const file of tests) {
      const text = read(file);
      expect(TAG.test(text) && NOT.test(text), file).toBe(false);
      if (NOT.test(text)) expect(text.match(NOT)?.[1]?.trim(), file).not.toBe('');
    }
    const marked = execFileSync('git', ['grep', '-l', '-E', '^// @whole-tree(:|$)'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((file) => file.endsWith('.ts'));
    for (const file of marked) {
      expect(file.endsWith('.test.ts') && included(file), file).toBe(true);
    }
    // The tests the thin run named by hand before the mark (#1120), and the settle lint.
    for (const file of [
      'apps/desktop/journeys/src/settle-lint.test.ts',
      'apps/desktop/src/interface-text.node.test.ts',
      'apps/desktop/src/command-permissions.node.test.ts',
      'apps/desktop/src/skills.node.test.ts',
      'apps/desktop/src/styles.node.test.ts',
      'packages/format/src/refusals.node.test.ts',
      'apps/website-embed/src/workflows.test.ts',
    ]) {
      expect(marked, file).toContain(file);
    }
  });

  it('runs them in both workflows, together covering every change', () => {
    const ci = read('.github/workflows/ci.yml');
    const tree = read('.github/workflows/whole-tree.yml');
    expect(ci).toContain(FIND);
    expect(tree).toContain(FIND);
    // The paths `ci.yml` leaves out are the ones `whole-tree.yml` runs on, for pull requests and
    // pushes alike, so that every change runs the tests in one or the other.
    /** The `paths` of an event of a workflow's `on`: the list after its first `paths:`. */
    const left = (text: string, event: string) => {
      const lines = text.slice(text.indexOf(`\n  ${event}:\n`)).split('\n');
      const from = lines.findIndex((line) => line.trim() === 'paths:');
      const globs: string[] = [];
      for (const line of lines.slice(from + 1)) {
        const glob = /^ +- '([^']+)'$/.exec(line)?.[1];
        if (!glob) break;
        globs.push(glob);
      }
      return globs;
    };
    for (const event of ['pull_request', 'push']) {
      const outside = left(ci, event)
        .filter((glob) => glob.startsWith('!'))
        .map((glob) => glob.slice(1));
      expect(outside.length, event).toBeGreaterThan(0);
      expect(left(tree, event), event).toEqual(outside);
    }
    expect(tree).toContain("branches: [main, 'epic/**']");
  });
});
