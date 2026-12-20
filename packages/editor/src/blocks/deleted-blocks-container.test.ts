// @vitest-environment happy-dom
// Blocks selected and deleted inside a quote or a list item, with Track Changes on, where a block of
// that quote or list stands on either side (#1519). The keys write what the format library writes
// for the same deletion (`packages/format/src/deleted-blocks-container.test.ts`): the break in front
// of the blocks goes, the opener at the end of the block above, or the opener stays inside the
// container; before, the opener's line at the left edge parted the list or the quote for every other
// reader. The suite's invariants hold: micromark reads the file as the newest view, every order of
// decisions agrees, and Undo gives back each step.
import { expect, it } from 'vitest';
import { checkInvariants, runScript } from './script.ts';

const rows: [doc: string, file: string][] = [
  ['- One⏎⏎- Two⏎⏎  [Three.]⏎⏎- Four', '- One\n\n- Two<!--del ID \\n\\n  Three.-->\n\n- Four'],
  ['1. Two⏎⏎   [Three.]⏎⏎2. Four', '1. Two<!--del ID \\n\\n   Three.-->\n\n2. Four'],
  ['- Two⏎⏎  [Three.]⏎⏎  - Sub', '- Two<!--del ID \\n\\n  Three.-->\n\n  - Sub'],
  ['- Two⏎⏎  Three.⏎⏎  [Four.]⏎⏎- Five', '- Two\n\n  Three.<!--del ID \\n\\n  Four.-->\n\n- Five'],
  ['> One⏎>⏎> [Two]⏎>⏎> ## Four', '> One<!--del ID \\n>\\n> Two-->\n>\n> ## Four'],
  ['> One⏎>⏎> ## [Two]⏎>⏎> Four', '> One<!--del ID \\n>\\n> ## Two-->\n>\n> Four'],
  ['- One⏎⏎  [Two]⏎⏎  ## Four', '- One<!--del ID \\n\\n  Two-->\n\n  ## Four'],
  ['- One⏎⏎[Two]⏎⏎- Four', '- One<!--del ID \\n\\nTwo-->\n\n- Four'],
  [
    '- One⏎⏎  ```⏎  code⏎  ```⏎⏎  [Two]⏎⏎  ## Four',
    '- One\n\n  ```\n  code\n  ```\n\n  <!--del ID Two\\n\\n  -->\n\n  ## Four',
  ],
  // As before, where the list ends at the deleted block.
  ['- Two⏎⏎  [Three.]⏎⏎Para', '- Two\n\n<!--del ID   Three.\\n\\n-->\n\nPara'],
];

for (const [doc, file] of rows) {
  for (const key of ['Backspace', 'Delete'] as const) {
    it(`${doc}, ${key}`, () => {
      const result = runScript({ name: doc, doc, keys: [key], tc: true, expect: {} });
      expect(result.refusals).toEqual([]);
      checkInvariants(result);
      const body = result.file.slice(0, result.file.indexOf('<!-- redlines')).trimEnd();
      expect(body.replace(/<!--del \w{4} /, '<!--del ID ')).toBe(file);
    });
  }
}

// The last paragraph of an item deleted a key at a time, Backspace from its end: the last key
// writes the deletion of the block, in the same form.
it('the last paragraph of an item, Backspace six times', () => {
  const doc = '- One⏎⏎- Two⏎⏎  Three.‸⏎⏎- Four';
  const keys = Array.from({ length: 6 }, () => 'Backspace' as const);
  const result = runScript({ name: doc, doc, keys, tc: true, expect: {} });
  expect(result.refusals).toEqual([]);
  checkInvariants(result);
});

// #1519's first shape with the keys: Bo's deletion of the item's last paragraph, an item after it,
// then the item's first paragraph selected and deleted. It was refused beside Bo's opener at the
// left edge; beside the form his deletion is written in now, it is written, and reads alike.
it('the item’s first paragraph beside their deletion of its last (#1519)', () => {
  const doc =
    '- One⏎⏎- [Two]<!--del bbbb \\n\\n  Three.-->⏎⏎- Four⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎marks:⏎  bbbb: {by: bo, at: 2026-10-13T22:30Z}⏎-->⏎';
  const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
  expect(result.refusals).toEqual([]);
  checkInvariants(result);
});
