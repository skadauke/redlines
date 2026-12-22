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

/** The calls of a file that the lint's selectors find: `push`, `unshift`, `Math.min` or `Math.max`
 * with an argument that spreads anything but an array literal. */
function spreadsIn(file: string): number {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(ROOT, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      const target = node.expression.expression;
      const math = ts.isIdentifier(target) && target.text === 'Math';
      if (
        (!math && (name === 'push' || name === 'unshift')) ||
        (math && /^(min|max)$/.test(name))
      ) {
        for (const argument of node.arguments) {
          if (ts.isSpreadElement(argument) && !ts.isArrayLiteralExpression(argument.expression)) {
            count++;
          }
        }
      }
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
