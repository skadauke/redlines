// A change on disk under unsaved edits (#1352): another editor changes the open file while the
// window has edits of its own. What changed comes in under them as tracked changes by "Changed on
// disk", a notification says what came in, and the edits stay.

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    __redlinesFiles?: { write(path: string, text: string): void };
  }
}

const PLAN = [
  '# Launch plan',
  '',
  'The importer ships in April, after the beta.',
  '',
  'It reads CSV files and nothing else.',
  '',
].join('\n');

test('brings a change on disk in under unsaved edits, as tracked changes', async ({ start }) => {
  const j = await start({ doc: PLAN, file: 'plan.md', tracking: true });
  // An unsaved edit of yours, tracked.
  await j.caretAfter('nothing else');
  await j.type(', for now');
  await expect
    .poll(() => j.page.evaluate(() => window.__redlines!.controller.state.dirty))
    .toBe(true);
  await j.shot('disk-merge-before');

  // Another editor changes the date in the file, and the window hears of it.
  await j.page.evaluate(
    async (text) => {
      window.__redlinesFiles!.write('plan.md', text);
      await window.__redlines!.controller.externalChange();
    },
    PLAN.replace('April', 'May'),
  );
  const cards = j.page.locator('.rl-notification');
  await expect(cards.filter({ hasText: 'Changed on disk' })).toHaveCount(1);
  await j.shot('disk-merge-after');

  // Both are in the text, and both are pending: yours and the file's.
  const changes = await j.page.evaluate(() => window.__redlines!.editor.getUiState()['changes']);
  expect(changes).toHaveLength(2);
  const text = await j.text();
  expect(text).toContain('May');
  expect(text).toContain('for now');
  expect(text).toContain('unknown: {name: Changed on disk}');
});
