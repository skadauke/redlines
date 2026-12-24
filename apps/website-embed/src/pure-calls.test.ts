// @whole-tree: every source of packages/*, plugins/* and this app, and the CodeMirror modules
// vite.config.ts tells the bundler that the calls `PURE` names make a value and do nothing else,
// so a call of one whose value nothing reads is left out of the bundle. Two things must hold:
//
// - Each name's definition, in the version installed, makes a value and does nothing else.
//   REVIEWED holds the version of each package whose definitions were read for it, and the first
//   test fails when one is upgraded, until they are read again.
// - No code the bundle holds calls one of them for what it does. The bundler matches a call by
//   what its name was imported as, so this resolves a file's imports (`import { StateField as SF }`,
//   `import * as S`, and a name re-exported under another by a workspace file) as well as its
//   spelling, and finds a call whose value is thrown away: a statement, one side of `&&`, `||` or
//   `??`, a branch of `?:`, a comma's operand, under `void` or `await`, and (in the workspace's
//   sources) a `const` that nothing else in its file names. Not caught: a listed method taken
//   off its object first (`const define = StateField.define`), which the bundler keeps anyway.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { PURE } from '../vite.config.ts';

/**
 * The version of each package a `PURE` name is defined in (or whose code such a definition runs:
 * `EditorView.baseTheme` makes a `StyleModule`), as it was when its definitions were read.
 */
const REVIEWED: Readonly<Record<string, string>> = {
  '@codemirror/state': '6.7.6',
  '@codemirror/view': '6.43.14',
  'style-mod': '4.1.4',
};

const repository = resolve(import.meta.dirname, '../../..');

function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

function workspaceSources(): string[] {
  const packages = ['packages', 'plugins'].flatMap((top) =>
    readdirSync(join(repository, top), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => sources(join(repository, top, entry.name, 'src'))),
  );
  return [...packages, ...sources(join(repository, 'apps/website-embed/src'))];
}

/** Where `name` resolves from the file `from`. */
const resolved = (name: string, from: string) =>
  fileURLToPath(import.meta.resolve(name, `file://${from}`));

/** The package.json of the package an installed file belongs to. */
function packageOf(file: string): { name: string; version: string } {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const path = join(dir, 'package.json');
    if (!existsSync(path)) continue;
    const json = JSON.parse(readFileSync(path, 'utf8')) as { name?: string; version?: string };
    if (json.name && json.version) return { name: json.name, version: json.version };
  }
  throw new Error(`no package.json above ${file}`);
}

/** The modules the bundle takes from CodeMirror, Lezer and style-mod, as installed. */
function libraries(): string[] {
  const editor = join(repository, 'packages/editor/package.json');
  const names = ['@codemirror/view', '@codemirror/state', '@codemirror/language'];
  names.push('@codemirror/commands', '@codemirror/lang-markdown', '@lezer/markdown');
  names.push('@lezer/common', '@lezer/highlight');
  const files = names.map((name) => resolved(name, editor));
  const view = files[0]!;
  const markdown = files[4]!;
  files.push(resolved('style-mod', view), resolved('@codemirror/autocomplete', markdown));
  return files;
}

/** The list, short: `EditorView.*` for its members. */
const NAMES = [...new Set(PURE.map((n) => (n.includes('.') ? `${n.split('.')[0]}.*` : n)))].join(
  ', ',
);

const ROOTS = new Set(PURE.map((name) => name.split('.')[0]!));
/** The names listed whole (`StateField`), which the bundler matches as a call's root by spelling. */
const ROOT_ONLY = new Set(PURE.filter((name) => !name.includes('.')));

const listed = (name: string | null) =>
  name !== null && PURE.some((p) => name === p || name.startsWith(`${p}.`));

/** A file's names for what it imports: the local name, and the name it was exported as. */
type Imports = Map<string, { imported: string } | { namespace: true }>;

function importsOf(source: ts.SourceFile): Imports {
  const found: Imports = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings))
      found.set(bindings.name.text, { namespace: true });
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text;
        found.set(element.name.text, { imported });
      }
    }
  }
  return found;
}

/** Names a file exports for a listed root under another name: `export { StateField as Field }`. */
function reexportsOf(source: ts.SourceFile, into: Map<string, string>): void {
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.exportClause) continue;
    if (!ts.isNamedExports(statement.exportClause)) continue;
    for (const element of statement.exportClause.elements) {
      const from = (element.propertyName ?? element.name).text;
      if (ROOTS.has(from) && element.name.text !== from) into.set(element.name.text, from);
    }
  }
}

/** The dotted name of what is called, root first, or null: `EditorView.updateListener.of`. */
function dotted(node: ts.Expression): string[] | null {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isPropertyAccessExpression(node)) {
    const left = dotted(node.expression);
    return left && [...left, node.name.text];
  }
  if (ts.isParenthesizedExpression(node)) return dotted(node.expression);
  return null;
}

/** The root of a call chain: `EditorView` of `EditorView.x(y).z()`. */
function rootOf(node: ts.Expression): string | null {
  let at = node;
  while (ts.isPropertyAccessExpression(at) || ts.isCallExpression(at)) at = at.expression;
  return ts.isIdentifier(at) ? at.text : null;
}

/** Whether the bundler takes this call for pure: by its spelling, or by what it was imported as. */
function pureCall(
  call: ts.CallExpression | ts.NewExpression,
  imports: Imports,
  reexports: Map<string, string>,
): boolean {
  const parts = dotted(call.expression);
  const root = rootOf(call.expression);
  // A root-only name matches by spelling whatever the root is (a local `keymap` too).
  if (root !== null && ROOT_ONLY.has(root)) return true;
  if (!parts) return false;
  const names = [parts.join('.')];
  const bound = imports.get(parts[0]!);
  if (bound && 'namespace' in bound) names.push(parts.slice(1).join('.'));
  else if (bound) names.push([bound.imported, ...parts.slice(1)].join('.'));
  for (const name of [...names]) {
    const [first, ...rest] = name.split('.');
    const from = reexports.get(first!);
    if (from) names.push([from, ...rest].join('.'));
  }
  return names.some(listed);
}

/** The calls in a value that is thrown away. */
function discarded(node: ts.Expression): (ts.CallExpression | ts.NewExpression)[] {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isVoidExpression(node) ||
    ts.isAwaitExpression(node)
  ) {
    return discarded(node.expression);
  }
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.CommaToken)
      return [...discarded(node.left), ...discarded(node.right)];
    const logical = [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ];
    if (logical.includes(kind)) return discarded(node.right);
  }
  if (ts.isConditionalExpression(node))
    return [...discarded(node.whenTrue), ...discarded(node.whenFalse)];
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) return [node];
  return [];
}

/** What in `text` calls a listed name for what it does. `unusedConst`: report those too. */
function thrownAway(
  file: string,
  text: string,
  reexports: Map<string, string>,
  unusedConst = true,
): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = importsOf(source);
  const found: string[] = [];
  const say = (node: ts.Node) => found.push(`${file}: ${node.getText(source).slice(0, 80)}`);
  const visit = (node: ts.Node) => {
    if (ts.isExpressionStatement(node)) {
      if (discarded(node.expression).some((call) => pureCall(call, imports, reexports))) say(node);
    }
    if (unusedConst && ts.isVariableStatement(node)) {
      const exported = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      for (const declaration of node.declarationList.declarations) {
        let value = declaration.initializer;
        while (value && ts.isParenthesizedExpression(value)) value = value.expression;
        if (exported || !value || !ts.isIdentifier(declaration.name)) continue;
        if (!(ts.isCallExpression(value) || ts.isNewExpression(value))) continue;
        if (!pureCall(value, imports, reexports)) continue;
        const named = new RegExp(`(?<![\\w$.])${declaration.name.text}(?![\\w$])`, 'g');
        if ((text.match(named) ?? []).length === 1) say(declaration);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function reexportsIn(files: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    reexportsOf(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), found);
  }
  return found;
}

describe('the calls the bundle takes for pure', () => {
  it('are defined as they were when their definitions were read', () => {
    const installed = new Map<string, string>();
    for (const file of libraries()) {
      const { name, version } = packageOf(file);
      installed.set(name, version);
    }
    for (const [name, version] of Object.entries(REVIEWED)) {
      const now = installed.get(name);
      expect(now, `${name} is not among the modules the bundle takes`).toBeDefined();
      expect(
        now,
        `${name} is now ${now}, read at ${version}: re-read the definitions of ${NAMES} ` +
          `in ${name}@${now} (and what they run), then update REVIEWED in this file`,
      ).toBe(version);
    }
  });

  it('are never called for what they do, in the workspace or the libraries', () => {
    const workspace = workspaceSources();
    expect(workspace.length).toBeGreaterThan(500);
    expect(workspace.some((file) => file.endsWith('apps/website-embed/src/demo.ts'))).toBe(true);
    const reexports = reexportsIn(workspace);
    const found = [
      ...workspace.flatMap((file) => thrownAway(file, readFileSync(file, 'utf8'), reexports)),
      ...libraries().flatMap((file) =>
        thrownAway(file, readFileSync(file, 'utf8'), reexports, false),
      ),
    ];
    expect(found).toEqual([]);
    // It parses about a thousand files: several seconds on a busy machine.
  }, 120_000);

  describe('finds each shape the bundler drops', () => {
    const none = new Map<string, string>();
    const head = "import { StateField, EditorView } from '@codemirror/state';\n";
    const cases: [string, string, Map<string, string>][] = [
      ['a statement', `${head}StateField.define({});\n`, none],
      ['a listed member', `${head}EditorView.baseTheme({});\n`, none],
      [
        'an aliased import',
        "import { StateField as SF } from '@codemirror/state';\nSF.define({});\n",
        none,
      ],
      [
        'a namespace import',
        "import * as S from '@codemirror/state';\nS.StateField.define({});\n",
        none,
      ],
      [
        'a re-exported name',
        "import { Field } from './f.ts';\nField.define({});\n",
        new Map([['Field', 'StateField']]),
      ],
      ['one side of &&', `${head}declare const on: boolean;\non && StateField.define({});\n`, none],
      [
        'a branch of ?:',
        `${head}declare const on: boolean;\non ? StateField.define({}) : 0;\n`,
        none,
      ],
      ['a const nothing reads', `${head}const field = StateField.define({});\n`, none],
      [
        'a local of a listed name',
        'declare const keymap: string[];\nkeymap.forEach(() => {});\n',
        none,
      ],
    ];
    for (const [shape, text, reexports] of cases) {
      it(shape, () => expect(thrownAway('planted.ts', text, reexports)).toHaveLength(1));
    }

    it('and nothing whose value is read', () => {
      const read = [
        `${head}export const field = StateField.define({});`,
        `${head}const field = StateField.define({});\nexport const all = [field];`,
        `${head}export const theme = [EditorView.baseTheme({}), EditorView.findFromDOM];`,
        `${head}EditorView.findFromDOM(document.body)?.focus();`,
      ].join('\n');
      expect(thrownAway('planted.ts', read, none)).toEqual([]);
    });
  });

  it('reads the re-exports', () => {
    const source = ts.createSourceFile(
      'f.ts',
      "export { StateField as Field } from '@codemirror/state';",
      ts.ScriptTarget.Latest,
    );
    const into = new Map<string, string>();
    reexportsOf(source, into);
    expect([...into]).toEqual([['Field', 'StateField']]);
  });
});
