// Editing and deleting your own comments and replies (#1375): the ⋯ on yours (the page signs in as
// Ada), Edit in place with Save, "(edited)" after the text, and the question before a thread that
// others replied to is deleted.

import { expect, test, type Journey } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c2dk:',
  '    by: ada',
  '    at: 2026-11-27T09:41Z',
  '    replies:',
  '      - id: r5tw',
  '        by: bo',
  '        at: 2026-11-27T09:43Z',
  '        text: |-',
  '          The one that ships in April.',
  '      - id: r6tw',
  '        by: ada',
  '        at: 2026-11-27T09:45Z',
  '        text: |-',
  '          Thanks, Bo.',
  '    text: |-',
  '      Which importer is this?',
  '  c3fm:',
  '    by: bo',
  '    at: 2026-11-27T10:02Z',
  '    text: |-',
  '      Or May?',
  '-->',
].join('\n');

const DOC = `The <!--cmt c2dk-->importer<!--/c2dk--> ships in <!--cmt c3fm-->April<!--/c3fm-->, with the exporter after it.\n\nA second paragraph of text.\n\n${LEDGER}\n`;

const note = (j: Journey, n: number) => j.page.locator('.rl-note').nth(n);
const entry = (j: Journey, id: string) => j.page.locator(`.rl-note-item[data-entry="${id}"]`);

/** Shows Ada's thread with its actions: hovered in the rail, or at 200%, where the rail is dots,
 * opened from its dot over the page. */
async function showFirst(j: Journey): Promise<void> {
  if (await j.page.locator('.rl-rail-compact').count()) {
    await j.page.locator('.rl-note-dot').first().click();
    await expect(note(j, 0)).toBeVisible();
  }
  await note(j, 0).hover();
}

test.describe('your own comments @review', () => {
  test('have a ⋯ with Edit and Delete; Edit saves in place and says edited', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await showFirst(j);
    // Yours have a ⋯; Bo's comment and reply have none.
    await expect(entry(j, 'c2dk').locator('.rl-note-more-button')).toBeVisible();
    await expect(entry(j, 'r5tw').locator('.rl-note-more-button')).toHaveCount(0);
    await expect(entry(j, 'c3fm').locator('.rl-note-more-button')).toHaveCount(0);
    await j.shot('own-comment-hover');
    await entry(j, 'c2dk').locator('.rl-note-more-button').click();
    await expect(entry(j, 'c2dk').locator('.rl-note-menu')).toBeVisible();
    await j.shot('own-comment-menu');
    await entry(j, 'c2dk').getByRole('menuitem', { name: 'Edit' }).click();
    const box = entry(j, 'c2dk').locator('textarea');
    await expect(box).toHaveValue('Which importer is this?');
    await box.fill('Which importer is this, the old one or the new?');
    await j.shot('own-comment-editing');
    await box.press('Meta+Enter');
    await expect(entry(j, 'c2dk').locator('.rl-note-text')).toHaveText(
      'Which importer is this, the old one or the new?(edited)',
    );
    await expect(entry(j, 'c2dk').locator('.rl-note-edited')).toHaveText('(edited)');
    expect(await j.text()).toMatch(/ {4}edited: \d{4}-\d\d-\d\dT\d\d:\d\dZ/);
    await j.shot('own-comment-edited');
    // One step to undo.
    await j.press('Meta+z');
    expect(await j.text()).toBe(DOC);
  });

  test('Delete on a thread that Bo replied to asks first', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await showFirst(j);
    await entry(j, 'c2dk').locator('.rl-note-more-button').click();
    await entry(j, 'c2dk').getByRole('menuitem', { name: 'Delete' }).click();
    const question = note(j, 0).locator('.rl-note-question');
    await expect(question).toContainText('Delete this comment and its 2 replies?');
    await j.shot('delete-question');
    await question.getByRole('button', { name: 'Delete' }).click();
    await expect(j.page.locator('.rl-note')).toHaveCount(1);
    expect(await j.text()).not.toContain('c2dk');
    await j.shot('thread-deleted');
  });

  test('Delete on your reply removes it at once', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await showFirst(j);
    await entry(j, 'r6tw').locator('.rl-note-more-button').click();
    await entry(j, 'r6tw').getByRole('menuitem', { name: 'Delete' }).click();
    await expect(entry(j, 'r6tw')).toHaveCount(0);
    expect(await j.text()).not.toContain('Thanks, Bo.');
  });
});
