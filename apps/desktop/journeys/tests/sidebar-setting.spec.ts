// The sidebar has one name everywhere (#1892): the title bar's hint, the menu bar and VoiceOver say
// Show Sidebar and Hide Sidebar, since it holds the files and the chat. Whether it shows when a
// file opens is a setting, Preferences › General › Opening, off at first (#1891): a window opens
// with the page alone, whatever another window left the sidebar as.

import { expect, test, type Journey } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const LABEL = 'Show the sidebar when a file opens';

/** The real Preferences window's width, and room for the rows of General. */
const WINDOW = { width: 560, height: 720 };

const aside = (j: Journey) => j.page.locator('.rl-sidebar');
const sidebarButton = (j: Journey) => j.page.locator('.rl-files-button');
const hint = (j: Journey) => j.page.locator('#rl-files-tip');

test.describe('the sidebar’s name and its setting @files', () => {
  test('the button, the menu bar and the landmark say Sidebar, and ⌃⌘S hides it from the chat', async ({
    start,
  }) => {
    const j = await start({ doc: 'One paragraph.\n', tracking: false, view: 'clean' });
    await expect(aside(j)).toBeHidden();
    await j.hover(sidebarButton(j));
    await expect(hint(j)).toBeVisible();
    await expect(hint(j)).toHaveText('Show Sidebar⌃⌘S');
    await expect(sidebarButton(j)).toHaveAccessibleName('Show Sidebar');
    await j.shot('sidebar-hint-show');

    await j.press('Control+Meta+s');
    await expect(aside(j)).toBeVisible();
    await expect(j.page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible();
    await j.page.mouse.move(640, 500);
    await j.hover(sidebarButton(j));
    await expect(hint(j)).toBeVisible();
    await expect(hint(j)).toHaveText('Hide Sidebar⌃⌘S');
    await expect(sidebarButton(j)).toHaveAccessibleName('Hide Sidebar');
    await j.shot('sidebar-hint-hide');
    await j.page.mouse.move(640, 500);

    // At the chat, the button still says Hide Sidebar, and the key does that: it closes.
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    await expect(sidebarButton(j)).toHaveAccessibleName('Hide Sidebar');
    await j.press('Control+Meta+s');
    await expect(aside(j)).toBeHidden();
    // Shown again, it is at the chat, as it was left.
    await j.press('Control+Meta+s');
    await expect(j.page.getByRole('tab', { name: 'Chat' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('a file opens with no sidebar at first, and with one once Preferences say so', async ({
    start,
  }) => {
    // Another window left the sidebar open: this one opens its file without it all the same.
    const j = await start({ tracking: false, view: 'clean', settings: { sidebarOpen: true } });
    await expect(aside(j)).toBeHidden();

    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize(WINDOW);
    await prefs.goto('/preferences.html');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    const box = row.locator('input[type="checkbox"]');
    await expect(box).not.toBeChecked();
    await row.scrollIntoViewIfNeeded();
    await writeShot(prefs, j.info, shotName('preferences-sidebar-off', j.options));
    await box.click();
    await expect(box).toBeChecked();
    await writeShot(prefs, j.info, shotName('preferences-sidebar-on', j.options));

    // The next window's file opens with the sidebar.
    const next = await j.page.context().newPage();
    await next.setViewportSize(j.page.viewportSize()!);
    await next.goto('/');
    await expect(next.locator('.rl-sidebar')).toBeVisible();
    // This window's sidebar is its own, and stays as it is.
    await expect(aside(j)).toBeHidden();
  });
});
