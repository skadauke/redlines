// @whole-tree: reads the files that eslint.config.js's `LONG_SPREADS` holds
// The files still let spread long arrays (#2258) only shrink: `LONG_SPREADS` in eslint.config.js
// names each, with how many such calls it has, and this holds the list to what the files hold and
// to no more than it held when the lint came in. A file converted comes off the list.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { LONG_SPREADS } from '../eslint.config.js';

const ROOT = join(import.meta.dirname, '..');

/** The list when the lint came in (#2261): no file is added, and no count goes up. */
const CEILING: Record<string, number> = {
  'packages/format/src/track.ts': 36,
  'packages/format/src/formatting.ts': 21,
  'packages/format/src/ledger-write.ts': 13,
  'packages/format/src/table-widen.ts': 5,
  'packages/format/src/widen.ts': 3,
  'packages/editor/src/tracked/typing.ts': 2,
  'packages/format/src/agent.ts': 2,
  'packages/format/src/own-sub-again.ts': 2,
};

/** A call's name, written `a.name` or `a['name']`, and what it is called on. */
function member(node: ts.Expression): { name: string; target: ts.Expression } | undefined {
  if (ts.isPropertyAccessExpression(node)) return { name: node.name.text, target: node.expression };
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return { name: node.argumentExpression.text, target: node.expression };
  }
  return undefined;
}

const named = (node: ts.Expression, name: string) => ts.isIdentifier(node) && node.text === name;

/** Whether a call by this name, on this, passes a spread's items as its arguments. */
function spreads(name: string, target: ts.Expression): boolean {
  if (named(target, 'Math')) return /^(min|max)$/.test(name);
  if (named(target, 'String')) return /^(fromCharCode|fromCodePoint)$/.test(name);
  if (named(target, 'Array')) return name === 'of';
  return /^(push|unshift|splice|concat)$/.test(name);
}

/** A spread of anything but an array literal that spreads nothing. */
const long = (argument: ts.Expression) =>
  ts.isSpreadElement(argument) &&
  (!ts.isArrayLiteralExpression(argument.expression) ||
    argument.expression.elements.some(ts.isSpreadElement));

/** The calls of a file that the lint's selectors find (eslint.config.js's `LONG_SPREAD_RULES`):
 * a spread of a long array into `push`, `unshift`, `splice`, `concat`, `Math.min` or `Math.max`,
 * `String.fromCharCode` or `fromCodePoint`, `Array.of` or `new Array`, any spelling of them, and the
 * same by `apply` or `Reflect.apply`. */
function spreadsIn(file: string): number {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(ROOT, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const call = member(node.expression);
      if (call && spreads(call.name, call.target)) count += node.arguments.filter(long).length;
      const applied = call?.name === 'apply' ? member(call.target) : undefined;
      if (applied && spreads(applied.name, applied.target)) count++;
      if (call && named(call.target, 'Reflect') && /^(apply|construct)$/.test(call.name)) count++;
    }
    if (ts.isNewExpression(node) && named(node.expression, 'Array')) {
      count += (node.arguments ?? []).filter(long).length;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return count;
}

describe('the files still let spread long arrays', () => {
  it('only shrink: no file added, no count raised', () => {
    for (const [file, count] of Object.entries(LONG_SPREADS)) {
      expect(CEILING[file], `${file} is not on the list the lint came in with`).toBeDefined();
      expect(count, file).toBeLessThanOrEqual(CEILING[file]!);
    }
  });

  it('give each file the count it holds, and drop a file that holds none', () => {
    for (const [file, count] of Object.entries(LONG_SPREADS)) {
      const found = spreadsIn(file);
      expect(found, `${file}: ${found ? 'set its count to this' : 'take it off the list'}`).toBe(
        count,
      );
      expect(found, `${file} holds none: take it off the list`).toBeGreaterThan(0);
    }
  });
});
