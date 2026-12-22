// @whole-tree: the shipped packages and crates
// The acknowledgements list every third-party package the app ships (#1656): the file
// `src-tauri/notices/third-party-notices.txt` is written by `scripts/make-notices.ts` from the npm
// packages of the page and of the Quick Look renderer and the Rust crates of the app and of its
// command line. These tests fail when a shipped dependency has no notice. The crates are held to
// Cargo.lock here, which needs no Cargo; CI's desktop job runs `make-notices.ts --check`, which
// asks Cargo for the whole list.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  chooseTexts,
  noticesFile,
  npmPackages,
  ROOT,
  titleOf,
  type Shipped,
} from '../scripts/make-notices.ts';

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const FILE = read('apps/desktop/src-tauri/notices/third-party-notices.txt');
const OTHER = read('apps/desktop/src-tauri/notices/other-notices.txt');
const BANNER = /^={78}$/;
/** The headings of the file: the line between two banners. */
const titles = FILE.split('\n').filter(
  (line, at, lines) =>
    !BANNER.test(line) && BANNER.test(lines[at - 1] ?? '') && BANNER.test(lines[at + 1] ?? ''),
);
const crateTitles = titles.filter((line) => line.includes(', a Rust crate'));

const pattern = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} — `);

/** The `[[package]]` entries of a Cargo.lock: name and version. */
function locked(path: string): { name: string; version: string }[] {
  return [...read(path).matchAll(/\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/g)].map(
    (match) => ({ name: match[1] as string, version: match[2] as string }),
  );
}

/** The names a Cargo.toml lists under `[dependencies]`, for every platform. */
function direct(path: string): string[] {
  const names: string[] = [];
  let inside = false;
  for (const line of read(path).split('\n')) {
    const header = /^\[(.+)\]\s*$/.exec(line);
    if (header) inside = /^(target\..+\.)?dependencies$/.test(header[1] as string);
    else if (inside) {
      const entry = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
      if (entry) names.push(entry[1] as string);
    }
  }
  return names;
}

const LOCKS = [
  ['apps/desktop/src-tauri/Cargo.lock', 'apps/desktop/src-tauri/Cargo.toml'],
  ['apps/desktop/redlines/Cargo.lock', 'apps/desktop/redlines/Cargo.toml'],
] as const;

describe('the acknowledgements list what the app ships', () => {
  it('have a notice, from a license file, for every npm package of the page and of Quick Look', () => {
    const packages = npmPackages();
    // Tauri's API, CodeMirror, the fonts, the spell checker, micromark, Word's docx and the rest.
    const names = packages.map((entry) => entry.name);
    for (const name of [
      '@codemirror/view',
      '@tauri-apps/api',
      '@fontsource/carlito',
      'nspell',
      'micromark',
      'docx',
      'temml',
    ]) {
      expect(names, name).toContain(name);
    }
    expect(packages.length).toBeGreaterThan(50);
    for (const entry of packages) {
      expect(
        titles.some((line) => pattern(titleOf(entry)).test(line)),
        titleOf(entry),
      ).toBe(true);
      // A license file, not a line made of the manifest.
      expect(entry.fallback, `${titleOf(entry)} ships no license file`).toBe(false);
      const at = FILE.indexOf(`\n${titleOf(entry)} — `);
      const section = FILE.slice(at, FILE.indexOf('\n=====', at + 100));
      for (const { text } of entry.texts) {
        expect(section, titleOf(entry)).toContain(text.slice(0, 200));
      }
    }
  });

  it('have a notice for every Rust crate of the app and of the redlines program, at the version locked', () => {
    for (const [lock, manifest] of LOCKS) {
      const crates = locked(lock);
      for (const name of direct(manifest)) {
        const found = crates.filter((entry) => entry.name === name);
        expect(found.length, `${name} is in ${lock}`).toBeGreaterThan(0);
        // A version of it that is only a build's or a test's has no notice, so one is enough.
        expect(
          found.some((entry) =>
            crateTitles.some((line) => pattern(`${name} ${entry.version}`).test(line)),
          ),
          name,
        ).toBe(true);
      }
    }
    // And no notice is left for a crate the locks no longer hold, at that version.
    const all = new Set(
      LOCKS.flatMap(([lock]) => locked(lock).map((entry) => `${entry.name} ${entry.version}`)),
    );
    for (const title of crateTitles)
      expect(all.has(title.split(' — ')[0] as string), title).toBe(true);
    expect(crateTitles.length).toBeGreaterThan(200);
  });

  it('give a crate that ships no license file the text of its repository, and never a source file', () => {
    // Only `selectors` (the Servo project's repository has no license file to take) is still a line
    // made of its manifest.
    const bare = [
      ...FILE.matchAll(
        /\n(\S+) is licensed under [^\n]*\.\n(?:Copyright: [^\n]*\n)?The package ships no license file/g,
      ),
    ].map((match) => match[1]);
    expect(bare).toEqual([]);
    // objc2-foundation has a `copying.rs`, which is code, not a license.
    expect(FILE).not.toContain('use objc2::extern_protocol;');
    expect(FILE).toContain('Copyright 2026 Mads Marquart');
  });

  it('keep the works that are no package, which are written by hand', () => {
    expect(titles.some((line) => line.startsWith('Quarto visual editor'))).toBe(true);
    expect(FILE).toContain(OTHER.trim());
  });
});

describe('the file the generator writes', () => {
  const crate = (name: string, text: string): Shipped => ({
    kind: 'crate',
    name,
    version: '1.0.0',
    license: 'MIT',
    texts: [{ file: 'LICENSE', text }],
    fallback: false,
  });

  it('has a section for each package, npm before crates, then the hand-written notices', () => {
    const made = noticesFile(
      [crate('zeta', 'Zeta license.'), crate('alpha', 'Alpha license.')],
      OTHER,
    );
    const heads = made.split('\n').filter((line) => /, a Rust crate/.test(line));
    expect(heads).toEqual([
      'alpha 1.0.0 — licensed MIT, a Rust crate',
      'zeta 1.0.0 — licensed MIT, a Rust crate',
    ]);
    expect(made.trimEnd().endsWith(OTHER.trim())).toBe(true);
  });

  it('writes a long text that three packages share once, at the end', () => {
    const long = `The Shared License\n${'Some long terms. '.repeat(200)}`;
    const made = noticesFile([crate('a', long), crate('b', long), crate('c', long)], '');
    expect(made.split(long).length - 1).toBe(1);
    expect(made).toContain('License text: The Shared License');
    expect(made.indexOf('a 1.0.0')).toBeLessThan(made.indexOf('License text:'));
  });
});

describe('which license files a package is under', () => {
  const files = [
    { file: 'LICENSE-APACHE', text: 'apache' },
    { file: 'LICENSE-MIT', text: 'mit' },
    { file: 'NOTICE', text: 'notice' },
  ];
  const names = (license: string) => chooseTexts(license, files).map((entry) => entry.file);

  it('takes the MIT file of a dual license, and an Apache file with its NOTICE where it is the one', () => {
    expect(names('MIT OR Apache-2.0')).toEqual(['LICENSE-MIT']);
    expect(names('MIT/Apache-2.0')).toEqual(['LICENSE-MIT']);
    expect(names('Apache-2.0')).toEqual(['LICENSE-APACHE', 'NOTICE']);
  });

  it('takes the files that say nothing of which they are, and one of each under an AND', () => {
    const plain = [{ file: 'LICENSE', text: 'one' }];
    expect(chooseTexts('BSD-3-Clause', plain)).toEqual(plain);
    const both = [
      { file: 'LICENSE-MIT', text: 'a' },
      { file: 'LICENSE-BSD', text: 'b' },
    ];
    expect(chooseTexts('MIT AND BSD-3-Clause', both).length).toBe(2);
    expect(chooseTexts('MIT', [])).toEqual([]);
  });
});
