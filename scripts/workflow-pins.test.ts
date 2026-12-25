// @whole-tree: every YAML file under .github
// Every action a workflow uses is pinned to a commit (`owner/repo@<40 hex> # vX.Y.Z`), as
// release.yml's were first: a tag or a branch can be moved to other code, a commit can't. A local
// action or workflow (`./...`) is this repository's own, at the commit being run. Every YAML file
// under .github is read: the workflows, the drafts and any action, wherever it sits.
//
// The files are read line by line (the root has no YAML parser among its dependencies), and a
// `uses:` written in any way this reading doesn't take apart as `ref # comment` on its own line
// fails: a quoted key, a value on the next line, a block scalar, an alias.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const github = path.join(import.meta.dirname, '../.github');

/** Whether a file's name is a YAML file's, whatever the extension's case. */
const isYaml = (name: string): boolean => /\.ya?ml$/i.test(name);

/** Every YAML file under `folder`, by its path from `folder`. */
function yamlFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(isYaml).sort();
}

/**
 * A `uses:`: its line, its value, what follows the value, and how it is written: on its key's line,
 * below it, or as a key this reading doesn't take apart (an explicit `? ` key, an escape in a
 * quoted key), which could be `uses` and so fails.
 */
type Use = { line: number; ref: string; rest: string; shape: 'line' | 'below' | 'key' };

/**
 * Each `uses:` of a YAML text, quoted key or not: its line number, the value as written (the next
 * lines' too, when the value starts on them or is a block scalar) and what follows it on its line.
 */
function usesOf(text: string): Use[] {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, index): Use[] => {
    if (/^\s*#/.test(line)) return [];
    const explicit = /^\s*(?:-\s+)?\?(?:\s|$)/.test(line);
    const escaped = /(?:^|[\s{,[-])"(?:[^"\\]|\\.)*\\(?:[^"\\]|\\.)*"\s*:(?=\s|$)/.test(line);
    if (explicit || escaped) return [{ line: index + 1, ref: line.trim(), rest: '', shape: 'key' }];
    const match = /(?:^|[\s{,[-])(["']?)uses\1\s*:(?=\s|$)(.*)$/.exec(line);
    if (!match) return [];
    const after = (match[2] ?? '').trim();
    // A value on the lines below (none here, or a block scalar's `|` or `>`): all of them, as one
    // value that is never a plain pin, so it fails below.
    if (after === '' || after.startsWith('#') || /^[|>]/.test(after)) {
      const indent = /^\s*/.exec(line)?.[0].length ?? 0;
      const below: string[] = [];
      for (const next of lines.slice(index + 1)) {
        if (next.trim() === '') continue;
        if ((/^\s*/.exec(next)?.[0].length ?? 0) <= indent) break;
        below.push(next.trim());
      }
      return [
        { line: index + 1, ref: `${after} ${below.join(' ')}`.trim(), rest: '', shape: 'below' },
      ];
    }
    const quoted = /^(["'])(.*?)\1(.*)$/.exec(after);
    const value = quoted ? (quoted[2] ?? '') : (/^[^\s,}\]]*/.exec(after)?.[0] ?? '');
    const rest = quoted ? (quoted[3] ?? '') : after.slice(value.length);
    return [{ line: index + 1, ref: value, rest, shape: 'line' }];
  });
}

/** Why a `uses:` isn't pinned, or null when it is: local, or a commit with its version beside it. */
function unpinned({ ref, rest, shape }: Use): string | null {
  if (shape === 'below') return 'not on the line of its key';
  if (shape === 'key') return 'a key this reading does not take apart';
  if (ref.startsWith('./')) return null;
  if (!/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/.test(ref)) return 'not pinned to a commit';
  if (!/(^|\s)#\s*\S/.test(rest)) return 'no comment naming the version it is';
  return null;
}

describe('workflow pins', () => {
  it('reads every kind of reference a workflow can write', () => {
    const sha = '3d3c42e5aac5ba805825da76410c181273ba90b1';
    const pin = 'not pinned to a commit';
    const below = 'not on the line of its key';
    const key = 'a key this reading does not take apart';
    const rows: [string, string | null][] = [
      [`      - uses: actions/checkout@${sha} # v7.0.1`, null],
      [`        uses: actions/deploy-pages@${sha} # v5.0.1`, null],
      [`      - uses: quarto-dev/quarto-actions/setup@${sha} # v2.2.0`, null],
      [`      - uses: "actions/checkout@${sha}" # v7.0.1`, null],
      [`      - uses: 'actions/checkout@${sha}' # v7.0.1`, null],
      [`      - { uses: actions/checkout@${sha} } # v7.0.1`, null],
      [`      - "uses": actions/checkout@${sha} # v7.0.1`, null],
      [`      - 'uses': "actions/checkout@${sha}" # v7.0.1`, null],
      ['    uses: ./.github/workflows/journeys.yml', null],
      ['      - uses: ./.github/actions/setup', null],
      ['      - uses: actions/checkout@v7', pin],
      ['      - "uses": actions/checkout@v7', pin],
      ["      - 'uses': actions/checkout@v7 # v7", pin],
      ['      - {"uses": actions/checkout@v7}', pin],
      ['      - uses: dtolnay/rust-toolchain@stable', pin],
      ['      - uses: actions/checkout@3d3c42e', pin],
      ['      - uses: actions/checkout', pin],
      [`      - uses: actions/checkout@${sha.toUpperCase()} # v7`, pin],
      [`      - uses: actions/checkout@${sha}0 # v7`, pin],
      ['      - uses: docker://alpine:3', pin],
      ['      - uses: *checkout', pin],
      ['      - uses: owner/repo/.github/workflows/x.yml@main', pin],
      // A value on the next line, plain or as a block scalar: never taken for a pin.
      ['      - uses:\n          actions/checkout@v7', below],
      [`      - uses:\n          actions/checkout@${sha}`, below],
      [`      - uses: # v7.0.1\n          actions/checkout@${sha}`, below],
      [`      - uses: >-\n          actions/checkout@${sha}`, below],
      [`      - uses: |\n          actions/checkout@${sha}\n      - run: x`, below],
      [`      - "uses":\n          "actions/checkout@${sha}"`, below],
      [`      - uses: actions/checkout@${sha}`, 'no comment naming the version it is'],
      // Lines that end in a carriage return, as a file saved with CRLF has them.
      [`      - uses: actions/checkout@${sha} # v7.0.1\r\n      - run: x\r`, null],
      ['      - uses: actions/checkout@v7\r\n', pin],
      ['      - uses:\r\n          actions/checkout@v7\r\n', below],
      // A key written with an escape, or as an explicit `? ` key: it could be `uses`.
      ['      - "u\\x73es": actions/checkout@v7', key],
      [`      - "\\u0075ses": actions/checkout@${sha} # v7.0.1`, key],
      ['      - ? uses\n        : actions/checkout@v7', key],
      ['      ? uses', key],
    ];
    for (const [text, why] of rows) {
      const found = usesOf(text);
      expect(found, text).toHaveLength(1);
      expect(unpinned(found[0]!), text).toBe(why);
    }
    // Not a `uses:`: a permission, a comment, a key that only ends in "uses".
    expect(
      usesOf('      statuses: read\n  # - uses: actions/checkout@v7\n      excuses: none'),
    ).toEqual([]);
  });

  it('reads every YAML file under .github, the drafts too', () => {
    const files = yamlFiles(github);
    expect(files).toContain(path.join('workflows', 'ci.yml'));
    expect(files).toContain(path.join('drafts', 'outside-posts.yml'));
    // Whatever the extension's case.
    expect(['a.yml', 'b.YML', 'c.Yaml', 'd.json', 'e.yml.txt'].filter(isYaml)).toEqual([
      'a.yml',
      'b.YML',
      'c.Yaml',
    ]);
  });

  it('pins every action of every workflow to a commit', () => {
    const all = yamlFiles(github).flatMap((name) =>
      usesOf(readFileSync(path.join(github, name), 'utf8')).map((use) => ({ name, ...use })),
    );
    // The reading finds the workflows' actions (dozens of them), not nothing.
    expect(all.filter((use) => !use.ref.startsWith('./')).length).toBeGreaterThan(20);
    const loose = all.flatMap((use) => {
      const why = unpinned(use);
      return why ? [`${use.name}:${use.line}: ${use.ref}: ${why}`] : [];
    });
    expect(loose).toEqual([]);
  });
});
