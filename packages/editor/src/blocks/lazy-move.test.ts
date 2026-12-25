// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript } from './script.ts';

// A numbered line under an item's paragraph is its lazy line (#2445); moving it with ⌥↓, its
// edits come in the order the move makes them (seed 282 of the walks over lists side by side).
describe('⌥↑ ⌥↓ on a lazy line that looks like an item, Track Changes on', () => {
  for (const [name, doc] of [
    ['alone', '+ code delta\n2. \u2038review plan\n2. gamma text\n2. plan alpha\n   text beta\n'],
    [
      'in the walk’s document',
      'code beta note\n+ ship note\n  note alpha\n\n  - review text\n\n> 1. ship code\n>\n> 1) beta beta\n>    beta code\n\ndelta note review\n+ code delta\n\n  - delta plan\n    * beta beta\n    * review code\n+ delta note\n\n  * note plan\n    alpha ship\n\n+ code delta\n2. \u2038review plan\n2. gamma text\n2. plan alpha\n   text beta\n\n> 1) text code\n>\n>    1. beta ship\n>    1. review code\n>    1. review ship\n>\n>       1. review beta\n>       1. gamma note\n>\n> 1) plan note\n> 1) note review\n>\n> code delta text\n>\n> * beta code\n>\n>   2. alpha text\n>\n> * note ship\n\n* note ship\n  beta delta\n\n  1. delta note\n  1. delta note\n     code code\n\ndelta alpha alpha\n\n+ plan text\n\n  1) note delta\n     text plan\n  1) beta review\n     * alpha code\n       alpha note\n     * alpha plan\n+ delta review\n  * text ship\n\n    + alpha delta\n      code code\n  * gamma ship\n+ gamma beta\n\n* ship note\n\n* beta note\n  1. plan ship\n\n  1. beta alpha\n  1. alpha code\n',
    ],
  ] as const) {
    for (const key of ['Alt-ArrowDown', 'Alt-ArrowUp'] as const) {
      it(`${name}, ${key}`, () => {
        const script = { name, doc, keys: [key], tc: true, expect: {} };
        const before = invariantProblems(runScript({ ...script, keys: [] }));
        const after = invariantProblems(runScript(script));
        for (const [invariant, problems] of Object.entries(after)) {
          if (before[invariant as keyof typeof before].length) continue;
          expect(problems, `${name}, ${key}: ${invariant}`).toEqual([]);
        }
      });
    }
  }
});
