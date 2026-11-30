// Writes the acknowledgements (#1656): `src-tauri/notices/third-party-notices.txt`, the notices of
// every third-party package the app ships, which About Redlines shows (src/acknowledgements.ts) and
// the app carries in its resources. It lists
//
//   - the npm packages of the page and of the Quick Look renderer: what `apps/desktop` and
//     `apps/desktop/quicklook` depend on, and what those need in turn, through the workspace's own
//     packages (fonts included: they are `@fontsource` packages),
//   - the Rust crates of the app and of the `redlines` program: the normal dependencies of both on
//     the Mac targets, from `cargo metadata`,
//
// each with the license text its package ships, and then `notices/other-notices.txt`, which is
// written by hand: what is no package. A license text that many packages share (Apache 2.0) is
// written once, at the end.
//
//   node scripts/make-notices.ts --write   writes the file
//   node scripts/make-notices.ts --check   fails when the file isn't what --write would write
//
// Run it in apps/desktop, with Node 24 or later, which runs TypeScript as it is. The crates need
// Cargo (on the PATH: without it the script stops and says so) and its downloaded sources, so run
// it after a build. `src/notices.node.test.ts` holds the
// file to the packages (no Cargo needed for the npm part).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository's root. */
export const ROOT = resolve(here, '../../..');
const DESKTOP = join(ROOT, 'apps/desktop');
export const NOTICES_FILE = join(DESKTOP, 'src-tauri/notices/third-party-notices.txt');
const OTHER_FILE = join(DESKTOP, 'src-tauri/notices/other-notices.txt');
const BANNER = '='.repeat(78);

/** A third-party package of the app, with the texts of its license. */
export interface Shipped {
  kind: 'npm' | 'crate';
  name: string;
  version: string;
  /** The SPDX expression the package says, or what is known of it. */
  license: string;
  /** The files that carry its license, as the package ships them. */
  texts: { file: string; text: string }[];
  /** Whether the package ships no license file, and the text is made of what it says. */
  fallback: boolean;
}

/** The files of a package's folder that carry its license or notice. */
const LICENSE_FILE = /^(licen[sc]e|copying|unlicense|notice|copyright)/i;

/** The license files of the folder `dir`, as `{ file, text }`. */
function licenseFilesIn(dir: string): { file: string; text: string }[] {
  const found: { file: string; text: string }[] = [];
  for (const file of readdirSync(dir).sort()) {
    // `copying.rs` is code, not a license (objc2-foundation has one).
    if (!LICENSE_FILE.test(file) || /\.(rs|c|h|js|ts|toml|json)$/i.test(file)) continue;
    const path = join(dir, file);
    if (!statSync(path).isFile()) continue;
    const text = readFileSync(path, 'utf8').replace(/\r\n?/g, '\n').trim();
    if (text !== '') found.push({ file, text });
  }
  return found;
}

/** Which license a file's name says it holds (`LICENSE-MIT`, `LICENSE.apache`), if it does. */
function kindOf(file: string): string | null {
  const name = file.toUpperCase();
  if (name.includes('MIT')) return 'MIT';
  if (name.includes('APACHE')) return 'Apache-2.0';
  if (name.includes('BSD')) return 'BSD';
  if (name.includes('ISC')) return 'ISC';
  if (name.includes('ZLIB')) return 'Zlib';
  if (name.includes('UNICODE')) return 'Unicode';
  if (name.includes('MPL')) return 'MPL';
  if (name.includes('UNLICENSE')) return 'Unlicense';
  if (name.includes('CC0')) return 'CC0';
  return null;
}

/** What an SPDX option is, as `kindOf` says it (`BSD-3-Clause` is BSD). */
function optionKind(option: string): string {
  const name = option.toUpperCase();
  if (name.startsWith('BSD')) return 'BSD';
  if (name.startsWith('APACHE')) return 'Apache-2.0';
  if (name.startsWith('UNICODE')) return 'Unicode';
  if (name.startsWith('MPL')) return 'MPL';
  if (name.startsWith('CC0')) return 'CC0';
  if (name.startsWith('ZLIB')) return 'Zlib';
  if (name.startsWith('UNLICENSE')) return 'Unlicense';
  return name === 'MIT' || name === 'ISC' ? name : option;
}

/** The order the options of an `OR` are taken in: the shortest, most permissive text first. */
const PREFERRED = ['MIT', 'ISC', 'BSD', 'Zlib', 'Unicode', 'Apache-2.0', 'MPL', 'Unlicense', 'CC0'];

/**
 * Of the license files of a package, those its license says it is under: for each `AND` of the
 * expression, the first option of each `OR` (in `PREFERRED` order) that has a file of its own. A
 * package whose files say nothing of which they are keeps its plain `LICENSE` files, and, failing
 * all, every file. A `NOTICE` file goes with Apache 2.0.
 */
export function chooseTexts(
  license: string,
  files: { file: string; text: string }[],
): { file: string; text: string }[] {
  const chosen = new Set<string>();
  const groups = license
    .replace(/[()]/g, ' ')
    .split(/\s+AND\s+/i)
    .map((group) =>
      group
        .split(/\s+OR\s+|\//i)
        .map((option) => optionKind(option.trim().replace(/\s+WITH\s+.*/i, '')))
        .filter((option) => option !== ''),
    );
  for (const options of groups) {
    const ranked = [...options].sort((a, b) => rank(a) - rank(b));
    for (const option of ranked) {
      const matches = files.filter((entry) => kindOf(entry.file) === option);
      if (matches.length === 0) continue;
      for (const entry of matches) chosen.add(entry.file);
      break;
    }
  }
  if (chosen.size === 0) {
    // The files don't say which they are: those that aren't a notice, and else all.
    const plain = files.filter((entry) => !/^notice/i.test(entry.file));
    for (const entry of plain.length > 0 ? plain : files) chosen.add(entry.file);
  }
  const apache = files.some(
    (entry) => chosen.has(entry.file) && kindOf(entry.file) === 'Apache-2.0',
  );
  return files.filter((entry) => chosen.has(entry.file) || (apache && /^notice/i.test(entry.file)));
}

const rank = (kind: string): number => {
  const at = PREFERRED.indexOf(kind);
  return at === -1 ? PREFERRED.length : at;
};

/** What a package with no license file is shown with: what its manifest says. */
function fallbackText(name: string, license: string, holder: string): string {
  return [
    `${name} is licensed under ${license || 'the license its package names'}.`,
    holder ? `Copyright: ${holder}` : '',
    'The package ships no license file of its own.',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

// ---- npm

interface Manifest {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  licenses?: { type?: string }[];
  author?: string | { name?: string };
  dependencies?: Record<string, string>;
}

const readManifest = (dir: string): Manifest =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;

/** The packages of this workspace, by name: where a `workspace:*` dependency is. */
function workspacePackages(): Map<string, string> {
  const found = new Map<string, string>();
  for (const group of ['packages', 'plugins', 'apps', 'apps/desktop']) {
    const base = join(ROOT, group);
    for (const entry of readdirSync(base)) {
      const dir = join(base, entry);
      if (!existsSync(join(dir, 'package.json'))) continue;
      const name = readManifest(dir).name;
      if (name) found.set(name, dir);
    }
  }
  return found;
}

/** The folder of dependency `name` of the package in `from`, as Node would find it. */
function resolvePackage(from: string, name: string): string | null {
  const inside = workspacePackages().get(name);
  if (inside) return inside;
  for (let dir = from; ; dir = dirname(dir)) {
    // `node_modules` of the folder itself, or, in the store, the folder the package is in.
    const candidates = [join(dir, 'node_modules', name)];
    if (/node_modules$/.test(dir)) candidates.push(join(dir, name));
    for (const candidate of candidates) {
      if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    }
    if (dirname(dir) === dir) return null;
  }
}

/** A package of this workspace, which is Redlines' own and has no notice. */
const own = (manifest: Manifest): boolean =>
  manifest.name === 'redlines' || (manifest.name ?? '').startsWith('@redlines/');

/** The packages the page and the Quick Look renderer ship, with their licenses. */
export function npmPackages(): Shipped[] {
  const found = new Map<string, Shipped>();
  const seen = new Set<string>();
  const visit = (dir: string): void => {
    if (seen.has(dir)) return;
    seen.add(dir);
    const manifest = readManifest(dir);
    if (!own(manifest)) {
      const name = manifest.name ?? dir;
      const version = manifest.version ?? '';
      const license =
        typeof manifest.license === 'string'
          ? manifest.license
          : (manifest.license?.type ??
            manifest.licenses?.map((entry) => entry.type).join(' OR ') ??
            '');
      const files = licenseFilesIn(dir);
      const texts = chooseTexts(license, files);
      const author =
        typeof manifest.author === 'string' ? manifest.author : (manifest.author?.name ?? '');
      found.set(`${name}@${version}`, {
        kind: 'npm',
        name,
        version,
        license,
        texts:
          texts.length > 0
            ? texts
            : [{ file: 'package.json', text: fallbackText(name, license, author) }],
        fallback: texts.length === 0,
      });
    }
    // Types are no part of what ships.
    for (const dependency of Object.keys(manifest.dependencies ?? {}).filter(
      (name) => !name.startsWith('@types/'),
    )) {
      const next = resolvePackage(dir, dependency);
      if (next === null)
        throw new Error(`${dependency}, needed by ${manifest.name}, isn't installed`);
      visit(next);
    }
  };
  for (const root of [DESKTOP, join(DESKTOP, 'quicklook')]) {
    for (const dependency of Object.keys(readManifest(root).dependencies ?? {})) {
      const next = resolvePackage(root, dependency);
      if (next === null) throw new Error(`${dependency}, needed by ${root}, isn't installed`);
      visit(next);
    }
  }
  return [...found.values()];
}

// ---- Rust

interface CargoPackage {
  id: string;
  name: string;
  version: string;
  license: string | null;
  license_file: string | null;
  source: string | null;
  manifest_path: string;
  authors: string[];
}

interface CargoMetadata {
  packages: CargoPackage[];
  workspace_members: string[];
  resolve: {
    nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[];
  };
}

/** The Mac targets the app is built for. */
const TARGETS = ['aarch64-apple-darwin', 'x86_64-apple-darwin'];

/** The crates the program of `manifest` is made of, for the Mac: its normal dependencies. */
function cratesOf(manifest: string): CargoPackage[] {
  const shipped = new Map<string, CargoPackage>();
  for (const target of TARGETS) {
    const run = spawnSync(
      'cargo',
      ['metadata', '--format-version', '1', '--locked', '--filter-platform', target],
      { cwd: dirname(manifest), encoding: 'utf8', maxBuffer: 1 << 28 },
    );
    const failure: (Error & { code?: string }) | undefined = run.error;
    if (failure?.code === 'ENOENT') {
      throw new Error(
        "the crates need `cargo` on the PATH (rustup's bin folder, `export PATH=$HOME/.cargo/bin:$PATH`), to read `cargo metadata`",
      );
    }
    if (run.status !== 0) {
      throw new Error(`cargo metadata failed for ${manifest}: ${run.stderr || run.error}`);
    }
    const metadata = JSON.parse(run.stdout) as CargoMetadata;
    const byId = new Map(metadata.packages.map((entry) => [entry.id, entry]));
    const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
    const queue = [...metadata.workspace_members];
    const visited = new Set(queue);
    while (queue.length > 0) {
      const node = nodes.get(queue.pop() as string);
      for (const dep of node?.deps ?? []) {
        // A build script's or a test's dependency isn't in the program.
        if (!dep.dep_kinds.some((kind) => kind.kind === null) || visited.has(dep.pkg)) continue;
        visited.add(dep.pkg);
        queue.push(dep.pkg);
      }
    }
    for (const id of visited) {
      const entry = byId.get(id);
      // The crates of this repository have no source: they are Redlines' own.
      if (entry?.source) shipped.set(`${entry.name}@${entry.version}`, entry);
    }
  }
  return [...shipped.values()];
}

/** The license files in the folders of a crate (one level down) that hold code of its own, not tests. */
function vendoredLicenses(dir: string): { file: string; text: string }[] {
  const found: { file: string; text: string }[] = [];
  for (const sub of readdirSync(dir).sort()) {
    if (/^(tests?|benches|examples?|fuzz|docs?|target|node_modules|\.[a-z]+)$/i.test(sub)) continue;
    const path = join(dir, sub);
    if (!statSync(path).isDirectory()) continue;
    for (const entry of licenseFilesIn(path)) {
      if (!/^(licen[sc]e|copying)/i.test(entry.file)) continue;
      found.push({ file: `${sub}/${entry.file}`, text: entry.text });
    }
  }
  return found;
}

/**
 * Crates whose package ships no license file, and the license text of their repository, kept in
 * `scripts/notice-texts`: the repository's own `LICENSE-MIT` (the crates list `OR` alternatives, and
 * the notice shows the first of PREFERRED, MIT). The file is named after the repository.
 */
const REPOSITORY_LICENSES: { match: RegExp; file: string; from: string }[] = [
  {
    match: /^(objc2(-.+)?|block2|dispatch2)$/,
    file: 'objc2.LICENSE-MIT',
    from: 'https://github.com/madsmtm/objc2, LICENSE-MIT.txt',
  },
  {
    match: /^alloc-stdlib$/,
    file: 'alloc-stdlib.LICENSE',
    from: 'https://github.com/dropbox/rust-alloc-no-stdlib, LICENSE',
  },
  {
    match: /^defmt-parser$/,
    file: 'defmt.LICENSE-MIT',
    from: 'https://github.com/knurling-rs/defmt, LICENSE-MIT',
  },
  {
    // The Servo project's repository has no license file; this is MPL-2.0's canonical text, which
    // is the same for every project under it (the copy cssparser ships).
    match: /^selectors$/,
    file: 'mpl-2.0.LICENSE',
    from: 'the MPL-2.0 text, as the cssparser crate ships it',
  },
  {
    match: /^rquickjs-core$/,
    file: 'rquickjs.LICENSE',
    from: 'https://github.com/DelSkayn/rquickjs, LICENSE',
  },
];

/** The text of the crate's repository license, for a package that ships none. */
function repositoryLicense(name: string): { file: string; text: string }[] {
  const source = REPOSITORY_LICENSES.find((entry) => entry.match.test(name));
  if (!source) return [];
  const text = readFileSync(join(here, 'notice-texts', source.file), 'utf8').trim();
  return [{ file: `LICENSE (from ${source.from})`, text }];
}

/** The crates the app and the `redlines` program ship, with their licenses. */
export function crates(): Shipped[] {
  const found = new Map<string, Shipped>();
  for (const manifest of [
    join(DESKTOP, 'src-tauri/Cargo.toml'),
    join(DESKTOP, 'redlines/Cargo.toml'),
  ]) {
    for (const entry of cratesOf(manifest)) {
      const dir = dirname(entry.manifest_path);
      const license = entry.license ?? '';
      const texts = [
        ...chooseTexts(license, licenseFilesIn(dir)),
        // Code a crate carries from elsewhere (QuickJS in rquickjs-sys) has its license beside it.
        ...vendoredLicenses(dir),
      ];
      if (texts.length === 0) texts.push(...repositoryLicense(entry.name));
      found.set(`${entry.name}@${entry.version}`, {
        kind: 'crate',
        name: entry.name,
        version: entry.version,
        license,
        texts:
          texts.length > 0
            ? texts
            : [
                {
                  file: 'Cargo.toml',
                  text: fallbackText(entry.name, license, entry.authors.join(', ')),
                },
              ],
        fallback: texts.length === 0,
      });
    }
  }
  return [...found.values()];
}

// ---- the file

const byName = (a: Shipped, b: Shipped): number =>
  a.name < b.name
    ? -1
    : a.name > b.name
      ? 1
      : a.version < b.version
        ? -1
        : a.version > b.version
          ? 1
          : 0;

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The title of a package's heading, as the document shows it. */
export const titleOf = (entry: Shipped): string => `${entry.name} ${entry.version}`;

/** A text that this many packages share, and this long, is written once, at the end. */
const SHARED_BY = 3;
const SHARED_LENGTH = 2000;

/** The notices file for `packages`, and the hand-written notices after them. */
export function noticesFile(packages: readonly Shipped[], other: string): string {
  const sorted = [...packages].sort(
    (a, b) => (a.kind === b.kind ? 0 : a.kind === 'npm' ? -1 : 1) || byName(a, b),
  );
  // The texts that many packages share.
  const uses = new Map<string, { count: number; first: { file: string; text: string } }>();
  for (const entry of sorted) {
    for (const text of entry.texts) {
      const key = sha(text.text);
      const use = uses.get(key);
      if (use) use.count += 1;
      else uses.set(key, { count: 1, first: text });
    }
  }
  const labels = new Map<string, string>();
  const used = new Set<string>();
  for (const [key, use] of uses) {
    if (use.count >= SHARED_BY && use.first.text.length >= SHARED_LENGTH) {
      const base = `License text: ${kindOf(use.first.file) ?? use.first.text.split('\n')[0]?.trim() ?? 'shared'}`;
      let label = base;
      for (let n = 2; used.has(label); n++) label = `${base} (variant ${n})`;
      used.add(label);
      labels.set(key, label);
    }
  }
  const parts: string[] = [
    [
      'Redlines includes software and word lists made by others, under the licenses below. Their notices',
      'are reproduced here, as the licenses ask.',
      '',
      'They are the npm packages of the app and its Quick Look preview (its fonts among them), the Rust',
      'crates of the app and of its command line, and the other works named at the end.',
    ].join('\n'),
  ];
  const section = (title: string, body: string) =>
    parts.push([BANNER, title, BANNER, '', body].join('\n'));
  for (const entry of sorted) {
    const kind = entry.kind === 'npm' ? 'an npm package' : 'a Rust crate';
    const body = entry.texts
      .map((text) => {
        const label = labels.get(sha(text.text));
        return label
          ? `The ${kindOf(text.file) ?? 'license'} text this package is under is the one called "${label}", at the end of this file.`
          : text.text;
      })
      .join('\n\n');
    section(`${titleOf(entry)} — licensed ${entry.license || 'as named below'}, ${kind}`, body);
  }
  for (const [key, label] of [...labels].sort((a, b) => (a[1] < b[1] ? -1 : 1))) {
    section(label, uses.get(key)?.first.text ?? '');
  }
  const tail = other.replace(/\r\n?/g, '\n').trim();
  return `${parts.join('\n\n')}${tail === '' ? '' : `\n\n${tail}`}\n`;
}

/** The notices file as it should be, from the packages the app is built from. */
export function generate(): string {
  return noticesFile([...npmPackages(), ...crates()], readFileSync(OTHER_FILE, 'utf8'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const mode = process.argv[2];
  if (mode !== '--write' && mode !== '--check') {
    console.error('usage: node scripts/make-notices.ts --write | --check');
    process.exit(2);
  }
  const text = generate();
  if (mode === '--write') {
    writeFileSync(NOTICES_FILE, text);
    console.log(`make-notices: wrote ${NOTICES_FILE} (${text.length} bytes)`);
  } else if (readFileSync(NOTICES_FILE, 'utf8') !== text) {
    console.error(
      'make-notices: third-party-notices.txt is not what the packages make: run `node scripts/make-notices.ts --write` in apps/desktop and commit it',
    );
    process.exit(1);
  }
}
