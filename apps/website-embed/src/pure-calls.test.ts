// @whole-tree: every source of packages/* and plugins/*, the lockfile and the CodeMirror modules
// vite.config.ts tells the bundler that the calls it names make a value and do nothing else, so a
// call of one whose value nothing reads is left out of the bundle. That holds only if no code the
// bundle holds calls one of them for what it does: this reads every source of the workspace and
// the CodeMirror and Lezer modules the editor imports, as installed from the lockfile (so an upgrade
// that adds such a call fails here, not in the demo), and finds no statement that is such a call.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { PURE } from '../vite.config.ts';

const repository = resolve(import.meta.dirname, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}

function workspaceSources(): string[] {
  return ['packages', 'plugins'].flatMap((top) =>
    readdirSync(join(repository, top), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => {
        try {
          return sources(join(repository, top, entry.name, 'src'));
        } catch {
          return [];
        }
      }),
  );
}

/** The modules the editor imports from CodeMirror and Lezer, as the bundler finds them. */
function libraries(): string[] {
  const from = join(repository, 'packages/editor/package.json');
  const names = ['@codemirror/view', '@codemirror/state', '@codemirror/language'];
  names.push('@codemirror/commands', '@codemirror/lang-markdown', '@lezer/markdown');
  names.push('@lezer/common', '@lezer/highlight');
  return names.map((name) => import.meta.resolve(name, `file://${from}`).replace('file://', ''));
}

/** The dotted name of what is called (`EditorView.updateListener.of`), or null. */
function calleeName(node: ts.Expression): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) {
    const left = calleeName(node.expression);
    return left === null ? null : `${left}.${node.name.text}`;
  }
  return null;
}

/** The root of a call chain, as the bundler matches a name: `EditorView` of `EditorView.x(y).z()`. */
function rootOf(node: ts.Expression): string | null {
  let at = node;
  while (ts.isPropertyAccessExpression(at) || ts.isCallExpression(at)) at = at.expression;
  return ts.isIdentifier(at) ? at.text : null;
}

const pure = (name: string | null) =>
  name !== null && PURE.some((p) => name === p || name.startsWith(`${p}.`));

function thrownAway(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isExpressionStatement(node)) {
      let call = node.expression;
      if (ts.isAwaitExpression(call) || ts.isVoidExpression(call)) call = call.expression;
      if (ts.isCallExpression(call) || ts.isNewExpression(call)) {
        const name = calleeName(call.expression);
        if (pure(name) || PURE.some((p) => !p.includes('.') && rootOf(call.expression) === p)) {
          found.push(`${file}: ${node.getText().slice(0, 80)}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('the calls the bundle takes for pure', () => {
  it('reads the sources and the libraries, at the versions the lockfile pins', () => {
    expect(workspaceSources().length).toBeGreaterThan(500);
    const lock = readFileSync(join(repository, 'pnpm-lock.yaml'), 'utf8');
    const found = libraries();
    expect(found).toHaveLength(8);
    for (const file of found) {
      // node_modules/.pnpm/@codemirror+view@6.43.14/node_modules/@codemirror/view/dist/index.js
      const pinned = /\.pnpm\/(@[^+/]+)\+([^@/]+)@([^_/]+)/.exec(file);
      expect(pinned, file).not.toBeNull();
      const [, scope, name, version] = pinned!;
      expect(lock).toContain(`'${scope}/${name}@${version}':`);
    }
  });

  it('are never called for what they do', () => {
    const files = [...workspaceSources(), ...libraries()];
    expect(files.flatMap(thrownAway)).toEqual([]);
  });
});
