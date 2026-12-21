// A file in a cloud folder that isn't downloaded to the Mac (#383): the agent's read of it times
// out, and the window says, in its own words, that it may not be downloaded and what to do.

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

test('says a cloud file may not be downloaded, and to download it', async ({ start }) => {
  const j = await start({
    doc: DOC,
    tracking: false,
    view: 'redlines',
    settings: { agentAccess: 'document' },
  });
  await j.selectText('importer');
  await j.press('Alt+Meta+m');
  const box = j.page.locator('.rl-note-box textarea');
  await expect(box).toBeVisible();
  await box.fill('@claude read the cloud file');
  await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
  const warning = j.page.getByText(
    'Claude couldn’t read ~/Library/CloudStorage/Dropbox/plan.md: it’s in Dropbox, and may not be downloaded to this Mac. Download it in Finder, then ask again.',
  );
  // Redlines' own words, whole: never the agent's.
  await expect(warning).toBeVisible({ timeout: 8000 });
  await j.settle();
  await j.shot('cloud-read');
});
