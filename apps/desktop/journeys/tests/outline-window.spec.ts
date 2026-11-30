// The title bar's outline button shows the outline as a window while the pointer rests on it (#1392,
// #1193), at every text size, also where the margin has no room for the outline's lines. A click on
// the button changes nothing, the window never moves, and it goes when the pointer leaves it and on
// Esc; the button has no hint of its own (#1581). One heading is an outline; with none the button is
// dimmed and says why on hover, with no notice.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '# Plan',
  '',
  'Intro text.',
  '',
  '## Scope',
  '',
  'What is in.',
  '',
  '### Not in scope',
  '',
  'What is out.',
  '',
  '## Schedule',
  '',
  'When.',
  '',
].join('\n');

const button = (j: Journey) => j.page.getByRole('button', { name: 'Outline', exact: true });
const window_ = (j: Journey) => j.page.locator('.rl-outline[data-floating="true"]');
/** The outline, wherever it stands: in the margin at rest, or as the window under the button. */
const outline = (j: Journey) => j.page.locator('.rl-outline');
const tip = (j: Journey) => j.page.locator('#rl-outline-tip');
const notice = (j: Journey) => j.page.locator('.rl-notice:not([hidden])');

test.describe('the outline window @views', () => {
  for (const textSize of [1, 4]) {
    test(`opens when the pointer rests on the button at ${textSize * 100}% text, goes to a heading and away`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'clean', textSize });
      await expect(window_(j)).toHaveCount(0);
      await expect(button(j)).toHaveAttribute('aria-pressed', 'false');
      await button(j).hover();
      await expect(window_(j)).toBeVisible();
      await expect(button(j)).toHaveAttribute('aria-pressed', 'true');
      await expect(window_(j).locator('.rl-outline-item')).toHaveText([
        'Plan',
        'Scope',
        'Not in scope',
        'Schedule',
      ]);
      // Under the button, inside the window, over the page.
      const size = j.page.viewportSize();
      const [card, control] = await Promise.all([
        window_(j).locator('.rl-outline-panel').boundingBox(),
        button(j).boundingBox(),
      ]);
      expect(card!.y).toBeGreaterThanOrEqual(control!.y + control!.height);
      expect(card!.x + card!.width).toBeLessThanOrEqual(size!.width);
      expect(card!.x).toBeGreaterThanOrEqual(0);
      await j.shot(`outline-window-${textSize * 100}`);
      await window_(j)
        .getByRole('button', { name: /^Schedule/ })
        .click();
      await expect(window_(j)).toHaveCount(0);
      await expect(button(j)).toHaveAttribute('aria-pressed', 'false');
      expect((await j.caret()).lineText).toBe('## Schedule');
    });
  }

  test('changes nothing on a click, never moves, and goes when the pointer leaves it', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.caretAfter('Intro');
    await button(j).hover();
    await expect(window_(j)).toBeVisible();
    const placed = await window_(j).boundingBox();
    // The keyboard stays in the text, and the button has no hint over the window.
    expect((await j.caret()).lineText).toBe('Intro text.');
    await expect(tip(j)).toBeHidden();
    // A click: nothing happens. It stays where it was, with the keyboard where it was, and says
    // nothing; the outline did not jump to the margin.
    await button(j).click();
    await j.page.waitForTimeout(500);
    await expect(window_(j)).toBeVisible();
    expect(await window_(j).boundingBox()).toEqual(placed);
    expect((await j.caret()).lineText).toBe('Intro text.');
    await expect(notice(j)).toHaveCount(0);
    await expect(tip(j)).toBeHidden();
    await j.shot('outline-window-clicked');
    // Onto the window and over its headings: it stays, and doesn't move.
    await window_(j)
      .getByRole('button', { name: /^Scope/ })
      .hover();
    await j.page.waitForTimeout(500);
    await expect(window_(j)).toBeVisible();
    expect(await window_(j).boundingBox()).toEqual(placed);
    // Away from both: it goes, and the margin's outline is closed, at the margin.
    await j.page.mouse.move(200, 500);
    await expect(window_(j)).toHaveCount(0);
    await expect(button(j)).toHaveAttribute('aria-pressed', 'false');
    await expect(outline(j)).toHaveAttribute('data-open', 'false');
    // A click with the pointer resting elsewhere shows nothing, and the pointer that stays on the
    // button after one shows nothing until it comes back.
    await button(j).click();
    await j.page.waitForTimeout(400);
    await expect(notice(j)).toHaveCount(0);
  });

  test('is put away by Esc, wherever the keyboard is, and leaves the margin’s outline closed', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.caretAfter('Intro');
    await button(j).hover();
    await expect(window_(j)).toBeVisible();
    await j.press('Escape');
    await expect(window_(j)).toHaveCount(0);
    await expect(outline(j)).toHaveAttribute('data-open', 'false');
    // With the keyboard in the window's list (⌃⌘O while it shows), as well.
    await j.page.mouse.move(200, 500);
    await button(j).hover();
    await expect(window_(j)).toBeVisible();
    await j.menu('Show Outline');
    await expect(window_(j).locator('.rl-outline-item').first()).toBeFocused();
    await j.press('Escape');
    await expect(window_(j)).toHaveCount(0);
    await expect(outline(j)).toHaveAttribute('data-open', 'false');
    // And a pointer that leaves with the keyboard in the list: the window goes, and nothing is left open.
    await j.page.mouse.move(200, 500);
    await button(j).hover();
    await expect(window_(j)).toBeVisible();
    await j.menu('Show Outline');
    await j.page.mouse.move(200, 500);
    await expect(window_(j)).toHaveCount(0);
    await expect(outline(j)).toHaveAttribute('data-open', 'false');
    await j.press('Escape');
    await expect(outline(j)).toHaveAttribute('data-open', 'false');
  });

  test('has no hint while there is an outline: hovering is showing', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await button(j).hover();
    await j.page.waitForTimeout(900);
    await expect(tip(j)).toBeHidden();
    await expect(j.page.locator('.rl-title-hint')).toHaveCount(0);
    await expect(button(j)).not.toHaveAttribute('title', /.+/);
    await expect(button(j)).toHaveAttribute('aria-disabled', 'false');
  });

  test('is an outline for one heading', async ({ start }) => {
    const j = await start({ doc: '# Only one\n\nText.\n', tracking: false, view: 'clean' });
    await expect(button(j)).toHaveAttribute('aria-disabled', 'false');
    await button(j).hover();
    await expect(window_(j)).toBeVisible();
    await expect(window_(j).locator('.rl-outline-item')).toHaveText(['Only one']);
    await j.shot('outline-window-one-heading');
    await expect(notice(j)).toHaveCount(0);
  });

  test('is dimmed with no heading, says why on hover with no notice, and wakes with the first heading', async ({
    start,
  }) => {
    const j = await start({ doc: 'Just text.\n', tracking: false, view: 'clean' });
    await expect(button(j)).toHaveAttribute('aria-disabled', 'true');
    await button(j).hover();
    await expect(tip(j)).toBeVisible();
    await expect(tip(j)).toHaveText('The outline needs a heading.');
    // Nothing shows, nothing is said, and a click changes nothing (forced: a dimmed button is one
    // that Playwright waits to be enabled).
    await expect(window_(j)).toHaveCount(0);
    await button(j).click({ force: true });
    await j.page.waitForTimeout(300);
    await expect(window_(j)).toHaveCount(0);
    await expect(notice(j)).toHaveCount(0);
    await j.shot('outline-none');
    // The first heading is written: the button is itself again.
    await j.caretAtEnd();
    await j.type('\n# One\n');
    await expect(button(j)).toHaveAttribute('aria-disabled', 'false');
    await j.page.mouse.move(200, 500);
    await button(j).hover();
    await expect(window_(j)).toBeVisible();
  });

  test('shows the outline for Return on the focused button, for the keyboard', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await button(j).focus();
    await j.page.keyboard.press('Enter');
    await expect(
      j.page.locator('.rl-outline-item:focus'),
      'the keyboard is in the outline',
    ).toHaveCount(1);
    await j.press('Escape');
    await expect(outline(j)).toHaveAttribute('data-open', 'false');
  });
});
