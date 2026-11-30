#!/usr/bin/env node
// What nothing uses, across the workspace (#1345): source files no entry point reaches, exports
// nothing imports, and dependencies no file of their package imports. It reads the TypeScript
// compiler's parse of each file (the workspace's own `typescript`, no other tool), so it needs
// nothing installed and runs in a few seconds.
//
//   node scripts/unused.mjs [--json]
//
// The entry points a reader of imports can't see are declared in ENTRIES below: the pages' HTML,
// the bundles' entries (the website's embed, the command line's QuickJS bundle, the Quick Look
// renderer), configs, scripts, tests and journeys. A dynamic `import('…')` with a literal path is
// followed, and so is a file named by `new URL('…', import.meta.url)`, which is how a worker is
// started. Exports of `@redlines/plugin-api` are its public API, and are never reported.
//
// It exits 0 always: what it prints is a list to read, since a name can be used in ways an import
// graph doesn't see (a Tauri command named from the page, a string looked up at run time).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import ts from 'typescript';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * What the script reads of a package.json.
 * @typedef {{ name: string, main?: string, exports?: string | Record<string, unknown>,
 *   dependencies?: Record<string, string>, devDependencies?: Record<string, string>,
 *   scripts?: Record<string, string> }} PackageJson
 */

/** @param {string} file @returns {PackageJson} */
const readPackage = (file) => {
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(file, 'utf8')));
  return /** @type {PackageJson} */ (raw);
};

/** Globs of entry points, relative to the root: `*` is one path segment, `**` any. */
export const ENTRIES = [
  // Tests, journeys, configs and scripts run on their own.
  '**/*.test.ts',
  '**/*.test.tsx',
  'apps/desktop/journeys/tests/**/*.ts',
  'apps/desktop/journeys/*.config.ts',
  '**/vite.config.ts',
  '**/vitest.config.ts',
  '*.config.js',
  '*.config.ts',
  'scripts/*.mjs',
  'scripts/*.ts',
  '**/scripts/*.ts',
  '**/scripts/*.mjs',
  // The bundles' entries.
  'apps/website-embed/src/index.ts',
  'apps/website-embed/src/main.ts',
  'apps/embed-smoke/src/main.ts',
  'packages/cli/src/main.ts',
  'packages/cli/src/quickjs-entry.ts',
  'apps/desktop/quicklook/src/entry.ts',
  'apps/desktop/quicklook/src/thumbnail-entry.ts',
  'packages/cli/src/quickjs-word.ts',
  '**/rolldown*.config.mjs',
  // Programs run by hand (package scripts), and the simulation harness's own entry (research
  // tooling, not shipped: nothing imports it).
  'packages/collab-sim/src/index.ts',
  'packages/collab-sim/src/cli.ts',
  'packages/collab-sim/src/yjs-*.ts',
  'docs/**/*.mjs',
];

/** Dependencies used as a program whose name isn't the package's, by a package script. */
const BINS = /** @type {Record<string, string>} */ ({ '@tauri-apps/cli': 'tauri' });

/** Directories never read. */
const SKIP = new Set([
  'node_modules',
  'dist',
  'build',
  'target',
  'out',
  '.next',
  'bundle',
  'website',
]);
const SOURCE = /\.(?:ts|tsx|mts|mjs|js)$/;
/** Stylesheets, read only for the dependencies they import. */
const STYLE = /\.css$/;

/** @param {string} glob */
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      out += '(?:.*/)?';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') out += '[^/]*';
    else out += /[.+?^${}()|[\]\\]/.test(c ?? '') ? `\\${c}` : c;
  }
  return new RegExp(`^${out}$`);
}

/** Every source file of the workspace, relative to the root. @param {string} dir @returns {string[]} */
function sources(dir = ROOT) {
  /** @type {string[]} */
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (SOURCE.test(name) && !name.endsWith('.d.ts')) out.push(relative(ROOT, path));
  }
  return out;
}

/** The stylesheets under a folder. @param {string} dir @returns {string[]} */
function styles(dir) {
  /** @type {string[]} */
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...styles(path));
    else if (STYLE.test(name)) out.push(path);
  }
  return out;
}

/**
 * The workspace's packages: name, folder, entry files (from `exports` and `main`), dependencies.
 * @returns {{ name: string, dir: string, exports: Map<string, string>, deps: string[] }[]}
 */
function packages() {
  /** @type {{ name: string, dir: string, exports: Map<string, string>, deps: string[] }[]} */
  const out = [];
  const roots = ['packages', 'plugins', 'apps'];
  const dirs = roots.flatMap((root) =>
    readdirSync(join(ROOT, root)).map((name) => join(root, name)),
  );
  dirs.push('apps/desktop/quicklook', 'apps/desktop/journeys');
  for (const dir of dirs) {
    const file = join(ROOT, dir, 'package.json');
    if (!existsSync(file)) continue;
    const json = readPackage(file);
    /** @type {Map<string, string>} */
    const exports = new Map();
    const add = (/** @type {string} */ key, /** @type {unknown} */ value) => {
      const entry = /** @type {{ default?: unknown, import?: unknown } | null} */ (value);
      const target = typeof value === 'string' ? value : (entry?.default ?? entry?.import);
      if (typeof target === 'string') exports.set(key, join(dir, target));
    };
    if (typeof json.exports === 'string') add('.', json.exports);
    else for (const [key, value] of Object.entries(json.exports ?? {})) add(key, value);
    if (json.main && !exports.has('.')) add('.', json.main);
    const deps = [
      ...Object.keys(json.dependencies ?? {}),
      ...Object.keys(json.devDependencies ?? {}),
    ];
    out.push({ name: json.name, dir, exports, deps });
  }
  return out;
}

/** Whether a node is `import.meta.url`. @param {import('typescript').Node | undefined} node */
function isImportMetaUrl(node) {
  return (
    node !== undefined &&
    ts.isPropertyAccessExpression(node) &&
    ts.isMetaProperty(node.expression) &&
    node.name.text === 'url'
  );
}

/**
 * Whether a file's text names a dependency: by its specifier, or by a path into its folder in
 * `node_modules`, which is how a `?raw` import reads one of its files.
 * @param {string} text @param {string} dep
 */
export function namesDependency(text, dep) {
  return (
    text.includes(`'${dep}'`) ||
    text.includes(`'${dep}/`) ||
    text.includes(`"${dep}"`) ||
    text.includes(`"${dep}/`) ||
    text.includes(`node_modules/${dep}/`)
  );
}

/**
 * What a file imports and exports, from its parse.
 * @param {string} text @param {string} file
 */
export function readModule(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
  /** @type {{ from: string, names: string[] | '*' }[]} */
  const imports = [];
  /** `names` are those of the file the re-export points at, `exported` the ones it gives them. */
  /** @type {{ from: string, names: string[] | '*', exported?: string[] }[]} */
  const reexports = [];
  /** @type {Set<string>} */
  const exports = new Set();
  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      /** @type {string[] | '*'} */
      let names = [];
      if (clause?.name) names.push('default');
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) names = '*';
      else if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) names.push((el.propertyName ?? el.name).text);
      }
      imports.push({ from: node.moduleSpecifier.text, names });
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.exportClause;
        if (!clause) reexports.push({ from: node.moduleSpecifier.text, names: '*' });
        else if (ts.isNamedExports(clause)) {
          reexports.push({
            from: node.moduleSpecifier.text,
            names: clause.elements.map((el) => (el.propertyName ?? el.name).text),
            exported: clause.elements.map((el) => el.name.text),
          });
          for (const el of clause.elements) exports.add(el.name.text);
        } else {
          reexports.push({ from: node.moduleSpecifier.text, names: '*' });
          exports.add(clause.name.text);
        }
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) exports.add(el.name.text);
      }
    } else if (ts.isExportAssignment(node)) {
      exports.add('default');
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      imports.push({ from: node.arguments[0].text, names: '*' });
    } else if (
      // `new Worker(new URL('./worker.ts', import.meta.url))`: how a bundler finds a worker.
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'URL' &&
      node.arguments?.[0] &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      node.arguments[0].text.startsWith('.') &&
      isImportMetaUrl(node.arguments[1])
    ) {
      imports.push({ from: node.arguments[0].text, names: '*' });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      const name = node.qualifier && ts.isIdentifier(node.qualifier) ? node.qualifier.text : null;
      imports.push({ from: node.argument.literal.text, names: name ? [name] : '*' });
    }
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
    if (modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      const isDefault = modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (isDefault) exports.add('default');
      else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) exports.add(decl.name.text);
        }
      } else if (
        'name' in node &&
        node.name &&
        ts.isIdentifier(/** @type {import('typescript').Node} */ (node.name))
      ) {
        exports.add(/** @type {import('typescript').Identifier} */ (node.name).text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { imports, reexports, exports };
}

/**
 * The names of the file a re-export points at that a request for `names` of the re-exporting file
 * reaches: `export { Step as SheetStep } from './sheet.ts'` passes a request for `SheetStep` on as
 * `Step`.
 * @param {{ names: string[] | '*', exported?: string[] }} re @param {string[]} names
 * @returns {string[]}
 */
export function throughReexport(re, names) {
  if (re.names === '*') return names;
  const exported = re.exported ?? re.names;
  return re.names.filter((_, i) => names.includes(exported[i] ?? ''));
}

/** @param {string} from @param {string} spec @param {Set<string>} files */
function resolveRelative(from, spec, files) {
  const base = join(dirname(from), spec.replace(/\?.*$/, ''));
  const tries = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mjs`,
    `${base}.js`,
    join(base, 'index.ts'),
  ];
  // A `.js` import of a `.ts` file, as TypeScript allows.
  if (base.endsWith('.js')) tries.push(`${base.slice(0, -3)}.ts`);
  return tries.find((t) => files.has(t)) ?? null;
}

function main() {
  const json = process.argv.includes('--json');
  const all = sources();
  const files = new Set(all);
  const pkgs = packages();
  /** @type {Map<string, string>} the entry file of each `name` and `name/sub` */
  const byName = new Map();
  for (const pkg of pkgs) {
    for (const [key, file] of pkg.exports) {
      byName.set(key === '.' ? pkg.name : `${pkg.name}/${key.replace(/^\.\//, '')}`, file);
    }
  }
  /** @param {string} file */
  const packageOf = (file) =>
    pkgs
      .filter((p) => file.startsWith(`${p.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0] ?? null;

  /** @type {Map<string, ReturnType<typeof readModule>>} */
  const modules = new Map();
  for (const file of all)
    modules.set(file, readModule(readFileSync(join(ROOT, file), 'utf8'), file));

  /** @param {string} from @param {string} spec */
  const target = (from, spec) => {
    if (spec.startsWith('.')) return resolveRelative(from, spec, files);
    return byName.get(spec) ?? null;
  };

  // The pages' scripts.
  /** @type {string[]} */
  const entries = [];
  for (const dir of ['apps/desktop', 'apps/website-embed', 'apps/embed-smoke']) {
    for (const name of readdirSync(join(ROOT, dir))) {
      if (!name.endsWith('.html')) continue;
      const html = readFileSync(join(ROOT, dir, name), 'utf8');
      for (const match of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) {
        const src = match[1] ?? '';
        const file = join(dir, src.replace(/^\//, ''));
        if (files.has(file)) entries.push(file);
      }
    }
  }
  const patterns = ENTRIES.map(globToRegExp);
  for (const file of all) if (patterns.some((p) => p.test(file))) entries.push(file);

  // Reachable files.
  /** @type {Set<string>} */
  const reached = new Set();
  const queue = [...entries];
  while (queue.length) {
    const file = /** @type {string} */ (queue.pop());
    if (reached.has(file)) continue;
    reached.add(file);
    const mod = modules.get(file);
    if (!mod) continue;
    for (const { from } of [...mod.imports, ...mod.reexports]) {
      const t = target(file, from);
      if (t && !reached.has(t)) queue.push(t);
    }
  }

  // Used exports: a name imported from a file, or through a re-export chain.
  /** @type {Map<string, Set<string>>} */
  const used = new Map();
  /** @param {string} file @param {string[] | '*'} names @param {Set<string>} seen */
  const use = (file, names, seen = new Set()) => {
    const key = `${file}:${names === '*' ? '*' : names.join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    const set = used.get(file) ?? new Set();
    used.set(file, set);
    const mod = modules.get(file);
    if (names === '*') {
      set.add('*');
      for (const re of mod?.reexports ?? []) {
        const t = target(file, re.from);
        if (t) use(t, re.names, seen);
      }
      return;
    }
    for (const name of names) set.add(name);
    for (const re of mod?.reexports ?? []) {
      const t = target(file, re.from);
      if (!t) continue;
      const wanted = throughReexport(re, names);
      if (wanted.length) use(t, wanted, seen);
    }
  };
  for (const file of reached) {
    for (const imp of modules.get(file)?.imports ?? []) {
      const t = target(file, imp.from);
      if (t) use(t, imp.names);
    }
  }
  // A file's exports used inside itself aren't exports anyone needs, but they're not dead code
  // either: those are reported as exports that needn't be.
  /** @type {{ file: string, name: string, usedInside: boolean }[]} */
  const unusedExports = [];
  for (const file of reached) {
    if (patterns.some((p) => p.test(file))) continue;
    if (file.startsWith('packages/plugin-api/')) continue;
    const mod = modules.get(file);
    const set = used.get(file);
    if (set?.has('*')) continue;
    const text = readFileSync(join(ROOT, file), 'utf8');
    for (const name of mod?.exports ?? []) {
      if (set?.has(name)) continue;
      const uses = text.match(new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`, 'g'))?.length ?? 0;
      unusedExports.push({ file, name, usedInside: uses > 1 });
    }
  }
  const unusedFiles = all.filter((f) => !reached.has(f) && !f.startsWith('scripts/fixtures'));

  // Dependencies no file of the package names.
  /** @type {{ pkg: string, dep: string }[]} */
  const unusedDeps = [];
  for (const pkg of pkgs) {
    const own = all.filter((f) => packageOf(f) === pkg);
    const extra = ['vite.config.ts', 'index.html', 'tsconfig.json']
      .map((n) => join(ROOT, pkg.dir, n))
      .filter(existsSync)
      .map((f) => readFileSync(f, 'utf8'));
    extra.push(...styles(join(ROOT, pkg.dir)).map((f) => readFileSync(f, 'utf8')));
    const texts = [...own.map((f) => readFileSync(join(ROOT, f), 'utf8')), ...extra];
    const pkgJson = readPackage(join(ROOT, pkg.dir, 'package.json'));
    const scripts = JSON.stringify(pkgJson.scripts ?? {});
    for (const dep of pkg.deps) {
      if (dep.startsWith('@types/')) {
        const base = dep.slice(7).replace(/^(.+)__(.+)$/, '@$1/$2');
        if (texts.some((t) => t.includes(`'${base}`) || t.includes(`"${base}`))) continue;
        if (texts.some((t) => t.includes(`"${dep.slice(7)}"`))) continue;
      }
      const named = texts.slice(0, own.length).some((t) => namesDependency(t, dep));
      const inConfig = extra.some((t) => t.includes(dep));
      const bin = BINS[dep] ?? dep.replace(/^@[^/]+\//, '');
      if (named || inConfig || scripts.includes(bin)) continue;
      unusedDeps.push({ pkg: pkg.name, dep });
    }
  }

  if (json) {
    process.stdout.write(JSON.stringify({ unusedFiles, unusedExports, unusedDeps }, null, 2));
    return;
  }
  const lines = [
    `Files no entry point reaches (${unusedFiles.length}):`,
    ...unusedFiles.map((f) => `  ${f}`),
  ];
  const dead = unusedExports.filter((e) => !e.usedInside);
  const inside = unusedExports.filter((e) => e.usedInside);
  lines.push(
    '',
    `Exports nothing imports and nothing uses (${dead.length}):`,
    ...dead.map((e) => `  ${e.file}: ${e.name}`),
  );
  lines.push(
    '',
    `Exports used only in their own file (${inside.length}):`,
    ...inside.map((e) => `  ${e.file}: ${e.name}`),
  );
  lines.push(
    '',
    `Dependencies no file of their package names (${unusedDeps.length}):`,
    ...unusedDeps.map((d) => `  ${d.pkg}: ${d.dep}`),
  );
  process.stdout.write(`${lines.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
