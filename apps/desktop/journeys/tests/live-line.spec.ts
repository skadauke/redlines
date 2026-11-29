// A run's live line in its note: a status that fits in the note is shown whole, never cut to an
// ellipsis, beside the agent's name and Stop, at every text size the rail shows its notes at.

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April, after the security review.\n\nThe tests run in CI.\n';

// 200% shows the notes as dots in this window, and the line in a note only when one is opened.
for (const textSize of [1, 1.25, 1.5]) {
  test(`shows "Searching the importer" whole, with Stop beside it, at ${textSize * 100}% text`, async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', textSize });
    await j.selectText('importer');
    await j.press('Alt+Meta+m');
    const box = j.page.locator('.rl-note-box textarea');
    await expect(box).toBeVisible();
    await box.fill('@claude what does the importer do?');
    await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
    // The first run in a folder asks what the agent may read.
    const allow = j.page.getByRole('button', { name: 'Just This Document' });
    if (await allow.isVisible({ timeout: 2000 }).catch(() => false)) await allow.click();
    const running = j.page.locator('.rl-live-line-running');
    await expect(running).toBeVisible({ timeout: 6000 });
    await expect(running.locator('.rl-live-line-text')).toHaveText('Searching the importer');
    // The note with the run is the selected one, which shows Stop.
    await running.hover();
    await expect(running.getByRole('button', { name: 'Stop' })).toBeVisible();
    const cut = await running
      .locator('.rl-live-line-text')
      .evaluate(
        (el) => el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5,
      );
    expect(cut, 'the status is cut off').toBe(false);
    await j.shot(`live-line-${textSize * 100}`);
  });
}
