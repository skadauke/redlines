// #2252: a block command over another person's pending change, with Track Changes on, keeps their
// change a change of its own: a heading made of a paragraph with Bo's insertion in it, and a list
// made of one. No question is asked, his insertion keeps its own card, and Undo gives the file
// back. (That Accept on Ada's change asks nothing and leaves his pending is held in
// `plugins/formatting/src/kind-keeps-theirs.test.ts`.)

import { expect, test } from '../src/journey.ts';

const LEDGER = [
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-12-21T09:30Z}',
  '-->',
  '',
].join('\n');
const DOC = `# Notes\n\nGulls nest on the <!--ins k3x9-->old <!--/k3x9-->roof.\n\nAfter.\n${LEDGER}`;

test.describe('a block command over Bo’s pending insertion @review', () => {
  for (const [name, keys, kind] of [
    ['a heading', 'Meta+2', /^## /m],
    ['a bulleted list', 'Meta+Alt+u', /^- /m],
  ] as const) {
    test(`${name}: his insertion stays his, with its own card; Undo`, async ({ start }) => {
      const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
      await j.caretAfter('Gulls');
      await j.press(keys);
      await j.settle();
      const after = await j.text();
      // Ada's change of kind around the paragraph, Bo's insertion live inside it.
      expect(after).toMatch(/<!--fmt [a-z0-9]{4} was=p-->/);
      expect(after).toContain('<!--ins k3x9-->old <!--/k3x9-->');
      expect(after).not.toContain('<!-\\-ins');
      await expect(j.page.locator('.rl-sheet')).toHaveCount(0);
      // His insertion has its own card.
      await j.hover(j.page.locator('.rl-ins').first());
      const card = j.page.locator('.cm-tooltip .rl-card');
      await expect(card).toBeVisible({ timeout: 3000 });
      await expect(card).toContainText('Bo Chen');
      await expect(card).toContainText('Inserted');
      await j.shot(`kind-keeps-theirs-${name === 'a heading' ? 'heading' : 'list'}`);
      // Undo: the file as it was.
      await j.press('Meta+z');
      await j.settle();
      expect(await j.text()).toBe(DOC);
      expect(kind.test((await j.text()).split('\n\n')[1] ?? '')).toBe(false);
    });
  }
});
