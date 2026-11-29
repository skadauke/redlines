// A comment whose text was deleted (#1376): as it was while the deletion is pending; "On deleted
// text" with the old words struck once it is accepted; as it was again when it is rejected. A
// detached thread says "Detached", shows its quote, and is anchored again with Attach to Selection.

import { expect, test, type Journey } from '../src/journey.ts';

const ledger = (marks: string[], comments: string[]) =>
  [
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    ...(marks.length ? ['marks:', ...marks] : []),
    'comments:',
    ...comments,
    '-->',
  ].join('\n');

const thread = (id: string, quote: string, text: string) => [
  `  ${id}:`,
  '    by: bo',
  '    at: 2026-11-27T09:41Z',
  '    quote: |-',
  `      ${quote}`,
  '    text: |-',
  `      ${text}`,
];

const PENDING = `The importer ships in April, <!--cmt c2dk--><!--del b4rt with the old exporter right after it--><!--/c2dk--> as planned.\n\nA second paragraph of text.\n\n${ledger(
  ['  b4rt: {by: ada, at: 2026-11-27T10:05Z}'],
  thread('c2dk', 'with the old exporter right after it', 'Do we still need the exporter?'),
)}\n`;

const DETACHED = `The importer ships in April, as planned.\n\nA second paragraph of text.\n\n${ledger(
  [],
  thread('c2dk', 'with the old exporter right after it', 'Do we still need the exporter?'),
)}\n`;

const decide = (j: Journey, how: 'accept' | 'reject') =>
  j.page.evaluate((how) => {
    const editor = window.__redlines!.editor as unknown as Record<string, (id: string) => void>;
    editor[how]!('b4rt');
  }, how);

/** Shows the first note: in the rail, or at 200%, where the rail is dots, from its dot. */
async function showNote(j: Journey): Promise<void> {
  if (await j.page.locator('.rl-rail-compact').count()) {
    if (!(await j.page.locator('.rl-note-open').count())) {
      await j.page.locator('.rl-note-dot').first().click();
    }
    await expect(j.page.locator('.rl-note-open')).toBeVisible();
    return;
  }
  await expect(j.page.locator('.rl-note').first()).toBeVisible();
}

test.describe('a comment whose text was deleted @review', () => {
  test('is as it was while pending, says On deleted text once accepted, and is back when rejected', async ({
    start,
  }) => {
    const j = await start({ doc: PENDING, tracking: true, view: 'redlines' });
    await showNote(j);
    await expect(j.page.locator('.rl-note-place')).toHaveCount(0);
    await j.shot('deletion-pending');
    await decide(j, 'accept');
    await j.settle();
    await showNote(j);
    const place = j.page.locator('.rl-note-place');
    await expect(place).toContainText('On deleted text');
    await expect(place.locator('del.rl-note-quote')).toHaveText(
      'with the old exporter right after it',
    );
    await j.shot('deletion-accepted');
    await j.press('Meta+z');
    await expect(j.page.locator('.rl-note-place')).toHaveCount(0);
    await decide(j, 'reject');
    await j.settle();
    await showNote(j);
    await expect(j.page.locator('.rl-note-place')).toHaveCount(0);
    expect(await j.text()).toContain(
      '<!--cmt c2dk-->with the old exporter right after it<!--/c2dk-->',
    );
    await j.shot('deletion-rejected');
  });

  test('a detached thread says so, and Attach to Selection anchors it', async ({ start }) => {
    const j = await start({ doc: DETACHED, tracking: false, view: 'redlines' });
    await showNote(j);
    const place = j.page.locator('.rl-note-place');
    await expect(place).toContainText('Detached');
    await expect(place.locator('.rl-note-quote')).toHaveText(
      '“with the old exporter right after it”',
    );
    await j.shot('detached');
    await j.selectText('as planned');
    await showNote(j);
    await place.getByRole('button', { name: 'Attach to Selection' }).click();
    await j.settle();
    expect(await j.text()).toContain('<!--cmt c2dk-->as planned<!--/c2dk-->');
    await showNote(j);
    await expect(j.page.locator('.rl-note-place')).toHaveCount(0);
    await j.shot('attached');
  });
});
