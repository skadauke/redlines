// The alert for an edit that can't be tracked (R6, #497, #1601): typing in front matter, in Raw, or
// anywhere no mark and no unit holds the edit (a `:::` line), with Track Changes on, asks first, in a
// sheet whose title says what can't be tracked, and the edit waits for the answer. Return is Cancel;
// Make Edit makes the edit without a mark. The sheet is the one interruption the app makes.

import { expect, test } from '../src/journey.ts';

const FRONT = '---\ntitle: Notes\n---\n';
const DOC = `${FRONT}\nFirst words, then more.\n`;

// Columns whose last holds a callout: no replacement holds an edit of a column's fence (#1601).
const COLUMNS =
  '::: {.columns}\n::: {.column width="30%"}\nLeft words.\n:::\n::: {.column width="30%"}\nMiddle words.\n:::\n::: {.column}\n::: {.callout-note}\n## In a column\n\nA callout.\n:::\n:::\n:::\n';

test.describe('the alert for an edit that can’t be tracked @views', () => {
  test('front matter asks first, Return cancels, and Make Edit makes it without a mark', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.caretAfter('title: Notes');
    await j.type('X');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(
      "Changes in front matter can't be tracked. Make the edit without tracking?",
    );
    await expect(sheet).toContainText('Other tools read this block as data');
    // The edit waits: the file is as it was while the sheet is up.
    expect(await j.text()).toBe(DOC);
    await j.shot('sheet-front-matter');

    // Return is Cancel.
    await j.press('Enter');
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(DOC);

    await j.type('X');
    await expect(sheet).toBeVisible();
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(DOC.replace('Notes', 'NotesX'));
  });

  test('with Track Changes off, an edit beside pending changes asks to accept them', async ({
    start,
  }) => {
    const doc = 'First <!--ins k3x9-->new words<!--/k3x9--> here.\n\nSecond paragraph.\n';
    const j = await start({ doc, tracking: false, view: 'redlines' });
    await j.caretAfter('First <!--ins k3x9-->new');
    await j.type('X');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText('accepting');
    await expect(sheet).toContainText('pending change in this paragraph. Make the edit?');
    // No detail line and no "Don't ask again": it decides other people's changes, every time.
    await expect(sheet.getByRole('checkbox')).toHaveCount(0);
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-accept-pending');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe('First newX words here.\n\nSecond paragraph.\n');
  });

  test('a ::: line that no unit holds asks in its own words, once for a word', async ({
    start,
  }) => {
    const j = await start({ doc: COLUMNS, file: 'columns.qmd', tracking: true, view: 'redlines' });
    await j.caretAfter('width="3');
    await j.type('5');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "Changes on a ::: line can't be tracked. Make the edit without tracking?",
    );
    await expect(sheet.locator('.rl-sheet-detail')).toHaveText(
      'Without tracking, the edit leaves no change to accept or reject.',
    );
    await expect(sheet.getByRole('checkbox')).toHaveCount(1);
    // The edit waits: the file is as it was while the sheet is up.
    expect(await j.text()).toBe(COLUMNS);
    await j.shot('sheet-div-fence');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    // The next key of the word is made at once, in the same run.
    await j.type('5');
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(COLUMNS.replace('width="30%"', 'width="3550%"'));
  });

  test('a key that Track Changes refuses asks, and makes what it does untracked', async ({
    start,
  }) => {
    // Backspace in front of the first numbered item takes it out of its list: tracked, the item
    // below would read as part of its text.
    const doc = '1. One\n2. Two\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretBefore('One');
    await j.press('Backspace');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "Taking this item out of its list can't be tracked. Make the edit without tracking?",
    );
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-key');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).not.toBe(doc);
    expect(await j.text()).not.toContain('<!--');
  });

  test('a table operation that no tracked write holds asks the same question', async ({
    start,
  }) => {
    // An unclosed `<!--` in the header: no mark can be written in the table, tracked or widened.
    const doc = '| A | B <!-- x |\n| - | - |\n| a1 | b1 |\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('a1');
    expect(await j.menu('Align Center')).toBe(true);
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "This change to the table can't be tracked. Make the edit without tracking?",
    );
    await expect(sheet.locator('.rl-sheet-detail')).toHaveText(
      'Without tracking, the edit leaves no change to accept or reject.',
    );
    await expect(sheet.getByRole('checkbox')).toHaveCount(1);
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-table');
  });

  test('Plain asks once for a word, and the answer holds for the run', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'raw' });
    await j.caretAfter('then more');
    await j.type('a');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText("Changes in Plain can't be tracked.");
    await expect(sheet).toContainText("Plain shows the file's own text");
    await j.shot('sheet-raw');
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    await j.type('bc');
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(DOC.replace('then more', 'then moreabc'));
  });
});
