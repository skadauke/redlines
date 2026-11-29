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
