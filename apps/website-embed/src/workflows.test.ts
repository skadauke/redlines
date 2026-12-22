// @whole-tree: the workflows and the workspace's packages
// The website's workflows run for every package and plugin the embed bundles (#1418): a change to
// the review panel broke the site, and the website job, which a pull request ran only for the site
// and the embed themselves, never saw it. The lists are held to the embed's workspace
// dependencies, and theirs, read from the package files.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
}

/** The workspace's packages, by name, with their folders. */
function workspace(): Map<string, { folder: string; manifest: Manifest }> {
  const found = new Map<string, { folder: string; manifest: Manifest }>();
  for (const base of ['packages', 'plugins', 'apps']) {
    for (const name of readdirSync(new URL(`${base}/`, root))) {
      const file = `${base}/${name}/package.json`;
      if (!existsSync(new URL(file, root))) continue;
      const manifest = JSON.parse(read(file)) as Manifest;
      found.set(manifest.name, { folder: `${base}/${name}`, manifest });
    }
  }
  return found;
}

/** The folders of the embed's workspace dependencies, and of theirs. */
function bundled(): string[] {
  const packages = workspace();
  const seen = new Set<string>();
  const visit = (name: string) => {
    for (const dependency of Object.keys(packages.get(name)?.manifest.dependencies ?? {})) {
      const found = packages.get(dependency);
      if (!found || seen.has(found.folder)) continue;
      seen.add(found.folder);
      visit(dependency);
    }
  };
  visit('@redlines/website-embed');
  return [...seen].sort();
}

/** The paths a workflow's trigger lists, from its `on:` block: `pull_request` or `push`. */
function paths(workflow: string, trigger: string): string[] {
  const text = read(`.github/workflows/${workflow}`);
  const block = new RegExp(`\\n  ${trigger}:\\n([\\s\\S]*?)(?=\\n  [a-z_]+:|\\n[a-z])`).exec(text);
  return [...(block?.[1] ?? '').matchAll(/^\s+- '([^']+)'$/gm)].map((found) => found[1] ?? '');
}

describe('the website’s workflows', () => {
  const needed = bundled().map((folder) => `${folder}/**`);

  it('find the embed’s dependencies', () => {
    expect(needed).toContain('plugins/review/**');
    expect(needed).toContain('packages/editor/**');
  });

  it('run the website job for a pull request or a push to main that changes any of them', () => {
    for (const trigger of ['pull_request', 'push']) {
      const listed = paths('website.yml', trigger);
      expect(listed.length, trigger).toBeGreaterThan(0);
      expect(
        needed.filter((path) => !listed.includes(path)),
        trigger,
      ).toEqual([]);
    }
  });

  it('deploy the site after a push to main that changes any of them', () => {
    const listed = paths('deploy-website.yml', 'push');
    expect(needed.filter((path) => !listed.includes(path))).toEqual([]);
  });
});
