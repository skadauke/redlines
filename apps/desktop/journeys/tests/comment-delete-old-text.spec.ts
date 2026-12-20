// Deleting a comment whose anchor is in the old text of a widened replacement (#1753): Bo's edit was
// written as a replacement of the whole paragraph, and Ada's comment on "the review tool" is in its
// old text. Ada deletes her comment, and then the replacement is rejected: the paragraph comes back
// as it was, without the comment. Before, the comment's markers came back with it, as text.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '## Notes',
  '',
  '<!--sub k3x9 The plan has two old parts. We ship <!-\\-cmt c8d2-\\->the review tool<!-\\-/c8d2-\\-> in May.-->',
  '',
  'The plan has two parts. We ship the review tool in May.<!--/k3x9-->',
  '',
  'Last.',
  '',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-10-31T09:00Z}',
  'comments:',
  '  c8d2:',
  '    by: ada',
  '    at: 2026-10-13T22:40Z',
  '    text: |-',
  '      Which one?',
  '-->',
  '',
].join('\n');

const body = (text: string) => text.split('\n<!-- redlines')[0]!;

test.describe('a comment deleted from a replacement’s old text @review', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`is gone when the replacement is rejected, ${scheme} (#1753)`, async ({ start }) => {
      const j = await start({ doc: DOC, tracking: true, view: 'redlines', scheme });
      // At 200% text size the column fills a window 1,280 wide, which then has no rail of notes:
      // a wider one has, as the comment badges' journeys use (#1857).
      if (j.options.textSize > 1) await j.page.setViewportSize({ width: 2200, height: 1100 });
      await j.settle();
      const note = j.page.locator('.rl-note').first();
      await note.hover();
      const entry = j.page.locator('.rl-note-item[data-entry="c8d2"]');
      await entry.locator('.rl-note-more-button').click();
      await entry.getByRole('menuitem', { name: 'Delete' }).click();
      await expect(j.page.locator('.rl-note')).toHaveCount(0);
      expect(await j.text()).not.toContain('c8d2');
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`old-text-comment-deleted-${scheme}`);
      const change = j.content.locator('.rl-ins', { hasText: 'two parts' }).first();
      await change.click({ position: { x: 4, y: 8 } });
      const card = j.page.locator('.cm-tooltip .rl-card');
      await expect(card).toBeVisible();
      await card.getByRole('button', { name: 'Reject' }).click();
      await j.settle();
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`old-text-comment-deleted-rejected-${scheme}`);
      expect(body(await j.text()).trimEnd()).toBe(
        '## Notes\n\nThe plan has two old parts. We ship the review tool in May.\n\nLast.',
      );
    });
  }
});
