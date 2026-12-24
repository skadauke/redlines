// The list commands are grayed exactly where the format refuses them for what holds the block
// (#1601): never where the click makes the list, and never left on where it would be refused.

import { expect, test } from '../src/journey.ts';

test.describe('list commands grayed only where refused @views', () => {
  test('Checklist over an item with a code block in it is on, and makes the list', async ({
    start,
  }) => {
    const doc = 'Intro.\n\n- First item\n\n  ```\n  code\n  ```\n\nOutro.\n';
    const j = await start({ doc, tracking: false, view: 'clean' });
    await j.selectText('First item\n\n  ```\n  code');
    await j.dockToolbar();
    await j.page.locator('.rl-toolbar .rl-toolbar-top', { hasText: 'Paragraph' }).click();
    const task = j.page.locator('.rl-toolbar [data-command="block.task"]');
    await task.hover();
    await j.settle();
    await j.shot('task-on-fence-item');
    await expect(task).toHaveAttribute('aria-disabled', 'false');
    await task.click();
    expect(await j.text()).toContain('- [ ] First item');
  });

  test('Numbered List in a nested item is grayed, with the reason as its hint', async ({
    start,
  }) => {
    const doc = 'Intro.\n\n1. one\n   1. inner\n2. two\n';
    const j = await start({ doc, tracking: false, view: 'clean' });
    await j.caretAfter('inn');
    await j.dockToolbar();
    await j.page.locator('.rl-toolbar .rl-toolbar-top', { hasText: 'Paragraph' }).click();
    const numbers = j.page.locator('.rl-toolbar [data-command="block.ol"]');
    await numbers.hover();
    await j.settle();
    await j.shot('numbers-nested-grayed');
    await expect(numbers).toHaveAttribute('aria-disabled', 'true');
    await expect(j.page.locator('.rl-toolbar-tip')).toContainText(
      "A block inside a list or a quote can't change type.",
    );
  });
});
