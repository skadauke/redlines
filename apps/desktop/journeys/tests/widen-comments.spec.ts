// A comment in the old text of a widened replacement (#1313): Bo's edit was written as a replacement
// of the whole paragraph, and Ada's comment on "the review tool" is in its old text. Accepting the
// replacement leaves the comment on those words, which the edit didn't change. Before, it was left
// as a point at the start of the paragraph.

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

test.describe('a comment in a replacement’s old text @review', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`stays on its words when the replacement is accepted, ${scheme} (#1313)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: true, view: 'redlines', scheme });
      await j.settle();
      await j.shot(`widened-comment-pending-${scheme}`);
      const change = j.content.locator('.rl-ins', { hasText: 'two parts' }).first();
      await change.click({ position: { x: 4, y: 8 } });
      const card = j.page.locator('.cm-tooltip .rl-card');
      await expect(card).toBeVisible();
      await card.getByRole('button', { name: 'Accept' }).click();
      await j.settle();
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`widened-comment-accepted-${scheme}`);
      expect(body(await j.text())).toContain(
        'The plan has two parts. We ship <!--cmt c8d2-->the review tool<!--/c8d2--> in May.',
      );
    });
  }
});
