// The PR-screenshots script's names and links (#1343): no git, no network.
import { describe, expect, it } from 'vitest';
import { folderOf, keptBranches, linkOf, parseArgs, rewriteLinks } from './pr-screenshots.mjs';

const REPO = 'skadauke/redlines';

describe('folders', () => {
  it('fold screenshots/<x> into <x>, and screenshots-<x> as it is', () => {
    expect(folderOf('screenshots/e1155-a')).toBe('e1155-a');
    expect(folderOf('screenshots-b3')).toBe('screenshots-b3');
    expect([folderOf('main'), folderOf('screenshots/')]).toEqual([null, null]);
  });

  it("keep an open Epic's branches, whose lanes may still push", () => {
    const branches = ['screenshots/e1339-l4', 'screenshots/e1155-a', 'screenshots/B'];
    expect(keptBranches(branches, [1339])).toEqual(['screenshots/e1339-l4']);
    expect(keptBranches(branches, [])).toEqual([]);
  });
});

describe('links', () => {
  it('point a file on an old branch at its folder on pr-screenshots', () => {
    const body = [
      `![a](https://github.com/${REPO}/blob/screenshots/e1155-a/one.png?raw=true)`,
      `<img src="https://github.com/${REPO}/raw/screenshots/B/two.png">`,
      `https://raw.githubusercontent.com/${REPO}/screenshots/B/three.png`,
      `https://raw.githubusercontent.com/${REPO}/refs/heads/screenshots-b3/four.png`,
    ].join('\n');
    const branches = ['screenshots/e1155-a', 'screenshots/B', 'screenshots-b3'];
    expect(rewriteLinks(body, REPO, branches)).toBe(
      [
        `![a](https://github.com/${REPO}/blob/pr-screenshots/e1155-a/one.png?raw=true)`,
        `<img src="https://github.com/${REPO}/raw/pr-screenshots/B/two.png">`,
        `https://raw.githubusercontent.com/${REPO}/pr-screenshots/B/three.png`,
        `https://raw.githubusercontent.com/${REPO}/pr-screenshots/screenshots-b3/four.png`,
      ].join('\n'),
    );
  });

  it('tell B from B2, and leave other branches, repositories and plain text alone', () => {
    const body = [
      `https://github.com/${REPO}/blob/screenshots/B2/x.png`,
      `https://github.com/${REPO}/blob/screenshots/e1339-l4/y.png`,
      `https://github.com/someone/else/blob/screenshots/B/z.png`,
      'the screenshots/B branch',
    ].join('\n');
    expect(rewriteLinks(body, REPO, ['screenshots/B', 'screenshots/B2'])).toBe(
      [
        `https://github.com/${REPO}/blob/pr-screenshots/B2/x.png`,
        `https://github.com/${REPO}/blob/screenshots/e1339-l4/y.png`,
        `https://github.com/someone/else/blob/screenshots/B/z.png`,
        'the screenshots/B branch',
      ].join('\n'),
    );
    expect(rewriteLinks('no links', REPO, ['screenshots/B'])).toBeNull();
  });

  it('match the repository and branch in any case, and a slash written %2F', () => {
    const body = [
      'https://github.com/Skadauke/Redlines/blob/screenshots/e1155-a/one.png',
      `https://github.com/${REPO}/blob/screenshots%2Fe1155-a/two.png`,
      `https://github.com/${REPO}/blob/Screenshots/E1155-A/three.png`,
    ].join('\n');
    expect(rewriteLinks(body, REPO, ['screenshots/e1155-a'])).toBe(
      [
        'https://github.com/Skadauke/Redlines/blob/pr-screenshots/e1155-a/one.png',
        `https://github.com/${REPO}/blob/pr-screenshots/e1155-a/two.png`,
        `https://github.com/${REPO}/blob/pr-screenshots/e1155-a/three.png`,
      ].join('\n'),
    );
  });

  it('link a new file in its PR folder, escaped', () => {
    expect(linkOf(REPO, 'e1339-l1-screenshots', 'after dark.png')).toBe(
      `https://github.com/${REPO}/blob/pr-screenshots/e1339-l1-screenshots/after%20dark.png?raw=true`,
    );
  });
});

describe('arguments', () => {
  it('read the command, the files and the options', () => {
    expect(parseArgs(['add', '--folder', 'x', 'a.png', 'b.png'])).toMatchObject({
      command: 'add',
      folder: 'x',
      files: ['a.png', 'b.png'],
    });
    expect(parseArgs(['fold', '--all', '--dry-run'])).toMatchObject({ all: true, dryRun: true });
    expect(() => parseArgs(['push'])).toThrow(/usage/);
  });
});
