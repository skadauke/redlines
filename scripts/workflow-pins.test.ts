// Every action a workflow uses is pinned to a commit (`owner/repo@<40 hex> # vX.Y.Z`), as
// release.yml's were first: a tag or a branch can be moved to other code, a commit can't. A local
// action or workflow (`./...`) is this repository's own, at the commit being run.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workflows = path.join(import.meta.dirname, '../.github/workflows');

/** Each `uses:` of a workflow's text, with its line number, the reference and the rest of the line. */
function usesOf(text: string): { line: number; ref: string; rest: string }[] {
  return text.split('\n').flatMap((line, index) => {
    if (/^\s*#/.test(line)) return [];
    const match = /(?:^|[\s{,-])uses:\s*['"]?([^\s'"#,}]+)['"]?(.*)$/.exec(line);
    return match ? [{ line: index + 1, ref: match[1] ?? '', rest: match[2] ?? '' }] : [];
  });
}

/** Why a `uses:` isn't pinned, or null when it is: local, or a commit with its version beside it. */
function unpinned(ref: string, rest: string): string | null {
  if (ref.startsWith('./')) return null;
  if (!/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/.test(ref)) return 'not pinned to a commit';
  if (!/(^|\s)#\s*\S/.test(rest)) return 'no comment naming the version it is';
  return null;
}

describe('workflow pins', () => {
  it('reads every kind of reference a workflow can write', () => {
    const sha = '3d3c42e5aac5ba805825da76410c181273ba90b1';
    const rows: [string, string | null][] = [
      [`      - uses: actions/checkout@${sha} # v7.0.1`, null],
      [`        uses: actions/deploy-pages@${sha} # v5.0.1`, null],
      [`      - uses: quarto-dev/quarto-actions/setup@${sha} # v2.2.0`, null],
      [`      - uses: "actions/checkout@${sha}" # v7.0.1`, null],
      [`      - { uses: actions/checkout@${sha} } # v7.0.1`, null],
      ['    uses: ./.github/workflows/journeys.yml', null],
      ['      - uses: ./.github/actions/setup', null],
      ['      - uses: actions/checkout@v7', 'not pinned to a commit'],
      ['      - uses: dtolnay/rust-toolchain@stable', 'not pinned to a commit'],
      ['      - uses: actions/checkout@3d3c42e', 'not pinned to a commit'],
      ['      - uses: actions/checkout', 'not pinned to a commit'],
      [`      - uses: actions/checkout@${sha.toUpperCase()} # v7`, 'not pinned to a commit'],
      [`      - uses: actions/checkout@${sha}0 # v7`, 'not pinned to a commit'],
      ['      - uses: docker://alpine:3', 'not pinned to a commit'],
      [`      - uses: actions/checkout@${sha}`, 'no comment naming the version it is'],
    ];
    for (const [line, why] of rows) {
      const found = usesOf(line);
      expect(found, line).toHaveLength(1);
      expect(unpinned(found[0]!.ref, found[0]!.rest), line).toBe(why);
    }
    // Not a `uses:`: a permission, a comment.
    expect(usesOf('      statuses: read\n  # - uses: actions/checkout@v7')).toEqual([]);
  });

  it('pins every action of every workflow to a commit', () => {
    const files = readdirSync(workflows).filter((name) => /\.ya?ml$/.test(name));
    expect(files.length).toBeGreaterThan(0);
    const all = files.flatMap((name) =>
      usesOf(readFileSync(path.join(workflows, name), 'utf8')).map((use) => ({ name, ...use })),
    );
    // The reading finds the workflows' actions (dozens of them), not nothing.
    expect(all.filter((use) => !use.ref.startsWith('./')).length).toBeGreaterThan(20);
    const loose = all.flatMap(({ name, line, ref, rest }) => {
      const why = unpinned(ref, rest);
      return why ? [`${name}:${line}: ${ref}: ${why}`] : [];
    });
    expect(loose).toEqual([]);
  });
});
