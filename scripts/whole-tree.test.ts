// @whole-tree: every test file, and the two workflows that run these
// The tests that hold the whole tree run on every change (#2195). A test that finds the files it
// holds by listing the repository's folders (every style source, every journey spec, every
// workflow), or that reads a file from outside its own sources (a Rust file, `docs/format.md`,
// another package's code), depends on files it doesn't import, so a thin run's `vitest --changed`,
// which follows imports, never picks it for a change to one of them: #2217 added the journeys'
// settle lint and #2242 a journey that broke it, each green alone, and the Epic's branch went red
// unseen. Such a test starts with a `// @whole-tree` line, and CI runs every file with that line on
// every pull request and every push to main or an Epic's branch: `ci.yml` in its thin runs, and
// `whole-tree.yml` for the changes `ci.yml` leaves out (docs, the website, Markdown). A test that
// needn't says why: `// @not-whole-tree: <why>`. This test fails when a test that lists folders or
// reads outside its sources has neither line, so nobody has to remember the list.
//
// Two kinds of read need no mark, since `--changed` reruns for them by itself:
// - an import of code (a `?raw` import is counted as a read: tried, `--changed` followed
//   `src/sample.md?raw` to its importers but not `install.html?raw`);
// - a file in a `fixtures/` folder, which `forceRerunTriggers` makes rerun every test.
// And `ci.yml` must not leave out what they read: it brings back the Markdown under `src/` and
// `fixtures/` that its `!**/*.md` would skip.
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
/** A call that reads a file, or asks after one. */
const READS = /\breadFileSync\(|\breadFile\(|\bcreateReadStream\(|\bstatSync\(|\bexistsSync\(/;
/** A call that runs a program, which may read the tree (`python3 scripts/build-quicklook`). */
const RUNS = /(?<![.\w])(?:spawnSync|execFileSync|execSync|spawn|execFile|exec)\(/;
/** What a path in the tree is taken from: the file's own place, or the working folder. */
const ANCHOR = /import\.meta\.(?:url|dirname)\b|\b__dirname\b|\bprocess\.cwd\(\)/;
/** A path's text: relative (`./a.css`, `../x`), or one or more names with an extension or a slash. */
const PATHLIKE =
  /^(?:\.{1,2}(?:\/|$)|[\w@$.{}-]+\/[\w@$.{}/-]*|[\w-]+\.(?:ts|mjs|js|css|json|md|qmd|html|rs|py|toml|ya?ml|txt|svg|png))/;
/** A fixture's path, which `forceRerunTriggers` reruns every test for. */
const FIXTURE = /(^|\/)fixtures(\/|$)/;

/**
 * The folder of a file's own sources: the nearest `src` above it, or its own folder. A read that
 * climbs out of it reads what no import of the file follows.
 */
function sourcesOf(file: string) {
  for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) {
    if (path.basename(dir) === 'src') return dir;
  }
  return path.dirname(file);
}

/**
 * Whether a file's text reads outside its sources: it reads a file, and a path in it climbs out
 * of them (`'../../../docs/format.md'`, `'..', '..', 'src-tauri'`, `new URL('../x', …)`, an
 * import's `'../../x.html?raw'`). An import of code isn't one, and a fixture's path isn't either.
 */
function readsOutside(file: string, text: string) {
  if (!READS.test(text) && !/\?raw'/.test(text)) return false;
  const code = text.replace(/(?:\bfrom|\bimport\()\s*'[^'?]*'/g, '');
  const up = path.relative(path.dirname(file), sourcesOf(file)).split(path.sep).filter(Boolean);
  const climbs = [
    ...[...code.matchAll(/['"`]((?:\.\.\/)+)([^'"`]*)/g)]
      .filter(([, , rest]) => !FIXTURE.test(rest!))
      .map(([, dots]) => dots!.length / 3),
    ...[...code.matchAll(/(?:['"]\.\.['"]\s*,\s*)+/g)].map(([run]) => run.match(/\.\./g)!.length),
  ];
  return climbs.some((count) => count > up.length);
}

/**
 * Whether a file's text reads the tree beside its imports, wherever in the tree (#2269's second
 * look: `tabs.node.test.ts` reads its own folder's `preferences.css`, which `--changed` never
 * follows): it reads a file or runs a program, and names a path, relative or from its own place
 * or the working folder. An import of code isn't one, and a fixture's path isn't either.
 */
function readsTree(file: string, text: string) {
  if (readsOutside(file, text)) return true;
  if (/\?raw'/.test(text.replace(/'[^']*\.(?:md|css)\?raw'/g, ''))) return true;
  if (!READS.test(text) && !RUNS.test(text)) return false;
  const lines = text.replace(/(?:\bfrom|\bimport\(?)\s*'[^']*'/g, '').split('\n');
  // The paths on a line that reads, runs or takes a place (and the line after, for a call that
  // wraps): a path elsewhere in the file is a test's data, not what it reads.
  const near = lines.flatMap((line, n) =>
    READS.test(line) || RUNS.test(line) || ANCHOR.test(line) ? [line, lines[n + 1] ?? ''] : [],
  );
  return near.some((line) =>
    [...line.matchAll(/'([^'\n]*)'|`([^`\n]*)`/g)]
      .map(([, quoted, template]) => quoted ?? template ?? '')
      .some((path) => PATHLIKE.test(path) && !FIXTURE.test(path) && !/^[a-z]+:\/\//.test(path)),
  );
}

const tests = execFileSync('git', ['ls-files', '*.test.ts'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

/** What a file imports by a relative path: `from '…'`, a bare `import '…'` and an `import('…')`. */
function importsOf(file: string, text: string) {
  return [...text.matchAll(/(?:\bfrom|\bimport\(?)\s*'(\.{1,2}\/[^'?]+)'/g)]
    .map(([, spec]) => {
      const target = path.normalize(path.join(path.dirname(file), spec!));
      return /\.(ts|mjs|js)$/.test(target) ? target : `${target}.ts`;
    })
    .filter((f) => /\.(ts|mjs|js)$/.test(f) && !f.endsWith('.test.ts'));
}

/** Each file read once: whether it lists folders or reads outside its sources itself, and what it
 * imports by a relative path. */
const files = new Map<string, { lists: boolean; imports: string[] }>();
function fileOf(file: string) {
  let known = files.get(file);
  if (!known) {
    const text = existsSync(path.join(ROOT, file)) ? read(file) : '';
    const imports = importsOf(file, text);
    known = {
      lists: LISTS.test(text) || readsTree(file, text),
      imports,
    };
    files.set(file, known);
  }
  return known;
}

/** Whether a file, or a file it imports by a relative path (other tests apart), lists folders or
 * reads outside its sources. */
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
  it('marks every test that lists folders or reads outside its sources, itself or through what it imports', () => {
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

  it('finds a read outside the sources, and leaves imports and fixtures alone', () => {
    const at = 'apps/desktop/src/demo.node.test.ts';
    const reads = (text: string, file = at) => readsOutside(file, `readFileSync(x);\n${text}`);
    expect(reads("const top = join(import.meta.dirname, '../../../');")).toBe(true);
    expect(reads("new URL('../src-tauri/src/pdf.rs', import.meta.url)")).toBe(true);
    expect(reads("join(dir, '..', 'scripts', 'a.ts')")).toBe(true);
    const deep = 'packages/format/src/blocks/a.test.ts';
    expect(reads("join(dir, '..', 'fixtures')", deep)).toBe(false);
    expect(reads("join(dir, '..', '..', 'README.md')", deep)).toBe(true);
    // Within the sources, an import (`?raw` too), a fixture, or no read at all: no mark.
    expect(reads("const a = '../shared/zip.ts';", 'packages/word/src/export/a.test.ts')).toBe(
      false,
    );
    expect(readsOutside(at, "import x from '../../install.html?raw';")).toBe(true);
    expect(readsOutside(at, "import x from '../../install.ts';")).toBe(false);
    expect(reads('`../../../packages/format/src/fixtures/${name}`')).toBe(false);
    expect(readsOutside(at, "const top = '../../../';")).toBe(false);
  });

  it('finds a read or a run of any file it does not import, in its own folder too', () => {
    const at = 'apps/desktop/src/preferences/tabs.node.test.ts';
    // #2269's second look: a stylesheet beside the test, and a script run by python.
    expect(
      readsTree(at, "readFileSync(new URL('./preferences.css', import.meta.url), 'utf8')"),
    ).toBe(true);
    expect(
      readsTree(
        at,
        "spawnSync('python3', [join(import.meta.dirname, '../../scripts/build-quicklook')])",
      ),
    ).toBe(true);
    expect(readsTree(at, "readFileSync(join(process.cwd(), 'docs/format.md'))")).toBe(true);
    expect(readsTree(at, "import text from './question.html?raw';")).toBe(true);
    // An import of code, a Markdown or CSS `?raw` (which `--changed` follows), a fixture, a read
    // of a path made at run time, and a regex's `exec(`: none.
    expect(readsTree(at, "import { a } from './a.ts';\nimport css from './a.css?raw';")).toBe(
      false,
    );
    expect(readsTree(at, "readFileSync(new URL('./fixtures/a.md', import.meta.url))")).toBe(false);
    expect(readsTree(at, 'readFileSync(path)')).toBe(false);
    expect(readsTree(at, "/a/.exec('./x.css')")).toBe(false);
  });

  it('follows every kind of import, bare and dynamic too', () => {
    expect(
      importsOf(
        'packages/a/src/x.test.ts',
        "import { a } from './a.ts';\nimport './b.ts';\nconst c = await import('../c.ts');\nimport('./d');",
      ),
    ).toEqual([
      'packages/a/src/a.ts',
      'packages/a/src/b.ts',
      'packages/a/c.ts',
      'packages/a/src/d.ts',
    ]);
  });

  it('runs a fixture or a Markdown file that code reads, which CI leaves out by itself', () => {
    expect(config.test?.forceRerunTriggers).toContain('**/fixtures/**');
    const ci = read('.github/workflows/ci.yml');
    /** The globs of `ci.yml`'s `paths` that bring files back after `!**\/*.md`. */
    const back = ['**/src/**/*.md', '**/fixtures/**'];
    for (const glob of back) expect(ci.split(`      - '${glob}'`).length - 1, glob).toBe(2);
    const markdown = execFileSync('git', ['ls-files', '*.md'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((file) => /(^|\/)(src|fixtures)\//.test(file) && !file.startsWith('website/'));
    expect(markdown.length).toBeGreaterThan(0);
    for (const file of markdown) {
      expect(
        back.some((glob) => path.matchesGlob(file, glob)),
        file,
      ).toBe(true);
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
