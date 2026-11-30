// @vitest-environment happy-dom
// The first paragraph of an item with more blocks under it, selected and deleted with Track
// Changes on (#1510): the item stays, and the paragraph under it becomes its first. The keys write
// what the format library writes for the same deletion (`packages/format/src/loose-item-delete.test.ts`),
// and the suite's invariants hold: micromark reads the file as the newest view, every order of
// decisions agrees, and Undo gives back each step.
import { expect, it } from 'vitest';
import { checkInvariants, runScript } from './script.ts';

const rows: [doc: string, file: string][] = [
  ['- One⏎⏎- [Two]⏎⏎  Three.', '- One\n\n- <!--del ID Two\\n\\n  -->\n  Three.'],
  ['- One⏎⏎- [Two]⏎⏎  Three.⏎⏎- Four', '- One\n\n- <!--del ID Two\\n\\n  -->\n  Three.\n\n- Four'],
  ['1. One⏎⏎2. [Two]⏎⏎   Three.', '1. One\n\n2. <!--del ID Two\\n\\n   -->\n   Three.'],
  ['- One⏎  - [Two]⏎⏎    Three.', '- One\n  - <!--del ID Two\\n\\n    -->\n    Three.'],
  ['> - One⏎>⏎> - [Two]⏎>⏎>   Three.', '> - One\n>\n> - <!--del ID Two\\n>\\n>   -->\n>   Three.'],
];

for (const [doc, file] of rows) {
  for (const key of ['Backspace', 'Delete'] as const) {
    it(`${doc}, ${key}`, () => {
      const result = runScript({ name: doc, doc, keys: [key], tc: true, expect: {} });
      checkInvariants(result);
      const body = result.file.slice(0, result.file.indexOf('<!-- redlines')).trimEnd();
      expect(body.replace(/<!--del \w{4} /, '<!--del ID ')).toBe(file);
    });
  }
}

// Shapes the review of #1516 found the form wrong or refused in: a rule that would come up to the
// marker, and blocks that no fine form of it writes. The keys write them as before, held to the
// invariants.
for (const doc of [
  '* One⏎* [Two]⏎⏎  ***',
  '- [Two]⏎⏎  ---',
  '> * [Two]⏎>⏎>   * * *',
  '- [Two]⏎⏎  1. Three.',
  '- [Zero]⏎⏎  1. One⏎  2. Two',
  '-   [Two]⏎⏎        code',
]) {
  it(`${doc}, Backspace`, () => {
    checkInvariants(runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} }));
  });
}

// #1519: beside Bo's pending deletion of the block after it, with a sibling after that, no fine
// write and no replacement reads alike (the replacement would take in Bo's change): the keys say
// the edit can't be tracked beside Bo's change, in the words #1601 gave the format library's
// reason, and the file is as it was. A rule
// under the item and a heading as its first block are written, and read alike (task items, whose
// box the harness's selection notation can't hold, are the format's tests).
it('beside another person’s deletion of the next block: decided first (#1519)', () => {
  const doc =
    '- One⏎⏎- [Two]⏎⏎<!--del bbbb   Three.\\n\\n-->⏎⏎- Four⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎marks:⏎  bbbb: {by: bo, at: 2026-10-13T22:30Z}⏎-->⏎';
  const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
  expect(result.refusals).toEqual([
    "This edit can't be tracked beside Bo Chen's change to the block next to it.",
  ]);
  expect(result.file).toBe(result.start);
});

for (const doc of ['- One⏎⏎- [Two]⏎⏎  - - -', '- One⏎⏎- ## [Two]⏎⏎  Three.']) {
  it(`${doc}, Backspace (#1519)`, () => {
    checkInvariants(runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} }));
  });
}
